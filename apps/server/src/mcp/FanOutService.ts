// apps/server/src/mcp/FanOutService.ts
// runs a lead's fan-out on the user's lineup: launches, handoffs, checks & the user's decisions

import {
  CommandId,
  MessageId,
  type ProjectId,
  type ThreadId,
} from "@456code/contracts/baseSchemas";
import {
  type FanOutAction,
  FanOutError,
  type FanOutHandoff,
  type FanOutModels as FanOutModelsState,
  type FanOutRunView,
  type FanOutThreadState,
  type FanOutUpdateInput,
  type WorkJobView,
} from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import {
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  RUN_STOPPED_BY_USER_REASON,
} from "@456code/contracts/orchestrationV2";
import {
  type OrchestratorMcpDelegateTaskResult,
  OrchestratorMcpFailure,
  type OrchestratorMcpFanOutInput,
  type OrchestratorMcpFanOutLane,
  type OrchestratorMcpFanOutResult,
  type OrchestratorMcpFanOutUnit,
  type WorkJobInput,
} from "@456code/contracts/orchestratorMcp";
import {
  FAN_OUT_LEVELS,
  nextFanOutModel,
  sameFanOutModel,
  workingFanOutModels,
} from "@456code/shared/fanOut";
import * as IdAllocator from "@456code/provider-core/server/IdAllocator";
import { latestRootProviderFailure } from "@456code/shared/orchestrationV2ThreadError";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as DelegateLaunches from "../orchestration-v2/DelegateLaunches.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { workJobOrigin } from "../orchestration-v2/workJobOrigin.ts";
import * as FanOutRuns from "../persistence/FanOutRuns.ts";
import type { FanOutRun, FanOutUnit } from "../persistence/FanOutRuns.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked, withoutParentSpan } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { levelPreface, NEW_REQUEST_ID, runResult, unitPrompt, wakeText } from "./fanOutPrompts.ts";
import * as FanOutModels from "./FanOutModels.ts";
import { fanOutTask } from "./fanOutTaskKey.ts";
import {
  awaitsFinalReview,
  countedWork,
  dealtUnits,
  type FanOutSource,
  handedOn,
  hasFinalReview,
  hasLaunched,
  isBuildUnit,
  isHeldBack,
  isLane,
  isOutOfUsage,
  isReservedUnitId,
  isStartable,
  isUnsettled,
  isUnstopped,
  launchRank,
  modelsBeside,
  namedModel,
  neverLaunched,
  newLane,
  newUnit,
  outgrows,
  pickUnitModel,
  replacedModel,
  runView,
  settledUnit,
  sharesWorkModel,
  threadView,
  unitModel,
  withExhausted,
  withFinalPlanned,
  withFinalReview,
  withFinish,
  withoutUnverifiable,
  withPlannedChecks,
  withSplit,
  withStatus,
  workUnits,
} from "./fanOutUnits.ts";
import {
  type McpInvocationScope,
  type McpThreadInvocationScope,
  requireThreadScope,
} from "./McpInvocationContext.ts";
import * as OrchestratorMcpService from "./OrchestratorMcpService.ts";
import { makeWorkJobControl } from "./WorkJobControl.ts";

export class FanOutService extends Context.Service<
  FanOutService,
  {
    /** The lead's `fan_out` call. */
    readonly run: (
      scope: McpInvocationScope,
      input: OrchestratorMcpFanOutInput,
    ) => Effect.Effect<OrchestratorMcpFanOutResult, OrchestratorMcpFailure>;
    /** The thread's runs now, then again after every change. */
    readonly subscribe: (threadId: ThreadId) => Stream.Stream<FanOutThreadState, FanOutError>;
    /** The models this environment's fan-outs were last sent with, then again after changes. */
    readonly subscribeModels: Stream.Stream<FanOutModelsState, FanOutError>;
    /** The user's decision from the launch card. Saved first; the lead then carries it out. */
    readonly update: (input: FanOutUpdateInput) => Effect.Effect<FanOutRunView, FanOutError>;
    readonly workJob: (
      scope: McpInvocationScope,
      input: WorkJobInput,
    ) => Effect.Effect<WorkJobView, OrchestratorMcpFailure>;
    readonly testNow: (input: {
      readonly threadId: ThreadId;
      readonly jobId: string;
    }) => Effect.Effect<WorkJobView, FanOutError>;
  }
>()("t3/mcp/FanOutService") {}

const failure = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });
const refuse = (reason: FanOutError["reason"], message: string) =>
  new FanOutError({ reason, message });
const updateFailure = (error: { readonly message: string }) => refuse("failed", error.message);

const deletedThread = (shell: { readonly deletedAt: unknown } | null) =>
  shell === null || shell.deletedAt !== null;
/** Another model could still take the unit: this one is not offered here, or not as asked for. */
const wrongModel = (error: OrchestratorMcpFailure, unit: FanOutUnit) =>
  error.code === "provider_unavailable" ||
  error.code === "model_unavailable" ||
  error.code === "runtime_mode_escalation_denied" ||
  // With no worktree to prepare, only the pick's own options are left to be invalid.
  (error.code === "invalid_request" &&
    (unit.isolation === "shared" || /rejected options/u.test(error.message)));
/** A stop reached the lead's turn. Its next turn can launch, so this does not count against it. */
const leadStopping = (error: OrchestratorMcpFailure) =>
  error.code === "parent_not_active" || /is stopping/u.test(error.message);
/** Plan came on after the launch was planned. The unit waits for Start, so it is no rejection. */
const planTurnedOn = (error: OrchestratorMcpFailure) =>
  error.code === "interaction_mode_escalation_denied";
const MAX_REJECTIONS = 3;
const STARTED = "The user started this fan-out.";
const PLAN_TURNED_OFF = " That turned Plan off, so its units can build.";
/** How long a launch may sit before a full account's queue is looked for. */
const LAUNCH_WATCH = "30 seconds";
/** How long to hold a handoff for an agent told to stop just as it began. */
const STOP_WAIT_MS = 5_000;

const FINISHING =
  "The user asked to finish this job with the work already accepted. Add no units or lanes to it, and start no other fan-out for it. When the accepted work is done, report it and name what is left undone.";
const JOB_IS_FULL =
  "Other fan-outs of this job use every slot. The units waiting here start by themselves when you resume any of those after a completion, so do not report them as stuck. ";
const activeRun = (run: FanOutRun) => run.status === "running" || run.status === "held";

const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
/** How far back a request can be when a later turn, such as an answered question, starts it. */
const RECENT_MESSAGES = 50;

/** Ignores when it was saved, so an update with nothing new is not one. */
const sameRun = (left: FanOutRun, right: FanOutRun) =>
  JSON.stringify({ ...left, updatedAt: "" }) === JSON.stringify({ ...right, updatedAt: "" });

/** User-role messages that clients draw as something else, or fold into another row. */
const hasNoRow = (message: OrchestrationV2ConversationMessage) =>
  message.notification !== undefined ||
  message.delegatedCompletion !== undefined ||
  message.idleCompaction !== undefined ||
  message.id.startsWith("async-answer:");
const newestWithRow = (messages: ReadonlyArray<OrchestrationV2ConversationMessage>) =>
  messages
    .filter((message) => !hasNoRow(message))
    .toSorted(
      (left, right) =>
        DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt),
    )[0];

const sameSplit = (
  units: ReadonlyArray<FanOutUnit>,
  asked: ReadonlyArray<OrchestratorMcpFanOutUnit>,
) =>
  units.length === asked.length &&
  units.every((unit, index) => {
    const other = asked[index];
    return other !== undefined && sameSpec(unit, other);
  });
const sameSpec = (unit: FanOutUnit, asked: OrchestratorMcpFanOutUnit) =>
  unit.id === asked.id &&
  unit.title === asked.title &&
  unit.task === asked.task &&
  unit.isolation === (asked.isolation ?? "shared") &&
  unit.risky === (asked.risky ?? false) &&
  unit.askedModel === asked.model;
/** Without a named model, any lane on that unit is the one asked for. */
const isAskedLane = (unit: FanOutUnit, { unitId, model }: OrchestratorMcpFanOutLane) =>
  unit.laneOf === unitId && (model === undefined || unit.askedModel === model);
/** Every lane asked for is there already. */
const hasLanes = (
  units: ReadonlyArray<FanOutUnit>,
  asked: ReadonlyArray<OrchestratorMcpFanOutLane>,
) => asked.every((lane) => units.some((unit) => isAskedLane(unit, lane)));
/** A held lane the lead asked for before and leaves out now. One picked on the card stays. */
const isLeftOut = (unit: FanOutUnit, asked: ReadonlyArray<OrchestratorMcpFanOutLane>) =>
  isLane(unit) &&
  isHeldBack(unit) &&
  !(unit.pinned && unit.askedModel === undefined) &&
  !asked.some((lane) => isAskedLane(unit, lane));

const laneAdded = (lane: FanOutUnit) =>
  `The user wants ${lane.selection.model}'s own take on fan-out unit '${lane.laneOf}', as '${lane.id}'.`;

const withUnit = (run: FanOutRun, unit: FanOutUnit): FanOutRun => ({
  ...run,
  units: run.units.map((other) => (other.id === unit.id ? unit : other)),
});

const HANDOFF_REASONS: Partial<Record<FanOutUnit["status"], FanOutHandoff["reason"]>> = {
  out_of_usage: "out_of_usage",
  unchecked: "out_of_usage",
  refused: "refused",
  failed: "failed",
};

/** A run Stop holds in the queue starts only if the user resumes it. */
const hasEnded = (runs: ReadonlyArray<OrchestrationV2Run>) =>
  runs.every(
    (run) =>
      ThreadManagement.isTerminalRunStatus(run.status) ||
      (run.status === "queued" && run.queueHeld === true),
  );

const terminalStatus = (status: string) =>
  status === "completed" ||
  status === "failed" ||
  status === "cancelled" ||
  status === "interrupted"
    ? status
    : null;

const make = Effect.gen(function* () {
  const repository = yield* FanOutRuns.FanOutRunRepository;
  const orchestrator = yield* OrchestratorMcpService.OrchestratorMcpService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const launches = yield* Effect.serviceOption(DelegateLaunches.DelegateLaunches);
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const fanOutModels = yield* FanOutModels.FanOutModels;
  const jobControl = yield* makeWorkJobControl;
  const { resolveJob } = jobControl;
  const environmentId = yield* ServerEnvironment.ServerEnvironment.pipe(
    Effect.flatMap((environment) => environment.getEnvironmentId),
  );

  const changes = yield* PubSub.unbounded<ThreadId>();
  /** Parents of children a client is watching, so a child's question or approval finds its card. */
  const watchedChildren = new Map<ThreadId, ThreadId>();

  // One lock per parent thread: the lead's calls and the user's decisions never interleave.
  const locks = new Map<ThreadId, Semaphore.Semaphore>();
  const lockFor = (threadId: ThreadId) => {
    let lock = locks.get(threadId);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      locks.set(threadId, lock);
    }
    return lock.withPermits(1);
  };

  const storageFailure = (error: { readonly message: string }) =>
    failure("orchestration_error", `Unable to read or save the fan-out: ${error.message}`);
  const threadFailure = () =>
    failure("orchestration_error", "Unable to read this fan-out's thread.");

  const save = Effect.fn("FanOutService.save")(function* (run: FanOutRun) {
    const saved = { ...run, updatedAt: yield* nowIso };
    yield* repository.put(saved).pipe(Effect.mapError(storageFailure));
    yield* PubSub.publish(changes, saved.parentThreadId);
    return saved;
  });
  const saveChanged = (before: FanOutRun, after: FanOutRun) =>
    sameRun(before, after) ? Effect.succeed(before) : save(after);
  const find = (threadId: ThreadId, requestId: string) =>
    repository.get(threadId, requestId).pipe(
      Effect.mapError(storageFailure),
      Effect.map((run) => Option.getOrUndefined(run)),
    );

  const jobRuns = (threadId: ThreadId, jobId: string) =>
    repository.listJob(threadId, jobId).pipe(Effect.mapError(storageFailure));
  /** The job's other runs. An older run, or research for a plan, is on its own. */
  const otherRuns = (run: FanOutRun) =>
    run.jobId === undefined
      ? Effect.succeed<ReadonlyArray<FanOutRun>>([])
      : Effect.map(jobRuns(run.parentThreadId, run.jobId), (runs) =>
          runs.filter((other) => other.requestId !== run.requestId),
        );

  const inPlan = (threadId: ThreadId) =>
    threads.getThreadShell(threadId).pipe(
      Effect.mapError(threadFailure),
      Effect.map((shell) => shell?.interactionMode === "plan"),
    );

  /** Marks the thread as waiting on the user while one of its fan-outs needs Start. */
  const markThread = Effect.fn("FanOutService.markThread")(
    function* (threadId: ThreadId) {
      const waits = yield* repository.waitsForStart(threadId);
      const { thread } = yield* threads.getThreadRecords(threadId, []);
      if ((thread.fanOutHeldAt != null) === waits) return;
      yield* threads.dispatch({
        type: "thread.fan-out-hold.set",
        commandId: CommandId.make(`server:fan-out-hold:${SecureRandom.uuidV4Unsafe()}`),
        threadId,
        held: waits,
      });
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("marking a thread's held fan-out failed", { threadId, cause }),
        ),
      ),
  );

  const modelSource = Effect.fn("FanOutService.modelSource")(function* (threadId: ThreadId) {
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(threadFailure));
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(() => failure("orchestration_error", "Unable to read server settings.")),
    );
    return {
      providers: yield* providerRegistry.getProviders,
      settings,
      projectId: shell?.projectId ?? null,
      now: yield* Clock.currentTimeMillis,
      blocked: Option.isSome(launches) ? yield* launches.value.quotaBlocks : [],
    } satisfies FanOutSource;
  });

  /** Why a child's last run failed. The task result has only its text. */
  const childFailure = Effect.fn("FanOutService.childFailure")(function* (childThreadId: ThreadId) {
    const { runs } = yield* threads.getThreadRecords(childThreadId, ["runs"]);
    const failed = runs
      .filter((run) => run.status === "failed")
      .toSorted((left, right) => right.ordinal - left.ordinal)[0];
    if (failed === undefined) return null;
    const { turnItems } = yield* threads.getThreadRecords(childThreadId, ["turnItems"], {
      turnItemTypes: ["error"],
      turnItemRunIds: [failed.id],
    });
    return latestRootProviderFailure(failed, turnItems);
  }, Effect.mapError(threadFailure));

  /** Whether a person stopped the child in its own thread. An agent's stop, the run's included, says so. */
  const stoppedByUser = Effect.fn("FanOutService.stoppedByUser")(function* (
    childThreadId: ThreadId,
  ) {
    const { runs } = yield* threads.getThreadRecords(childThreadId, ["runs"]);
    const last = runs
      .filter((run) => run.status !== "queued")
      .toSorted((left, right) => right.ordinal - left.ordinal)[0];
    if (last === undefined) return false;
    const { turnItems } = yield* threads.getThreadRecords(childThreadId, ["turnItems"], {
      turnItemTypes: ["run_interrupt_request"],
      turnItemRunIds: [last.id],
    });
    return turnItems.some(
      (item) =>
        item.type === "run_interrupt_request" && item.message === RUN_STOPPED_BY_USER_REASON,
    );
  }, Effect.mapError(threadFailure));

  /** Told to stop so its next model can take over. That can work and still report an error. */
  const stoppedForNext = (run: FanOutRun, unit: FanOutUnit) =>
    unit.childStop === "done" || (unit.childStop === "failed" && run.status !== "stopped");

  const endedUnit = Effect.fn("FanOutService.endedUnit")(function* (
    unit: FanOutUnit,
    status: "completed" | "failed" | "cancelled" | "interrupted",
    text: string | null,
    ownStop = false,
  ) {
    const child = unit.childThreadId;
    const worktreePath =
      unit.isolation === "worktree" && child !== null
        ? ((yield* threads.getThreadShell(child).pipe(Effect.mapError(threadFailure)))
            ?.worktreePath ?? unit.worktreePath)
        : unit.worktreePath;
    const settled = settledUnit(
      { ...unit, worktreePath },
      {
        status,
        text,
        failure: status === "failed" && child !== null ? yield* childFailure(child) : null,
      },
    );
    // The run stopped this one itself, as it began on a full account. Its next model can start now.
    return settled.status === "cancelled" &&
      ownStop &&
      !(child !== null && (yield* stoppedByUser(child)))
      ? { ...settled, status: "out_of_usage" as const, childStop: "done" as const, error: null }
      : settled;
  });

  const readUnit = Effect.fn("FanOutService.readUnit")(function* (
    run: FanOutRun,
    unit: FanOutUnit,
    task: OrchestratorMcpDelegateTaskResult,
  ) {
    const executedModel =
      replacedModel(unit.selection, task.executedModel, yield* providerRegistry.getProviders) ??
      unit.executedModel;
    // Still ending for its next model, or still owed the user's Stop. Otherwise it works on.
    const stopping =
      unit.childStop === "done" || (unit.childStop === "failed" && run.status === "stopped");
    const read: FanOutUnit = {
      ...unit,
      error: stopping ? unit.error : null,
      childStop: stopping ? unit.childStop : "none",
      rejections: 0,
      started: unit.started || (task.status !== "queued" && task.status !== "starting"),
      taskId: task.taskId,
      childThreadId: task.childThreadId,
      link: task.link ?? unit.link,
      executedModel,
      sameModel: sharesWorkModel(run, unit, {
        ...unit.selection,
        model: unitModel({ ...unit, executedModel }),
      }),
      waitingOn:
        task.pendingApproval !== null ? "approval" : task.hasPendingQuestion ? "question" : null,
    };
    const status = terminalStatus(task.status);
    return task.workState !== "result_available" || status === null
      ? read
      : yield* endedUnit(
          read,
          status,
          task.summary ?? task.latestTerminalSummary,
          stoppedForNext(run, unit),
        );
  });

  /** The user's own scope, for stopping a child with no lead run. Reads and stops only. */
  const userScope = (threadId: ThreadId) =>
    threads.getThreadShell(threadId).pipe(
      Effect.mapError(threadFailure),
      Effect.flatMap((shell) =>
        shell === null
          ? Effect.fail(failure("thread_not_found", "This fan-out's thread no longer exists."))
          : Effect.succeed<McpThreadInvocationScope>({
              environmentId,
              requestNamespace: `fan-out:${threadId}`,
              thread: {
                threadId,
                providerSessionId: `fan-out:${threadId}`,
                providerInstanceId: shell.providerInstanceId,
              },
              client: undefined,
              capabilities: new Set(["orchestration"]),
              issuedAt: 0,
            }),
      ),
    );

  const childDeleted = (unit: FanOutUnit) =>
    unit.childThreadId === null
      ? Effect.succeed(false)
      : threads
          .getThreadShell(unit.childThreadId)
          .pipe(Effect.map(deletedThread), Effect.mapError(threadFailure));

  const launchCommandId = (run: FanOutRun, unit: FanOutUnit) =>
    OrchestratorMcpService.fanOutUnitCommandId(
      run.parentThreadId,
      fanOutTask.key(run.requestId, unit.id, unit.attempt),
    );
  /** The unit's task, also when a launch was accepted but the unit was never saved with it. */
  const unitTaskId = (run: FanOutRun, unit: FanOutUnit) =>
    unit.taskId ??
    (unit.status === "running"
      ? IdAllocator.derive.delegatedTaskNode({ commandId: launchCommandId(run, unit) })
      : null);

  /**
   * Ends a unit's child for good. Also needed after it ran out of usage: a limited thread can
   * resume on its own at the reset, and would then edit the same files as its replacement.
   */
  const stopChild = (
    scope: McpThreadInvocationScope,
    run: FanOutRun,
    unit: FanOutUnit,
    by: "user" | { readonly reason: string },
  ) => {
    const taskId = unitTaskId(run, unit);
    return taskId === null
      ? Effect.void
      : (by === "user"
          ? orchestrator.cancelTask(scope, { taskId }, "user")
          : orchestrator.cancelTask(scope, { taskId, reason: by.reason }, "fan-out")
        ).pipe(
          Effect.asVoid,
          Effect.catch((error) =>
            error.code === "task_not_found"
              ? Effect.void
              : Effect.flatMap(childDeleted(unit), (deleted) =>
                  deleted ? Effect.void : Effect.fail(error),
                ),
          ),
        );
  };

  /** The lead's turn took over the decision, so the turn queued to announce it is not needed. */
  const dropQueuedWake = Effect.fn("FanOutService.dropQueuedWake")(function* (run: FanOutRun) {
    const { wakeMessageId } = run;
    if (wakeMessageId === null) return run;
    const queued = yield* queuedWake(run);
    if (queued !== undefined) {
      yield* threads
        .dispatch({
          type: "queued-run.cancel",
          commandId: CommandId.make(`server:fan-out-wake-cancel:${wakeMessageId}`),
          threadId: run.parentThreadId,
          runId: queued.id,
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("cancelling a queued fan-out wake failed", {
              threadId: run.parentThreadId,
              cause,
            }),
          ),
        );
    }
    return { ...run, wakeMessageId: null };
  });
  const queuedWake = Effect.fn("FanOutService.queuedWake")(function* (run: FanOutRun) {
    const { wakeMessageId } = run;
    if (wakeMessageId === null) return undefined;
    const { runs } = yield* threads
      .getThreadRecords(run.parentThreadId, ["runs"], { runForMessageId: wakeMessageId })
      .pipe(Effect.mapError(threadFailure));
    return runs.find(
      (candidate) =>
        candidate.status === "queued" &&
        // Stop holds the queue, and a held turn wakes nobody.
        candidate.queueHeld !== true &&
        candidate.userMessageId === wakeMessageId,
    );
  });

  /**
   * Asks the lead to carry out a decision, since only its live run can launch children. An idle
   * lead starts now; a busy one gets it after this turn, unless it resumes the run first. Callers
   * save the decision after this, under the same lock: a wake that fails then changes nothing, and
   * a lead that starts at once still waits for the save.
   */
  const wakeLead = Effect.fn("FanOutService.wakeLead")(function* (
    run: FanOutRun,
    decision: string,
    summary: string,
  ) {
    if ((yield* queuedWake(run)) !== undefined) return run.wakeMessageId;
    // Never reused: a repeated command id would replay its receipt and wake nobody.
    const key = `${run.parentThreadId}:${run.requestId}:${SecureRandom.uuidV4Unsafe()}`;
    const messageId = MessageId.make(`message:fan-out:${key}`);
    const job = run.jobId ? yield* jobControl.lookup(run.parentThreadId, run.jobId) : undefined;
    yield* threads
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:fan-out:${key}`),
        threadId: run.parentThreadId,
        messageId,
        text: wakeText(run, decision),
        ...(job
          ? {
              context: {
                version: 1 as const,
                records: [],
                depth: { policy: job.policy, jobId: job.id },
              },
            }
          : {}),
        notification: { source: { kind: "system" }, outcome: "updated", summary },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      })
      .pipe(
        Effect.mapError(() =>
          failure(
            "orchestration_error",
            "The thread could not be woken, so nothing changed. Check that it is not archived, then try again.",
          ),
        ),
      );
    return messageId;
  });

  /** True while a child's provider has not begun, which a full account can hold for hours. */
  const childUnstarted = Effect.fn("FanOutService.childUnstarted")(function* (unit: FanOutUnit) {
    if (unit.childThreadId === null) return false;
    const { runs } = yield* threads
      .getThreadRecords(unit.childThreadId, ["runs"])
      .pipe(Effect.mapError(threadFailure));
    return (
      runs.length > 0 &&
      runs.every(
        (run) => run.status === "queued" || run.status === "preparing" || run.status === "starting",
      )
    );
  });
  const childEnded = (unit: FanOutUnit) =>
    unit.childThreadId === null
      ? Effect.succeed(true)
      : threads.getThreadRecords(unit.childThreadId, ["runs"]).pipe(
          Effect.mapError(threadFailure),
          Effect.map(({ runs }) => hasEnded(runs)),
        );
  const isParked = (run: FanOutRun, unit: FanOutUnit, source: FanOutSource) =>
    unit.status === "running" && isOutOfUsage(run, unit.selection, source)
      ? childUnstarted(unit)
      : Effect.succeed(false);

  /** Finds the child of a launch whose answer was lost, or learns that it never happened. */
  const located = Effect.fn("FanOutService.located")(function* (run: FanOutRun, unit: FanOutUnit) {
    if (unit.taskId !== null) return unit;
    const taskId = IdAllocator.derive.delegatedTaskNode({ commandId: launchCommandId(run, unit) });
    const owner = yield* threads
      .findAppOwnedTaskThreadId(taskId)
      .pipe(Effect.mapError(threadFailure));
    return owner === null
      ? ({ ...unit, status: "waiting" } satisfies FanOutUnit)
      : ({ ...unit, taskId } satisfies FanOutUnit);
  });

  /** One running unit as it stands now. A read that fails leaves it running, and says so. */
  const refreshUnit = Effect.fn("FanOutService.refreshUnit")(
    function* (scope: McpThreadInvocationScope, run: FanOutRun, unit: FanOutUnit) {
      const known = yield* located(run, unit);
      if (known.status !== "running" || known.taskId === null) return known;
      return yield* readUnit(run, known, yield* orchestrator.taskStatus(scope, known.taskId));
    },
    (effect, _scope, _run, unit) =>
      effect.pipe(
        Effect.catch((error) =>
          childDeleted(unit).pipe(
            Effect.orElseSucceed(() => false),
            Effect.map((deleted): FanOutUnit =>
              deleted
                ? {
                    ...unit,
                    status: "cancelled",
                    waitingOn: null,
                    error: "Its thread was deleted.",
                  }
                : { ...unit, error: `It could not be read: ${error.message}` },
            ),
          ),
        ),
      ),
  );

  /** Reads every running child once. */
  const refresh = Effect.fn("FanOutService.refresh")(function* (
    scope: McpThreadInvocationScope,
    initial: FanOutRun,
    source: FanOutSource,
  ) {
    let run = initial;
    for (const unit of initial.units) {
      if (unit.status !== "running") continue;
      let read = yield* refreshUnit(scope, run, unit);
      if (
        run.status !== "stopped" &&
        (yield* isParked(run, read, source).pipe(Effect.orElseSucceed(() => false)))
      ) {
        read = {
          ...read,
          status: "out_of_usage",
          started: false,
          error: "Its account ran out of usage before it could start.",
        };
      }
      run = withUnit(run, read);
      if (read.status === "out_of_usage") {
        run = withExhausted(run, unit.selection, source, yield* nowIso);
      }
    }
    return run;
  });

  /**
   * A unit whose child was just told to stop, for good before anyone takes its place. The child
   * may have begun meanwhile or still be ending, and two agents must not edit the same files. One
   * that got its work done after all keeps it.
   */
  const afterStop = Effect.fn("FanOutService.afterStop")(function* (
    scope: McpThreadInvocationScope,
    unit: FanOutUnit,
    projectId: ProjectId | null | undefined,
  ): Effect.fn.Return<FanOutUnit, OrchestratorMcpFailure> {
    const stopped: FanOutUnit = { ...unit, childStop: "done" };
    const child = unit.childThreadId;
    if (child === null || (yield* childDeleted(unit))) return stopped;
    const read = threads
      .getThreadRecords(child, ["runs", "providerTurns"])
      .pipe(Effect.mapError(threadFailure));
    const { runs, providerTurns } = yield* read;
    const began =
      unit.started || providerTurns.length > 0 || runs.some((run) => run.status === "running");
    if (!began) return stopped;
    if (!hasEnded(runs) && projectId != null) {
      yield* threads
        .waitForThread({ projectId, threadId: child, timeoutMs: STOP_WAIT_MS })
        .pipe(Effect.ignore);
    }
    const ended = (yield* read).runs;
    if (!hasEnded(ended)) {
      return {
        ...stopped,
        status: "running",
        started: true,
        error: "Its agent is still stopping; the next model takes over after that.",
      };
    }
    const last = ended
      .filter((run) => run.status !== "queued")
      .toSorted((left, right) => right.ordinal - left.ordinal)[0];
    if (unit.status === "out_of_usage" && unit.taskId !== null && last?.status === "completed") {
      const task = yield* orchestrator.taskStatus(scope, unit.taskId);
      return yield* endedUnit(unit, "completed", task.summary ?? task.latestTerminalSummary);
    }
    return { ...stopped, started: true };
  });

  /** Moves every unit that ran out of usage to its next model, or records that none is left. */
  const passOnExhausted = Effect.fn("FanOutService.passOnExhausted")(function* (
    scope: McpThreadInvocationScope,
    initial: FanOutRun,
    source: FanOutSource,
  ) {
    let run = initial;
    for (const unit of initial.units) {
      if (unit.status !== "out_of_usage") continue;
      // First, and also with no model left: the child could resume by itself at the reset.
      if (unit.childStop !== "done") {
        const stopped = yield* stopChild(scope, run, unit, {
          reason: "Out of usage; this unit moves on.",
        }).pipe(Effect.result);
        const next = yield* (
          stopped._tag === "Failure"
            ? Effect.fail(stopped.failure)
            : afterStop(scope, unit, source.projectId)
        ).pipe(
          // It may work on, so it is still running: its result counts, and Stop stays on the card.
          Effect.catch((error) =>
            Effect.succeed<FanOutUnit>({
              ...unit,
              status: "running",
              childStop: "failed",
              error: `Its agent could not be stopped: ${error.message}`,
            }),
          ),
        );
        run = yield* saveChanged(run, withUnit(run, next));
        if (next.status !== "out_of_usage") continue;
      }
      const current = run.units.find((other) => other.id === unit.id) ?? unit;
      // Without a child it never got a model, so none was tried.
      const tried: FanOutUnit =
        current.taskId === null
          ? current
          : {
              ...current,
              pinned: false,
              handoffs: [...current.handoffs, { from: current.selection, reason: "out_of_usage" }],
            };
      const next = pickUnitModel(run, tried, source);
      run = yield* saveChanged(
        run,
        withUnit(
          run,
          next === null
            ? { ...current, status: current.kind === "work" ? "out_of_usage" : "unchecked" }
            : current.taskId === null
              ? { ...current, ...next, status: "waiting", error: null }
              : handedOn(current, next, "out_of_usage"),
        ),
      );
    }
    return run;
  });

  /** Launches one recorded unit. Its receipt makes a repeat find the same child. */
  const dispatch = Effect.fn("FanOutService.dispatch")(function* (
    scope: McpThreadInvocationScope,
    run: FanOutRun,
    unit: FanOutUnit,
  ) {
    const task = yield* orchestrator.delegateTask(
      scope,
      {
        task: unitPrompt(run, unit),
        title: unit.title,
        target: {
          providerInstanceId: unit.selection.instanceId,
          model: unit.selection.model,
          ...(unit.selection.options === undefined ? {} : { options: unit.selection.options }),
        },
        isolation: unit.isolation,
        // Research stays read-only after Plan ends, and a build is refused if Plan came back on.
        ...(run.research === true
          ? { interactionMode: "plan" as const }
          : isBuildUnit(run, unit)
            ? { interactionMode: "default" as const }
            : {}),
        mode: "async",
        clientRequestId: fanOutTask.key(run.requestId, unit.id, unit.attempt),
      },
      "fan-out",
    );
    return yield* readUnit(run, unit, task);
  });

  /** Records the model a waiting unit starts on, before anything starts. */
  const claim = Effect.fn("FanOutService.claim")(function* (
    run: FanOutRun,
    unit: FanOutUnit,
    source: FanOutSource,
  ) {
    const pick = pickUnitModel(run, unit, source);
    if (pick === null) {
      const work = unit.kind === "work";
      // Turned down by every model is not a want of usage, and says something else to fix.
      if (work && unit.error !== null && unit.rejections === 0) {
        return yield* save(withUnit(run, { ...unit, status: "failed" }));
      }
      return yield* save(
        withUnit(run, {
          ...unit,
          status: work ? "out_of_usage" : "unchecked",
          childStop: "done",
          error: work
            ? isLane(unit)
              ? "No other model in the lineup is available with usage left."
              : "No worker model in the lineup is available with usage left."
            : "No review model in the lineup is available with usage left.",
        }),
      );
    }
    return yield* save(
      withUnit(run, {
        ...unit,
        status: "running",
        ...pick,
        pinned: unit.pinned && sameFanOutModel(unit.selection, pick.selection),
        attempt: unit.attempt + 1,
        started: false,
        error: null,
      }),
    );
  });

  /** What a launch that failed leaves: a child to recover, another model to try, or a retry. */
  const afterFailedLaunch = Effect.fn("FanOutService.afterFailedLaunch")(function* (
    run: FanOutRun,
    unit: FanOutUnit,
    error: OrchestratorMcpFailure,
  ) {
    const found = yield* located(run, unit).pipe(Effect.result);
    if (found._tag === "Failure") {
      return { ...unit, error: `Its launch is unconfirmed: ${error.message}` };
    }
    if (found.success.status === "running") return found.success;
    if (planTurnedOn(error)) return { ...found.success, error: null };
    if (wrongModel(error, unit)) {
      return { ...handedOn(unit, unit, "failed"), error: error.message };
    }
    const rejections = unit.rejections + (leadStopping(error) ? 0 : 1);
    return {
      ...found.success,
      rejections,
      status: rejections < MAX_REJECTIONS ? ("waiting" as const) : ("failed" as const),
      error: leadStopping(error) ? null : `It could not start: ${error.message}`,
    };
  });

  /**
   * Launches the approved units of every run of the job, up to the level's limit on how many run
   * at once across them. Any one of them freeing a slot so moves the others on too. While Plan is
   * on, the ones that build stay waiting.
   */
  const launch = Effect.fn("FanOutService.launch")(function* (
    scope: McpThreadInvocationScope,
    initial: FanOutRun,
    source: FanOutSource,
  ) {
    const others = yield* otherRuns(initial);
    const job = initial.jobId
      ? yield* jobControl.lookup(initial.parentThreadId, initial.jobId)
      : undefined;
    const runs = new Map(
      [...others, initial]
        .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt))
        .map(
          (run) =>
            [
              run.requestId,
              job && JSON.stringify(run.depth) !== JSON.stringify(job.policy)
                ? { ...run, depth: job.policy }
                : run,
            ] as const,
        ),
    );
    const running = (among: Iterable<FanOutRun>) =>
      [...among].flatMap(({ units }) => units).filter((unit) => unit.status === "running").length;
    // Units that ended, though the lead has not read it yet, hold no slot.
    const ended = running(others) - running(yield* observedRuns(others));
    const latest = [...runs.values()].findLast(activeRun) ?? initial;
    const atCapacity = () =>
      running(runs.values()) - ended >= FAN_OUT_LEVELS[latest.lineup.aggression].concurrency;
    const pausedForTests = job?.status === "requested" || job?.status === "checking";
    // Planned work before reviews, and among equals the run that started first.
    const queue = [...runs.values()]
      .flatMap((run) =>
        run.units
          .filter((unit) => isStartable(run, unit))
          .map((unit) => ({ requestId: run.requestId, id: unit.id, rank: launchRank(unit) })),
      )
      .toSorted((left, right) => left.rank - right.rank);
    let planOn = yield* inPlan(initial.parentThreadId);
    const paused = new Set<string>();
    let cut: OrchestratorMcpFailure | null = null;
    for (const { requestId, id } of queue) {
      // Repeats only while a model turns out not to be offered here after all.
      while (cut === null) {
        const run = runs.get(requestId);
        const next = run?.units.find((unit) => unit.id === id);
        if (run === undefined || next?.status !== "waiting" || atCapacity()) break;
        if (pausedForTests && isBuildUnit(run, next) && next.isolation === "shared") break;
        if (planOn && isBuildUnit(run, next)) {
          paused.add(requestId);
          break;
        }
        const claimed = yield* claim(run, next, source);
        runs.set(requestId, claimed);
        const unit = claimed.units.find((candidate) => candidate.id === id);
        if (unit?.status !== "running") break;
        const launched = yield* dispatch(scope, claimed, unit).pipe(Effect.result);
        if (launched._tag === "Success") {
          runs.set(requestId, yield* save(withUnit(claimed, launched.success)));
          break;
        }
        const after = yield* afterFailedLaunch(claimed, unit, launched.failure);
        runs.set(requestId, yield* save(withUnit(claimed, after)));
        // The lead's turn is over, so no other launch can work either.
        if (leadStopping(launched.failure)) cut = launched.failure;
        else if (planTurnedOn(launched.failure)) planOn = true;
        else if (!wrongModel(launched.failure, unit)) break;
      }
    }
    for (const before of others) {
      const run = runs.get(before.requestId);
      if (run === undefined || !activeRun(before)) continue;
      const pausedByPlan =
        paused.has(run.requestId) ||
        (planOn && run.pausedByPlan === true && run.units.some((unit) => isStartable(run, unit)));
      if (!sameRun(run, before) || pausedByPlan !== (run.pausedByPlan === true)) {
        yield* settleOther(run, pausedByPlan, cut === null && run.units !== before.units);
      }
    }
    const run = runs.get(initial.requestId) ?? initial;
    return {
      run,
      pausedByPlan: paused.has(run.requestId),
      cut,
      // Nothing of its own runs, and another run of the job will free the slot it waits for.
      queued:
        !run.units.some((unit) => unit.status === "running") &&
        run.units.some((unit) => isStartable(run, unit)) &&
        atCapacity(),
      pausedForTests,
    };
  });

  /** A wake that only helps the job along, so the call it is part of goes on without it. */
  const tryWakeLead = (run: FanOutRun, decision: string, summary: string) =>
    wakeLead(run, decision, summary).pipe(
      Effect.catch((error) =>
        Effect.logWarning("waking a fan-out's lead failed", {
          threadId: run.parentThreadId,
          error,
        }).pipe(Effect.as(run.wakeMessageId)),
      ),
    );

  /** Saves what a launch changed on another run of the job, which this call does not answer for. */
  const settleOther = Effect.fn("FanOutService.settleOther")(function* (
    launched: FanOutRun,
    pausedByPlan: boolean,
    tried: boolean,
  ) {
    const run = withStatus({ ...launched, pausedByPlan });
    // Its units could not start, and with none running no completion would tell the lead.
    const stuck = tried && !pausedByPlan && !run.units.some((unit) => unit.status === "running");
    const wakeMessageId = stuck
      ? yield* tryWakeLead(
          run,
          `Units of fan-out '${run.requestId}' could not start.`,
          "Fan-out units could not start",
        )
      : run.wakeMessageId;
    yield* watchUnstarted(yield* saveChanged(launched, { ...run, wakeMessageId }));
  });

  /** A slot came free with no completion to wake the lead, so another run's units would sit. */
  const wakeQueued = Effect.fn("FanOutService.wakeQueued")(function* (freedBy: FanOutRun) {
    const next = (yield* otherRuns(freedBy)).find(
      (run) => run.pausedByPlan !== true && run.units.some((unit) => isStartable(run, unit)),
    );
    if (next === undefined) return;
    const wakeMessageId = yield* tryWakeLead(
      next,
      `There is room again for the waiting units of fan-out '${next.requestId}'.`,
      "Waiting fan-out units can start",
    );
    yield* saveChanged(next, { ...next, wakeMessageId });
  });

  /**
   * A child parked on a full account fails nowhere and completes nothing, and one stopped for its
   * replacement no longer reports, so neither would wake the lead. This looks until every launch
   * of the run has begun, and wakes the lead for one that cannot or that has made room.
   */
  const launchWatches = yield* FiberMap.make<string>();
  const watchLaunches = (threadId: ThreadId, requestId: string) => {
    let warned = false;
    const look = Effect.gen(function* () {
      const run = yield* find(threadId, requestId);
      if (run === undefined || (run.status !== "running" && run.status !== "held")) return true;
      const source = yield* modelSource(threadId);
      let begun = true;
      for (const unit of run.units) {
        if (unit.status !== "running") continue;
        if (unit.childStop === "done") {
          begun = false;
          if (!(yield* childEnded(unit))) continue;
          const wakeMessageId = yield* wakeLead(
            run,
            `The agent on fan-out unit '${unit.id}' has stopped, so its next model can start.`,
            "Fan-out unit is ready for its next model",
          );
          yield* saveChanged(run, { ...run, wakeMessageId });
          return true;
        }
        // Another wake would only have the lead fail to stop it again.
        if (unit.childStop === "failed" || !(yield* childUnstarted(unit))) continue;
        begun = false;
        if (!isOutOfUsage(run, unit.selection, source)) continue;
        const wakeMessageId = yield* wakeLead(
          run,
          `Fan-out unit '${unit.id}' cannot start, because its account is out of usage.`,
          "Fan-out unit is out of usage",
        );
        yield* saveChanged(run, { ...run, wakeMessageId });
        return true;
      }
      return begun;
    }).pipe(
      lockFor(threadId),
      Effect.catchCause((cause) => {
        // An archived lead fails every look until it is back.
        if (warned) return Effect.succeed(false);
        warned = true;
        return Effect.logWarning("watching a fan-out's launches failed", { threadId, cause }).pipe(
          Effect.as(false),
        );
      }),
    );
    return FiberMap.run(launchWatches, `${threadId}\u0000${requestId}`, { onlyIfMissing: true })(
      withoutParentSpan(
        Effect.sleep(LAUNCH_WATCH).pipe(
          Effect.andThen(look),
          Effect.repeat({ until: (done) => done }),
        ),
      ),
    ).pipe(Effect.asVoid);
  };
  // The watches live in memory, and an idle lead has no other wake after a restart.
  yield* forkParked(
    repository.listRunning.pipe(
      Effect.flatMap((runs) =>
        Effect.forEach(runs, (run) => watchLaunches(run.parentThreadId, run.requestId), {
          discard: true,
        }),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("resuming fan-out launch watches failed", { cause }),
      ),
    ),
  );

  const watchUnstarted = (run: FanOutRun) =>
    run.units.some(
      (unit) =>
        unit.status === "running" &&
        (unit.childStop === "done" || (!unit.started && unit.childStop === "none")),
    )
      ? watchLaunches(run.parentThreadId, run.requestId)
      : Effect.void;

  /** Brings a run up to date, starts what is due and answers the lead. */
  const advance = Effect.fn("FanOutService.advance")(function* (
    scope: McpThreadInvocationScope,
    stored: FanOutRun,
    options: Pick<OrchestratorMcpFanOutInput, "refused" | "reviews"> & {
      readonly preface?: string;
      /** The lead still has to read the decisions with a call of its own. */
      readonly keepDecisions?: boolean;
    } = {},
  ) {
    const source = yield* modelSource(stored.parentThreadId);
    // Saved before the lead's marks are checked, so a wrong one loses nothing that was read.
    let run = yield* saveChanged(stored, yield* refresh(scope, stored, source));
    run = yield* saveChanged(run, yield* withLeadMarks(run, options));
    let queued = false;
    let pausedForTests = false;
    if (run.status !== "stopped") {
      run = yield* passOnExhausted(scope, run, source);
      const planned = () => withPlannedChecks(run);
      let launched = yield* launch(scope, planned(), source);
      run = launched.run;
      // A launch can leave the last work unit without a model, which settles the work.
      if (launched.cut === null && planned() !== run) {
        launched = yield* launch(scope, planned(), source);
        run = launched.run;
      }
      run = yield* saveChanged(run, withStatus({ ...run, pausedByPlan: launched.pausedByPlan }));
      queued = launched.queued;
      pausedForTests = launched.pausedForTests;
      yield* watchUnstarted(run);
      // A stopped lead reads no answer, so its wake and the decision behind that must stay.
      if (launched.cut !== null) return yield* launched.cut;
    }
    const pause = pausedForTests
      ? "Shared edits are paused. Read work_job status. Once shared workers are done, take the requested checkpoint or finish the claimed checks. Then resume this fan-out. "
      : queued
        ? JOB_IS_FULL
        : "";
    const result = runResult(run, `${options.preface ?? ""}${pause}`, queued || pausedForTests);
    // Last, so a call that fails on the way still leaves the lead its wake.
    const answered = yield* dropQueuedWake(run);
    yield* saveChanged(run, {
      ...answered,
      units: run.units.map((unit) => (unit.report === null ? unit : { ...unit, reported: true })),
      decisions: options.keepDecisions === true ? run.decisions : [],
    });
    return result;
  });

  /** Applies what the lead found: units that declined, and what each check was worth. */
  const withLeadMarks = Effect.fn("FanOutService.withLeadMarks")(function* (
    initial: FanOutRun,
    marks: Pick<OrchestratorMcpFanOutInput, "refused" | "reviews">,
  ) {
    let run = initial;
    for (const id of new Set(marks.refused ?? [])) {
      const unit = run.units.find((candidate) => candidate.id === id);
      if (unit?.status === "refused") continue;
      if (unit === undefined || (unit.status !== "completed" && unit.status !== "failed")) {
        return yield* failure(
          "invalid_request",
          `\`refused\` takes units that finished; '${id}' ${unit === undefined ? "is not in this fan-out" : `is ${unit.status}`}.`,
        );
      }
      run = withUnit(run, { ...unit, status: "refused", error: "It declined the work." });
    }
    for (const { unitId, confirmed, fixed } of marks.reviews ?? []) {
      const unit = run.units.find((candidate) => candidate.id === unitId);
      if (unit === undefined || unit.kind === "work" || unit.status !== "completed") {
        return yield* failure(
          "invalid_request",
          `\`reviews\` takes checks and final reviews that finished; '${unitId}' is not one.`,
        );
      }
      run = withUnit(run, { ...unit, outcome: { confirmed, fixed } });
    }
    return run;
  });

  /** The lineup and message a start belongs to. The user's own record always wins. */
  const requested = Effect.fn("FanOutService.requested")(function* (
    threadId: ThreadId,
    requestId: string,
  ) {
    const active = yield* threads
      .getThreadRecords(threadId, ["runs"], { runStatuses: ThreadManagement.ACTIVE_RUN_STATUSES })
      .pipe(Effect.mapError(threadFailure));
    const parentRun = ThreadManagement.latestActiveRun(active);
    if (parentRun === undefined) {
      return yield* failure("parent_not_active", "A fan-out needs an active parent turn.");
    }
    const { messages } = yield* threads
      .getThreadRecords(threadId, ["messages"], {
        messageRunIds: [parentRun.id],
        messageRoles: ["user"],
      })
      .pipe(Effect.mapError(threadFailure));
    const requestsIn = (candidates: typeof messages) =>
      candidates.flatMap((message) =>
        FanOutModels.fanOutRequestsIn(message).map((record) => ({
          requestId: record.contextId as string,
          messageId: message.id,
          lineup: record.lineup,
          depth: message.context?.depth?.policy,
          chip: true,
        })),
      );
    const recentMessages = threads
      .getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user"],
        recentMessageLimit: RECENT_MESSAGES,
      })
      .pipe(Effect.mapError(threadFailure));
    // Sent by implementing a plan, which already approved the split and the models.
    const withApproval = Effect.fnUntraced(function* (
      request: ReturnType<typeof requestsIn>[number],
    ) {
      const { runs } = yield* threads
        .getThreadRecords(threadId, ["runs"], { runForMessageId: request.messageId })
        .pipe(Effect.mapError(threadFailure));
      const sent = runs.find((candidate) => candidate.userMessageId === request.messageId);
      return { ...request, approved: sent?.sourcePlanRef !== undefined };
    });
    const here = requestsIn(messages);
    const match = here.find((request) => request.requestId === requestId);
    if (match !== undefined) return yield* withApproval(match);
    if (here.length === 0 && requestId.startsWith("fanout_")) {
      const earlier = requestsIn((yield* recentMessages).messages).find(
        (request) => request.requestId === requestId,
      );
      if (earlier !== undefined) return yield* withApproval(earlier);
    }
    if (here.length > 0 || requestId.startsWith("fanout_")) {
      return yield* failure(
        "invalid_request",
        "Use the requestId of the fan-out the user asked for in this turn.",
      );
    }
    // A fork's agent remembers its source's request ids, and would launch that work again here.
    const { thread } = yield* threads
      .getThreadRecords(threadId, [])
      .pipe(Effect.mapError(threadFailure));
    if (
      thread.forkedFrom?.type === "run" &&
      (yield* find(thread.forkedFrom.threadId, requestId)) !== undefined
    ) {
      return yield* failure(
        "invalid_request",
        `requestId '${requestId}' belongs to the thread this one was forked from, where its units ran. If the user wants that work run here too, start with ${NEW_REQUEST_ID}.`,
      );
    }
    const lineup = yield* fanOutModels.lineup.pipe(
      Effect.mapError((error) => failure("orchestration_error", error.message)),
    );
    // The card hangs under a message's row, and nobody could press Start without one.
    const origin = yield* workJobOrigin(threads.getThreadRecords, threadId, parentRun).pipe(
      Effect.mapError(threadFailure),
    );
    const message =
      newestWithRow(messages) ??
      (origin && !hasNoRow(origin) ? origin : newestWithRow((yield* recentMessages).messages));
    return {
      messageId: message?.id ?? null,
      originId: origin?.id,
      depth: origin?.context?.depth?.policy ?? message?.context?.depth?.policy,
      lineup,
      chip: false,
      approved: false,
    };
  });

  const modelNames = (models: ReadonlyArray<ModelSelection>) =>
    models.map(({ model }) => `'${model}'`).join(", ");

  /** The lanes the lead asked for, on the units as they will be. */
  const addedLanes = Effect.fn("FanOutService.addedLanes")(function* (
    run: FanOutRun,
    asked: ReadonlyArray<OrchestratorMcpFanOutLane>,
    awaitsOk: boolean,
    source: FanOutSource,
  ) {
    const units = [...run.units];
    const next = { ...run, units };
    for (const { unitId, model } of asked) {
      const target = workUnits(next).find((unit) => unit.id === unitId);
      if (target === undefined || target.status === "cancelled") {
        return yield* failure(
          "invalid_request",
          `A lane gives another model's take on a work unit; '${unitId}' is not one in this fan-out. Nothing was added.`,
        );
      }
      const free = next.lineup.workers.filter(
        (selection) => !modelsBeside(next, { id: "", laneOf: unitId }).includes(selection.model),
      );
      const selection =
        model === undefined
          ? nextFanOutModel(
              free.filter((candidate) => !isOutOfUsage(next, candidate, source)),
              source,
            )
          : namedModel(free, model, source);
      if (selection === undefined || selection === null) {
        return yield* failure(
          "invalid_request",
          `${model === undefined ? "No other model in the lineup can" : `'${model}' cannot`} take a lane on '${unitId}'. Free in the lineup: ${modelNames(free) || "none"}. Nothing was added.`,
        );
      }
      units.push(
        newLane(units, target, {
          selection,
          awaitsOk: awaitsOk || target.awaitsOk,
          ...(model === undefined ? {} : { pinned: true, askedModel: model }),
        }),
      );
    }
    return units.slice(run.units.length);
  });

  /** The lead's new units on their models, then the lanes it asked for. */
  const addedUnits = Effect.fn("FanOutService.addedUnits")(function* (
    run: FanOutRun,
    input: Pick<OrchestratorMcpFanOutInput, "units" | "lanes">,
    awaitsOk: boolean,
  ) {
    const working = workingFanOutModels(run.lineup);
    const [worker] = working;
    if (worker === undefined) {
      return yield* failure(
        "invalid_request",
        "The user's lineup has no worker model. Ask them to pick one, then start again.",
      );
    }
    const units = input.units ?? [];
    const ids = new Set(run.units.map((unit) => unit.id));
    for (const { id } of units) {
      if (isReservedUnitId(id)) {
        return yield* failure(
          "invalid_request",
          `Unit id '${id}' is reserved for reviews and lanes. Pick another.`,
        );
      }
      if (ids.has(id)) return yield* usedTwice(id);
      ids.add(id);
    }
    const source = yield* modelSource(run.parentThreadId);
    const fresh: Array<FanOutUnit> = [];
    for (const unit of units) {
      const named = unit.model === undefined ? undefined : namedModel(working, unit.model, source);
      if (unit.model !== undefined && named === undefined) {
        return yield* failure(
          "invalid_request",
          `'${unit.model}' is not a worker in the user's lineup, whose workers are ${modelNames(working)}. Nothing was launched. If the user asked for that model, ask whether to go on without it; they can change the lineup and send a new fan-out. Otherwise leave \`model\` out.`,
        );
      }
      fresh.push(
        newUnit({
          id: unit.id,
          kind: "work",
          title: unit.title,
          selection: named ?? worker,
          task: unit.task,
          isolation: unit.isolation ?? "shared",
          risky: unit.risky ?? false,
          awaitsOk,
          ...(unit.model === undefined ? {} : { pinned: true, askedModel: unit.model }),
        }),
      );
    }
    const work = dealtUnits(run, fresh, source);
    const lanes = yield* addedLanes(
      { ...run, units: [...run.units, ...work] },
      input.lanes ?? [],
      awaitsOk,
      source,
    );
    return [...work, ...lanes];
  });

  const noUnits = () => failure("invalid_request", "Pass at least one unit in `units`.");
  /** A checkout of its own is only for building, which no provider's Plan mode would stop here. */
  const refuseBuilds = (units: OrchestratorMcpFanOutInput["units"]) =>
    units?.some((unit) => unit.isolation === "worktree") === true
      ? Effect.fail(
          failure(
            "invalid_request",
            "Units of a fan-out started while Plan is on only read, so they cannot have a worktree. Leave `isolation` out, or finish the plan first: the user starts the build.",
          ),
        )
      : Effect.void;
  const usedTwice = (id: string) =>
    failure("invalid_request", `Unit id '${id}' is used twice. Ids are unique.`);
  /** The lead wrote its call without knowing. A repeat is no wiser, so only 'resume' clears this. */
  const decidedFirst = (
    scope: McpThreadInvocationScope,
    run: FanOutRun,
    result: string,
    retry: string,
  ) =>
    advance(scope, run, {
      keepDecisions: true,
      preface: `The user decided something on this fan-out before this call, so ${result} Read it, call fan_out with mode 'resume', then ${retry}`,
    });

  const start = Effect.fn("FanOutService.start")(function* (
    scope: McpThreadInvocationScope,
    input: OrchestratorMcpFanOutInput,
  ) {
    const { threadId } = scope.thread;
    const request = yield* requested(threadId, input.requestId);
    const { lineup, messageId, chip, approved } = request;
    if (input.units === undefined || input.units.length === 0) return yield* noUnits();
    const research = yield* inPlan(threadId);
    if (research) yield* refuseBuilds(input.units);
    // Research for a plan is groundwork, not a part of the job it leads to.
    const origin = "originId" in request ? (request.originId ?? messageId) : messageId;
    const job = research ? undefined : yield* resolveJob(threadId, origin, input.requestId);
    if (job?.status === "complete" || job?.status === "stopped") {
      return yield* failure(
        "invalid_request",
        "This job has ended. New work needs a new user request.",
      );
    }
    const earlier = job === undefined ? [] : yield* jobRuns(threadId, job.id);
    if (job?.finishing === true || earlier.some((run) => run.finishing === true)) {
      return yield* failure("invalid_request", FINISHING);
    }
    const jobNow = yield* observedRuns(earlier);
    const hold =
      input.hold === "branch_per_unit"
        ? input.hold
        : outgrows(jobNow, input.units)
          ? ("growing" as const)
          : approved
            ? null
            : (input.hold ?? (lineup.reviewSplit ? ("review_requested" as const) : null));
    const isBase = hold === null && !hasLaunched(jobNow);
    const createdAt = yield* nowIso;
    const empty: FanOutRun = {
      parentThreadId: threadId,
      requestId: input.requestId,
      messageId,
      status: hold === null ? "running" : "held",
      hold,
      ...(research
        ? {
            research: true,
            depth:
              request.depth ??
              (yield* serverSettings.getSettings.pipe(
                Effect.mapError(() =>
                  failure("orchestration_error", "Unable to read server settings."),
                ),
              )).depthPolicy,
          }
        : {}),
      ...(job === undefined ? {} : { jobId: job.id, depth: job.policy }),
      ...(isBase ? { growthBase: countedWork(jobNow, input.units) } : {}),
      ...(earlier.some(hasFinalReview) ? { finalReviewed: true } : {}),
      lineup,
      launchedUnits: input.units.length,
      units: [],
      exhausted: [],
      branchesApproved: false,
      decisions: [],
      wakeMessageId: null,
      createdAt,
      updatedAt: createdAt,
    };
    const run = yield* save({ ...empty, units: yield* addedUnits(empty, input, hold !== null) });
    return yield* advance(scope, run, chip ? {} : { preface: levelPreface(run) });
  });

  /** A held run with the lead's new list in place of the units still waiting for an OK. */
  const resplit = Effect.fn("FanOutService.resplit")(function* (
    run: FanOutRun,
    asked: ReadonlyArray<OrchestratorMcpFanOutUnit>,
    lanes: ReadonlyArray<OrchestratorMcpFanOutLane>,
  ) {
    const twice = asked.find(({ id }, index) => asked.findIndex((unit) => unit.id === id) < index);
    if (twice !== undefined) return yield* usedTwice(twice.id);
    const launched = run.units.filter((unit) => !isHeldBack(unit));
    const rest = asked.filter((unit) => !launched.some((other) => other.id === unit.id));
    // A unit that did not change keeps the model the user picked for it, and the lanes.
    const same = workUnits(run).filter(
      (unit) => !launched.includes(unit) && rest.some((other) => sameSpec(unit, other)),
    );
    const stays = new Set([...launched, ...same].map((unit) => unit.id));
    const base = {
      ...run,
      units: [
        ...launched,
        ...same,
        ...run.units.filter(
          (unit) =>
            unit.laneOf !== undefined &&
            !launched.includes(unit) &&
            !isLeftOut(unit, lanes) &&
            stays.has(unit.laneOf),
        ),
      ],
    };
    const added = yield* addedUnits(
      base,
      {
        units: rest.filter((unit) => !same.some((other) => other.id === unit.id)),
        lanes: lanes.filter((lane) => !hasLanes(base.units, [lane])),
      },
      true,
    );
    const inOrder = rest.flatMap(
      ({ id }) => [...same, ...added].find((unit) => unit.id === id) ?? [],
    );
    return [
      ...launched,
      ...inOrder,
      ...[...base.units.slice(launched.length), ...added].filter(isLane),
    ];
  });

  /**
   * A start for a run that exists is a replay, except while it is held: a new list then is the
   * user's "split it differently", and takes the place of the held units on the same card.
   */
  const startAgain = Effect.fn("FanOutService.startAgain")(function* (
    scope: McpThreadInvocationScope,
    run: FanOutRun,
    input: OrchestratorMcpFanOutInput,
  ) {
    const asked = input.units ?? [];
    const lanes = input.lanes ?? [];
    const before = workUnits(run);
    if (
      run.status === "stopped" ||
      asked.length === 0 ||
      (sameSplit(before, asked) &&
        hasLanes(run.units, lanes) &&
        !(run.status === "held" && run.units.some((unit) => isLeftOut(unit, lanes))))
    ) {
      return yield* advance(scope, run);
    }
    if (run.status !== "held") {
      return yield* advance(scope, run, {
        preface:
          run.finishing === true
            ? `${FINISHING} `
            : `This fan-out had already started, so your new list was not used; its units are ${before.map((unit) => `'${unit.id}'`).join(", ")}. If the user still wants the other split, ${run.units.some(isUnsettled) ? "ask them to press Stop all first, then start it" : "start it"} in a later turn with ${NEW_REQUEST_ID}. `,
      });
    }
    if (run.decisions.length > 0) {
      return yield* decidedFirst(
        scope,
        run,
        "your new list was not used.",
        "send the list again with only what still fits. ",
      );
    }
    const launched = before.filter((unit) => !isHeldBack(unit));
    const changed = asked.filter((unit) => {
      const other = launched.find((candidate) => candidate.id === unit.id);
      return other !== undefined && !sameSpec(other, unit);
    });
    if (run.research === true) yield* refuseBuilds(asked);
    const units = yield* resplit(run, asked, lanes);
    return yield* advance(
      scope,
      yield* save(
        withStatus({
          ...run,
          units,
          hold: input.hold ?? run.hold,
          ...(launched.length === 0
            ? { launchedUnits: units.filter((unit) => !isLane(unit)).length }
            : {}),
        }),
      ),
      changed.length === 0
        ? {}
        : {
            preface: `${changed.map((unit) => `'${unit.id}'`).join(", ")} had already been approved, so the brief each got first still applies. `,
          },
    );
  });

  const add = Effect.fn("FanOutService.add")(function* (
    scope: McpThreadInvocationScope,
    run: FanOutRun,
    input: OrchestratorMcpFanOutInput,
  ) {
    if (run.status === "stopped") {
      return yield* failure("invalid_request", "The user stopped this fan-out. Do not add to it.");
    }
    const { units = [], lanes = [] } = input;
    if (units.length + lanes.length === 0) return yield* noUnits();
    // A repeated call after a lost answer finds its units already there. A removed lane does not
    // count, so the user can still ask for that take later.
    const repeated =
      units.every((unit) =>
        run.units.some((other) => other.id === unit.id && other.task === unit.task),
      ) &&
      hasLanes(
        run.units.filter((unit) => unit.status !== "cancelled"),
        lanes,
      );
    if (repeated) {
      return yield* advance(
        scope,
        run,
        lanes.some(({ model }) => model === undefined)
          ? {
              preface:
                "Those units already have a lane, so none was added. For one more take on a unit, name a model for it. ",
            }
          : {},
      );
    }
    if (run.finishing === true) return yield* failure("invalid_request", FINISHING);
    // It can name units the user just discarded.
    if (run.decisions.length > 0) {
      return yield* decidedFirst(
        scope,
        run,
        "your units were not added.",
        "add only what still fits. ",
      );
    }
    if (run.research === true) yield* refuseBuilds(units);
    // Holds only what this call adds. A lane alone waits just when its unit does.
    const hold =
      input.hold ??
      (units.length === 0
        ? null
        : (run.hold ??
          // As they stand now, since a unit that declined meanwhile does not count.
          (outgrows(yield* observedRuns([...(yield* otherRuns(run)), run]), units)
            ? ("growing" as const)
            : null)));
    const added = yield* addedUnits(run, { units, lanes }, hold !== null);
    return yield* advance(
      scope,
      yield* save(
        withStatus({
          ...run,
          units: [...run.units, ...added],
          hold: hold ?? run.hold,
        }),
      ),
    );
  });

  const final = Effect.fn("FanOutService.final")(function* (
    scope: McpThreadInvocationScope,
    initial: FanOutRun,
    brief: string | undefined,
  ) {
    if (!initial.lineup.finalReview.enabled || initial.status !== "settled") {
      // The answer's `next` says why no review starts: it is off, held, stopped or still working.
      return yield* advance(scope, initial);
    }
    if (brief === undefined) {
      return yield* failure("invalid_request", "mode 'final' needs a `brief`.");
    }
    const others = yield* otherRuns(initial);
    // The brief is no part of this: a reworded one does not buy the same job a second review.
    if ([initial, ...others].some(hasFinalReview)) return yield* advance(scope, initial);
    const going = others.filter(activeRun);
    if (going.length > 0) {
      return yield* advance(scope, initial, {
        preface: `No final review started: it covers the whole job once, and ${going.map((run) => `'${run.requestId}'`).join(", ")} ${going.length === 1 ? "is" : "are"} not done. Call 'final' again after that. `,
      });
    }
    if (![initial, ...others].some(awaitsFinalReview)) return yield* advance(scope, initial);
    const reviewed = yield* save({
      ...withFinalReview(initial, others, brief),
      status: "running",
    });
    for (const other of others) yield* saveChanged(other, withFinalPlanned(other));
    return yield* advance(scope, reviewed);
  });

  const run: FanOutService["Service"]["run"] = Effect.fn("FanOutService.run")(
    function* (callerScope, input) {
      const scope = yield* requireThreadScope(callerScope, "fan_out");
      const { threadId } = scope.thread;
      if (scope.thread.subagent === true) {
        return yield* failure(
          "capability_denied",
          "A delegated child cannot start a fan-out. Do the task yourself.",
        );
      }
      return yield* lockFor(threadId)(
        Effect.gen(function* () {
          const existing = yield* find(threadId, input.requestId);
          if (existing === undefined) {
            if (input.mode === "start") return yield* start(scope, input);
            return yield* failure(
              "invalid_request",
              `No fan-out with requestId '${input.requestId}' exists on this thread. Use the requestId its start was given.`,
            );
          }
          if (existing.jobId && input.mode !== "resume") {
            const job = yield* jobControl.lookup(threadId, existing.jobId);
            if (job.status === "complete" || job.status === "stopped") {
              return yield* failure(
                "invalid_request",
                "This job has ended. Start a new job for new work.",
              );
            }
          }
          switch (input.mode) {
            case "start":
              return yield* startAgain(scope, existing, input);
            case "resume":
              return yield* advance(scope, existing, input);
            case "add":
              return yield* add(scope, existing, input);
            case "final":
              return yield* final(scope, existing, input.brief);
          }
        }).pipe(Effect.ensuring(markThread(threadId))),
      );
    },
  );

  /**
   * How a running unit stands now, for the card. It leaves the task's delivery alone: reading it
   * as the lead would acknowledge the result, and the lead would never be woken for it.
   */
  const observed = Effect.fn("FanOutService.observed")(function* (run: FanOutRun) {
    const running = run.units.filter((unit) => unit.status === "running");
    const taskIds = running.flatMap((unit) => (unit.taskId === null ? [] : [unit.taskId]));
    if (taskIds.length === 0) return run;
    const { subagents } = yield* threads
      .getThreadRecords(run.parentThreadId, ["subagents"], { subagentIds: taskIds })
      .pipe(Effect.mapError(threadFailure));
    let next = run;
    for (const unit of running) {
      const task = subagents.find((candidate) => candidate.id === unit.taskId);
      const status = task === undefined ? null : terminalStatus(task.status);
      if (task !== undefined && status !== null) {
        next = withUnit(
          next,
          yield* endedUnit(unit, status, task.result, stoppedForNext(run, unit)),
        );
        continue;
      }
      if (unit.childThreadId === null) continue;
      const { runtimeRequests } = yield* threads
        .getThreadRecords(unit.childThreadId, ["runtimeRequests"], {
          runtimeRequestStatuses: ["pending"],
        })
        .pipe(Effect.mapError(threadFailure));
      const live = runtimeRequests.filter((request) => request.responseCapability.type === "live");
      const waitingOn =
        live.length === 0
          ? null
          : live.some((request) => request.kind !== "user_input")
            ? "approval"
            : "question";
      next = withUnit(next, { ...unit, waitingOn });
    }
    return next;
  });

  const observedRuns = (runs: ReadonlyArray<FanOutRun>) =>
    Effect.forEach(runs, (run) => observed(run).pipe(Effect.orElseSucceed(() => run)));

  const threadState = Effect.fn("FanOutService.threadState")(function* (threadId: ThreadId) {
    const runs = yield* repository.list(threadId).pipe(Effect.mapError(storageFailure));
    const current = yield* Effect.forEach(runs, (run) =>
      observed(run).pipe(
        Effect.catch((error) =>
          Effect.logWarning("reading a fan-out's running units failed", {
            threadId,
            error,
          }).pipe(Effect.as(run)),
        ),
      ),
    );
    for (const [child, parent] of watchedChildren) {
      if (parent === threadId) watchedChildren.delete(child);
    }
    for (const unit of current.flatMap((run) => run.units)) {
      if (unit.status === "running" && unit.childThreadId !== null) {
        watchedChildren.set(unit.childThreadId, threadId);
      }
    }
    const job = yield* jobControl.current(threadId);
    return { ...threadView(current), ...(job ? { job } : {}) };
  });

  const subscribe: FanOutService["Service"]["subscribe"] = (threadId) =>
    Stream.unwrap(
      // Subscribed before the first read, so a change during it is not missed.
      Effect.map(PubSub.subscribe(changes), (subscription) =>
        Stream.concat(
          Stream.succeed(threadId),
          Stream.fromSubscription(subscription).pipe(Stream.filter((id) => id === threadId)),
        ).pipe(
          // Many saves in a row need only the latest state.
          Stream.buffer({ capacity: 1, strategy: "sliding" }),
          Stream.mapEffect(threadState),
          Stream.changesWith((left, right) => JSON.stringify(left) === JSON.stringify(right)),
          Stream.mapError(updateFailure),
        ),
      ),
    );

  const onEvent = (event: OrchestrationV2DomainEvent) => {
    const threadId =
      event.type === "subagent.updated"
        ? event.payload.origin === "app_owned" && terminalStatus(event.payload.status) !== null
          ? watchedChildren.get(event.payload.childThreadId ?? event.threadId)
          : undefined
        : event.type === "runtime-request.updated"
          ? watchedChildren.get(event.threadId)
          : undefined;
    return threadId === undefined ? Effect.void : PubSub.publish(changes, threadId);
  };
  yield* forkParked(
    Stream.runForEach(threads.streamDomainEvents, onEvent).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("fan-out child event stream failed", { cause }),
      ),
    ),
  );

  const stop = Effect.fn("FanOutService.stop")(function* (initial: FanOutRun) {
    const scope = yield* userScope(initial.parentThreadId);
    // Work that finished before the stop keeps its result.
    const current = yield* dropQueuedWake(initial);
    const seen = yield* observed(current).pipe(Effect.orElseSucceed(() => current));
    let run = yield* save({
      ...seen,
      status: "stopped",
      stoppedAt: seen.stoppedAt ?? (yield* nowIso),
      hold: null,
      pausedByPlan: false,
      decisions: [],
    });
    const left: Array<string> = [];
    for (const unit of run.units) {
      // A child out of usage can resume on its own at the reset, so Stop reaches it too.
      if (!isUnsettled(unit) && !isUnstopped(unit)) continue;
      const stopped = yield* stopChild(scope, run, unit, "user").pipe(Effect.result);
      if (stopped._tag === "Failure") {
        left.push(unit.title);
        // Left running, so the card keeps Stop for another try.
        run = withUnit(run, {
          ...unit,
          status: "running",
          childStop: "failed",
          error: "It could not be stopped.",
        });
        continue;
      }
      run = withUnit(run, {
        ...unit,
        childStop: "done",
        waitingOn: null,
        ...(isUnsettled(unit) ? { status: "cancelled", error: "Stopped." } : {}),
      });
    }
    run = yield* save(run);
    if (initial.units.some((unit) => unit.status === "running")) yield* wakeQueued(run);
    if (left.length > 0) {
      return yield* refuse(
        "failed",
        `Could not stop ${left.join(", ")}. Stop again, or open its thread.`,
      );
    }
    return run;
  });

  const setModel = Effect.fn("FanOutService.setModel")(function* (
    run: FanOutRun,
    unit: FanOutUnit,
    selection: Extract<FanOutAction, { type: "set-model" }>["selection"],
  ) {
    if (unit.status !== "waiting" || run.status === "stopped") {
      return yield* refuse("not_allowed", "Only a waiting unit can change its model.");
    }
    const source = yield* modelSource(run.parentThreadId);
    const known = withoutUnverifiable(run, source);
    if (isOutOfUsage(known, selection, source) || nextFanOutModel([selection], source) === null) {
      return yield* refuse("no_model", "That model is unavailable or out of usage right now.");
    }
    if (unit.kind === "work" && modelsBeside(run, unit).includes(selection.model)) {
      return yield* refuse("not_allowed", "That model already has its own take on this unit.");
    }
    const sameModel = sharesWorkModel(run, unit, selection);
    return yield* save(withUnit(known, { ...unit, selection, sameModel, pinned: true }));
  });

  /** Only the lead's live run can launch, so a lane on a running fan-out wakes it. */
  const addLane = Effect.fn("FanOutService.addLane")(function* (
    run: FanOutRun,
    unitId: string,
    selection: ModelSelection,
  ) {
    const target = workUnits(run).find((unit) => unit.id === unitId);
    if (target === undefined)
      return yield* refuse("not_found", "That unit is not in this fan-out.");
    if (run.finishing === true) {
      return yield* refuse("not_allowed", "This job is finishing, so nothing can be added to it.");
    }
    if (run.status === "stopped" || !isUnsettled(target)) {
      return yield* refuse("not_allowed", "Only a waiting or running unit can get another take.");
    }
    if (modelsBeside(run, { id: "", laneOf: unitId }).includes(selection.model)) {
      return yield* refuse("not_allowed", "That model is already on this unit.");
    }
    const source = yield* modelSource(run.parentThreadId);
    const known = withoutUnverifiable(run, source);
    if (isOutOfUsage(known, selection, source) || nextFanOutModel([selection], source) === null) {
      return yield* refuse("no_model", "That model is unavailable or out of usage right now.");
    }
    const lane = newLane(run.units, target, {
      selection,
      pinned: true,
      awaitsOk: target.awaitsOk,
    });
    const next = { ...known, units: [...known.units, lane] };
    // It waits with its unit for the user's Start, and that wakes the lead.
    if (lane.awaitsOk) return yield* save(next);
    const decision = laneAdded(lane);
    const wakeMessageId = yield* wakeLead(run, decision, `${target.title}: another take added`);
    return yield* save({ ...next, decisions: [...run.decisions, decision], wakeMessageId });
  });

  const removeLane = Effect.fn("FanOutService.removeLane")(function* (
    run: FanOutRun,
    unitId: string,
  ) {
    // The card can show it running after it finished, and a finished take is kept.
    const lane = (yield* observed(run)).units.find((unit) => unit.id === unitId);
    if (lane === undefined) return yield* refuse("not_found", "That unit is not in this fan-out.");
    if (!isLane(lane) || run.status === "stopped" || !isUnsettled(lane)) {
      return yield* refuse("not_allowed", "Only another take that has not finished can go.");
    }
    const waiting = neverLaunched(lane);
    if (!waiting) yield* stopChild(yield* userScope(run.parentThreadId), run, lane, "user");
    const next = withStatus(
      waiting
        ? { ...run, units: run.units.filter((unit) => unit.id !== lane.id) }
        : withUnit(run, {
            ...lane,
            status: "cancelled",
            childStop: "done",
            waitingOn: null,
            error: "Stopped.",
          }),
    );
    const decision = `The user removed '${lane.id}', another model's take on a fan-out unit. Do not add it again unless they ask.`;
    const over = run.status !== "settled" && next.status === "settled";
    const saved = yield* save({
      ...next,
      // The lead may not have read that it was added.
      decisions: [...run.decisions.filter((earlier) => earlier !== laneAdded(lane)), decision],
      // With nothing left to finish, no completion would wake the lead for its report.
      wakeMessageId: over
        ? yield* wakeLead(run, decision, "Another take was removed")
        : run.wakeMessageId,
    });
    // The resume that wake asks for moves the whole job on.
    if (!waiting && !over) yield* wakeQueued(saved);
    return saved;
  });

  const setSplit = Effect.fn("FanOutService.setSplit")(function* (
    run: FanOutRun,
    mostly: ModelSelection | null,
    weights?: readonly number[],
  ) {
    const working = workingFanOutModels(run.lineup);
    if (weights && (mostly !== null || weights.length !== working.length))
      return yield* refuse("not_allowed", "Use one weight per worker instead of a preset.");
    if (run.status === "stopped" || working.length < 2) {
      return yield* refuse("not_allowed", "This fan-out has no split to change.");
    }
    if (mostly !== null && !working.some((selection) => sameFanOutModel(selection, mostly))) {
      return yield* refuse("not_allowed", "Units can only go to a worker in this lineup.");
    }
    return yield* save(withSplit(run, mostly, yield* modelSource(run.parentThreadId), weights));
  });

  /** Drops the units a hold is about, and lets what ran before it go on. */
  const discard = Effect.fn("FanOutService.discard")(function* (run: FanOutRun) {
    if (run.status !== "held") {
      return yield* refuse("not_allowed", "This fan-out is not waiting for your OK.");
    }
    const dropped = run.units.filter(isHeldBack);
    // Nothing ran or was approved, so there is nothing to go on with and nobody to tell.
    if (dropped.length === run.units.length) {
      return yield* save({
        ...(yield* dropQueuedWake(run)),
        status: "stopped",
        hold: null,
        units: dropped.map((unit) => ({
          ...unit,
          status: "cancelled",
          awaitsOk: false,
          error: "Discarded.",
        })),
      });
    }
    const units = run.units.filter((unit) => !dropped.includes(unit));
    const names = dropped.map((unit) => `'${unit.id}'`).join(", ");
    const decision =
      dropped.length === 0
        ? "The user discarded the hold on this fan-out; no unit was waiting on it."
        : `The user discarded the new fan-out units ${names}. They will not run. Do not add them again, or do that work yourself, unless the user asks.`;
    const wakeMessageId = yield* wakeLead(run, decision, "New fan-out units discarded");
    return yield* save(
      withStatus({
        ...run,
        decisions: [...run.decisions, decision],
        units: units.map((unit) => ({ ...unit, awaitsOk: false })),
        wakeMessageId,
      }),
    );
  });

  /**
   * Wraps the whole job up: every run keeps the units the user accepted, started or queued, and
   * takes no more. What still waited for an OK is dropped, and the lead reports it as left undone.
   */
  const finish = Effect.fn("FanOutService.finish")(function* (run: FanOutRun) {
    if (run.status === "stopped") {
      return yield* refuse("not_allowed", "This fan-out is stopped.");
    }
    if (run.finishing === true) return run;
    const runs = [run, ...(yield* otherRuns(run)).filter((other) => other.status !== "stopped")];
    const dropped = runs
      .flatMap(({ units }) => units.filter(isHeldBack))
      .map((unit) => `'${unit.id}' (${unit.title})`);
    const decision = `${FINISHING}${dropped.length === 0 ? "" : ` These never started and will not: ${dropped.join(", ")}.`}`;
    const wakeMessageId = yield* wakeLead(run, decision, "Finishing the accepted work");
    for (const other of runs.slice(1)) {
      yield* save({
        ...withFinish(other),
        // A settled run has no call left that would need to hear it.
        ...(activeRun(other) ? { decisions: [...other.decisions, decision] } : {}),
      });
    }
    return yield* save({
      ...withFinish(run),
      decisions: [...run.decisions, decision],
      wakeMessageId,
    });
  });

  const nextModel = Effect.fn("FanOutService.nextModel")(function* (
    stored: FanOutRun,
    unitId: string,
  ) {
    if (stored.status === "stopped") {
      return yield* refuse("not_allowed", "This fan-out is stopped.");
    }
    const source = yield* modelSource(stored.parentThreadId);
    const initial = withoutUnverifiable(stored, source);
    // The card can show an ending the lead has not read yet.
    const seen = yield* observed(initial);
    const unit = seen.units.find((candidate) => candidate.id === unitId);
    if (unit === undefined) return yield* refuse("not_found", "That unit is not in this fan-out.");
    const reason =
      unit.status === "cancelled" && unit.kind === "final"
        ? "out_of_usage"
        : HANDOFF_REASONS[unit.status];
    if (reason === undefined) {
      return yield* refuse(
        "not_allowed",
        "Only an unfinished review or a refused, failed or out-of-usage unit can go to the next model.",
      );
    }
    const tried: FanOutUnit = {
      ...unit,
      pinned: false,
      handoffs: [...unit.handoffs, { from: unit.selection, reason }],
    };
    const untried = pickUnitModel(initial, tried, source);
    // With every model tried, one that only ran out of usage can take it once that is back.
    const next =
      untried ??
      pickUnitModel(
        initial,
        {
          ...tried,
          handoffs: tried.handoffs.filter((handoff) => handoff.reason !== "out_of_usage"),
        },
        source,
      );
    if (next === null) {
      return yield* refuse("no_model", "No other model in the lineup is available for this unit.");
    }
    const scope = yield* userScope(initial.parentThreadId);
    yield* stopChild(scope, initial, unit, "user");
    const stopped = yield* afterStop(scope, unit, source.projectId);
    if (stopped.status === "running") {
      return yield* refuse("failed", "Its agent is still stopping. Try again in a moment.");
    }
    const finished = stopped.status === "completed";
    const decision = finished
      ? `Fan-out unit '${unit.id}' finished after all, as the user sent it to another model.`
      : `The user sent fan-out unit '${unit.id}' to another model.`;
    // A held unit launches on the user's Start, and that wakes the lead.
    const wakeMessageId = isHeldBack(unit)
      ? initial.wakeMessageId
      : yield* wakeLead(
          initial,
          decision,
          `${unit.title}: ${finished ? "finished" : "sent to the next model"}`,
        );
    const handed = withUnit(
      initial,
      finished ? stopped : { ...handedOn(stopped, next, reason), pinned: untried === null },
    );
    return yield* save({
      ...withStatus(handed),
      decisions: [...initial.decisions, decision],
      wakeMessageId,
    });
  });

  /** As the composer's own switch does, so every device sees the thread leave Plan. */
  const turnPlanOff = (threadId: ThreadId) =>
    threads
      .dispatch({
        type: "thread.interaction-mode.set",
        commandId: CommandId.make(`server:fan-out-plan-off:${SecureRandom.uuidV4Unsafe()}`),
        threadId,
        interactionMode: "default",
      })
      .pipe(
        Effect.mapError(() =>
          failure("orchestration_error", "Plan could not be turned off, so nothing started."),
        ),
      );

  const update: FanOutService["Service"]["update"] = Effect.fn("FanOutService.update")(function* ({
    threadId,
    requestId,
    action,
  }) {
    return yield* Effect.gen(function* () {
      const run = yield* find(threadId, requestId);
      if (run === undefined) return yield* refuse("not_found", "This fan-out was not found.");
      switch (action.type) {
        case "start": {
          if (run.status !== "held" && run.pausedByPlan !== true) {
            return yield* refuse("not_allowed", "This fan-out is not waiting for your OK.");
          }
          const units = run.units.map((unit) => ({ ...unit, awaitsOk: false }));
          const others = yield* observedRuns(yield* otherRuns(run));
          const leavesPlan = run.research !== true && (yield* inPlan(threadId));
          // Before the wake, since an idle lead's turn starts right away in the thread's mode.
          if (leavesPlan) yield* turnPlanOff(threadId);
          const decision = `${STARTED}${leavesPlan ? PLAN_TURNED_OFF : ""}`;
          return yield* save(
            withStatus({
              ...run,
              wakeMessageId: yield* wakeLead(run, decision, "Fan-out started"),
              decisions: [...run.decisions, decision],
              pausedByPlan: false,
              units,
              branchesApproved: run.branchesApproved || run.hold === "branch_per_unit",
              ...(run.status === "held"
                ? {
                    launchedUnits: countedWork([{ ...run, units }]),
                    growthBase: countedWork([...others, { ...run, units }]),
                  }
                : {}),
            }),
          );
        }
        case "stop":
          return run.status === "stopped" &&
            !run.units.some((unit) => isUnsettled(unit) || isUnstopped(unit))
            ? run
            : yield* stop(run);
        case "finish":
          return yield* finish(run);
        case "discard":
          return yield* discard(run);
        case "set-model": {
          const unit = run.units.find((candidate) => candidate.id === action.unitId);
          return unit === undefined
            ? yield* refuse("not_found", "That unit is not in this fan-out.")
            : yield* setModel(run, unit, action.selection);
        }
        case "next-model":
          return yield* nextModel(run, action.unitId);
        case "add-lane":
          return yield* addLane(run, action.unitId, action.selection);
        case "remove-lane":
          return yield* removeLane(run, action.unitId);
        case "set-split":
          return yield* setSplit(run, action.mostly, action.weights);
      }
    }).pipe(
      // A dropped connection must not cut a decision in half: some children stopped, or the lead
      // woken for a start that was never saved.
      Effect.ensuring(markThread(threadId)),
      Effect.uninterruptible,
      lockFor(threadId),
      Effect.map(runView),
      Effect.catchTags({ OrchestratorMcpFailure: (error) => Effect.fail(updateFailure(error)) }),
    );
  });

  const workJob: FanOutService["Service"]["workJob"] = Effect.fn("FanOutService.workJob")(
    function* (caller, input) {
      const scope = yield* requireThreadScope(caller, "work_job");
      const { threadId, subagent } = scope.thread;
      if (subagent) return yield* failure("capability_denied", "Only the lead can manage a job.");
      return yield* lockFor(threadId)(
        Effect.gen(function* () {
          const job = yield* jobControl.manage(threadId, input, observedRuns);
          if (input.action === "pass" || input.action === "fail") {
            const waiting = (yield* jobRuns(threadId, job.id)).find((run) =>
              run.units.some((unit) => isStartable(run, unit)),
            );
            if (waiting) {
              const wakeMessageId = yield* tryWakeLead(
                waiting,
                "The checkpoint ended. Continue accepted work.",
                "Continue fan-out",
              );
              yield* saveChanged(waiting, { ...waiting, wakeMessageId });
            }
          }
          return job;
        }).pipe(Effect.ensuring(PubSub.publish(changes, threadId))),
      );
    },
  );
  const testNow: FanOutService["Service"]["testNow"] = ({ threadId, jobId }) =>
    jobControl
      .testNow(threadId, jobId)
      .pipe(
        Effect.ensuring(PubSub.publish(changes, threadId)),
        Effect.uninterruptible,
        lockFor(threadId),
      );

  return FanOutService.of({
    run,
    subscribe,
    subscribeModels: fanOutModels.subscribe,
    update,
    workJob,
    testNow,
  });
});

export const layer = Layer.effect(FanOutService, make);

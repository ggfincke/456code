// apps/server/src/mcp/FanOutService.ts
// runs a lead's fan-out on the user's lineup: launches, handoffs, checks & the user's decisions

import {
  CommandId,
  type FanOutAction,
  FanOutError,
  type FanOutHandoff,
  type FanOutLineup,
  type FanOutRunView,
  type FanOutThreadState,
  type FanOutUpdateInput,
  MessageId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestratorMcpDelegateTaskResult,
  OrchestratorMcpFailure,
  type OrchestratorMcpFanOutInput,
  type OrchestratorMcpFanOutResult,
  type OrchestratorMcpFanOutUnit,
  type ProjectId,
  RUN_STOPPED_BY_USER_REASON,
  type ThreadId,
} from "@t3tools/contracts";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import {
  FAN_OUT_GROWTH_LIMIT,
  FAN_OUT_LEVELS,
  isFanOutContextRecord,
  nextFanOutModel,
  sameFanOutModel,
} from "@t3tools/shared/fanOut";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { latestRootProviderFailure } from "@t3tools/shared/orchestrationV2ThreadError";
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
import * as FanOutRuns from "../persistence/FanOutRuns.ts";
import type { FanOutRun, FanOutUnit } from "../persistence/FanOutRuns.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked, withoutParentSpan } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  awaitsFinalReview,
  levelPreface,
  NEW_REQUEST_ID,
  runResult,
  unitPrompt,
  wakeText,
} from "./fanOutPrompts.ts";
import { fanOutTask } from "./fanOutTaskKey.ts";
import {
  type FanOutSource,
  handedOn,
  isOutOfUsage,
  isReservedUnitId,
  isUnsettled,
  isUnstopped,
  neverLaunched,
  newUnit,
  pickUnitModel,
  replacedModel,
  runView,
  settledUnit,
  sharesWorkModel,
  threadView,
  unitModel,
  withExhausted,
  withoutUnverifiable,
  withPlannedChecks,
  withReview,
  withTogetherCheck,
  workUnits,
} from "./fanOutUnits.ts";
import {
  type McpInvocationScope,
  type McpThreadInvocationScope,
  requireThreadScope,
} from "./McpInvocationContext.ts";
import * as OrchestratorMcpService from "./OrchestratorMcpService.ts";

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
    /** The user's decision from the launch card. Saved first; the lead then carries it out. */
    readonly update: (input: FanOutUpdateInput) => Effect.Effect<FanOutRunView, FanOutError>;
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
const MAX_REJECTIONS = 3;
const STARTED = "The user started this fan-out.";
/** How long a launch may sit before a full account's queue is looked for. */
const LAUNCH_WATCH = "30 seconds";
/** How long to hold a handoff for an agent told to stop just as it began. */
const STOP_WAIT_MS = 5_000;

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
  unit.risky === (asked.risky ?? false);

const withUnit = (run: FanOutRun, unit: FanOutUnit): FanOutRun => ({
  ...run,
  units: run.units.map((other) => (other.id === unit.id ? unit : other)),
});

const HANDOFF_REASONS: Partial<Record<FanOutUnit["status"], FanOutHandoff["reason"]>> = {
  out_of_usage: "out_of_usage",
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
    yield* threads
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:fan-out:${key}`),
        threadId: run.parentThreadId,
        messageId,
        text: wakeText(run, decision),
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
            ? "No worker model in the lineup is available with usage left."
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

  /** Launches waiting units, in order, up to the level's limit on how many run at once. */
  const launch = Effect.fn("FanOutService.launch")(function* (
    scope: McpThreadInvocationScope,
    initial: FanOutRun,
    source: FanOutSource,
  ) {
    let run = initial;
    const { concurrency } = FAN_OUT_LEVELS[run.lineup.aggression];
    const current = (id: string) => run.units.find((unit) => unit.id === id);
    const atCapacity = () =>
      run.units.filter((unit) => unit.status === "running").length >= concurrency;
    for (const { id, status } of initial.units) {
      if (status !== "waiting") continue;
      // Repeats only while a model turns out not to be offered here after all.
      for (;;) {
        const next = current(id);
        if (next?.status !== "waiting" || atCapacity()) break;
        run = yield* claim(run, next, source);
        const unit = current(id);
        if (unit?.status !== "running") break;
        const launched = yield* dispatch(scope, run, unit).pipe(Effect.result);
        if (launched._tag === "Success") {
          run = yield* save(withUnit(run, launched.success));
          break;
        }
        const after = yield* afterFailedLaunch(run, unit, launched.failure);
        run = yield* save(withUnit(run, after));
        // The lead's turn is over, so no other launch can work either.
        if (leadStopping(launched.failure)) return { run, cut: launched.failure };
        if (!wrongModel(launched.failure, unit)) break;
      }
    }
    return { run, cut: null };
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
      if (run === undefined || run.status !== "running") return true;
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
    if (run.status !== "stopped") {
      run = yield* passOnExhausted(scope, run, source);
      if (run.status !== "held") {
        const planned = () => withTogetherCheck(withPlannedChecks(run));
        let launched = yield* launch(scope, planned(), source);
        run = launched.run;
        // A launch can leave the last work unit without a model, which settles the work.
        if (launched.cut === null && planned() !== run) {
          launched = yield* launch(scope, planned(), source);
          run = launched.run;
        }
        run = yield* saveChanged(run, {
          ...run,
          status: run.units.some(isUnsettled) ? "running" : "settled",
        });
        if (
          run.units.some(
            (unit) =>
              unit.status === "running" &&
              (unit.childStop === "done" || (!unit.started && unit.childStop === "none")),
          )
        ) {
          yield* watchLaunches(run.parentThreadId, run.requestId);
        }
        // A stopped lead reads no answer, so its wake and the decision behind that must stay.
        if (launched.cut !== null) return yield* launched.cut;
      }
    }
    const result = runResult(run, options.preface);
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
        (message.context?.records ?? []).flatMap((record) =>
          isFanOutContextRecord(record) &&
          message.text.startsWith(formatComposerContextReference(record))
            ? [
                {
                  requestId: record.contextId as string,
                  messageId: message.id,
                  lineup: record.lineup,
                  chip: true,
                },
              ]
            : [],
        ),
      );
    const recentMessages = threads
      .getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user"],
        recentMessageLimit: RECENT_MESSAGES,
      })
      .pipe(Effect.mapError(threadFailure));
    const here = requestsIn(messages);
    const match = here.find((request) => request.requestId === requestId);
    if (match !== undefined) return match;
    if (here.length === 0 && requestId.startsWith("fanout_")) {
      const earlier = requestsIn((yield* recentMessages).messages).find(
        (request) => request.requestId === requestId,
      );
      if (earlier !== undefined) return earlier;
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
    const [last] = yield* repository.list(threadId).pipe(Effect.mapError(storageFailure));
    const lineup: FanOutLineup =
      last?.lineup ??
      (yield* serverSettings.getSettings.pipe(
        Effect.mapError(() => failure("orchestration_error", "Unable to read server settings.")),
      )).fanOutLineup;
    // The card hangs under a message's row, and nobody could press Start without one.
    const message = newestWithRow(messages) ?? newestWithRow((yield* recentMessages).messages);
    return { messageId: message?.id ?? null, lineup, chip: false };
  });

  const addedUnits = Effect.fn("FanOutService.addedUnits")(function* (
    threadId: ThreadId,
    existing: ReadonlyArray<FanOutUnit>,
    lineup: FanOutLineup,
    units: ReadonlyArray<OrchestratorMcpFanOutUnit> | undefined,
    awaitsOk: boolean,
  ) {
    const [worker] = lineup.workers;
    if (worker === undefined) {
      return yield* failure(
        "invalid_request",
        "The user's lineup has no worker model. Ask them to pick one, then start again.",
      );
    }
    if (units === undefined || units.length === 0) {
      return yield* failure("invalid_request", "Pass at least one unit in `units`.");
    }
    const ids = new Set(existing.map((unit) => unit.id));
    for (const { id } of units) {
      if (isReservedUnitId(id)) {
        return yield* failure(
          "invalid_request",
          `Unit id '${id}' is reserved for reviews. Pick another.`,
        );
      }
      if (ids.has(id)) {
        return yield* failure("invalid_request", `Unit id '${id}' is used twice. Ids are unique.`);
      }
      ids.add(id);
    }
    const selection = nextFanOutModel(lineup.workers, yield* modelSource(threadId)) ?? worker;
    return units.map((unit) =>
      newUnit({
        id: unit.id,
        kind: "work",
        title: unit.title,
        selection,
        task: unit.task,
        isolation: unit.isolation ?? "shared",
        risky: unit.risky ?? false,
        awaitsOk,
      }),
    );
  });

  const start = Effect.fn("FanOutService.start")(function* (
    scope: McpThreadInvocationScope,
    input: OrchestratorMcpFanOutInput,
  ) {
    const { threadId } = scope.thread;
    const { lineup, messageId, chip } = yield* requested(threadId, input.requestId);
    const hold = input.hold ?? (lineup.reviewSplit ? ("review_requested" as const) : null);
    const units = yield* addedUnits(threadId, [], lineup, input.units, hold !== null);
    const createdAt = yield* nowIso;
    const run = yield* save({
      parentThreadId: threadId,
      requestId: input.requestId,
      messageId,
      status: hold === null ? "running" : "held",
      hold,
      lineup,
      launchedUnits: units.length,
      units,
      exhausted: [],
      branchesApproved: false,
      decisions: [],
      wakeMessageId: null,
      createdAt,
      updatedAt: createdAt,
    });
    return yield* advance(scope, run, chip ? {} : { preface: levelPreface(run) });
  });

  /**
   * A start for a run that exists is a replay, except while it is held: a new list then is the
   * user's "split it differently", and takes the place of what never launched on the same card.
   */
  const startAgain = Effect.fn("FanOutService.startAgain")(function* (
    scope: McpThreadInvocationScope,
    run: FanOutRun,
    input: OrchestratorMcpFanOutInput,
  ) {
    const asked = input.units ?? [];
    const before = workUnits(run);
    if (run.status === "stopped" || asked.length === 0 || sameSplit(before, asked)) {
      return yield* advance(scope, run);
    }
    if (run.status !== "held") {
      return yield* advance(scope, run, {
        preface: `This fan-out had already started, so your new list was not used; its units are ${before.map((unit) => `'${unit.id}'`).join(", ")}. If the user still wants the other split, ${run.units.some(isUnsettled) ? "ask them to press Stop all first, then start it" : "start it"} in a later turn with ${NEW_REQUEST_ID}. `,
      });
    }
    const launched = before.filter((unit) => !neverLaunched(unit));
    const kept = asked.filter((unit) => launched.some((other) => other.id === unit.id));
    const rest = asked.filter((unit) => !kept.includes(unit));
    const fresh =
      rest.length === 0
        ? []
        : yield* addedUnits(run.parentThreadId, launched, run.lineup, rest, true);
    const units = [
      ...run.units.filter((unit) => !neverLaunched(unit)),
      // A unit that did not change keeps the model the user picked for it.
      ...fresh.map(
        (unit, index) =>
          before.find((other) => rest[index] !== undefined && sameSpec(other, rest[index])) ?? unit,
      ),
    ];
    const changed = kept.filter((unit) => !launched.some((other) => sameSpec(other, unit)));
    return yield* advance(
      scope,
      yield* save({
        ...run,
        units,
        hold: input.hold ?? run.hold,
        ...(launched.length === 0 ? { launchedUnits: units.length } : {}),
      }),
      changed.length === 0
        ? {}
        : {
            preface: `${changed.map((unit) => `'${unit.id}'`).join(", ")} had already launched, so the brief each got first still applies. `,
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
    // A repeated call after a lost answer finds its units already there.
    const repeated =
      input.units !== undefined &&
      input.units.length > 0 &&
      input.units.every((unit) =>
        run.units.some((other) => other.id === unit.id && other.task === unit.task),
      );
    if (repeated) return yield* advance(scope, run);
    // The lead wrote this list without knowing, and it can name units the user just discarded. A
    // repeat of the call is no wiser, so only another mode clears this.
    if (run.decisions.length > 0) {
      return yield* advance(scope, run, {
        keepDecisions: true,
        preface:
          "The user decided something on this fan-out before this call, so your units were not added. Read it, call fan_out with mode 'resume', then add only what still fits. ",
      });
    }
    // As they stand now: one that finished since the lead's last call has finished.
    const before = workUnits(yield* observed(run).pipe(Effect.orElseSucceed(() => run)));
    const work = before.length + (input.units?.length ?? 0);
    // Until something finishes, more units only complete the first split. Later ones are growth.
    const firstSplit = before.every(isUnsettled);
    const hold =
      input.hold ??
      run.hold ??
      (!firstSplit && work > run.launchedUnits * FAN_OUT_GROWTH_LIMIT
        ? ("growing" as const)
        : null);
    const units = [
      ...run.units,
      ...(yield* addedUnits(run.parentThreadId, run.units, run.lineup, input.units, hold !== null)),
    ];
    return yield* advance(
      scope,
      yield* save({
        ...run,
        units,
        hold,
        status: hold === null ? "running" : "held",
        ...(firstSplit && hold === null ? { launchedUnits: work } : {}),
      }),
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
    if (
      !awaitsFinalReview(initial) &&
      initial.units.some((unit) => unit.kind === "final" && unit.task === brief)
    ) {
      return yield* advance(scope, initial);
    }
    return yield* advance(
      scope,
      yield* save({
        ...withReview(initial, {
          kind: "final",
          id: "final",
          title: "Final review",
          covered: workUnits(initial).filter((unit) => unit.status === "completed"),
          task: brief,
        }),
        status: "running",
      }),
    );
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
        }),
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
    return threadView(current);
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
    let run = yield* save({ ...seen, status: "stopped", hold: null, decisions: [] });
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
    const sameModel = sharesWorkModel(run, unit, selection);
    return yield* save(withUnit(known, { ...unit, selection, sameModel, pinned: true }));
  });

  /** Drops the units a hold is about, and lets what ran before it go on. */
  const discard = Effect.fn("FanOutService.discard")(function* (run: FanOutRun) {
    if (run.status !== "held") {
      return yield* refuse("not_allowed", "This fan-out is not waiting for your OK.");
    }
    const dropped = run.units.filter((unit) => unit.awaitsOk && neverLaunched(unit));
    // Nothing ran or was approved, so there is nothing to go on with and nobody to tell.
    if (dropped.length === run.units.length) return yield* stop(run);
    const units = run.units.filter((unit) => !dropped.includes(unit));
    const names = dropped.map((unit) => `'${unit.id}'`).join(", ");
    const decision =
      dropped.length === 0
        ? "The user discarded the hold on this fan-out; no unit was waiting on it."
        : `The user discarded the new fan-out units ${names}. They will not run. Do not add them again, or do that work yourself, unless the user asks.`;
    const wakeMessageId = yield* wakeLead(run, decision, "New fan-out units discarded");
    return yield* save({
      ...run,
      decisions: [...run.decisions, decision],
      units: units.map((unit) => ({ ...unit, awaitsOk: false })),
      wakeMessageId,
      hold: null,
      status: units.some(isUnsettled) ? "running" : "settled",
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
    const reason = HANDOFF_REASONS[unit.status];
    if (reason === undefined) {
      return yield* refuse(
        "not_allowed",
        "Only a refused, failed or out-of-usage unit can go to the next model.",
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
    // A held run launches nothing until the user starts it, and that wakes the lead.
    const wakeMessageId =
      initial.status === "held"
        ? initial.wakeMessageId
        : yield* wakeLead(
            initial,
            decision,
            `${unit.title}: ${finished ? "finished" : "sent to the next model"}`,
          );
    return yield* save({
      ...withUnit(
        initial,
        finished ? stopped : { ...handedOn(stopped, next, reason), pinned: untried === null },
      ),
      status: initial.status === "held" ? "held" : "running",
      decisions: [...initial.decisions, decision],
      wakeMessageId,
    });
  });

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
          if (run.status !== "held") {
            return yield* refuse("not_allowed", "This fan-out is not waiting for your OK.");
          }
          return yield* save({
            ...run,
            wakeMessageId: yield* wakeLead(run, STARTED, "Fan-out started"),
            decisions: [...run.decisions, STARTED],
            status: "running",
            hold: null,
            units: run.units.map((unit) => ({ ...unit, awaitsOk: false })),
            branchesApproved: run.branchesApproved || run.hold === "branch_per_unit",
            launchedUnits: workUnits(run).length,
          });
        }
        case "stop":
          return run.status === "stopped" &&
            !run.units.some((unit) => isUnsettled(unit) || isUnstopped(unit))
            ? run
            : yield* stop(run);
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
      }
    }).pipe(
      // A dropped connection must not cut a decision in half: some children stopped, or the lead
      // woken for a start that was never saved.
      Effect.uninterruptible,
      lockFor(threadId),
      Effect.map(runView),
      Effect.catchTags({ OrchestratorMcpFailure: (error) => Effect.fail(updateFailure(error)) }),
    );
  });

  return FanOutService.of({ run, subscribe, update });
});

export const layer = Layer.effect(FanOutService, make);

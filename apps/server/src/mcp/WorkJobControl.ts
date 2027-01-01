// apps/server/src/mcp/WorkJobControl.ts
// binds the lead's calls and checkpoint requests to the host's workspace and active job

import { CommandId, MessageId, type ThreadId } from "@456code/contracts/baseSchemas";
import { FanOutError, type WorkJobView } from "@456code/contracts/fanOut";
import { OrchestratorMcpFailure, type WorkJobInput } from "@456code/contracts/orchestratorMcp";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { workJobOrigin } from "../orchestration-v2/workJobOrigin.ts";
import * as FanOutRuns from "../persistence/FanOutRuns.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { makeWorkJobs } from "./WorkJobs.ts";
import { awaitsFinalReview, hasFinalReview } from "./fanOutUnits.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const unavailable = () =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: "Could not load the job's thread or workspace.",
  });
const jobError = (error: { readonly message: string }) => invalid(error.message);
const denied = (message: string) => new FanOutError({ reason: "not_allowed", message });

// the caller serializes mutations with fan-out launches under the same parent thread lock
export const makeWorkJobControl = Effect.gen(function* () {
  const jobs = yield* makeWorkJobs;
  const repository = yield* FanOutRuns.FanOutRunRepository;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const settings = yield* ServerSettings.ServerSettingsService;

  const resolveJob = Effect.fn("WorkJobControl.resolveJob")(function* (
    threadId: ThreadId,
    messageId: MessageId | null,
    origin: string,
  ) {
    const selection =
      messageId === null
        ? undefined
        : (yield* threads
            .getThreadRecords(threadId, ["messages"], { messageIds: [messageId] })
            .pipe(Effect.mapError(unavailable))).messages.find(
            (message) => message.id === messageId,
          )?.context?.depth;
    // A card can wake a detached job. It must neither adopt nor change the thread's default job.
    if (
      selection?.jobId &&
      (messageId?.startsWith("message:fan-out:") || messageId?.startsWith("message:work-job-test:"))
    ) {
      return yield* jobs.lookup(threadId, selection.jobId).pipe(Effect.mapError(jobError));
    }
    if (!selection) {
      const current = yield* jobs.current(threadId).pipe(Effect.mapError(jobError));
      if (current) return current;
    }
    const depth = selection ?? {
      policy: (yield* settings.getSettings.pipe(Effect.mapError(unavailable))).depthPolicy,
    };
    return yield* jobs.ensure(threadId, depth, messageId ?? origin).pipe(Effect.mapError(jobError));
  });

  const manage = Effect.fn("WorkJobControl.manage")(function* (
    threadId: ThreadId,
    input: WorkJobInput,
    observe: (
      runs: ReadonlyArray<FanOutRuns.FanOutRun>,
    ) => Effect.Effect<ReadonlyArray<FanOutRuns.FanOutRun>>,
  ) {
    const active = yield* threads
      .getThreadRecords(threadId, ["runs"], { runStatuses: ThreadManagement.ACTIVE_RUN_STATUSES })
      .pipe(Effect.mapError(unavailable));
    const lead = ThreadManagement.latestActiveRun(active);
    if (!lead) return yield* invalid("Job verification requires an active lead turn.");
    if (active.thread.interactionMode === "plan")
      return yield* invalid("Verification is unavailable in Plan mode.");
    const sent = yield* workJobOrigin(threads.getThreadRecords, threadId, lead).pipe(
      Effect.mapError(unavailable),
    );
    const messageId = sent?.id ?? lead.userMessageId;
    const job =
      !sent && input.jobId !== undefined
        ? undefined
        : yield* resolveJob(threadId, messageId, lead.id);
    const jobId = job?.id ?? input.jobId;
    if (!jobId || (input.jobId !== undefined && input.jobId !== jobId)) {
      return yield* invalid("Use the job returned by status for this turn.");
    }
    const runs = yield* observe(
      yield* repository.listJob(threadId, jobId).pipe(Effect.mapError(unavailable)),
    );
    const closing = input.action === "finish" || (input.action === "begin" && !input.checkpoint);
    if (
      closing &&
      !runs.some(hasFinalReview) &&
      runs.some(
        (run) =>
          run.status !== "stopped" && run.lineup.finalReview.enabled && awaitsFinalReview(run),
      )
    ) {
      return yield* invalid(
        "This job still needs its one final review. Once integrated, call fan_out mode final first.",
      );
    }
    if (
      closing &&
      !input.summary &&
      runs.some((run) =>
        run.units.some(
          (unit) =>
            unit.kind === "final" && !["completed", "running", "waiting"].includes(unit.status),
        ),
      )
    ) {
      return yield* invalid(
        "The final review did not complete. Report the gap. Retry it from the card or explain how it was addressed in summary.",
      );
    }
    const cwd =
      active.thread.worktreePath ??
      Option.getOrUndefined(
        yield* projects.getById(active.thread.projectId).pipe(Effect.mapError(unavailable)),
      )?.workspaceRoot;
    if (!cwd) return yield* unavailable();
    return yield* jobs.manage(threadId, jobId, cwd, input, runs).pipe(Effect.mapError(jobError));
  });

  const testNow = Effect.fn("WorkJobControl.testNow")(function* (
    threadId: ThreadId,
    jobId: string,
  ) {
    const shell = yield* threads
      .getThreadShell(threadId)
      .pipe(Effect.mapError(() => denied("Could not read the thread.")));
    if (!shell || shell.deletedAt !== null || shell.interactionMode === "plan") {
      return yield* denied("Open the thread in implementation mode to request a test checkpoint.");
    }
    const current = yield* jobs
      .current(threadId)
      .pipe(Effect.mapError((error) => denied(error.message)));
    if (!current || current.id !== jobId) return yield* denied("This job is no longer active.");
    if (current.status === "checking" || current.status === "requested") return current;
    const key = SecureRandom.uuidV4Unsafe();
    yield* threads
      .dispatch({
        type: "message.dispatch",
        threadId,
        commandId: CommandId.make(`server:work-job-test:${key}`),
        messageId: MessageId.make(`message:work-job-test:${key}`),
        context: { version: 1, records: [], depth: { policy: current.policy, jobId } },
        text: "The user requested Test now. Read work_job status. Only if still requested, take one checkpoint at the next safe pause with begin and checkpoint:true. Report pass or fail with the attemptId. Preserve the remaining steps and timing. No additional permissions.",
        notification: {
          source: { kind: "system" },
          outcome: "updated",
          summary: "Test checkpoint requested",
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      })
      .pipe(
        Effect.mapError(() =>
          denied("The lead could not be woken. Open the thread and try again."),
        ),
      );
    return yield* jobs
      .request(threadId, jobId)
      .pipe(Effect.mapError((error) => denied(error.message)));
  });

  const current = Effect.fn("WorkJobControl.current")(function* (threadId: ThreadId) {
    const job = yield* jobs.current(threadId).pipe(Effect.mapError(jobError));
    if (!job) return undefined;
    const runs = yield* repository.listJob(threadId, job.id).pipe(Effect.mapError(unavailable));
    return {
      ...job,
      requestIds: runs.map((run) => run.requestId),
      finishing: job.finishing || runs.some((run) => run.finishing === true),
    } satisfies WorkJobView;
  });
  const lookup = (threadId: ThreadId, jobId: string) =>
    jobs.lookup(threadId, jobId).pipe(Effect.mapError(jobError));
  return { current, resolveJob, manage, testNow, lookup };
});

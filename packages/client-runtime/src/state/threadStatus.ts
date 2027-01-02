import { backgroundWorkHoldsCompletion } from "@456code/shared/orchestrationV2PendingBackgroundWork";

import { resolveThreadConnectionStatus, type EnvironmentThreadShell } from "./models.ts";
import { hasUnseenRunFailure } from "./threadSettled.ts";

export type ThreadListStatus =
  | "connecting"
  | "reconnecting"
  | "offline"
  | "approval"
  | "input"
  | "action"
  | "preparing"
  | "working"
  | "waiting"
  | "failed"
  | "limited"
  | "ready";

export type ThreadListStatusInput = Pick<
  EnvironmentThreadShell,
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "runtime"
  | "blockedOnThreadWait"
  | "connectionPhase"
  | "remoteWorking"
> & {
  readonly pendingBackgroundTasks?: EnvironmentThreadShell["pendingBackgroundTasks"] | undefined;
  readonly source?: Pick<EnvironmentThreadShell["source"], "pendingRuntimeRequest"> | undefined;
};

export type ThreadUnseenCompletionInput = Pick<EnvironmentThreadShell, "latestRun"> & {
  readonly lastVisitedAt?: string | null | undefined;
  readonly source?: Pick<EnvironmentThreadShell["source"], "latestRunQuiet"> | undefined;
};

export type ThreadListRowStatusInput = ThreadListStatusInput & ThreadUnseenCompletionInput;

export function hasUnseenCompletion(thread: ThreadUnseenCompletionInput): boolean {
  const completedAt = thread.latestRun?.completedAt;
  if (!completedAt) return false;
  if (thread.latestRun?.status === "interrupted" || thread.latestRun?.status === "cancelled") {
    return false;
  }
  // A scheduled check that said nothing has no result to mark Done.
  if (thread.source?.latestRunQuiet === true) return false;
  const completedAtMs = Date.parse(completedAt);
  if (Number.isNaN(completedAtMs)) return false;
  if (!thread.lastVisitedAt) return false;
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(lastVisitedAtMs)) return true;
  return completedAtMs > lastVisitedAtMs;
}

/** Whether the latest run was cancelled after it started (e.g. a restart) and not seen since. */
export function hasUnseenRestartInterruption(thread: ThreadUnseenCompletionInput): boolean {
  const run = thread.latestRun;
  if (run?.status !== "cancelled" || !run.startedAt || !run.completedAt) return false;
  const completedAtMs = Date.parse(run.completedAt);
  if (Number.isNaN(completedAtMs)) return false;
  if (!thread.lastVisitedAt) return true;
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(lastVisitedAtMs)) return true;
  return completedAtMs > lastVisitedAtMs;
}

/** Input with no question to answer: the agent waits on work only the user can finish. */
function waitsOnlyOnUserAction(
  thread: Pick<
    ThreadListStatusInput,
    "pendingSubagentRequest" | "source" | "pendingBackgroundTasks"
  >,
): boolean {
  return (
    thread.pendingSubagentRequest !== "user_input" &&
    thread.source?.pendingRuntimeRequest?.kind !== "user_input" &&
    (thread.pendingBackgroundTasks ?? []).some((task) => task.needsUserAction === true)
  );
}

export function resolveThreadRequest(thread: ThreadListStatusInput) {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return "approval";
  }
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") {
    return waitsOnlyOnUserAction(thread) ? "action" : "input";
  }
  return null;
}

export function resolveThreadListStatus(thread: ThreadListStatusInput): ThreadListStatus {
  const request = resolveThreadRequest(thread);
  if (request) return request;
  const connectionStatus = resolveThreadConnectionStatus(thread);
  if (connectionStatus !== null) return connectionStatus;
  if (thread.runtime?.status === "running" && thread.blockedOnThreadWait === true) {
    return "waiting";
  }
  if (thread.runtime?.status === "preparing") {
    return "preparing";
  }
  if (
    thread.runtime !== null &&
    ["queued", "starting", "running", "waiting"].includes(thread.runtime.status)
  ) {
    return "working";
  }
  if (thread.runtime?.status === "idle") {
    return "waiting";
  }
  if (thread.remoteWorking) return "working";
  if (thread.runtime?.status === "failed") {
    return thread.runtime.lastErrorClass === "usage_limit" ? "limited" : "failed";
  }
  return "ready";
}

/** Row status: a failure the user has already opened settles to ready, like Done. */
export function resolveThreadListRowStatus(thread: ThreadListRowStatusInput): ThreadListStatus {
  const status = resolveThreadListStatus(thread);
  // A runtime failure without a failed run has nothing to date it, so it stays.
  if (status !== "failed" || thread.latestRun?.status !== "failed") return status;
  return hasUnseenRunFailure(thread) ? status : "ready";
}

export type ThreadNeedsYouTier = "request" | "failed" | "plan" | "unread";

/** Needs you lists requests first, then failures, plans and unread threads. */
export const THREAD_NEEDS_YOU_TIER_RANK: Record<ThreadNeedsYouTier, number> = {
  request: 0,
  failed: 1,
  plan: 2,
  unread: 3,
};

export type ThreadNeedsYouInput = ThreadListRowStatusInput &
  Pick<EnvironmentThreadShell, "hasActionableProposedPlan" | "interactionMode"> & {
    readonly settledOverride?: EnvironmentThreadShell["settledOverride"] | undefined;
  };

function planWaitsForDecision(thread: ThreadNeedsYouInput): boolean {
  const run = thread.latestRun;
  return (
    !thread.hasPendingUserInput &&
    thread.interactionMode === "plan" &&
    thread.hasActionableProposedPlan &&
    run !== null &&
    !["preparing", "queued", "starting", "running", "waiting"].includes(run.status) &&
    thread.runtime?.activeRunId !== run.runId
  );
}

function wokeSinceVisit(thread: ThreadNeedsYouInput, wokeAt: string | null): boolean {
  if (wokeAt === null || thread.settledOverride === "settled") return false;
  const wokeAtMs = Date.parse(wokeAt);
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt ?? "");
  return !Number.isNaN(wokeAtMs) && (Number.isNaN(lastVisitedAtMs) || lastVisitedAtMs < wokeAtMs);
}

/**
 * Why a thread belongs in Needs you, or null when nothing in it waits for the user. `wokeAt` is
 * when its snooze ended; a wake the user has since opened doesn't count.
 */
export function resolveThreadNeedsYouTier(
  thread: ThreadNeedsYouInput,
  wokeAt: string | null,
): ThreadNeedsYouTier | null {
  if (resolveThreadRequest(thread) !== null) return "request";
  const planReady = planWaitsForDecision(thread);
  // a settled plan can need a decision while background work waits or its host is away
  if (planReady && thread.runtime?.status === "idle") return "plan";
  const status = resolveThreadListRowStatus(thread);
  const unread =
    hasUnseenCompletion(thread) ||
    hasUnseenRestartInterruption(thread) ||
    wokeSinceVisit(thread, wokeAt);
  if (status === "failed" || status === "limited") {
    // the row keeps its icon, but a failure someone has opened no longer needs them
    if (hasUnseenRunFailure(thread)) return "failed";
    return unread ? "unread" : null;
  }
  if (status !== "ready") return null;
  if (hasUnseenRunFailure(thread)) return "failed";
  if (planReady) return "plan";
  if (backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])) return null;
  return unread ? "unread" : null;
}

/** Whether a row steps back visually: it is busy, or it is read, has nothing new and asks nothing. */
export function shouldRecedeThreadListRow(input: {
  readonly status: ThreadListStatus;
  readonly isUnread: boolean;
  readonly isWoke: boolean;
  readonly isActive: boolean;
  readonly isSelected: boolean;
}): boolean {
  if (
    input.isActive ||
    input.isSelected ||
    input.status === "approval" ||
    input.status === "input" ||
    input.status === "action"
  ) {
    return false;
  }
  if (input.status === "preparing" || input.status === "working" || input.status === "waiting") {
    return true;
  }
  return input.status === "ready" && !input.isUnread && !input.isWoke;
}

// apps/mobile/src/fincke/ios-nav-row-reason.ts
// why a thread row is listed & since when, in the words web's sidebar uses

import type { EnvironmentThreadShell } from "@456code/client-runtime/state/shell";
import { resolveThreadWorkingStartedAt } from "@456code/client-runtime/state/models";
import { resolveThreadActivityTimestamp } from "@456code/client-runtime/state/thread-sort";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { msg, type Msg } from "gt-react-native";

import type { SidebarStatusTone } from "./SidebarStatusGlyph";

export interface IosNavRowReason {
  /** Whose clock dates `at`. */
  readonly environmentId: EnvironmentId;
  /** A `msg()` message; resolve it where it shows. */
  readonly label: string | Msg;
  /** When the reason began. */
  readonly at: string | null;
  /** Work in progress counts up from `at`; anything else says how long ago it was. */
  readonly running: boolean;
  /** Waits for the user, so the row colors it like its status. */
  readonly asksUser: boolean;
  /** Stopped partway: neither a result nor rest, so it gets its own mark. */
  readonly interrupted: boolean;
}

/** When a thread began to wait on the user. A subagent's request reaches its parent undated. */
export function threadRequestedAt(thread: EnvironmentThreadShell): string | null {
  const request = thread.source.pendingRuntimeRequest;
  if (request) return DateTime.formatIso(request.createdAt);
  return thread.pendingUserInputAt ?? resolveThreadActivityTimestamp(thread);
}

// a queued run cancelled before it began did no work
function wasInterrupted({ latestRun }: EnvironmentThreadShell): boolean {
  if (latestRun === null) return false;
  return (
    latestRun.status === "interrupted" ||
    (latestRun.status === "cancelled" && latestRun.startedAt !== null)
  );
}

function workingLabel(thread: EnvironmentThreadShell): string | Msg {
  const runtime = thread.runtime?.status;
  return runtime === "queued" || runtime === "starting" ? msg("Connecting") : msg("Working");
}

/**
 * Null for a quiet row, which keeps its own time. Callers also skip this for rows that show
 * something else as their time: snoozed, archived & waiting to sync.
 */
export function resolveIosNavRowReason(input: {
  readonly thread: EnvironmentThreadShell;
  /** The row's status tone, null when it draws none. */
  readonly tone: SidebarStatusTone | null;
  /** When its snooze ended, null unless the row still says so. */
  readonly wokeAt: string | null;
}): IosNavRowReason | null {
  const { thread, tone, wokeAt } = input;
  const activityAt = resolveThreadActivityTimestamp(thread);
  const completedAt = thread.latestRun?.completedAt ?? activityAt;
  const startedAt = resolveThreadWorkingStartedAt(thread);
  const since = (label: string | Msg, at: string | null): IosNavRowReason => ({
    environmentId: thread.environmentId,
    label,
    at,
    running: false,
    asksUser: false,
    interrupted: false,
  });
  const asks = (label: string | Msg): IosNavRowReason => ({
    ...since(label, threadRequestedAt(thread)),
    asksUser: true,
  });
  // work with no known start can't count up
  const runs = (label: string | Msg, at: string | null): IosNavRowReason =>
    at === null ? since(label, activityAt) : { ...since(label, at), running: true };

  switch (tone) {
    case "approval":
      return asks(msg("Waiting for approval"));
    case "input":
      return asks(msg("Waiting for your answer"));
    case "action":
      return asks(msg("Waiting for your action"));
    case "preparing":
      return runs(msg("Setting up"), startedAt);
    case "working":
      return runs(workingLabel(thread), startedAt);
    case "waiting":
      return thread.runtime?.status === "running" && thread.blockedOnThreadWait === true
        ? runs(msg("Waiting on another thread"), startedAt)
        : runs(msg("Waiting on background work"), thread.latestRun?.completedAt ?? startedAt);
    case "failed":
      return since(msg("Failed"), completedAt);
    case "limited":
      return since(msg("Usage limit reached"), completedAt);
    case "plan":
      return since(msg("Plan ready to review"), completedAt);
    case "done":
      return since(msg("Finished"), completedAt);
    case "connecting":
      return since(msg("Connecting"), activityAt);
    case "reconnecting":
      return since(msg("Reconnecting"), activityAt);
    case "offline":
      return since(msg("Offline"), activityAt);
    case "idle":
    case null:
      if (wokeAt !== null) return since(msg("Snooze ended"), wokeAt);
      return wasInterrupted(thread)
        ? { ...since(msg("Interrupted"), completedAt), interrupted: true }
        : null;
  }
}

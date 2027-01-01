// apps/web/src/fincke/sidebar-row-context.tsx
// why a promoted row is listed, where it runs & since when, shared by both sidebar views
import { toServerClock } from "@456code/client-runtime/clock";
import { formatCompactRelativeTime } from "@456code/client-runtime/relative-time";
import { formatWorkingDurationLabel } from "@456code/client-runtime/state/models";
import { resolveThreadActivityTimestamp } from "@456code/client-runtime/state/thread-sort";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { msg, useMessages } from "gt-react";
import { Fragment } from "react";

import { resolveSidebarThreadStatus, resolveWorkingStartedAt } from "../components/Sidebar.logic";
import { useNowMinute } from "../hooks/useNowMinute";
import { useNowSecond } from "../hooks/useNowSecond";
import { cn } from "../lib/utils";
import type { SidebarThreadSummary } from "../types";
import type { SidebarStatusKind } from "./SidebarStatusIcon";

/** Ticks on its own, so only the label re-renders each minute. */
export function RelativeTimeLabel(props: { timestamp: string | null }) {
  const nowMinute = useNowMinute();
  const m = useMessages();
  return props.timestamp === null
    ? null
    : formatCompactRelativeTime(props.timestamp, m, Date.parse(`${nowMinute}:00.000Z`));
}

export function WorkingDuration(props: { environmentId: EnvironmentId; startedAt: string | null }) {
  const startedMs = props.startedAt !== null ? Date.parse(props.startedAt) : Number.NaN;
  if (Number.isNaN(startedMs)) return null;
  return <WorkingDurationLabel environmentId={props.environmentId} startedMs={startedMs} />;
}

// self-ticking so only this span re-renders each second, not the whole row;
// the shared tick lands every working row's update in the same frame.
function WorkingDurationLabel(props: { environmentId: EnvironmentId; startedMs: number }) {
  const nowMs = useNowSecond();
  return (
    <span className="tabular-nums">
      {formatWorkingDurationLabel(toServerClock(props.environmentId, nowMs) - props.startedMs)}
    </span>
  );
}

/**
 * The latest run was stopped partway. Ask only when the thread has no status pill: anything it
 * waits for or is doing now comes first. A queued run cancelled before it began did no work.
 */
export function isThreadInterrupted(thread: Pick<SidebarThreadSummary, "latestRun">): boolean {
  const run = thread.latestRun;
  if (run === null) return false;
  return run.status === "interrupted" || (run.status === "cancelled" && run.startedAt !== null);
}

export interface SidebarRowReason {
  /** A `msg()` string. Null once nothing holds the row, e.g. after the user opens it. */
  readonly label: string | null;
  /** When the reason began. */
  readonly at: string | null;
  /** Work in progress counts up from `at`; anything else says how long ago it was. */
  readonly running: boolean;
}

// the server dates the request itself; a subagent's request reaches its parent undated
function requestedAt(thread: SidebarThreadSummary): string | null {
  const request = thread.source.pendingRuntimeRequest;
  if (request) return DateTime.formatIso(request.createdAt);
  return thread.pendingUserInputAt ?? null;
}

function workingReason(thread: SidebarThreadSummary): SidebarRowReason {
  const startedAt = resolveWorkingStartedAt(thread);
  switch (resolveSidebarThreadStatus(thread)) {
    case "preparing":
      return { label: msg("Setting up"), at: startedAt, running: true };
    case "working": {
      const runtime = thread.runtime?.status;
      const label =
        runtime === "queued" || runtime === "starting" ? msg("Connecting") : msg("Working");
      return { label, at: startedAt, running: true };
    }
    default: {
      const onThread = thread.runtime?.status === "running" && thread.blockedOnThreadWait === true;
      return {
        label: onThread ? msg("Waiting on another thread") : msg("Waiting on background work"),
        at: (onThread ? startedAt : thread.latestRun?.completedAt) ?? startedAt,
        running: true,
      };
    }
  }
}

export function resolveSidebarRowReason(input: {
  readonly thread: SidebarThreadSummary;
  readonly kind: SidebarStatusKind;
  /** The status pill's own `msg()` label, for the states that need no longer wording. */
  readonly pillLabel: string | null;
  readonly wokeAt: string | null;
}): SidebarRowReason {
  const { thread, kind } = input;
  const activityAt = resolveThreadActivityTimestamp(thread);
  const since = (label: string | null, at: string | null | undefined): SidebarRowReason => ({
    label,
    at: at ?? activityAt,
    running: false,
  });
  const completedAt = thread.latestRun?.completedAt;
  switch (kind) {
    case "approval":
      return since(msg("Waiting for approval"), requestedAt(thread));
    case "question":
      return since(msg("Waiting for your answer"), requestedAt(thread));
    case "action":
      return since(msg("Waiting for your action"), requestedAt(thread));
    case "working": {
      const reason = workingReason(thread);
      return reason.at === null ? since(reason.label, null) : reason;
    }
    case "failed":
      return since(msg("Failed"), completedAt);
    case "limited":
      return since(msg("Usage limit reached"), completedAt);
    case "plan":
      return since(msg("Plan ready to review"), completedAt);
    case "done":
      return since(msg("Finished"), completedAt);
    case "woke":
      return since(msg("Snooze ended"), input.wokeAt);
    case "interrupted":
      return since(msg("Interrupted"), completedAt);
    default:
      return since(input.pillLabel, null);
  }
}

/** Line two of a promoted row. The reason keeps its room longest; the host gives way first. */
export function SidebarRowContextLine(props: {
  reason: SidebarRowReason;
  reasonClassName?: string | undefined;
  projectLabel: string | null;
  projectClassName?: string | undefined;
  hostLabel: string | null;
  environmentId: EnvironmentId;
}) {
  const m = useMessages();
  const { reason, projectLabel, hostLabel } = props;
  const parts = [
    { id: "reason", text: reason.label && m(reason.label), className: props.reasonClassName },
    { id: "project", text: projectLabel, className: cn("shrink-[4]", props.projectClassName) },
    { id: "host", text: hostLabel, className: "shrink-[8]" },
  ].filter((part) => part.text);
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1">
      {parts.map((part, index) => (
        <Fragment key={part.id}>
          {index > 0 ? (
            <span aria-hidden className="shrink-0">
              ·
            </span>
          ) : null}
          <bdi className={cn("min-w-0 truncate", part.className)}>{part.text}</bdi>
        </Fragment>
      ))}
      <span className="ml-auto shrink-0 pl-1 tabular-nums">
        {reason.running ? (
          <WorkingDuration environmentId={props.environmentId} startedAt={reason.at} />
        ) : (
          <RelativeTimeLabel timestamp={reason.at} />
        )}
      </span>
    </span>
  );
}

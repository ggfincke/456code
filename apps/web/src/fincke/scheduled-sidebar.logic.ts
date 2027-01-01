// apps/web/src/fincke/scheduled-sidebar.logic.ts
// scheduled task order and viewer-local labels for server-provided run times
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import { reportedScheduledRunStatus, type ScheduledTask } from "@456code/contracts/scheduledTask";
import type { TimestampFormat } from "@456code/contracts/settings";

import { formatShortTimestamp } from "../timestampFormat";

export interface ScheduledHost {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly tasks: readonly ScheduledTask[] | null;
  readonly error?: string;
}

const monthDay = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function localDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function timeLabel(at: number, now: number, format: TimestampFormat) {
  if (at <= now) return "Due now";
  const date = new Date(at);
  const time = formatShortTimestamp(date.toISOString(), format);
  const day = localDay(date);
  const today = localDay(new Date(now));
  if (day === today) return time;
  if (day === today + 86_400_000) return `Tomorrow ${time}`;
  return `${monthDay.format(day)}, ${time}`;
}

function taskState(task: ScheduledTask, now: number) {
  if (task.blockedByPolicy !== undefined)
    return { rank: 3, label: `Blocked · ${task.blockedByPolicy}`, at: null };
  const status = reportedScheduledRunStatus(task);
  const active = status === "running" || status === "queued";
  if (!task.enabled && !active) return { rank: 1, label: "Paused", at: null };
  const at = task.enabled && task.nextRunAt !== null ? Date.parse(task.nextRunAt) : null;
  if (active) {
    return {
      rank: 0,
      label: status === "running" ? "Running" : "Queued",
      at: at !== null && at > now ? at : null,
    };
  }
  // missed runs can leave lastRunAt pointing to a different run
  if (status === "failed") return { rank: 2, label: "Failed", at };
  return { rank: 0, label: null, at };
}

export function scheduledSidebarModel(
  hosts: readonly ScheduledHost[],
  now: number,
  format: TimestampFormat,
  expanded: boolean,
) {
  let next = Infinity;
  let hasTasks = false;
  const rows = [];
  for (const host of hosts) {
    for (const task of host.tasks ?? []) {
      hasTasks = true;
      const { at, rank, label } = taskState(task, now);
      if (at !== null && at < next) next = at;
      if (!expanded) continue;
      rows.push({
        key: `scheduled:${JSON.stringify([host.environmentId, task.id])}`,
        environmentId: host.environmentId,
        hostLabel: hosts.length > 1 ? host.label : null,
        task,
        rank,
        order: at ?? Number.MAX_SAFE_INTEGER,
        label: label ?? (at === null ? "Not scheduled" : timeLabel(at, now, format)),
        editInsteadOfResume:
          !task.enabled && task.schedule.type === "once" && Date.parse(task.schedule.runAt) <= now,
      });
    }
  }
  if (!hasTasks) return null;
  rows.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return {
    rows,
    nextLabel: next === Infinity ? null : next <= now ? "Due now" : timeLabel(next, now, format),
    unavailable: hosts.filter((host) => host.tasks === null),
  };
}

export type ScheduledSidebarRow = NonNullable<
  ReturnType<typeof scheduledSidebarModel>
>["rows"][number];

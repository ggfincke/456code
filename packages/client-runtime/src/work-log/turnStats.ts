// packages/client-runtime/src/work-log/turnStats.ts
// counts completed turn work before either client filters or folds it

import {
  turnChanges,
  type TurnChangesSource,
  type TurnChanges,
} from "../state/threadRepositories.ts";
import {
  workEntryDisplayIndicatesToolFailure,
  type WorkLogPresentationEntry,
} from "./presentation.ts";

type TurnEntry =
  | WorkLogPresentationEntry
  | { readonly kind: string; readonly id?: string; readonly entry?: WorkLogPresentationEntry }
  | {
      readonly type: string;
      readonly id?: string;
      readonly itemId?: string;
      readonly activities?: readonly { readonly workEntry: WorkLogPresentationEntry }[];
    };

export type TurnStatsInput = {
  /** All unfiltered work for the turn, including work after steers. */
  readonly entries: readonly TurnEntry[];
  readonly hasGap?: boolean;
  readonly worktreePath?: string | null;
  readonly changes?: readonly TurnChangesSource[];
} & (
  | { readonly startedAt: string; readonly completedAt: string }
  // the fold already subtracts idle time between wake runs
  | { readonly durationMs: number | null }
);

export interface TurnStats {
  readonly durationMs: number | null;
  readonly toolCount: number | null;
  readonly failedCount: number | null;
  readonly changes: TurnChanges["totals"] | null;
}

export function isFailedTool(entry: WorkLogPresentationEntry): boolean {
  return (
    entry.toolLifecycleStatus !== "declined" &&
    entry.structuredPayload?.toolNonExecutionKind !== "declined" &&
    workEntryDisplayIndicatesToolFailure(entry)
  );
}

// successful renders and sends replace the tool row, so only its id survives
function* workEntries(entries: TurnStatsInput["entries"]) {
  for (const entry of entries) {
    if ("kind" in entry) {
      if (entry.entry) yield entry.entry;
      else if ((entry.kind === "html-render" || entry.kind === "sent-message") && entry.id)
        yield entry.id;
    } else if ("type" in entry) {
      if (entry.activities) {
        for (const activity of entry.activities) yield activity.workEntry;
      } else if (entry.type === "html-render" || entry.type === "sent-message") {
        const id = entry.itemId ?? entry.id;
        if (id) yield id;
      }
    } else {
      yield entry;
    }
  }
}

function countTools(entries: TurnStatsInput["entries"]) {
  let failedCount = 0;
  const counted = new Set<string>();
  for (const entry of workEntries(entries)) {
    if (typeof entry === "string") {
      counted.add(entry);
      continue;
    }
    if (entry.structuredPayload?.deferredWork) return null;
    switch (entry.itemType ?? entry.structuredPayload?.type) {
      case "command_execution":
      case "file_change":
      case "file_search":
      case "web_search":
      case "dynamic_tool":
        if (counted.has(entry.id)) continue;
        counted.add(entry.id);
        if (isFailedTool(entry)) failedCount++;
    }
  }
  return { toolCount: counted.size, failedCount };
}

function changedFiles(input: TurnStatsInput) {
  if (!input.worktreePath || !input.changes) return null;
  let changed: TurnChanges["totals"] | null = null;
  for (const change of input.changes) {
    const { totals } = turnChanges(change);
    if (totals.count === 0) continue;
    // Two runs can touch the same lines. Their folder snapshots cannot be added.
    if (changed) return null;
    changed = totals;
  }
  return changed;
}

const statsByEntries = new WeakMap<
  TurnStatsInput["entries"],
  {
    readonly input: TurnStatsInput;
    readonly result: TurnStats;
  }
>();

/** Count tools and failures per fold segment; keep whole-turn file changes on the primary fold. */
export function turnStats(input: TurnStatsInput): TurnStats {
  const previous = statsByEntries.get(input.entries);
  if (
    previous &&
    ("durationMs" in input
      ? previous.result.durationMs === input.durationMs
      : "startedAt" in previous.input &&
        previous.input.startedAt === input.startedAt &&
        previous.input.completedAt === input.completedAt) &&
    previous.input.hasGap === input.hasGap &&
    previous.input.worktreePath === input.worktreePath &&
    previous.input.changes === input.changes
  )
    return previous.result;
  const counts = input.hasGap
    ? null
    : previous && !previous.input.hasGap
      ? previous.result
      : countTools(input.entries);
  const duration =
    "durationMs" in input
      ? input.durationMs
      : Date.parse(input.completedAt) - Date.parse(input.startedAt);
  const result = {
    durationMs: duration !== null && Number.isFinite(duration) ? Math.max(0, duration) : null,
    toolCount: counts?.toolCount ?? null,
    failedCount: counts?.failedCount ?? null,
    changes: changedFiles(input),
  };
  statsByEntries.set(input.entries, { input, result });
  return result;
}

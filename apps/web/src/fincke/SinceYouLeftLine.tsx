// apps/web/src/fincke/SinceYouLeftLine.tsx
// the line above the first thing that arrived while the reader was away

import {
  sinceYouLeft,
  type SinceYouLeftLine as LinePlace,
  type ThreadVisitWindow,
} from "@456code/client-runtime/since-you-left";
import {
  historyGapSeamsByRow,
  type ThreadHistoryGapSeam,
} from "@456code/client-runtime/state/threads";
import { part, plural, useGT } from "gt-react";
import { useState } from "react";

import {
  timelineEntryHistoryOrdinal,
  timelineEntryStartsResponse,
  type MessagesTimelineRow,
} from "~/components/chat/MessagesTimeline.logic";
import type { TimelineEntry } from "~/session-logic";
import { THEME_ACCENT } from "./thread-map";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export interface SinceYouLeftRow {
  readonly rowId: string;
  readonly rowIndex: number;
  readonly elapsedMs: number;
}

interface LineInput {
  readonly visit: ThreadVisitWindow | null;
  readonly entries: ReadonlyArray<TimelineEntry>;
  readonly rows: ReadonlyArray<MessagesTimelineRow>;
  readonly gaps: ReadonlyArray<ThreadHistoryGapSeam> | undefined;
  readonly hasMoreHistory: boolean;
}

// Kept per visit, so the line stays put when its reply is edited or the timeline remounts.
const placeByVisit = new WeakMap<ThreadVisitWindow, LinePlace>();

function findPlace(visit: ThreadVisitWindow, input: LineInput): LinePlace | null {
  const { entries, gaps, hasMoreHistory } = input;
  const seams = historyGapSeamsByRow(gaps, entries, timelineEntryHistoryOrdinal);
  return sinceYouLeft(
    visit,
    entries.map((entry, index) =>
      (index === 0 && hasMoreHistory) || seams.has(entry.id)
        ? { ...entry, gapBefore: true }
        : entry,
    ),
  );
}

const isSubagent = (entry: TimelineEntry) =>
  entry.kind === "event" && entry.projectedItem.item.type === "subagent";

/** The closed turn, agent card or working row that stands for entries without a row of their own. */
function holdingRowIndex(
  start: number,
  end: number,
  entries: ReadonlyArray<TimelineEntry>,
  rows: ReadonlyArray<MessagesTimelineRow>,
  rowByEntry: ReadonlyMap<string, number>,
): number {
  const holderByEntry = new Map<string, number>();
  for (const [index, row] of rows.entries()) {
    if (row.kind === "turn-fold" || row.kind === "attempt-fold") {
      if (row.anchorEntryId !== undefined) holderByEntry.set(row.anchorEntryId, index);
      for (const entry of row.hiddenWork ?? []) holderByEntry.set(entry.id, index);
    } else if (row.kind === "event" && row.resourceSummary) {
      holderByEntry.set(row.projectedItem.item.id, index);
    }
  }
  for (const entry of entries.slice(start, end)) {
    const holder = holderByEntry.get(entry.id);
    if (holder !== undefined) return holder;
  }
  // Folds list only their work, so a hidden message or agent is found by what came before it.
  for (let index = start - 1; index >= 0; index--) {
    const entry = entries[index]!;
    const holder =
      holderByEntry.get(entry.id) ??
      (isSubagent(entry) && isSubagent(entries[start]!) ? rowByEntry.get(entry.id) : undefined);
    if (holder !== undefined) return holder;
    if (timelineEntryStartsResponse(entry)) break;
  }
  return entries.slice(start + 1).some(timelineEntryStartsResponse)
    ? -1
    : rows.findIndex((row) => row.kind === "working" && row.agents?.expanded === false);
}

/**
 * Work inside a closed turn is not on screen, so its line goes to the next row that is, or above
 * the turn when nothing follows. A prompt sent after coming back is not something that follows.
 */
function rowIndexFor(
  beforeId: string,
  shownAtMs: number,
  entries: ReadonlyArray<TimelineEntry>,
  rows: ReadonlyArray<MessagesTimelineRow>,
): number {
  const rowByEntry = new Map<string, number>();
  const add = (id: string | undefined, index: number) => {
    if (id !== undefined && !rowByEntry.has(id)) rowByEntry.set(id, index);
  };
  for (const [index, row] of rows.entries()) {
    if (row.kind === "turn-fold" || row.kind === "attempt-fold") {
      add(row.anchorEntryId, index);
      continue;
    }
    add(row.id, index);
    const work =
      "groupedEntries" in row
        ? row.groupedEntries
        : "hiddenWork" in row
          ? row.hiddenWork
          : undefined;
    for (const entry of work ?? []) add(entry.id, index);
    if (row.kind === "event") for (const { item } of row.subagents ?? []) add(item.id, index);
  }
  const start = entries.findIndex(({ id }) => id === beforeId);
  if (start < 0) return -1;
  let end = entries.length;
  for (let index = start; index < end; index++) {
    const entry = entries[index]!;
    const rowIndex = rowByEntry.get(entry.id);
    if (rowIndex === undefined) continue;
    const isPrompt =
      timelineEntryStartsResponse(entry) ||
      (entry.kind === "message" && entry.message.role === "user");
    if (isPrompt && Date.parse(entry.createdAt) > shownAtMs) {
      end = index;
      break;
    }
    // An open group's entries sit in the row under its heading, and the line belongs above both.
    const heading = rows[rowIndex - 1];
    return rows[rowIndex]!.id.endsWith(":details") &&
      heading !== undefined &&
      "groupId" in heading &&
      rows[rowIndex]!.id === `${heading.groupId}:details`
      ? rowIndex - 1
      : rowIndex;
  }
  return holdingRowIndex(start, end, entries, rows, rowByEntry);
}

function createSinceYouLeftProjector() {
  let scannedVisit: ThreadVisitWindow | null = null;
  let scannedKey = "";
  let placedFor: LinePlace | null = null;
  let placedRowsKey = "";
  let placed: SinceYouLeftRow | null = null;
  return (input: LineInput): SinceYouLeftRow | null => {
    const { visit, entries, rows } = input;
    if (visit === null) return null;
    let place = placeByVisit.get(visit) ?? null;
    if (place === null) {
      // Loaded history can reveal a line; streamed text can't, so it never rescans.
      const last = entries.at(-1);
      const key = [
        entries[0]?.id,
        entries.length,
        last?.kind === "message" && last.message.streaming,
        input.hasMoreHistory,
        ...(input.gaps ?? []).map((gap) => gap.seamItemId),
      ].join("\n");
      if (scannedVisit === visit && scannedKey === key) return null;
      scannedVisit = visit;
      scannedKey = key;
      place = findPlace(visit, input);
      if (place === null) return null;
      placeByVisit.set(visit, place);
    }
    const rowsKey = `${rows.length}\n${rows.at(-1)?.id}`;
    if (
      placedFor === place &&
      placedRowsKey === rowsKey &&
      (placed === null || rows[placed.rowIndex]?.id === placed.rowId)
    ) {
      return placed;
    }
    const rowIndex = rowIndexFor(place.beforeId, visit.shownAtMs, entries, rows);
    const row = rows[rowIndex];
    placedFor = place;
    placedRowsKey = rowsKey;
    if (row === undefined) placed = null;
    else if (placed?.rowId !== row.id || placed.rowIndex !== rowIndex) {
      placed = { rowId: row.id, rowIndex, elapsedMs: place.elapsedMs };
    }
    return placed;
  };
}

export function useSinceYouLeftRow(input: LineInput): SinceYouLeftRow | null {
  const [project] = useState(createSinceYouLeftProjector);
  return project(input);
}

function useSinceYouLeftLabel(elapsedMs: number): string {
  const gt = useGT();
  if (elapsedMs >= DAY_MS) {
    const count = Math.floor(elapsedMs / DAY_MS);
    return gt`Since you left, ${plural({ count }, { one: part`${{ count }} day ago`, other: part`${{ count }} days ago` })}`;
  }
  if (elapsedMs >= HOUR_MS) {
    const count = Math.floor(elapsedMs / HOUR_MS);
    return gt`Since you left, ${plural({ count }, { one: part`${{ count }} hour ago`, other: part`${{ count }} hours ago` })}`;
  }
  const count = Math.max(1, Math.floor(elapsedMs / MINUTE_MS));
  return gt`Since you left, ${plural({ count }, { one: part`${{ count }} minute ago`, other: part`${{ count }} minutes ago` })}`;
}

export function SinceYouLeftLine({
  elapsedMs,
  onAttach,
}: {
  readonly elapsedMs: number;
  /** Receives the line as it mounts, before paint. */
  readonly onAttach: (line: HTMLElement | null) => void;
}) {
  const label = useSinceYouLeftLabel(elapsedMs);
  return (
    <div
      ref={onAttach}
      role="separator"
      aria-label={label}
      data-since-you-left
      className="messages-timeline-row-frame"
    >
      <div
        className="chat-content-lane flex items-center gap-3 pt-2 pb-5 text-sm font-medium select-none"
        style={{ color: THEME_ACCENT }}
      >
        <span aria-hidden className="h-px min-w-4 flex-1 bg-current opacity-60" />
        <span className="text-center">{label}</span>
        <span aria-hidden className="h-px min-w-4 flex-1 bg-current opacity-60" />
      </div>
    </div>
  );
}

// apps/web/src/fincke/thread-map.ts
// places messages, approvals, questions and failures on the thread map by row position

import {
  threadMarks,
  type ThreadFailureSource,
  type ThreadMarkKind,
} from "@456code/client-runtime/work-log/thread-marks";

import type { MessagesTimelineRow } from "~/components/chat/MessagesTimeline.logic";

export interface ThreadMapMark {
  readonly id: string;
  readonly kind: Exclude<ThreadMarkKind, "answer">;
  /** What failed, on failures only. */
  readonly failed?: ThreadFailureSource;
  readonly rowId: string;
  readonly rowIndex: number;
  /** The entry the mark points at, which a closed turn or tool group can hide. */
  readonly sourceId: string;
}

export interface PaintedThreadMark {
  readonly mark: ThreadMapMark;
  readonly y: number;
}

// `primary` is a theme's button colour, which Teal Ocean keeps close to its background
export const THEME_ACCENT = "var(--app-theme-accent, var(--primary))";
export const THREAD_MAP_MIN_MARKS = 2;
/** Marks nearer than this share one glyph. */
const MARK_SPACING_PX = 6;
const ROW_HEIGHT_PX = 6;
const MIN_RAIL_HEIGHT_PX = 48;
const MAP_MIN_WIDTH_PX = 24;
// Fits the narrowest lane padding, which a wide HTML preview keeps clear too.
const MAP_MAX_WIDTH_PX = 30;
const MAP_TEXT_GAP_PX = 4;
const PRIORITY = { user: 0, failure: 1, question: 2, approval: 3 } as const;

type RowMark = Omit<ThreadMapMark, "rowIndex">;
const NO_MARKS: ReadonlyArray<RowMark> = [];
const marksByRow = new WeakMap<MessagesTimelineRow, ReadonlyArray<RowMark>>();

function readRowMarks(row: MessagesTimelineRow): ReadonlyArray<RowMark> {
  if (row.kind === "message") {
    // a prompt another agent sent opens a turn too, so previous & next still stop at it
    return row.message.role === "user"
      ? [{ id: `${row.id}:user`, kind: "user", rowId: row.id, sourceId: row.id }]
      : NO_MARKS;
  }
  const hiddenWork = "hiddenWork" in row ? row.hiddenWork : undefined;
  const marks = threadMarks([row], hiddenWork && new Map([[row.id, hiddenWork]])).flatMap(
    ({ kind, failed, rowId, sourceId }): RowMark[] =>
      kind === "answer"
        ? []
        : [{ id: `${rowId}:${kind}`, kind, ...(failed ? { failed } : {}), rowId, sourceId }],
  );
  const failedAgent =
    row.kind === "event"
      ? row.subagents?.find(({ item }) => item.status === "failed")?.item.id
      : undefined;
  return failedAgent !== undefined && !marks.some((mark) => mark.kind === "failure")
    ? [
        ...marks,
        {
          id: `${row.id}:failure`,
          kind: "failure",
          failed: "subagent",
          rowId: row.id,
          sourceId: failedAgent,
        },
      ]
    : marks;
}

function rowMarks(row: MessagesTimelineRow): ReadonlyArray<RowMark> {
  let marks = marksByRow.get(row);
  if (marks === undefined) {
    marks = readRowMarks(row);
    marksByRow.set(row, marks.length === 0 ? NO_MARKS : marks);
  }
  return marks;
}

function sameRowMarks(left: ReadonlyArray<RowMark>, right: ReadonlyArray<RowMark>): boolean {
  return (
    left === right ||
    (left.length === right.length &&
      left.every(
        (mark, index) =>
          mark.id === right[index]?.id &&
          mark.sourceId === right[index]?.sourceId &&
          mark.failed === right[index]?.failed,
      ))
  );
}

/** Keeps the same array until a mark or its position changes, so streamed text redraws nothing. */
export function createThreadMapProjector() {
  let previousRows: ReadonlyArray<MessagesTimelineRow> = [];
  let marks: ReadonlyArray<ThreadMapMark> = [];
  return (rows: ReadonlyArray<MessagesTimelineRow>): ReadonlyArray<ThreadMapMark> => {
    const unchanged =
      rows.length === previousRows.length &&
      rows.every((row, index) => {
        const previous = previousRows[index]!;
        return row === previous || sameRowMarks(rowMarks(row), rowMarks(previous));
      });
    if (!unchanged) {
      marks = rows.flatMap((row, rowIndex) => rowMarks(row).map((mark) => ({ ...mark, rowIndex })));
    }
    previousRows = rows;
    return marks;
  };
}

/** The middle of a row's band. Drawing and clicking both go through here. */
export function threadMapFraction(rowIndex: number, rowCount: number): number {
  return rowCount <= 0 ? 0 : (rowIndex + 0.5) / rowCount;
}

export function threadMapHeight(rowCount: number): string {
  return `min(${Math.max(MIN_RAIL_HEIGHT_PX, rowCount * ROW_HEIGHT_PX)}px, 100%)`;
}

/** The map's width in the space right of the chat text, or 0 when it would touch the text. */
export function threadMapWidth(space: number): number {
  const width = Math.floor(space - MAP_TEXT_GAP_PX);
  return width >= MAP_MIN_WIDTH_PX ? Math.min(width, MAP_MAX_WIDTH_PX) : 0;
}

/** Marks that fit the rail. Yours keep their own lane, and an approval outranks what it covers. */
export function paintThreadMarks(
  marks: ReadonlyArray<ThreadMapMark>,
  rowCount: number,
  railHeight: number,
): PaintedThreadMark[] {
  if (railHeight <= 0) return [];
  const lanes = { user: [] as PaintedThreadMark[], signal: [] as PaintedThreadMark[] };
  for (const mark of marks) {
    const lane = mark.kind === "user" ? lanes.user : lanes.signal;
    const y = threadMapFraction(mark.rowIndex, rowCount) * railHeight;
    const last = lane.at(-1);
    if (last === undefined || y - last.y >= MARK_SPACING_PX) lane.push({ mark, y });
    else if (PRIORITY[mark.kind] > PRIORITY[last.mark.kind]) lane[lane.length - 1] = { mark, y };
  }
  return [...lanes.user, ...lanes.signal];
}

/**
 * The mark nearest the pointer, drawn or sharing another's glyph, so a crowded rail still reaches
 * each one. The pointer's half breaks near ties between the lanes.
 */
export function threadMarkAtPointer(
  marks: ReadonlyArray<ThreadMapMark>,
  rowCount: number,
  railHeight: number,
  pointer: { readonly y: number; readonly onSignalSide: boolean },
): ThreadMapMark | null {
  let nearest: ThreadMapMark | null = null;
  let nearestDistance = Infinity;
  for (const mark of marks) {
    const y = threadMapFraction(mark.rowIndex, rowCount) * railHeight;
    const otherLane = (mark.kind !== "user") !== pointer.onSignalSide;
    const distance = Math.abs(y - pointer.y) + (otherLane ? MARK_SPACING_PX : 0);
    // One row can hold several marks, and the glyph shows the most pressing.
    const outranks =
      mark.rowIndex === nearest?.rowIndex && PRIORITY[mark.kind] > PRIORITY[nearest.kind];
    if (distance < nearestDistance || (distance === nearestDistance && outranks)) {
      nearest = mark;
      nearestDistance = distance;
    }
  }
  return nearest;
}

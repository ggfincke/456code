import type { RunId } from "@456code/contracts/baseSchemas";
import { isCompactionCommandMessage } from "@456code/contracts/orchestrationV2";
import {
  LIVE_ACTIVITY_ROW_ID,
  terminalAnswerIds,
  threadFeedCompactionStandIns,
  threadFeedRowSourceId,
  type ThreadFeedEntry,
} from "@456code/client-runtime/work-log/thread-feed";
import {
  sinceYouLeft,
  type SinceYouLeftLine,
  type ThreadVisitWindow,
} from "@456code/client-runtime/since-you-left";
import { threadMarks, type ThreadMark } from "@456code/client-runtime/work-log/thread-marks";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { threadHasCaughtUpTo } from "@456code/client-runtime/state/threads";
import { resolveUserMessageGrouping } from "@456code/client-runtime/user-message";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type {
  AcknowledgedThreadMessage,
  QueuedThreadMessage,
} from "../../state/thread-outbox-model";

export type PendingThreadFeedEntry = ThreadFeedEntry & {
  readonly pendingMessage?: QueuedThreadMessage;
  readonly acknowledged?: boolean;
};

// An acknowledged row stops being pending once the thread catches up to it,
// even when the feed hides that message (a rolled-back or cancelled run).
export function selectPendingAcknowledgedMessages(
  acknowledged: ReadonlyArray<AcknowledgedThreadMessage>,
  thread: {
    readonly threadKey: string | null;
    readonly queuedMessages: ReadonlyArray<QueuedThreadMessage>;
    readonly sequence: number;
    readonly projectedMessages: ReadonlyArray<{ readonly id: string }> | undefined;
  },
): ReadonlyArray<AcknowledgedThreadMessage> {
  return acknowledged.filter(
    (message) =>
      scopedThreadKey(message.environmentId, message.threadId) === thread.threadKey &&
      !thread.queuedMessages.some((queued) => queued.messageId === message.messageId) &&
      !threadHasCaughtUpTo(message, {
        sequence: thread.sequence,
        messages: thread.projectedMessages,
      }),
  );
}

/**
 * Holds the turn's fold slot while a sent message waits for its run, so the live "Working for"
 * row replaces it in place instead of being inserted.
 */
export interface PendingFoldFeedEntry {
  readonly type: "pending-fold";
  readonly id: string;
  readonly createdAt: string;
  readonly messageId: string;
}

/** Marks the first thing that arrived while the reader was away. */
export interface SinceYouLeftFeedEntry {
  readonly type: "since-you-left";
  readonly id: string;
  readonly createdAt: string;
  readonly elapsedMs: number;
}

/** A row of the thread feed's list. */
export type ThreadFeedRow = PendingThreadFeedEntry | PendingFoldFeedEntry | SinceYouLeftFeedEntry;

function rowSourceId(row: ThreadFeedRow): string | null {
  return row.type === "pending-fold" || row.type === "since-you-left"
    ? null
    : threadFeedRowSourceId(row);
}

export type GroupedThreadFeedRow = ThreadFeedRow & {
  readonly terminalAssistant: boolean;
  readonly failedRun: boolean;
  readonly userMessageGrouping: ReturnType<typeof resolveUserMessageGrouping>;
};

export function createThreadFeedGrouping() {
  const rows = new WeakMap<ThreadFeedRow, GroupedThreadFeedRow>();
  const ungrouped = resolveUserMessageGrouping(undefined, undefined, undefined);
  return (
    feed: ReadonlyArray<ThreadFeedRow>,
    options: {
      readonly workflowOpeningMessageId?: string;
      readonly setupAnchorIndex?: number;
      readonly unfoldedFeed?: ReadonlyArray<ThreadFeedEntry>;
      readonly failedRunIds?: ReadonlySet<RunId>;
    },
  ): ReadonlyArray<GroupedThreadFeedRow> => {
    // Folding can hide the last answer. Only that answer owns the response's footer.
    const terminalAnswers = terminalAnswerIds(
      options.unfoldedFeed ?? feed.filter((entry) => entry.type === "message"),
    );
    const groupingMessage = (index: number) => {
      const entry = feed[index];
      return entry?.type === "message" &&
        entry.message.role === "user" &&
        !isCompactionCommandFeedEntry(entry) &&
        entry.message.id !== options.workflowOpeningMessageId
        ? entry.message
        : undefined;
    };
    return feed.map((entry, index) => {
      const message = groupingMessage(index);
      const grouping =
        message === undefined
          ? ungrouped
          : resolveUserMessageGrouping(
              message,
              index - 1 === options.setupAnchorIndex ? undefined : groupingMessage(index - 1),
              index === options.setupAnchorIndex ? undefined : groupingMessage(index + 1),
            );
      const assistant =
        entry.type === "message" && entry.message.role === "assistant" ? entry.message : null;
      const terminalAssistant = assistant !== null && terminalAnswers.has(assistant.id);
      const failedRun =
        terminalAssistant &&
        assistant.runId !== null &&
        options.failedRunIds?.has(assistant.runId) === true;
      const previous = rows.get(entry);
      if (
        previous?.terminalAssistant === terminalAssistant &&
        previous.failedRun === failedRun &&
        previous.userMessageGrouping.groupedWithPrevious === grouping.groupedWithPrevious &&
        previous.userMessageGrouping.groupedWithNext === grouping.groupedWithNext &&
        previous.userMessageGrouping.continuesSteer === grouping.continuesSteer
      )
        return previous;
      const row = { ...entry, userMessageGrouping: grouping, terminalAssistant, failedRun };
      rows.set(entry, row);
      return row;
    });
  };
}

export function appendPendingThreadMessages(
  presentedFeed: ReadonlyArray<ThreadFeedEntry>,
  feed: ReadonlyArray<ThreadFeedEntry>,
  queuedMessages: ReadonlyArray<QueuedThreadMessage>,
): ReadonlyArray<PendingThreadFeedEntry> {
  if (queuedMessages.length === 0) return presentedFeed;
  const deliveredIds = new Set(
    feed.flatMap((entry) => (entry.type === "message" ? [entry.message.id] : [])),
  );
  return [
    ...presentedFeed.map((entry): PendingThreadFeedEntry => {
      const pendingMessage = queuedMessages.find(
        (message) => message.creation !== undefined && message.messageId === entry.id,
      );
      return pendingMessage ? { ...entry, pendingMessage, acknowledged: false } : entry;
    }),
    ...queuedMessages
      .filter((message) => !deliveredIds.has(message.messageId))
      .map((pendingMessage): PendingThreadFeedEntry => ({
        type: "message",
        id: pendingMessage.messageId,
        createdAt: pendingMessage.createdAt,
        pendingMessage,
        message: {
          id: pendingMessage.messageId,
          role: "user",
          text: pendingMessage.text,
          attachments: [],
          context: pendingMessage.context,
          createdAt: pendingMessage.createdAt,
          updatedAt: pendingMessage.createdAt,
          runId: null,
          streaming: false,
          visibility: "local",
          sourceThreadId: pendingMessage.threadId,
        },
      })),
  ];
}

/**
 * Messages the server accepted but has not projected yet. A new thread's first message stays
 * anchored until the server's copy loads, and keeps its local attachments so its media does
 * not drop out of the feed in between.
 */
export function appendAcceptedThreadMessages(
  feed: ReadonlyArray<ThreadFeedEntry>,
  acknowledged: ReadonlyArray<QueuedThreadMessage>,
  creation: QueuedThreadMessage | null,
): ReadonlyArray<PendingThreadFeedEntry> {
  const accepted =
    creation === null || acknowledged.some((message) => message.messageId === creation.messageId)
      ? acknowledged
      : [...acknowledged, creation];
  if (accepted.length === 0) return feed;
  return appendPendingThreadMessages(feed, feed, accepted).map((entry) =>
    entry.pendingMessage ? { ...entry, acknowledged: true } : entry,
  );
}

/**
 * Ends the feed with the rows a starting run will fill, while its last row is a sent message no
 * run has picked up: the fold slot and the live activity row, under the activity row's own key.
 * The run's rows then replace them in place instead of being inserted.
 */
export function createPendingTurnAppender() {
  let fold: PendingFoldFeedEntry | null = null;
  let activity: Extract<ThreadFeedEntry, { readonly type: "thinking" }> | null = null;
  return (
    feed: ReadonlyArray<PendingThreadFeedEntry>,
    options: { readonly zen: boolean },
    resolve: MessageResolver = mSource,
  ): ReadonlyArray<PendingThreadFeedEntry | PendingFoldFeedEntry> => {
    const last = feed.at(-1);
    if (
      last?.type !== "message" ||
      last.message.role !== "user" ||
      last.pendingMessage === undefined ||
      last.pendingMessage.creation !== undefined ||
      isCompactionCommandMessage(last.message) ||
      feed.some(
        (entry) =>
          (entry.type === "run-fold" && entry.workingSince !== undefined) ||
          entry.type === "thinking",
      )
    ) {
      return feed;
    }
    const label = last.acknowledged ? resolve(msg("Starting…")) : resolve(msg("Sending…"));
    if (activity?.createdAt !== last.createdAt || activity.label !== label) {
      activity = {
        type: "thinking",
        id: LIVE_ACTIVITY_ROW_ID,
        createdAt: last.createdAt,
        runId: null,
        label,
      };
    }
    if (options.zen) return [...feed, activity];
    if (fold?.messageId !== last.id) {
      fold = {
        type: "pending-fold",
        id: `pending-fold:${last.id}`,
        createdAt: last.createdAt,
        messageId: last.id,
      };
    }
    return [...feed, fold, activity];
  };
}

// Kept per visit, so the line stays put when its reply is edited or the feed remounts.
const lineByVisit = new WeakMap<ThreadVisitWindow, SinceYouLeftLine>();

/** Work inside a closed turn has no row, so its line goes above the next row that has one. */
function sinceYouLeftRowIndex(
  beforeId: string,
  feed: ReadonlyArray<ThreadFeedEntry>,
  rows: ReadonlyArray<ThreadFeedRow>,
): number {
  const first = feed.findIndex((entry) => entry.id === beforeId);
  if (first === -1) return -1;
  const unseen = new Set<string>();
  for (let index = first; index < feed.length; index += 1) {
    const entry = feed[index]!;
    unseen.add(entry.id);
    if (entry.type === "activity-group") {
      for (const activity of entry.activities) unseen.add(activity.id);
    }
  }
  const index = rows.findIndex((row) => unseen.has(rowSourceId(row) ?? ""));
  if (index === -1) {
    // A turn without an answer ends the feed closed, with the new work inside it.
    const last = rows.findLastIndex((row) => rowSourceId(row) !== null);
    const row = rows[last];
    return row?.type === "run-fold" && !row.expanded ? last : -1;
  }
  // The live turn's heading has no entry of its own; it belongs with the work right under it.
  const above = rows[index - 1];
  return above?.type === "run-fold" && above.workingSince !== undefined ? index - 1 : index;
}

/** Adds the "Since you left" row. `index` is where it went, or -1. */
export function createSinceYouLeftInserter() {
  let scanned: { readonly visit: ThreadVisitWindow; readonly key: string } | null = null;
  let row: SinceYouLeftFeedEntry | null = null;
  return (
    rows: ReadonlyArray<ThreadFeedRow>,
    input: {
      readonly visit: ThreadVisitWindow | null;
      readonly feed: ReadonlyArray<ThreadFeedEntry>;
      /** Entries with unloaded history right above them. */
      readonly gapEntryIds: ReadonlySet<string>;
    },
  ): { readonly rows: ReadonlyArray<ThreadFeedRow>; readonly index: number } => {
    const { visit, feed, gapEntryIds } = input;
    if (visit === null) return { rows, index: -1 };
    let line = lineByVisit.get(visit);
    if (line === undefined) {
      // Loaded history can reveal a line; work that arrives later can't, so most changes skip this.
      const last = feed.at(-1);
      const key = [
        feed[0]?.id,
        feed.length,
        last?.type === "message" && last.message.streaming,
        ...gapEntryIds,
      ].join("\n");
      if (scanned?.visit === visit && scanned.key === key) return { rows, index: -1 };
      scanned = { visit, key };
      const items =
        gapEntryIds.size === 0
          ? feed
          : feed.map((entry) =>
              gapEntryIds.has(entry.id) ? { ...entry, gapBefore: true } : entry,
            );
      line = sinceYouLeft(visit, items) ?? undefined;
      if (line === undefined) return { rows, index: -1 };
      lineByVisit.set(visit, line);
    }
    const index = sinceYouLeftRowIndex(line.beforeId, feed, rows);
    if (index === -1) return { rows, index };
    const id = `since-you-left:${line.beforeId}`;
    if (row?.id !== id || row.elapsedMs !== line.elapsedMs) {
      row = {
        type: "since-you-left",
        id,
        createdAt: rows[index]!.createdAt ?? "",
        elapsedMs: line.elapsedMs,
      };
    }
    return { rows: [...rows.slice(0, index), row, ...rows.slice(index)], index };
  };
}

export type ThreadFeedJumpDirection = "previous" | "next";

/** Something to stop at: your message, an approval, a question or a failure. */
export type ThreadFeedJumpTarget = ThreadMark & {
  readonly kind: Exclude<ThreadMark["kind"], "answer">;
};

/** The places previous and next stop at, in order. Pass the full feed: rows hide some failures. */
export function threadFeedJumpTargets(
  feed: ReadonlyArray<ThreadFeedEntry>,
): ReadonlyArray<ThreadFeedJumpTarget> {
  return threadMarks(feed).filter((mark): mark is ThreadFeedJumpTarget => mark.kind !== "answer");
}

export type ThreadFeedAdjacentJump =
  | { readonly type: "target"; readonly target: ThreadFeedJumpTarget }
  /** The history above this entry has to load before the next target is known. */
  | { readonly type: "load"; readonly entryId: string }
  | { readonly type: "end" };

/** Orders every entry and activity by one number. Activities share their entry's place in line. */
function feedPositions(feed: ReadonlyArray<ThreadFeedEntry>): ReadonlyMap<string, number> {
  const positions = new Map<string, number>();
  let next = 0;
  const add = (id: string) => {
    if (!positions.has(id)) positions.set(id, next);
  };
  for (const entry of feed) {
    add(entry.id);
    if (entry.type === "activity-group") {
      for (const activity of entry.activities) {
        add(activity.id);
        add(activity.workEntry.id);
        next += 1;
      }
    } else {
      next += 1;
    }
  }
  return positions;
}

// A heading, and a gap above it, come before the work they lead to. A row scrolled past is behind.
const BEFORE_GAP = 0.5;
const BEFORE_HEADING = 0.25;
const PAST_ROW = 0.25;

/** The next or previous target from the row on screen, or from the last target when there is one. */
export function adjacentThreadFeedJump(input: {
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly rows: ReadonlyArray<ThreadFeedRow>;
  readonly direction: ThreadFeedJumpDirection;
  readonly from:
    | { readonly sourceId: string }
    /** `atStart`: the row's top is on the reading line, so the row itself was just reached. */
    | { readonly rowIndex: number; readonly atStart: boolean };
  readonly gapEntryIds: ReadonlySet<string>;
}): ThreadFeedAdjacentJump {
  const { feed, rows, direction, from, gapEntryIds } = input;
  const forward = direction === "next";
  const positions = feedPositions(feed);
  // A stop shown by a compaction's row sits at that row, so no two presses land on it.
  const standIns = threadFeedCompactionStandIns(feed);
  const stopPosition = (sourceId: string) => positions.get(standIns.get(sourceId)?.id ?? sourceId);
  const screenPosition = (rowIndex: number, atStart: boolean) => {
    for (let index = rowIndex; index < rows.length; index += 1) {
      const row = rows[index]!;
      const position = positions.get(rowSourceId(row) ?? "");
      if (position === undefined) continue;
      if (index > rowIndex || row.type === "run-fold" || row.type === "work-toggle") {
        return position - BEFORE_HEADING;
      }
      if (atStart) return position;
      const last = row.type === "activity-group" ? row.activities.at(-1) : undefined;
      return (last ? (positions.get(last.id) ?? position) : position) + PAST_ROW;
    }
    return Infinity;
  };
  const position =
    "sourceId" in from
      ? (stopPosition(from.sourceId) ?? Infinity)
      : screenPosition(from.rowIndex, from.atStart);
  let target: ThreadFeedJumpTarget | undefined;
  let targetPosition: number | undefined;
  for (const candidate of threadFeedJumpTargets(feed)) {
    const at = stopPosition(candidate.sourceId);
    if (at === undefined || (forward ? at <= position : at >= position)) continue;
    if (targetPosition === undefined || (forward ? at < targetPosition : at >= targetPosition)) {
      target = candidate;
      targetPosition = at;
    }
  }
  // History missing between here and the target can hold a nearer one.
  let gap: { readonly entryId: string; readonly at: number } | undefined;
  for (const entryId of gapEntryIds) {
    const at = (positions.get(entryId) ?? NaN) - BEFORE_GAP;
    const between = forward
      ? at > position && at < (targetPosition ?? Infinity)
      : at < position && at > (targetPosition ?? -Infinity);
    if (between && (!gap || (forward ? at < gap.at : at > gap.at))) gap = { entryId, at };
  }
  if (gap) return { type: "load", entryId: gap.entryId };
  return target ? { type: "target", target } : { type: "end" };
}

export function isCompactionCommandFeedEntry(entry: PendingThreadFeedEntry): boolean {
  return (
    entry.type === "message" &&
    entry.pendingMessage === undefined &&
    isCompactionCommandMessage(entry.message)
  );
}

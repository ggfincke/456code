// packages/client-runtime/src/work-log/threadMarks.ts
// maps loaded messages and work to their visible navigation targets

import type { WorkLogPresentationEntry } from "./presentation.ts";
import { isFailedTool } from "./turnStats.ts";

export type ThreadMarkKind = "user" | "approval" | "question" | "failure" | "answer";

/** What a failure mark stands for, since not every failure is a tool. */
export type ThreadFailureSource = "tool" | "compaction" | "subagent" | "error";

export interface ThreadMark {
  readonly kind: ThreadMarkKind;
  /** Set on failures only. */
  readonly failed?: ThreadFailureSource;
  readonly rowId: string;
  readonly rowIndex: number;
  readonly sourceId: string;
}

type MarkWork = WorkLogPresentationEntry & {
  readonly awaitingApproval?: boolean;
  readonly sourceActivityKind?: string;
};

interface MarkSource {
  readonly item: {
    readonly type: string;
    readonly status: string;
    readonly phase?: string | undefined;
    readonly delivery?: string | undefined;
  };
}

/** Web uses kind and groupedEntries, mobile uses type and activities. */
export interface ThreadMarkRow {
  readonly id: string;
  readonly kind?: string;
  readonly type?: string;
  readonly message?: {
    readonly role: string;
    readonly runId?: string | null;
    readonly streaming?: boolean;
    readonly createdBy?: string;
    readonly projectedItem?: MarkSource;
  };
  readonly showAssistantMeta?: boolean;
  readonly assistantMetaBelow?: boolean;
  readonly groupedEntries?: readonly MarkWork[];
  readonly activities?: readonly { readonly workEntry: MarkWork }[];
  readonly projectedItem?: MarkSource;
  readonly awaitingApproval?: boolean;
  readonly expanded?: boolean;
  /** Only a compaction row says this itself. */
  readonly failed?: boolean;
}

type HiddenWork = ReadonlyMap<string, readonly MarkWork[]>;

function terminalReplies(rows: readonly ThreadMarkRow[]) {
  const lastByTurn = new Map<string | number, ThreadMarkRow>();
  let unkeyedTurn = 0;
  for (const row of rows) {
    if ((row.kind ?? row.type) !== "message") continue;
    const { message } = row;
    if (message?.role === "user") unkeyedTurn++;
    if (message?.role !== "assistant") continue;
    const item = (row.projectedItem ?? message.projectedItem)?.item;
    if (item?.delivery !== "async") lastByTurn.set(message.runId ?? unkeyedTurn, row);
  }
  return new Set(lastByTurn.values());
}

function workMark(entry: MarkWork): ThreadMarkKind | null {
  const type = entry.itemType ?? entry.structuredPayload?.type;
  if (entry.awaitingApproval || type === "approval_request") return "approval";
  if (type === "user_input_request") return "question";
  if (type === "notification" || type === "system_notice" || type === "reasoning") return null;
  return isFailedTool(entry) ? "failure" : null;
}

function failureSource(type: string | undefined): ThreadFailureSource {
  return type === "compaction" || type === "subagent" || type === "error" ? type : "tool";
}

function workFailureSource(entry: MarkWork): ThreadFailureSource {
  return entry.sourceActivityKind === "runtime.error"
    ? "error"
    : failureSource(entry.itemType ?? entry.structuredPayload?.type);
}

const marksByRows = new WeakMap<
  readonly ThreadMarkRow[],
  {
    readonly hidden: HiddenWork | undefined;
    readonly marks: readonly ThreadMark[];
  }
>();

/** Key unfiltered hidden work by the closed fold or group that owns it, omitting docked cards. */
export function threadMarks(
  rows: readonly ThreadMarkRow[],
  hidden?: HiddenWork,
): readonly ThreadMark[] {
  const cached = marksByRows.get(rows);
  if (cached && cached.hidden === hidden) return cached.marks;
  // web already identifies terminal replies, including those with a separate footer
  let replies: ReadonlySet<ThreadMarkRow> | undefined;
  const marks: ThreadMark[] = [];
  for (const [rowIndex, row] of rows.entries()) {
    const type = row.kind ?? row.type;
    const item = (row.projectedItem ?? row.message?.projectedItem)?.item;
    const start = marks.length;
    const add = (
      kind: ThreadMarkKind | null,
      sourceId = row.id,
      failed: ThreadFailureSource = "tool",
    ) => {
      if (!kind) return;
      // A closed group is one destination even when several commands failed.
      for (let index = start; index < marks.length; index++) {
        if (marks[index]!.kind === kind) return;
      }
      marks.push({
        rowId: row.id,
        rowIndex,
        kind,
        ...(kind === "failure" ? { failed } : {}),
        sourceId,
      });
    };
    const addWork = (entry: MarkWork) => add(workMark(entry), entry.id, workFailureSource(entry));
    if (type === "message") {
      if (
        row.message?.role === "user" &&
        (!row.message.createdBy || row.message.createdBy === "user")
      )
        add("user");
      if (
        row.message?.role === "assistant" &&
        !row.message.streaming &&
        item?.delivery !== "async" &&
        (item?.phase === undefined || item.phase === "final_answer") &&
        (row.showAssistantMeta === undefined
          ? (replies ??= terminalReplies(rows)).has(row)
          : row.showAssistantMeta || row.assistantMetaBelow)
      )
        add("answer");
    }
    if (row.awaitingApproval) add("approval");
    if (
      row.failed ||
      ((item?.type === "error" || item?.type === "compaction" || item?.type === "subagent") &&
        item.status === "failed")
    )
      add("failure", row.id, row.failed ? "compaction" : failureSource(item?.type));
    if (row.groupedEntries && !row.expanded) {
      for (const entry of row.groupedEntries) addWork(entry);
    }
    if (row.activities) {
      for (const { workEntry } of row.activities) addWork(workEntry);
    }
    const folded = !row.expanded && hidden?.get(row.id);
    if (folded) {
      for (const entry of folded) addWork(entry);
    }
  }
  marksByRows.set(rows, { hidden, marks });
  return marks;
}

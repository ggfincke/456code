// oxlint-disable effecttsgo/global-date -- list rows read the wall clock for labels and snooze menus.
import { type ThreadGroupRow, adjacentGroupMembers } from "./threadGroups.ts";
import type { EnvironmentId, ScopedProjectRef } from "@t3tools/contracts";

import { mFallback, msg, type M } from "gt-i18n";

import { type EnvironmentThreadShell } from "./models.ts";
import { filterVisibleThreadListThreads, resolveThreadListSection } from "./threadList.ts";
import {
  applyPendingThreadOrder,
  reconcilePendingThreadOrder,
  type PendingThreadOrder,
} from "./threadOrder.ts";

import { effectiveSnoozed } from "./threadSettled.ts";
import { sortActiveThreadsByOrderKey, sortPinnedThreadsByOrderKey } from "./threadSort.ts";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  type ThreadListRowStatusInput,
} from "./threadStatus.ts";

/** A queued or drafted task listed above the threads; each app brings its own shape. */
export interface ThreadListPendingTask {
  readonly key: string;
}

/** A row menu entry; structurally an app's native menu action. */
export interface ThreadListMenuAction {
  readonly id?: string;
  readonly title: string;
  readonly image?: string;
}

/** An app's menu action, or a submenu the list layout groups them under. */
export type ThreadListMenuGroup<A> =
  | A
  | {
      id: string;
      title: string;
      image: string;
      subactions: ThreadListMenuGroup<A>[];
    };

/** Compact elapsed time for list rows: "<1m", "5m", "3h", "2d". */
export function relativeTime(
  input: string,
  nowMs: number = Date.now(),
  resolve: M = mFallback,
): string {
  const underAMinute = () =>
    resolve(msg({ context: "compact elapsed time, under one minute" })`<1m`);
  const timestamp = Date.parse(input);
  if (Number.isNaN(timestamp)) {
    return underAMinute();
  }

  const deltaSeconds = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (deltaSeconds < 60) return underAMinute();

  const deltaMinutes = Math.floor(deltaSeconds / 60);
  if (deltaMinutes < 60) {
    return resolve(
      msg({ context: "compact elapsed minutes" })`${{ count: String(deltaMinutes) }}m`,
    );
  }

  const deltaHours = Math.floor(deltaMinutes / 60);
  if (deltaHours < 24) {
    return resolve(msg({ context: "compact elapsed hours" })`${{ count: String(deltaHours) }}h`);
  }

  const deltaDays = Math.floor(deltaHours / 24);
  return resolve(msg({ context: "compact elapsed days" })`${{ count: String(deltaDays) }}d`);
}

export type ThreadListV2Status =
  | "connecting"
  | "reconnecting"
  | "offline"
  | "approval"
  | "input"
  | "working"
  | "waiting"
  | "failed"
  | "limited"
  | "ready";
export type ThreadListV2SwipeAction = "archive" | "settle" | "unsettle" | "snooze" | "unsnooze";

/** The earliest `snoozedUntil` strictly after `nowMs`, in epoch ms. */
export function nextSnoozeWakeAfter(
  threads: ReadonlyArray<{ readonly snoozedUntil?: string | null }>,
  nowMs: number,
): number | null {
  let next: number | null = null;
  for (const thread of threads) {
    if (thread.snoozedUntil == null) continue;
    const wakeAtMs = Date.parse(thread.snoozedUntil);
    if (wakeAtMs > nowMs && (next === null || wakeAtMs < next)) next = wakeAtMs;
  }
  return next;
}

export function getThreadListV2OrderedSection(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly section: "pinned" | "active";
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly now: string;
  readonly delegatedUnderParent?: ReadonlySet<string>;
  readonly settlementEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys?: ReadonlySet<string>;
}): EnvironmentThreadShell[] {
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;
  const visible = filterVisibleThreadListThreads(input.threads, {
    delegatedUnderParent: input.delegatedUnderParent,
  });
  const threads = visible.filter((thread) => {
    const snoozed =
      (input.snoozeEnvironmentIds?.has(thread.environmentId) ?? true) &&
      effectiveSnoozed(thread, { now: input.now });
    const settled =
      (input.settlementEnvironmentIds?.has(thread.environmentId) ?? true) &&
      thread.settledOverride === "settled" &&
      queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) !== true;
    return (
      resolveThreadListSection({ snoozed, settled, pinned: thread.pinnedAt != null }) ===
      input.section
    );
  });
  const ordered =
    input.section === "pinned"
      ? sortPinnedThreadsByOrderKey(threads)
      : sortActiveThreadsByOrderKey(threads, undefined, visible);
  const pending =
    input.pendingOrder?.section === input.section
      ? reconcilePendingThreadOrder(input.pendingOrder, ordered)
      : null;
  // Moves plan against the visible order, which keeps group members together.
  return [
    ...adjacentGroupMembers(
      applyPendingThreadOrder(ordered, input.section, pending),
      input.section !== "pinned",
    ),
  ];
}

export type ThreadListV2Variant = "card" | "slim" | "folder";
export type ProjectFolderDot = "attention" | "failed" | "unread" | "working";

export const PROJECT_FOLDER_PREVIEW_COUNT = 6;

export interface ThreadListV2ProjectFolders {
  readonly groups: ReadonlyArray<{
    readonly key: string;
    readonly memberProjectRefs: ReadonlyArray<ScopedProjectRef>;
    readonly keepEmpty?: boolean;
  }>;
  readonly collapsedKeys: ReadonlySet<string>;
  readonly showAllKeys: ReadonlySet<string>;
}

export interface ThreadListV2ProjectFolder {
  readonly key: string;
  readonly collapsed: boolean;
  readonly startIndex: number;
  readonly rowCount: number;
  readonly hiddenCount: number;
  readonly dot: ProjectFolderDot | null;
  readonly canShowLess: boolean;
}

function resolveProjectFolderDot(
  threads: ReadonlyArray<ThreadListRowStatusInput>,
): ProjectFolderDot | null {
  let hasFailed = false;
  let hasUnread = false;
  let hasWorking = false;
  for (const thread of threads) {
    const status = resolveThreadListRowStatus(thread);
    if (status === "input" || status === "approval" || status === "limited") return "attention";
    if (status === "failed") hasFailed = true;
    else if (status === "ready" && hasUnseenCompletion(thread)) hasUnread = true;
    else if (status === "working" || status === "preparing") hasWorking = true;
  }
  return hasFailed ? "failed" : hasUnread ? "unread" : hasWorking ? "working" : null;
}

/** Group active threads into boring-mode project folders and slice each folder's preview. */
export function buildProjectFolderSections(input: {
  readonly projectFolders: ThreadListV2ProjectFolders;
  readonly activeThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly startIndex: number;
  readonly selectedThreadKey: string | null;
}): {
  readonly folders: ThreadListV2ProjectFolder[];
  readonly visibleThreads: EnvironmentThreadShell[];
} {
  const { groups, collapsedKeys, showAllKeys } = input.projectFolders;
  const groupIndexByProject = new Map<string, number>();
  groups.forEach((group, index) => {
    for (const ref of group.memberProjectRefs) {
      groupIndexByProject.set(`${ref.environmentId}:${ref.projectId}`, index);
    }
  });
  const buckets = groups.map((): EnvironmentThreadShell[] => []);
  for (const thread of input.activeThreads) {
    const idx = groupIndexByProject.get(`${thread.environmentId}:${thread.projectId}`);
    if (idx !== undefined) buckets[idx]!.push(thread);
  }
  const folders: ThreadListV2ProjectFolder[] = [];
  const visibleThreads: EnvironmentThreadShell[] = [];
  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index]!;
    const threads = buckets[index]!;
    if (threads.length === 0 && !group.keepEmpty) continue;
    const collapsed = collapsedKeys.has(group.key);
    const showAll = !collapsed && showAllKeys.has(group.key);
    const previewCount = collapsed ? 0 : PROJECT_FOLDER_PREVIEW_COUNT;
    const tail = threads.slice(previewCount);
    const isSelected = (thread: EnvironmentThreadShell) =>
      `${thread.environmentId}:${thread.id}` === input.selectedThreadKey;
    const hidden = tail.filter((thread) => !isSelected(thread));
    const listsAll = showAll || hidden.length === 0;
    const shown = listsAll
      ? threads
      : [...threads.slice(0, previewCount), ...tail.filter(isSelected)];
    const hiddenThreads = listsAll ? [] : hidden;
    folders.push({
      key: group.key,
      collapsed,
      startIndex: input.startIndex + visibleThreads.length,
      rowCount: shown.length,
      hiddenCount: hiddenThreads.length,
      dot: resolveProjectFolderDot(hiddenThreads),
      canShowLess: showAll && hidden.length > 0,
    });
    visibleThreads.push(...shown);
  }
  return { folders, visibleThreads };
}

export interface ThreadListV2Item {
  readonly outline?: ThreadGroupRow | undefined;
  readonly thread: EnvironmentThreadShell;
  readonly variant: ThreadListV2Variant;
  readonly snoozed: boolean;
  readonly pinned: boolean;
  readonly wokeAt: string | null;
  readonly isLast: boolean;
}

export interface ThreadListV2Layout {
  readonly items: ThreadListV2Item[];
  readonly projectFolders?: ReadonlyArray<ThreadListV2ProjectFolder> | null;
  readonly hiddenSettledCount: number;
  /** The settled rows the shelf may list, before its visible limit. */
  readonly listedSettledThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly workingCount: number;
  readonly workingShelfHeaderIndex: number | null;
  readonly snoozedCount: number;
  readonly snoozedShelfHeaderIndex: number | null;
  readonly settledCount: number;
  readonly settledShelfHeaderIndex: number | null;
  /** Arm a timeout here to repartition at snooze expiry rather than the next minute tick. */
  readonly nextSnoozeWakeAt: string | null;
  /** Threads listed only because their messages match the search. */
  readonly contentOnlyThreadKeys: ReadonlySet<string>;
}

export interface ThreadListV2ThreadListItem {
  readonly type: "v2-thread";
  readonly key: string;
  readonly item: ThreadListV2Item;
  readonly snoozeWakeLabelText: string | undefined;
  readonly timeLabel: string;
  readonly snoozePresetMinute: string | undefined;
  readonly showTrailingDivider: boolean;
  /** Include queued state in item equality; outbox writes do not update thread shells. */
  readonly hasQueuedMessages: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
}

export interface ThreadListV2PendingListItem<
  P extends ThreadListPendingTask = ThreadListPendingTask,
> {
  readonly type: "v2-pending";
  readonly key: string;
  readonly pendingTask: P;
  readonly showPendingDivider: boolean;
  readonly showTrailingDivider: boolean;
}

export interface ThreadListV2WorkingShelfListItem {
  readonly type: "v2-working-shelf";
  readonly key: "v2-working-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListV2SnoozedShelfListItem {
  readonly type: "v2-snoozed-shelf";
  readonly key: "v2-snoozed-shelf";
  readonly count: number;
  readonly expanded: boolean;
  /** Include disabled state in item equality; recycled cells ignore render-closure updates. */
  readonly disabled: boolean;
}

export interface ThreadListV2SettledShelfListItem {
  readonly type: "v2-settled-shelf";
  readonly key: "v2-settled-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListV2ProjectFolderListItem {
  readonly type: "v2-project-folder";
  readonly key: string;
  readonly folderKey: string;
  readonly collapsed: boolean;
  readonly hiddenCount: number;
  readonly dot: ProjectFolderDot | null;
  readonly disabled: boolean;
}

export interface ThreadListV2ProjectFolderMoreListItem {
  readonly type: "v2-project-folder-more";
  readonly key: string;
  readonly folderKey: string;
  readonly hiddenCount: number;
}

export type ThreadListV2ListItem<P extends ThreadListPendingTask = ThreadListPendingTask> =
  | ThreadListV2ThreadListItem
  | ThreadListV2PendingListItem<P>
  | ThreadListV2ProjectFolderListItem
  | ThreadListV2ProjectFolderMoreListItem
  | ThreadListV2WorkingShelfListItem
  | ThreadListV2SnoozedShelfListItem
  | ThreadListV2SettledShelfListItem;

export function spliceProjectFolderListItems<Item>(
  threadItems: ReadonlyArray<Item>,
  activeEnd: number,
  folders: ReadonlyArray<ThreadListV2ProjectFolder>,
  shelfDisabled: boolean,
): Array<Item | ThreadListV2ProjectFolderListItem | ThreadListV2ProjectFolderMoreListItem> {
  const out: Array<
    Item | ThreadListV2ProjectFolderListItem | ThreadListV2ProjectFolderMoreListItem
  > = threadItems.slice(0, folders[0]?.startIndex ?? activeEnd);
  for (const folder of folders) {
    out.push({
      type: "v2-project-folder",
      key: `v2-project-folder:${folder.key}`,
      folderKey: folder.key,
      collapsed: folder.collapsed,
      hiddenCount: folder.hiddenCount,
      dot: folder.dot,
      disabled: shelfDisabled,
    });
    out.push(...threadItems.slice(folder.startIndex, folder.startIndex + folder.rowCount));
    if ((!folder.collapsed && folder.hiddenCount > 0) || folder.canShowLess) {
      out.push({
        type: "v2-project-folder-more",
        key: `v2-project-folder-more:${folder.key}`,
        folderKey: folder.key,
        hiddenCount: folder.collapsed ? 0 : folder.hiddenCount,
      });
    }
  }
  return out;
}

export function projectFolderListItemsAreEqual(
  previous: { readonly type: string },
  item: ThreadListV2ProjectFolderListItem | ThreadListV2ProjectFolderMoreListItem,
): boolean {
  if (item.type === "v2-project-folder") {
    const prev = previous as ThreadListV2ProjectFolderListItem;
    return (
      prev.type === "v2-project-folder" &&
      prev.folderKey === item.folderKey &&
      prev.collapsed === item.collapsed &&
      prev.hiddenCount === item.hiddenCount &&
      prev.dot === item.dot &&
      prev.disabled === item.disabled
    );
  }
  const prev = previous as ThreadListV2ProjectFolderMoreListItem;
  return (
    prev.type === "v2-project-folder-more" &&
    prev.folderKey === item.folderKey &&
    prev.hiddenCount === item.hiddenCount
  );
}

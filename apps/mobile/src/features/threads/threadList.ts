import {
  adjacentGroupMembers,
  threadGroupIcons,
  groupRowsEqual,
  type ThreadGroupRow,
} from "@456code/client-runtime/state/thread-groups";
import { type M, mSource, msg, plural, part as gtPart } from "gt-react-native";
import {
  canSnooze,
  effectiveSnoozed,
  hasQueuedTurnStart,
  pickSnoozePreset,
  QUEUED_TURN_START_GRACE_MS,
  resolveSnoozePresets,
  snoozeWakeLabel,
  threadWokeAt,
  type SnoozePreset,
} from "@456code/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@456code/client-runtime/state/shell";
import { resolveThreadProviderStack } from "@456code/client-runtime/state/models";
import {
  filterSearchableThreads,
  threadSearchMatchKey,
} from "@456code/client-runtime/state/thread-search";
import { foldSearchQuery } from "@456code/shared/paletteSearch";
import {
  createInboxReturnTracker,
  isThreadWorking,
  sortInboxThreadsByReturn,
} from "@456code/client-runtime/state/thread-inbox";
import {
  buildProjectFolderSections,
  createMemoizedSettledThreadSorter,
  deriveThreadListShelves,
  filterVisibleThreadListThreads,
  layoutThreadGroupSection,
  layoutThreadListRowMenuActions,
  partitionThreadList,
  threadGroupHeadingsEqual,
  withThreadGroupHeadings,
  type ThreadListMessageMatches,
  type ThreadListSection,
  type ThreadListGroupHeading,
  type ThreadListGroupHeadingPlacement,
  type ThreadListGroupListItem,
  projectFolderListItemsAreEqual,
  resolveThreadListSection,
  searchThreadList,
  spliceProjectFolderListItems,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
  type ThreadListProjectFolder,
  type ThreadListProjectFolderListItem,
  type ThreadListProjectFolderMoreListItem,
  type ThreadListProjectFolders,
  type ThreadListVariant,
} from "@456code/client-runtime/state/thread-list";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadListStatus,
  resolveThreadNeedsYouTier,
  THREAD_NEEDS_YOU_TIER_RANK,
  type ThreadListStatus,
  type ThreadNeedsYouTier,
} from "@456code/client-runtime/state/thread-status";
import {
  getThreadSortTimestamp,
  sortActiveThreadsByOrderKey,
  resolveSettledThreadTimestamp,
  resolveThreadActivityTimestamp,
  sortPinnedThreadsByOrderKey,
} from "@456code/client-runtime/state/thread-sort";
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import type { SnoozePresetSetting } from "@456code/contracts/settings";

import type { ThreadListProvider } from "../../state/thread-list-environments";
import type { ThreadMoveAvailability } from "./threadOrder";

import {
  formatCompactRelativeElapsed,
  relativeTimeElapsedMs,
} from "@456code/client-runtime/relative-time";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import type { MessageResolver } from "../../i18n/messages";

import {
  applyPendingThreadOrder,
  reconcilePendingThreadOrder,
  type PendingThreadOrder,
} from "./threadOrder";

export const threadListInboxReturns = createInboxReturnTracker();

export function resolveThreadListProviderStack(
  thread: Pick<EnvironmentThreadShell, "providerInstanceHistory" | "modelSelection" | "runtime">,
  providers: ReadonlyArray<ThreadListProvider> | undefined,
): ReadonlyArray<ThreadListProvider> {
  if (providers === undefined) return [];
  const stack = resolveThreadProviderStack(thread).flatMap((instanceId) => {
    const provider = providers.find((candidate) => candidate.instanceId === instanceId);
    return provider === undefined ? [] : [provider];
  });
  const currentInstanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  return stack.at(-1)?.instanceId === currentInstanceId ? stack : [];
}

export type { ThreadListStatus };

/**
 * Presets for a row's snooze menu, read at the list's minute instead of the
 * clock: the compiler keys a row's memo on its inputs, so a clock read inside
 * it would keep the times from the row's first render.
 */
export function resolveThreadListSnoozePresets(
  input: {
    readonly secondary: "snooze" | null;
    readonly now: string;
    readonly presets: ReadonlyArray<SnoozePresetSetting> | undefined;
  },
  resolve: MessageResolver = mSource,
): ReadonlyArray<SnoozePreset> {
  return input.secondary === "snooze"
    ? resolveSnoozePresets(new Date(input.now), presetOptions(input.presets), resolve)
    : [];
}

export function resolveThreadListSnoozePresetsByEnvironment(
  presetsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
  resolve: MessageResolver,
  // Keep the memo keyed to the catalog even if its resolver retains its identity.
  _locale: string,
): ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePreset>> {
  const bySettings = new Map<
    ReadonlyArray<SnoozePresetSetting> | undefined,
    ReadonlyArray<SnoozePreset>
  >();
  const date = new Date(now);
  return new Map(
    Array.from(presetsByEnvironment, ([environmentId, settings]) => {
      let presets = bySettings.get(settings);
      if (!presets) {
        presets = resolveSnoozePresets(date, presetOptions(settings), resolve);
        bySettings.set(settings, presets);
      }
      return [environmentId, presets];
    }),
  );
}

function presetOptions(presets: ReadonlyArray<SnoozePresetSetting> | undefined) {
  return presets ? { presets } : {};
}

export function resolveThreadListSnoozeMenuSelection(
  input: {
    readonly event: string;
    readonly displayedPresets: ReadonlyArray<SnoozePreset>;
    readonly now: Date;
    readonly presets: ReadonlyArray<SnoozePresetSetting> | undefined;
  },
  m: M,
):
  | { readonly _tag: "selected"; readonly preset: SnoozePreset }
  | { readonly _tag: "expired" }
  | { readonly _tag: "not-snooze" } {
  if (!input.event.startsWith("snooze:")) return { _tag: "not-snooze" };
  const preset = pickSnoozePreset({
    shown: input.displayedPresets,
    id: input.event.slice("snooze:".length),
    now: input.now,
    ...presetOptions(input.presets),
    resolve: m,
  });
  return preset ? { _tag: "selected", preset } : { _tag: "expired" };
}

export { layoutThreadListRowMenuActions };

export function resolveThreadListSnoozeGateExpiryMs(
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "latestRun"
    | "latestUserMessageAt"
    | "runtime"
  >,
  options: { readonly now: string },
): number | null {
  if (thread.hasPendingApprovals) return null;
  if (thread.pendingSubagentRequest != null) return null;
  if (!hasQueuedTurnStart(thread, options)) return null;
  const messageAtMs = Date.parse(thread.latestUserMessageAt ?? "");
  if (Number.isNaN(messageAtMs)) return null;
  return messageAtMs + QUEUED_TURN_START_GRACE_MS;
}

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

// Outside search, the clock only changes list membership/order at snooze deadlines.
export function threadListLayoutTime(input: {
  readonly threads: ReadonlyArray<{ readonly snoozedUntil?: string | null }>;
  readonly now: string;
  readonly searchQuery: string;
}) {
  if (input.searchQuery !== "") return input.now;
  const nowMs = Date.parse(input.now);
  if (!Number.isFinite(nowMs)) return input.now;
  let previousWakeAt: number | undefined;
  let nextWakeAt: number | undefined;
  for (const thread of input.threads) {
    if (thread.snoozedUntil == null) continue;
    const wakeAt = Date.parse(thread.snoozedUntil);
    if (!Number.isFinite(wakeAt)) continue;
    if (wakeAt <= nowMs) previousWakeAt = Math.max(previousWakeAt ?? wakeAt, wakeAt);
    else nextWakeAt = Math.min(nextWakeAt ?? wakeAt, wakeAt);
  }
  return new Date(previousWakeAt ?? (nextWakeAt === undefined ? 0 : nextWakeAt - 1)).toISOString();
}

export { THREAD_LIST_SETTLED_INITIAL_COUNT, THREAD_LIST_SETTLED_PAGE_COUNT };

export { hasUnseenCompletion as threadHasUnseenCompletion };

export function resolveThreadListWokeAt(
  thread: EnvironmentThreadShell,
  options: { readonly now: string },
): string | null {
  // Older servers cannot persist an acknowledgement.
  if (thread.lastVisitedAt === undefined || thread.settledOverride === "settled") return null;
  const wokeAt = threadWokeAt(thread, options);
  if (wokeAt === null) return null;
  const wokeAtMs = Date.parse(wokeAt);
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt ?? "");
  return !Number.isNaN(wokeAtMs) && (Number.isNaN(lastVisitedAtMs) || lastVisitedAtMs < wokeAtMs)
    ? wokeAt
    : null;
}

// Older servers (lastVisitedAt undefined) cannot persist a read, so their failures stay seen.
function threadHasUnseenFailure(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "lastVisitedAt">,
): boolean {
  if (thread.latestRun?.status !== "failed" || thread.lastVisitedAt === undefined) return false;
  if (thread.lastVisitedAt === null) return true;
  const completedAtMs = Date.parse(thread.latestRun.completedAt ?? "");
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(completedAtMs) || Number.isNaN(lastVisitedAtMs)) return true;
  return completedAtMs > lastVisitedAtMs;
}

/** What Mark read clears; `wokeAt` comes from `resolveThreadListWokeAt`. */
export function threadIsUnread(thread: EnvironmentThreadShell, wokeAt: string | null): boolean {
  return hasUnseenCompletion(thread) || threadHasUnseenFailure(thread) || wokeAt !== null;
}

export function resolveThreadListNeedsYouTier(
  thread: EnvironmentThreadShell,
  wokeAt: string | null,
): ThreadNeedsYouTier | null {
  const tier = resolveThreadNeedsYouTier(thread, wokeAt);
  // an older server can't record that a failure was opened, so it would stay here for good
  return tier === "failed" && thread.lastVisitedAt === undefined ? null : tier;
}

export { resolveThreadListStatus, resolveThreadListRowStatus };

export function threadListShowMoreAccessibilityLabel(
  hiddenCount: number,
  resolve: MessageResolver = mSource,
): string {
  return resolve(
    msg`${plural(
      { count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) },
      {
        one: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more archived thread`,
        other: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more archived threads`,
      },
    )}`,
  );
}

export function threadListRowAccessibilityLabel(
  input: {
    readonly title: string;
    readonly variant: ThreadListVariant;
    readonly woke: boolean;
    readonly statusLabel: string | undefined;
    readonly timeLabel: string;
    readonly snoozeWakeLabel: string | undefined;
    readonly providerNameLabel: string | null;
    readonly hasQueuedMessages: boolean;
    readonly regeneratingTitle: boolean;
    /** fincke: what a project row shows beside its status, such as its branch and time. */
    readonly details?: ReadonlyArray<string | null>;
  },
  resolve: MessageResolver = mSource,
): string {
  // Mirrors the row's meta line: a card shows Woke, else its status, else the time.
  const meta =
    input.variant === "slim"
      ? (input.snoozeWakeLabel ?? input.timeLabel)
      : input.woke
        ? resolve(msg({ context: "thread came back from snooze" })`Woke`)
        : (input.statusLabel ?? input.timeLabel);
  // Leaves out empty parts, such as a ready row's time label while its Done is hidden.
  return [
    input.title,
    meta,
    ...(input.details ?? []),
    input.providerNameLabel,
    input.hasQueuedMessages ? resolve(msg("messages queued to send")) : null,
    input.regeneratingTitle ? resolve(msg("regenerating title")) : null,
  ]
    .filter(Boolean)
    .join(", ");
}

export function getThreadListOrderedSection(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly section: "pinned" | "active";
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly now: string;
  readonly delegatedUnderParent?: ReadonlySet<string>;
  readonly queuedThreadKeys?: ReadonlySet<string>;
}): EnvironmentThreadShell[] {
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;
  const visible = filterVisibleThreadListThreads(input.threads, {
    delegatedUnderParent: input.delegatedUnderParent,
  });
  const threads = visible.filter((thread) => {
    const snoozed = effectiveSnoozed(thread, { now: input.now });
    const settled =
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

export interface ThreadListItem {
  readonly outline?: ThreadGroupRow | undefined;
  /** The last row its group's heading lists. */
  readonly groupEnd?: boolean;
  /** Its group holds the selected thread. */
  readonly groupActive?: boolean;
  readonly thread: EnvironmentThreadShell;
  readonly variant: ThreadListVariant;
  readonly snoozed: boolean;
  readonly pinned: boolean;
  readonly wokeAt: string | null;
  readonly isLast: boolean;
}

export interface ThreadListLayout {
  readonly items: ThreadListItem[];
  readonly projectFolders?: ReadonlyArray<ThreadListProjectFolder> | null;
  /** fincke: every listed thread, in any section, for the counts on project headers. */
  readonly visibleThreads?: ReadonlyArray<EnvironmentThreadShell>;
  readonly hiddenSettledCount: number;
  /** The settled rows the shelf may list, before its visible limit. */
  readonly listedSettledThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly needsYouCount: number;
  /** The Needs you threads with an open request, by the threads tab badge's rule. */
  readonly needsYouWaitingCount: number;
  readonly needsYouHeaderIndex: number | null;
  readonly needsYouEndIndex: number | null;
  readonly needsYouGroupHeadings?: ReadonlyArray<ThreadListGroupHeadingPlacement>;
  /** The Needs you tier of the selected thread, so the list can hold it there while it is open. */
  readonly selectedNeedsYouTier: ThreadNeedsYouTier | null;
  readonly workingCount: number;
  readonly workingShelfHeaderIndex: number | null;
  /** fincke: Working sits between pinned and active, so active rows start here. */
  readonly workingShelfEndIndex: number | null;
  readonly snoozedCount: number;
  readonly snoozedShelfHeaderIndex: number | null;
  readonly settledCount: number;
  readonly settledShelfHeaderIndex: number | null;
  /** Arm a timeout here to repartition at snooze expiry rather than the next minute tick. */
  readonly nextSnoozeWakeAt: string | null;
  /** Threads listed only because their messages match the search. */
  readonly contentOnlyThreadKeys: ReadonlySet<string>;
  /** In list order. */
  readonly groupHeadings?: ReadonlyArray<ThreadListGroupHeadingPlacement>;
}

export interface ThreadListThreadRow {
  readonly type: "list-thread";
  readonly key: string;
  readonly item: ThreadListItem;
  readonly snoozeWakeLabelText: string | undefined;
  readonly timeLabel: string;
  readonly snoozePresetMinute: string | undefined;
  readonly showTrailingDivider: boolean;
  /** fincke: The first active row below the Working shelf carries an Active heading. */
  readonly showActiveHeading: boolean;
  /** Include queued state in item equality; outbox writes do not update thread shells. */
  readonly hasQueuedMessages: boolean;
  readonly reorderSupported: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
}

export interface ThreadListPendingListItem {
  readonly type: "list-pending";
  readonly key: string;
  readonly pendingTask: PendingNewTask;
  readonly showPendingDivider: boolean;
  readonly showTrailingDivider: boolean;
}

export interface ThreadListNeedsYouListItem {
  readonly type: "list-needs-you";
  readonly key: "list-needs-you";
  readonly count: number;
  readonly waitingCount: number;
}

export interface ThreadListWorkingShelfListItem {
  readonly type: "list-working-shelf";
  readonly key: "list-working-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListSnoozedShelfListItem {
  readonly type: "list-snoozed-shelf";
  readonly key: "list-snoozed-shelf";
  readonly count: number;
  readonly expanded: boolean;
  /** Include disabled state in item equality; recycled cells ignore render-closure updates. */
  readonly disabled: boolean;
}

export interface ThreadListSettledShelfListItem {
  readonly type: "list-settled-shelf";
  readonly key: "list-settled-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export type ThreadListRowItem =
  | ThreadListThreadRow
  | ThreadListGroupListItem
  | ThreadListPendingListItem
  | ThreadListNeedsYouListItem
  | ThreadListProjectFolderListItem
  | ThreadListProjectFolderMoreListItem
  | ThreadListWorkingShelfListItem
  | ThreadListSnoozedShelfListItem
  | ThreadListSettledShelfListItem;

export function isThreadListRowItem(value: { readonly type: string }): value is ThreadListRowItem {
  return (
    value.type === "list-thread" ||
    value.type === "list-group" ||
    value.type === "list-pending" ||
    value.type === "list-needs-you" ||
    value.type === "list-project-folder" ||
    value.type === "list-project-folder-more" ||
    value.type === "list-working-shelf" ||
    value.type === "list-snoozed-shelf" ||
    value.type === "list-settled-shelf"
  );
}

/** Compare rebuilt items by content so minute ticks and partition runs do not re-render every mounted row. */
export function threadListRowsAreEqual(
  previous: ThreadListRowItem,
  item: ThreadListRowItem,
): boolean {
  switch (item.type) {
    case "list-thread":
      return (
        previous.type === "list-thread" &&
        previous.key === item.key &&
        previous.item.thread === item.item.thread &&
        groupRowsEqual(previous.item.outline, item.item.outline) &&
        previous.item.groupEnd === item.item.groupEnd &&
        previous.item.groupActive === item.item.groupActive &&
        previous.item.variant === item.item.variant &&
        previous.item.snoozed === item.item.snoozed &&
        previous.item.pinned === item.item.pinned &&
        previous.item.wokeAt === item.item.wokeAt &&
        previous.snoozeWakeLabelText === item.snoozeWakeLabelText &&
        previous.timeLabel === item.timeLabel &&
        previous.snoozePresetMinute === item.snoozePresetMinute &&
        previous.showTrailingDivider === item.showTrailingDivider &&
        previous.showActiveHeading === item.showActiveHeading &&
        previous.hasQueuedMessages === item.hasQueuedMessages &&
        previous.reorderSupported === item.reorderSupported &&
        previous.canMoveUp === item.canMoveUp &&
        previous.canMoveDown === item.canMoveDown
      );
    case "list-group":
      return (
        previous.type === "list-group" &&
        previous.sharedWakeLabelText === item.sharedWakeLabelText &&
        threadGroupHeadingsEqual(previous.heading, item.heading)
      );
    case "list-pending":
      return (
        previous.type === "list-pending" &&
        previous.key === item.key &&
        previous.pendingTask === item.pendingTask &&
        previous.showPendingDivider === item.showPendingDivider &&
        previous.showTrailingDivider === item.showTrailingDivider
      );
    case "list-needs-you":
      return (
        previous.type === "list-needs-you" &&
        previous.count === item.count &&
        previous.waitingCount === item.waitingCount
      );
    case "list-project-folder":
    case "list-project-folder-more":
      return projectFolderListItemsAreEqual(previous, item);
    case "list-working-shelf":
      return (
        previous.type === "list-working-shelf" &&
        previous.count === item.count &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled
      );
    case "list-snoozed-shelf":
      return (
        previous.type === "list-snoozed-shelf" &&
        previous.count === item.count &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled
      );
    case "list-settled-shelf":
      return (
        previous.type === "list-settled-shelf" &&
        previous.count === item.count &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled
      );
  }
}

// Shells are replaced on change, so a shell's status checks and parsed label time stay valid.
const threadTimeLabelSources = new WeakMap<
  EnvironmentThreadShell,
  {
    readonly variant: ThreadListVariant;
    readonly snoozed: boolean;
    readonly timeOnStatusRows: boolean;
    readonly timestamp: number | null;
  }
>();

/** The epoch ms a row's time label counts from, or null when its status replaces the label. */
function threadTimeLabelTimestamp(
  thread: EnvironmentThreadShell,
  variant: ThreadListVariant,
  snoozed: boolean,
  timeOnStatusRows: boolean,
): number | null {
  const cached = threadTimeLabelSources.get(thread);
  if (
    cached?.variant === variant &&
    cached.snoozed === snoozed &&
    cached.timeOnStatusRows === timeOnStatusRows
  )
    return cached.timestamp;
  const timestamp =
    !timeOnStatusRows &&
    variant !== "slim" &&
    (resolveThreadListRowStatus(thread) !== "ready" || hasUnseenCompletion(thread))
      ? null
      : Date.parse(
          (variant === "slim" && !snoozed ? resolveSettledThreadTimestamp(thread) : null) ??
            resolveThreadActivityTimestamp(thread) ??
            thread.createdAt,
        );
  threadTimeLabelSources.set(thread, { variant, snoozed, timeOnStatusRows, timestamp });
  return timestamp;
}

/**
 * Resolves row time labels for one list build. Rows share few distinct elapsed times, so each
 * is translated once per resolver; make a new one per build so the clock and language stay current.
 */
function createThreadListTimeLabelResolver(resolve: M, timeOnStatusRows: boolean) {
  const elapsedLabels = new Map<number, string>();
  return (item: ThreadListItem, showSnoozeWakeLabel: boolean): string => {
    if (
      showSnoozeWakeLabel ||
      (!timeOnStatusRows && item.variant !== "slim" && item.wokeAt !== null)
    )
      return "";
    const timestamp = threadTimeLabelTimestamp(
      item.thread,
      item.variant,
      item.snoozed,
      timeOnStatusRows,
    );
    if (timestamp === null) return "";
    const elapsedMs = relativeTimeElapsedMs(timestamp);
    if (elapsedMs === null) return "";
    let label = elapsedLabels.get(elapsedMs);
    if (label === undefined) {
      label = formatCompactRelativeElapsed(elapsedMs, resolve);
      elapsedLabels.set(elapsedMs, label);
    }
    return label;
  };
}

export function buildThreadListRowItems(input: {
  readonly items: ReadonlyArray<ThreadListItem>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly needsYouCount?: number;
  readonly needsYouWaitingCount?: number;
  readonly needsYouHeaderIndex?: number | null;
  readonly needsYouEndIndex?: number | null;
  readonly needsYouGroupHeadings?: ThreadListLayout["needsYouGroupHeadings"];
  readonly projectFolders?: ThreadListLayout["projectFolders"];
  readonly workingCount?: number;
  readonly workingShelfExpanded?: boolean;
  readonly workingShelfHeaderIndex?: number | null;
  readonly workingShelfEndIndex?: number | null;
  readonly snoozedCount?: number;
  readonly snoozedShelfExpanded?: boolean;
  readonly snoozedShelfHeaderIndex?: number | null;
  readonly settledCount?: number;
  readonly settledShelfExpanded?: boolean;
  readonly settledShelfHeaderIndex?: number | null;
  readonly snoozeLabelNow?: string;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly pinReorderEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys?: ReadonlySet<string>;
  readonly moveAvailability?: ReadonlyMap<string, ThreadMoveAvailability>;
  readonly shelfPreferencesLoading?: boolean;
  // fincke: compact sidebar rows show the time beside a status glyph instead of a label
  readonly timeOnStatusRows?: boolean;
  readonly groupHeadings?: ThreadListLayout["groupHeadings"];
  readonly resolve?: MessageResolver;
}): ThreadListRowItem[] {
  const resolve = input.resolve ?? mSource;
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;
  const headings = input.groupHeadings ?? [];
  // A Snoozed heading that shows one wake time for its rows replaces their own labels.
  const sharedWakeGroups = new Set(
    headings.flatMap(({ heading }) => (heading.sharedWakeAt !== null ? [heading.group.id] : [])),
  );
  const resolveTimeLabel = createThreadListTimeLabelResolver(
    resolve,
    input.timeOnStatusRows === true,
  );
  const threadItems = input.items.map((item): ThreadListRowItem => {
    const snoozeWakeLabelText =
      item.snoozed &&
      item.thread.snoozedUntil != null &&
      input.snoozeLabelNow !== undefined &&
      !(item.thread.group && sharedWakeGroups.has(item.thread.group.id))
        ? snoozeWakeLabel(item.thread.snoozedUntil, { now: input.snoozeLabelNow }, resolve)
        : undefined;
    // Put the clock on items so recycler equality limits ticks to rows displaying snooze preset times.
    const snoozePresetMinute =
      !item.snoozed &&
      input.snoozeLabelNow !== undefined &&
      (input.snoozeEnvironmentIds?.has(item.thread.environmentId) ?? true) &&
      canSnooze(item.thread, { now: input.snoozeLabelNow })
        ? input.snoozeLabelNow
        : undefined;
    const move =
      item.variant === "card"
        ? input.moveAvailability?.get(`${item.thread.environmentId}:${item.thread.id}`)
        : undefined;
    // fincke: active threads sort by last activity, so only pinned rows reorder
    const reorderSupported =
      !item.snoozed &&
      item.pinned &&
      input.pinReorderEnvironmentIds?.has(item.thread.environmentId) === true;
    return {
      type: "list-thread",
      key: `list-thread:${item.thread.environmentId}:${item.thread.id}`,
      item,
      snoozeWakeLabelText,
      timeLabel: resolveTimeLabel(item, snoozeWakeLabelText !== undefined),
      snoozePresetMinute,
      showTrailingDivider: false,
      showActiveHeading: false,
      hasQueuedMessages:
        queuedThreadKeys?.has(`${item.thread.environmentId}:${item.thread.id}`) === true,
      reorderSupported,
      canMoveUp: move?.canMoveUp === true,
      canMoveDown: move?.canMoveDown === true,
    };
  });
  const pendingItems = input.pendingTasks.map((pendingTask, index): ThreadListRowItem => ({
    type: "list-pending",
    key: `list-${pendingTask.key}`,
    pendingTask,
    showPendingDivider: index === 0,
    showTrailingDivider: false,
  }));
  const needsYouCount = input.needsYouCount ?? 0;
  const needsYouHeaderIndex = needsYouCount > 0 ? (input.needsYouHeaderIndex ?? null) : null;
  const needsYouEnd =
    needsYouHeaderIndex === null
      ? null
      : (input.needsYouEndIndex ?? needsYouHeaderIndex + needsYouCount);
  const needsYouHeadings = input.needsYouGroupHeadings ?? [];
  const workingCount = input.workingCount ?? 0;
  const workingShelfHeaderIndex = input.workingShelfHeaderIndex ?? null;
  const snoozedCount = input.snoozedCount ?? 0;
  const snoozedShelfHeaderIndex = input.snoozedShelfHeaderIndex ?? null;
  const settledCount = input.settledCount ?? 0;
  const settledShelfHeaderIndex = input.settledShelfHeaderIndex ?? null;
  const snoozedEnd = settledShelfHeaderIndex ?? threadItems.length;
  const activeEnd = snoozedShelfHeaderIndex ?? snoozedEnd;
  const shelfDisabled = input.shelfPreferencesLoading === true;
  const toGroupItem = (heading: ThreadListGroupHeading): ThreadListGroupListItem => ({
    type: "list-group",
    key: `list-${heading.key}`,
    heading,
    sharedWakeLabelText:
      heading.sharedWakeAt !== null && input.snoozeLabelNow !== undefined
        ? snoozeWakeLabel(heading.sharedWakeAt, { now: input.snoozeLabelNow }, resolve)
        : undefined,
  });
  const section = (start: number, end: number, sections: ReadonlyArray<ThreadListSection>) =>
    withThreadGroupHeadings(threadItems, start, end, headings, sections, toGroupItem);
  const folders = input.projectFolders;
  // fincke: order is pinned, Needs you, Working shelf, active; w/o either pinned & active are contiguous
  const hasTopShelves =
    needsYouHeaderIndex !== null || (workingShelfHeaderIndex !== null && workingCount > 0);
  const activeStart =
    workingShelfHeaderIndex === null
      ? (needsYouEnd ?? 0)
      : (input.workingShelfEndIndex ?? workingShelfHeaderIndex);
  const foldersStart = folders?.[0]?.startIndex ?? activeEnd;
  const pinnedEnd =
    folders != null || hasTopShelves
      ? (needsYouHeaderIndex ?? workingShelfHeaderIndex ?? (folders != null ? foldersStart : 0))
      : 0;
  const result: ThreadListRowItem[] = [
    ...pendingItems,
    ...(pinnedEnd > 0 ? section(0, pinnedEnd, ["pinned"]) : []),
  ];
  let workingEndResultIndex = -1;
  if (needsYouHeaderIndex !== null && needsYouEnd !== null) {
    result.push({
      type: "list-needs-you",
      key: "list-needs-you",
      count: needsYouCount,
      waitingCount: input.needsYouWaitingCount ?? 0,
    });
    result.push(
      ...withThreadGroupHeadings(
        threadItems,
        needsYouHeaderIndex,
        needsYouEnd,
        needsYouHeadings,
        ["active"],
        toGroupItem,
      ),
    );
    if (folders == null && workingShelfHeaderIndex === null && activeStart < activeEnd) {
      workingEndResultIndex = result.length;
    }
  }
  if (workingShelfHeaderIndex !== null && workingCount > 0) {
    result.push({
      type: "list-working-shelf",
      key: "list-working-shelf",
      count: workingCount,
      expanded: input.workingShelfExpanded === true,
      disabled: shelfDisabled,
    });
    result.push(...section(workingShelfHeaderIndex, activeStart, ["working"]));
    if (folders == null && activeStart < activeEnd) workingEndResultIndex = result.length;
  }
  // folders list every active row, below Needs you & Working when those are lifted out of them
  result.push(
    ...(folders != null
      ? spliceProjectFolderListItems(threadItems, activeEnd, folders, shelfDisabled).slice(
          foldersStart,
        )
      : section(activeStart, activeEnd, hasTopShelves ? ["active"] : ["pinned", "active"])),
  );
  if (snoozedShelfHeaderIndex !== null && snoozedCount > 0) {
    result.push({
      type: "list-snoozed-shelf",
      key: "list-snoozed-shelf",
      count: snoozedCount,
      expanded: input.snoozedShelfExpanded === true,
      disabled: shelfDisabled,
    });
    result.push(...section(snoozedShelfHeaderIndex, snoozedEnd, ["snoozed"]));
  }
  if (settledShelfHeaderIndex !== null && settledCount > 0) {
    result.push({
      type: "list-settled-shelf",
      key: "list-settled-shelf",
      count: settledCount,
      expanded: input.settledShelfExpanded !== false,
      disabled: shelfDisabled,
    });
    result.push(...section(settledShelfHeaderIndex, threadItems.length, ["settled"]));
  }
  return result.map((entry, index) => {
    if (entry.type !== "list-thread" && entry.type !== "list-pending") return entry;
    const next = result[index + 1];
    // the Active heading closes Needs you or the Working shelf, so its last row drops the divider
    const showTrailingDivider =
      index + 1 !== workingEndResultIndex &&
      (next?.type === "list-thread" || (next?.type === "list-pending" && !next.showPendingDivider));
    if (entry.type === "list-pending") {
      return showTrailingDivider === entry.showTrailingDivider
        ? entry
        : { ...entry, showTrailingDivider };
    }
    const showActiveHeading = index === workingEndResultIndex;
    return showTrailingDivider === entry.showTrailingDivider &&
      showActiveHeading === entry.showActiveHeading
      ? entry
      : { ...entry, showTrailingDivider, showActiveHeading };
  });
}

interface RankedThread {
  readonly thread: EnvironmentThreadShell;
  readonly rank: number;
}

// a group sorts as one block, so each lifted member sorts by its own return instead
function sortNeedsYouByReturn(
  ranked: ReadonlyArray<RankedThread>,
  returnedAt: ((thread: EnvironmentThreadShell) => number | undefined) | undefined,
): ReadonlyArray<RankedThread> {
  const ungrouped = new Map(
    ranked.map((entry) => [
      entry.thread.group ? { ...entry.thread, group: null } : entry.thread,
      entry,
    ]),
  );
  return sortInboxThreadsByReturn([...ungrouped.keys()], returnedAt).map((thread) =>
    ungrouped.get(thread)!,
  );
}

// desktop's order inside a project
function sortByLatestMessage(threads: ReadonlyArray<EnvironmentThreadShell>) {
  return threads
    .map((thread) => ({ thread, at: getThreadSortTimestamp(thread, "updated_at") }))
    .sort((left, right) => (left.at === right.at ? 0 : right.at > left.at ? 1 : -1))
    .map(({ thread }) => thread);
}

const sortSettledThreadsReusingLast = createMemoizedSettledThreadSorter<EnvironmentThreadShell>();

export function buildThreadListItems(input: {
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly delegatedUnderParent?: ReadonlySet<string>;
  readonly searchQuery: string;
  readonly messageMatches?: ThreadListMessageMatches;
  readonly projectTitleByKey?: ReadonlyMap<string, string>;
  readonly environmentLabelById?: ReadonlyMap<EnvironmentId, string>;
  readonly settledLimit?: number;
  readonly now: string;
  readonly workingShelfEnabled?: boolean;
  readonly workingShelfExpanded?: boolean;
  readonly projectFolders?: ThreadListProjectFolders | null;
  /** fincke: Needs you and Working list above the folders, and their threads leave them. */
  readonly liftAboveFolders?: boolean;
  readonly isWorking?: (thread: EnvironmentThreadShell) => boolean;
  readonly inboxReturnAt?: (thread: EnvironmentThreadShell) => number | undefined;
  readonly snoozedShelfExpanded?: boolean;
  readonly settledShelfExpanded?: boolean;
  readonly selectedThreadKey?: string | null;
  /** Keeps the selected thread in Needs you at this tier once opening it marks it read. */
  readonly selectedNeedsYouHold?: ThreadNeedsYouTier | null;
  readonly queuedThreadKeys?: ReadonlySet<string>;
  /** Whether the shelf may list a settled row yet; older settled rows load in pages. */
  readonly isListedSettled?: (thread: EnvironmentThreadShell) => boolean;
  /** Settled threads in scope that are not local (older settled threads not loaded). */
  readonly unloadedSettledCount?: number;
  /** Groups toggled away from how their section starts (see threadGroupCollapseKey). */
  readonly toggledGroupKeys?: ReadonlySet<string>;
}): ThreadListLayout {
  const now = input.now;
  const pending =
    input.pendingOrder == null
      ? null
      : reconcilePendingThreadOrder(
          input.pendingOrder,
          getThreadListOrderedSection({
            ...input,
            section: input.pendingOrder.section,
            pendingOrder: null,
          }),
        );
  const scopedProjectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`))
    : null;
  const projectFolders = input.projectFolders ?? null;
  const lifted = projectFolders !== null && input.liftAboveFolders === true;
  const workingShelfEnabled = input.workingShelfEnabled === true && projectFolders === null;
  const partition = partitionThreadList({
    threads: input.threads,
    now,
    environmentId: input.environmentId,
    scopedProjectKeys,
    delegatedUnderParent: input.delegatedUnderParent,
    queuedThreadKeys: input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined,
    workingShelfEnabled,
    sortActiveBySend: projectFolders !== null,
    isWorking: input.isWorking,
    inboxReturnAt: input.inboxReturnAt,
    sortSettled: sortSettledThreadsReusingLast,
  });

  if (foldSearchQuery(input.searchQuery).length > 0) {
    // Searching lists every match by rank across shelves, as the palette and
    // the web sidebar do, then threads listed for their messages in the
    // server's order. Each row keeps its shelf's look.
    const { results, contentMatches } = searchThreadList(
      filterSearchableThreads(partition.searchableThreads),
      input.searchQuery,
      input.messageMatches,
      Date.parse(now),
      {
        ...(input.projectTitleByKey === undefined
          ? {}
          : {
              projectTitleOf: (thread) =>
                input.projectTitleByKey?.get(`${thread.environmentId}:${thread.projectId}`) ?? null,
            }),
        ...(input.environmentLabelById === undefined
          ? {}
          : {
              environmentLabelOf: (thread) =>
                input.environmentLabelById?.get(thread.environmentId) ?? null,
            }),
      },
    );
    const contentOnlyThreadKeys = new Set(
      contentMatches.map((thread) =>
        threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
      ),
    );
    const slim = new Set([...partition.snoozedThreads, ...partition.settledThreads]);
    const snoozedThreads = new Set(partition.snoozedThreads);
    const pinnedThreads = new Set(partition.pinnedThreads);
    return {
      items: results.map((thread, index) => ({
        thread,
        variant: slim.has(thread) ? "slim" : "card",
        snoozed: snoozedThreads.has(thread),
        pinned: pinnedThreads.has(thread),
        wokeAt: slim.has(thread) ? null : resolveThreadListWokeAt(thread, { now }),
        isLast: index === results.length - 1,
      })),
      hiddenSettledCount: 0,
      listedSettledThreads: [],
      needsYouCount: 0,
      needsYouWaitingCount: 0,
      needsYouHeaderIndex: null,
      needsYouEndIndex: null,
      selectedNeedsYouTier: null,
      workingCount: 0,
      workingShelfHeaderIndex: null,
      workingShelfEndIndex: null,
      snoozedCount: 0,
      snoozedShelfHeaderIndex: null,
      settledCount: 0,
      settledShelfHeaderIndex: null,
      nextSnoozeWakeAt: partition.nextSnoozeWakeAt,
      contentOnlyThreadKeys,
    };
  }

  // A pending reorder can split a group, so its members are put back together.
  const orderedPinned = adjacentGroupMembers(
    applyPendingThreadOrder(partition.pinnedThreads, "pinned", pending),
  );
  const selectedThreadKey = input.selectedThreadKey ?? null;
  let selectedNeedsYouTier: ThreadNeedsYouTier | null = null;
  const needsYou: RankedThread[] = [];
  const orderedActive: EnvironmentThreadShell[] = [];
  const liftedWorking: EnvironmentThreadShell[] = [];
  const isLiftedWorking =
    lifted && input.workingShelfEnabled === true ? (input.isWorking ?? isThreadWorking) : null;
  // active threads always sort by last activity, so there is no manual active order to keep
  const activeByReturn =
    workingShelfEnabled || projectFolders !== null
      ? partition.activeThreads
      : adjacentGroupMembers(
          sortInboxThreadsByReturn(
            partition.activeThreads,
            input.inboxReturnAt,
            partition.visibleThreads,
          ),
          true,
        );
  for (const thread of activeByReturn) {
    const selected = `${thread.environmentId}:${thread.id}` === selectedThreadKey;
    if (isLiftedWorking?.(thread)) {
      liftedWorking.push(thread);
      continue;
    }
    // plain project folders group every active thread, so they skip the Needs you tier
    const tier =
      projectFolders !== null && !lifted
        ? null
        : (resolveThreadListNeedsYouTier(thread, resolveThreadListWokeAt(thread, { now })) ??
          (selected ? (input.selectedNeedsYouHold ?? null) : null));
    if (selected) selectedNeedsYouTier = tier;
    if (tier === null) orderedActive.push(thread);
    else needsYou.push({ thread, rank: THREAD_NEEDS_YOU_TIER_RANK[tier] });
  }
  const byTier = [...(lifted ? sortNeedsYouByReturn(needsYou, input.inboxReturnAt) : needsYou)]
    .sort((left, right) => left.rank - right.rank)
    .map(({ thread }) => thread);
  // a lifted thread stands alone: its group's other members can be in a folder or in Working
  const orderedNeedsYou = lifted ? byTier : adjacentGroupMembers(byTier);
  const workingThreads = lifted ? liftedWorking : partition.workingThreads;
  const shelves = deriveThreadListShelves({
    workingThreads,
    snoozedThreads: partition.snoozedThreads,
    settledThreads: partition.settledThreads,
    workingShelfExpanded: input.workingShelfExpanded === true,
    snoozedShelfExpanded: input.snoozedShelfExpanded === true,
    settledShelfExpanded: input.settledShelfExpanded !== false,
    // fincke: Activity's Working sits at the top, so collapsing it hides even the open thread
    workingRouteThreadKey: lifted ? selectedThreadKey : null,
    parkedRouteThreadKey: selectedThreadKey,
    settledLimit: input.settledLimit ?? Number.POSITIVE_INFINITY,
    isListedSettled: input.isListedSettled,
    unloadedSettledCount: input.unloadedSettledCount,
  });

  const items: ThreadListItem[] = [];
  const groupHeadings: ThreadListGroupHeadingPlacement[] = [];
  const needsYouGroupHeadings: ThreadListGroupHeadingPlacement[] = [];
  const groupIcons = threadGroupIcons(input.threads);
  const push = (
    section: ThreadListSection,
    listed: ReadonlyArray<EnvironmentThreadShell>,
    shape: Pick<ThreadListItem, "variant" | "snoozed" | "pinned">,
    loaded: ReadonlyArray<EnvironmentThreadShell> | null = listed,
    targetHeadings: ThreadListGroupHeadingPlacement[] = groupHeadings,
    keyPrefix?: string,
  ) => {
    // A closed shelf keeps only the open thread. Its group cannot expand until the shelf opens.
    const grouped =
      loaded === null || shape.variant === "folder"
        ? { threads: listed, outlines: null, headings: [], ends: null, activeIds: null }
        : layoutThreadGroupSection({
            threads: listed,
            groupIcons,
            loaded,
            section,
            startIndex: items.length,
            toggledGroupKeys: input.toggledGroupKeys,
            selectedThreadKey,
          });
    targetHeadings.push(
      ...(keyPrefix
        ? grouped.headings.map((placement) => ({
            ...placement,
            heading: {
              ...placement.heading,
              key: `${keyPrefix}:${placement.heading.key}`,
            },
          }))
        : grouped.headings),
    );
    for (const thread of grouped.threads) {
      items.push({
        thread,
        outline: grouped.outlines?.get(thread),
        ...(grouped.ends?.has(thread) ? { groupEnd: true } : {}),
        ...(thread.group && grouped.activeIds?.has(thread.group.id) ? { groupActive: true } : {}),
        ...shape,
        // A pinned group brings its unpinned members into Pinned.
        pinned: shape.pinned && thread.pinnedAt != null,
        wokeAt: shape.variant !== "slim" ? resolveThreadListWokeAt(thread, { now }) : null,
        isLast: false,
      });
    }
  };
  push("pinned", orderedPinned, { variant: "card", snoozed: false, pinned: true });
  const needsYouHeaderIndex = orderedNeedsYou.length > 0 ? items.length : null;
  push(
    "active",
    orderedNeedsYou,
    { variant: "card", snoozed: false, pinned: false },
    lifted ? null : orderedNeedsYou,
    needsYouGroupHeadings,
    "needs-you",
  );
  const needsYouEndIndex = needsYouHeaderIndex === null ? null : items.length;
  // fincke: the Working shelf sits below pinned threads and above the active list
  const workingShelfHeaderIndex = shelves.workingCount > 0 ? items.length : null;
  push(
    "working",
    shelves.visibleWorkingThreads,
    { variant: "card", snoozed: false, pinned: false },
    input.workingShelfExpanded && !lifted ? workingThreads : null,
  );
  const workingShelfEndIndex = workingShelfHeaderIndex === null ? null : items.length;
  const builtFolders =
    projectFolders === null
      ? null
      : buildProjectFolderSections({
          projectFolders,
          activeThreads: lifted ? sortByLatestMessage(orderedActive) : orderedActive,
          startIndex: items.length,
          selectedThreadKey,
        });
  if (builtFolders) {
    push("active", builtFolders.visibleThreads, {
      variant: "folder",
      snoozed: false,
      pinned: false,
    });
  } else {
    push("active", orderedActive, { variant: "card", snoozed: false, pinned: false });
  }
  const snoozedShelfHeaderIndex = shelves.snoozedCount > 0 ? items.length : null;
  push(
    "snoozed",
    shelves.visibleSnoozedThreads,
    { variant: "slim", snoozed: true, pinned: false },
    input.snoozedShelfExpanded ? partition.snoozedThreads : null,
  );
  const settledShelfHeaderIndex = shelves.settledCount > 0 ? items.length : null;
  push(
    "settled",
    shelves.renderedSettledThreads,
    { variant: "slim", snoozed: false, pinned: false },
    input.settledShelfExpanded !== false ? partition.settledThreads : null,
  );
  const last = items.at(-1);
  if (last) {
    items[items.length - 1] = { ...last, isLast: true };
  }
  return {
    items,
    projectFolders: builtFolders?.folders ?? null,
    ...(lifted ? { visibleThreads: partition.visibleThreads } : {}),
    hiddenSettledCount: shelves.hiddenSettledCount,
    listedSettledThreads: shelves.listedSettledThreads,
    needsYouCount: orderedNeedsYou.length,
    // read from the thread, since a held open thread keeps its tier after it's answered
    needsYouWaitingCount: orderedNeedsYou.filter(
      (thread) =>
        thread.settledOverride !== "settled" &&
        resolveThreadNeedsYouTier(thread, null) === "request",
    ).length,
    needsYouHeaderIndex,
    needsYouEndIndex,
    needsYouGroupHeadings,
    selectedNeedsYouTier,
    workingCount: shelves.workingCount,
    workingShelfHeaderIndex,
    workingShelfEndIndex,
    snoozedCount: shelves.snoozedCount,
    snoozedShelfHeaderIndex,
    settledCount: shelves.settledCount,
    settledShelfHeaderIndex,
    nextSnoozeWakeAt: partition.nextSnoozeWakeAt,
    contentOnlyThreadKeys: new Set<string>(),
    groupHeadings,
  };
}

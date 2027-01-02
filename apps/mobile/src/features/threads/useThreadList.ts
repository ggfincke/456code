import {
  buildBoringProjectFolderScopes,
  resolveProjectFolderNewThreadProject,
  sortHomeProjectScopes,
  toProjectFolderGroups,
  type HomeProjectScope,
  type HomeProjectSortOrder,
} from "@456code/client-runtime/state/home-project-scopes";
import { pickableProjectGroups } from "@456code/client-runtime/state/project-grouping";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@456code/client-runtime/state/shell";
import {
  resolveOlderSettledScopes,
  type ThreadListProjectFolders,
} from "@456code/client-runtime/state/thread-list";
import type { ThreadNeedsYouTier } from "@456code/client-runtime/state/thread-status";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { SnoozePresetSetting } from "@456code/contracts/settings";

import { useLocale, useMessages } from "gt-react-native";
import { useMemo, useState, useSyncExternalStore } from "react";

import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  buildThreadListItems,
  buildThreadListRowItems,
  getThreadListOrderedSection,
  resolveThreadListSnoozePresetsByEnvironment,
  threadListInboxReturns,
  threadListLayoutTime,
  type ThreadListItem,
} from "./threadList";
import { computeThreadMoveAvailability } from "./threadOrder";

/**
 * Screens' select handlers read the content-only key set; a fresh one per list rebuild gave
 * every row a new handler whenever any thread shell changed. Keyed by a string, the set keeps
 * its identity until its keys change.
 */
function useKeySet(newlineSeparatedKeys: string): ReadonlySet<string> {
  return useMemo(
    () => new Set(newlineSeparatedKeys.length === 0 ? [] : newlineSeparatedKeys.split("\n")),
    [newlineSeparatedKeys],
  );
}

export function useThreadListSnoozePresets(
  settings: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
) {
  const resolve = useMessages();
  const locale = useLocale();
  const minute = threadListMinute(now);
  const presetsByEnvironment = useMemo(
    () => resolveThreadListSnoozePresetsByEnvironment(settings, minute, resolve, locale),
    [settings, minute, resolve, locale],
  );
  return { locale, presetsByEnvironment };
}

function threadListMinute(now: string) {
  return `${now.slice(0, 16)}:00.000Z`;
}

type LayoutInput = Parameters<typeof buildThreadListItems>[0];

const EMPTY_ENVIRONMENT_IDS: ReadonlySet<EnvironmentId> = new Set();

function reorderableSectionMask(
  ordered: ReadonlyArray<LayoutInput["threads"][number]>,
  reorderableEnvironmentIds: ReadonlySet<EnvironmentId>,
): string {
  if (ordered.length < 2) return "";
  let mask = "";
  let hasReorderable = false;
  for (const thread of ordered) {
    if (reorderableEnvironmentIds.has(thread.environmentId)) {
      mask += "1";
      hasReorderable = true;
    } else {
      mask += "0";
    }
  }
  return hasReorderable ? mask : "";
}

function reorderableEnvironmentIdsForMask(
  ordered: ReadonlyArray<LayoutInput["threads"][number]>,
  mask: string,
): ReadonlySet<EnvironmentId> {
  if (mask.length === 0) return EMPTY_ENVIRONMENT_IDS;
  const ids = new Set<EnvironmentId>();
  for (let index = 0; index < ordered.length; index += 1) {
    const thread = ordered[index];
    if (thread !== undefined && mask[index] === "1") {
      ids.add(thread.environmentId);
    }
  }
  return ids;
}

function visibleReorderSupportMask(
  items: ReadonlyArray<ThreadListItem>,
  pinReorderEnvironmentIds: ReadonlySet<EnvironmentId>,
): string {
  let mask = "";
  let hasReorderable = false;
  for (const item of items) {
    if (!item.snoozed && item.pinned && pinReorderEnvironmentIds.has(item.thread.environmentId)) {
      mask += "1";
      hasReorderable = true;
    } else {
      mask += "0";
    }
  }
  return hasReorderable ? mask : "";
}

function visibleReorderEnvironmentIdsForMask(
  items: ReadonlyArray<ThreadListItem>,
  mask: string,
): ReadonlySet<EnvironmentId> {
  if (mask.length === 0) return EMPTY_ENVIRONMENT_IDS;
  const ids = new Set<EnvironmentId>();
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item !== undefined && mask[index] === "1") ids.add(item.thread.environmentId);
  }
  return ids;
}

/**
 * The React Compiler drops unread dependencies, so pass the expired-grace version through
 * this call to keep inbox updates tied to its subscription.
 */
function observeInbox(
  threads: Parameters<typeof threadListInboxReturns.observe>[0],
  _expiredGraceVersion: number,
) {
  return threadListInboxReturns.observe(threads);
}

/**
 * Shelf callbacks prevent compiler caching across the whole derivation, so each stage keeps
 * its own memo boundary to preserve the list's identity during unrelated navigation renders.
 */
export function useThreadList(input: {
  readonly threads: LayoutInput["threads"];
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: LayoutInput["projectRefs"];
  readonly searchQuery: string;
  /** Threads that match the search by content, keyed like `threadSearchMatchKey`. */
  readonly searchMatches: NonNullable<LayoutInput["messageMatches"]>;
  readonly projectTitleByKey?: LayoutInput["projectTitleByKey"];
  readonly environmentLabelById?: LayoutInput["environmentLabelById"];
  readonly settlementEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly snoozeEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly pinReorderEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys: ReadonlySet<string>;
  readonly settledLimit: number;
  readonly now: string;
  readonly pendingOrder: LayoutInput["pendingOrder"];
  readonly shelfPreferencesLoaded: boolean;
  readonly toggledGroupKeys?: ReadonlySet<string>;
  readonly workingShelfEnabled: boolean;
  readonly workingShelfExpanded: boolean;
  readonly projectFolders?: ThreadListProjectFolders | null;
  // fincke: the projects view lists Needs you & Working above its folders
  readonly liftAboveFolders?: boolean;
  readonly snoozedShelfExpanded: boolean;
  readonly settledShelfExpanded: boolean;
  readonly selectedThreadKey: string | null;
  // fincke: compact sidebar rows show the time beside a status glyph instead of a label
  readonly timeOnStatusRows?: boolean;
}) {
  // Rows hold resolved text, so two builds of an unchanged row compare equal; a language switch rebuilds them.
  const messages = useMessages();
  const { threads, workingShelfEnabled, projectFolders = null } = input;
  const liftAboveFolders = input.liftAboveFolders === true;
  const listsWorking = workingShelfEnabled && (projectFolders === null || liftAboveFolders);
  // Opening a thread marks it read; it keeps the Needs you tier it opened with until deselected.
  const [needsYouHold, setNeedsYouHold] = useState<{
    readonly threadKey: string | null;
    readonly tier: ThreadNeedsYouTier | null;
  } | null>(null);
  const layoutTime = useMemo(
    () => threadListLayoutTime({ threads, now: input.now, searchQuery: input.searchQuery }),
    [threads, input.now, input.searchQuery],
  );
  // A thread can stop working when the threads change, or when its exit grace expires.
  const inboxVersion = useSyncExternalStore(
    threadListInboxReturns.subscribe,
    threadListInboxReturns.getSnapshot,
  );
  const inbox = useMemo(
    () => observeInbox(listsWorking ? threads : null, inboxVersion),
    [threads, listsWorking, inboxVersion],
  );
  // Section order does not depend on reorder permissions, so host readiness updates skip re-sorting.
  // fincke: active threads sort by last activity, so only pinned threads keep a manual order.
  const orderedPinned = useMemo(
    () =>
      getThreadListOrderedSection({
        threads,
        section: "pinned",
        pendingOrder: input.pendingOrder,
        now: layoutTime,
        queuedThreadKeys: input.queuedThreadKeys,
      }),
    [threads, input.pendingOrder, layoutTime, input.queuedThreadKeys],
  );
  const pinnedReorderMask =
    input.pendingOrder != null
      ? ""
      : reorderableSectionMask(orderedPinned, input.pinReorderEnvironmentIds);
  // Up/down menu availability for every pinned card; per-row planning is quadratic.
  const moveAvailability = useMemo(
    () =>
      new Map(
        orderedPinned.length === 0
          ? []
          : computeThreadMoveAvailability({
              allThreads: threads,
              section: "pinned",
              pendingOrder: input.pendingOrder,
              reorderableEnvironmentIds: reorderableEnvironmentIdsForMask(
                orderedPinned,
                pinnedReorderMask,
              ),
              ordered: orderedPinned,
            }),
      ),
    [threads, input.pendingOrder, orderedPinned, pinnedReorderMask],
  );
  // Older settled threads load in pages; the shelf lists them only as far as they are loaded.
  const scopes = useMemo(
    () =>
      resolveOlderSettledScopes({
        environmentIds:
          input.environmentId === null
            ? [...input.settlementEnvironmentIds]
            : [input.environmentId],
        projectRefs: input.projectRefs,
      }),
    [input.environmentId, input.projectRefs, input.settlementEnvironmentIds],
  );
  const olderSettledShelf = useOlderSettledShelf({
    scopes,
    expanded: input.settledShelfExpanded,
    // A search lists only matches, so the shelf would page forever; loaded pages stay.
    visibleCount: input.searchQuery.trim().length === 0 ? input.settledLimit : 0,
  });
  const { isListed, unloadedCount } = olderSettledShelf;
  const layoutInput = useMemo<LayoutInput>(
    () => ({
      pendingOrder: input.pendingOrder,
      threads: threads.filter((thread) => thread.archivedAt === null),
      environmentId: input.environmentId,
      projectRefs: input.projectRefs,
      searchQuery: input.searchQuery,
      messageMatches: input.searchMatches,
      ...(input.projectTitleByKey === undefined
        ? {}
        : { projectTitleByKey: input.projectTitleByKey }),
      ...(input.environmentLabelById === undefined
        ? {}
        : { environmentLabelById: input.environmentLabelById }),
      queuedThreadKeys: input.queuedThreadKeys,
      settledLimit: input.settledLimit,
      now: layoutTime,
      workingShelfEnabled,
      workingShelfExpanded: input.workingShelfExpanded,
      projectFolders,
      liftAboveFolders,
      inboxReturnAt: inbox.returnedAt,
      isWorking: inbox.isWorking,
      snoozedShelfExpanded: input.snoozedShelfExpanded,
      settledShelfExpanded: input.settledShelfExpanded,
      selectedThreadKey: input.selectedThreadKey,
      selectedNeedsYouHold:
        needsYouHold?.threadKey === input.selectedThreadKey ? needsYouHold.tier : null,
      toggledGroupKeys: input.toggledGroupKeys,
      isListedSettled: isListed,
      unloadedSettledCount: unloadedCount(
        threads.filter(
          (thread) =>
            thread.archivedAt === null &&
            scopes.some(
              (scope) =>
                scope.environmentId === thread.environmentId &&
                (scope.projectIds === null || scope.projectIds.includes(thread.projectId)),
            ),
        ),
      ),
    }),
    [
      input.pendingOrder,
      threads,
      input.environmentId,
      input.projectRefs,
      input.searchQuery,
      input.searchMatches,
      input.projectTitleByKey,
      input.environmentLabelById,
      input.queuedThreadKeys,
      input.settledLimit,
      layoutTime,
      workingShelfEnabled,
      input.workingShelfExpanded,
      projectFolders,
      liftAboveFolders,
      inbox.returnedAt,
      inbox.isWorking,
      input.snoozedShelfExpanded,
      input.settledShelfExpanded,
      input.selectedThreadKey,
      needsYouHold,
      input.toggledGroupKeys,
      isListed,
      unloadedCount,
      scopes,
    ],
  );
  const layout = useMemo(() => buildThreadListItems(layoutInput), [layoutInput]);
  // a search lists matches only, so it neither takes nor drops the hold
  if (
    input.searchQuery.trim().length === 0 &&
    (needsYouHold === null ||
      needsYouHold.threadKey !== input.selectedThreadKey ||
      (needsYouHold.tier !== null && needsYouHold.tier !== layout.selectedNeedsYouTier))
  ) {
    setNeedsYouHold({ threadKey: input.selectedThreadKey, tier: layout.selectedNeedsYouTier });
  }
  const olderSettledFailed = useOlderSettledShelfGrowth(
    olderSettledShelf,
    layout.listedSettledThreads,
  );
  const contentOnlyThreadKeys = useKeySet([...layout.contentOnlyThreadKeys].sort().join("\n"));
  const pendingTasks = useMemo(() => {
    const scopedProjectKeys =
      input.projectRefs == null
        ? null
        : new Set(
            input.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
          );
    const searchQuery = input.searchQuery.trim().toLocaleLowerCase();
    return input.pendingTasks.filter(
      (pendingTask) =>
        (input.environmentId === null || pendingTask.environmentId === input.environmentId) &&
        (scopedProjectKeys === null ||
          scopedProjectKeys.has(
            scopedProjectKey(pendingTask.environmentId, pendingTask.projectId),
          )) &&
        (searchQuery.length === 0 || pendingTask.title.toLocaleLowerCase().includes(searchQuery)),
    );
  }, [input.projectRefs, input.searchQuery, input.pendingTasks, input.environmentId]);
  const visibleReorderMask = visibleReorderSupportMask(
    layout.items,
    input.pinReorderEnvironmentIds,
  );
  const items = useMemo(
    () =>
      buildThreadListRowItems({
        items: layout.items,
        pendingTasks,
        needsYouCount: layout.needsYouCount,
        needsYouWaitingCount: layout.needsYouWaitingCount,
        needsYouHeaderIndex: layout.needsYouHeaderIndex,
        needsYouEndIndex: layout.needsYouEndIndex,
        needsYouGroupHeadings: layout.needsYouGroupHeadings,
        projectFolders: layout.projectFolders,
        workingCount: layout.workingCount,
        workingShelfExpanded: input.workingShelfExpanded,
        workingShelfHeaderIndex: layout.workingShelfHeaderIndex,
        workingShelfEndIndex: layout.workingShelfEndIndex,
        snoozedCount: layout.snoozedCount,
        snoozedShelfExpanded: input.snoozedShelfExpanded,
        snoozedShelfHeaderIndex: layout.snoozedShelfHeaderIndex,
        settledCount: layout.settledCount,
        settledShelfExpanded: input.settledShelfExpanded,
        settledShelfHeaderIndex: layout.settledShelfHeaderIndex,
        snoozeLabelNow: threadListMinute(input.now),
        snoozeEnvironmentIds: input.snoozeEnvironmentIds,
        pinReorderEnvironmentIds: visibleReorderEnvironmentIdsForMask(
          layout.items,
          visibleReorderMask,
        ),
        queuedThreadKeys: input.queuedThreadKeys,
        moveAvailability,
        shelfPreferencesLoading: !input.shelfPreferencesLoaded,
        timeOnStatusRows: input.timeOnStatusRows === true,
        groupHeadings: layout.groupHeadings,
        resolve: messages,
      }),
    [
      layout,
      pendingTasks,
      input.workingShelfExpanded,
      input.snoozedShelfExpanded,
      input.settledShelfExpanded,
      input.now,
      input.snoozeEnvironmentIds,
      visibleReorderMask,
      input.queuedThreadKeys,
      moveAvailability,
      input.shelfPreferencesLoaded,
      input.timeOnStatusRows,
      messages,
    ],
  );
  return {
    layout,
    items,
    contentOnlyThreadKeys,
    olderSettledShelf,
    olderSettledFailed,
  };
}

const EMPTY_PROJECT_SCOPES: ReadonlyMap<string, HomeProjectScope> = new Map();

export interface ProjectsViewFolders {
  /** Projects start closed, so the view keeps the ones that are open. */
  readonly openKeys: ReadonlySet<string>;
  readonly showAllKeys: ReadonlySet<string>;
  readonly projectSortOrder: HomeProjectSortOrder;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
}

export function useThreadListProjectFolders(input: {
  /** The Boring sidebar's folders; the projects view brings its own. */
  readonly enabled: boolean;
  readonly projectsView: ProjectsViewFolders | null;
  readonly projectScopes: ReadonlyArray<HomeProjectScope>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly filterScope: HomeProjectScope | null;
  readonly collapsedKeys: ReadonlySet<string>;
  readonly selectedThreadKey: string | null;
}) {
  const { enabled, projectScopes, threads, filterScope, collapsedKeys, selectedThreadKey } = input;
  const listsProjects = input.projectsView !== null;
  const openKeys = input.projectsView?.openKeys;
  const projectsShowAllKeys = input.projectsView?.showAllKeys;
  const projectSortOrder = input.projectsView?.projectSortOrder;
  const pendingTasks = input.projectsView?.pendingTasks;
  const [showAllKeys, setShowAllKeys] = useState<ReadonlySet<string>>(() => new Set());
  const scopeByKey = useMemo(() => {
    if (!enabled && !listsProjects) return EMPTY_PROJECT_SCOPES;
    const scopes = filterScope !== null ? [filterScope] : projectScopes;
    return new Map(scopes.map((scope) => [scope.key, scope] as const));
  }, [enabled, listsProjects, projectScopes, filterScope]);
  const projectFolders = useMemo((): ThreadListProjectFolders | null => {
    if (openKeys && projectsShowAllKeys && projectSortOrder && pendingTasks) {
      const sorted = sortHomeProjectScopes({
        scopes: filterScope !== null ? [filterScope] : projectScopes,
        threads,
        pendingTasks,
        projectSortOrder,
      });
      // an archived project shows only while it still holds threads
      const scopes = [
        ...pickableProjectGroups(sorted),
        ...sorted.filter((scope) => scope.archived),
      ];
      return {
        groups: scopes.map((scope) => ({
          key: scope.key,
          memberProjectRefs: scope.projectRefs,
          keepEmpty: !scope.archived,
        })),
        collapsedKeys: new Set(
          scopes.flatMap((scope) => (openKeys.has(scope.key) ? [] : [scope.key])),
        ),
        showAllKeys: projectsShowAllKeys,
      };
    }
    if (!enabled) return null;
    const scopes = buildBoringProjectFolderScopes({ projectScopes, threads, filterScope });
    return {
      groups: toProjectFolderGroups(scopes, filterScope !== null),
      collapsedKeys,
      showAllKeys,
    };
  }, [
    enabled,
    openKeys,
    projectsShowAllKeys,
    projectSortOrder,
    pendingTasks,
    projectScopes,
    threads,
    filterScope,
    collapsedKeys,
    showAllKeys,
  ]);
  const selectedThread =
    selectedThreadKey === null
      ? undefined
      : threads.find((t) => scopedThreadKey(t.environmentId, t.id) === selectedThreadKey);
  const preferredProjectRef = selectedThread
    ? { environmentId: selectedThread.environmentId, projectId: selectedThread.projectId }
    : null;
  const toggleShowAll = (folderKey: string) =>
    setShowAllKeys((current) => {
      const next = new Set(current);
      if (!next.delete(folderKey)) next.add(folderKey);
      return next;
    });
  return {
    projectFolders,
    scopeByKey,
    preferredProjectKey: preferredProjectRef
      ? scopedProjectKey(preferredProjectRef.environmentId, preferredProjectRef.projectId)
      : null,
    toggleShowAll,
    resolveNewThreadProject: (
      scope: HomeProjectScope,
      canOperate: (environmentId: EnvironmentId) => boolean,
    ): EnvironmentProject | undefined =>
      resolveProjectFolderNewThreadProject({ scope, preferredProjectRef, canOperate }),
  };
}

// apps/mobile/src/fincke/project-sidebar.ts
// boxes the thread list's sections & folders into rows for the projects view

import {
  formatCompactRelativeElapsed,
  relativeTimeElapsedMs,
} from "@456code/client-runtime/relative-time";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@456code/client-runtime/state/shell";
import type { ProjectFolderDot } from "@456code/client-runtime/state/thread-list";
import { resolveThreadActivityTimestamp } from "@456code/client-runtime/state/thread-sort";
import {
  unloadedOlderSettledCount,
  type OlderSettledShelfEnvironment,
} from "@456code/client-runtime/state/threads";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { M } from "gt-react-native";

import type { HomeProjectScope } from "../features/home/homeThreadList";
import { threadListRowsAreEqual, type ThreadListRowItem } from "../features/threads/threadList";
import { scopedProjectKey } from "../lib/scopedEntities";
import { resolveSidebarStatus, type SidebarStatus } from "./SidebarStatusGlyph";

/** Where a row sits in its section's box, which decides the corners and edges it draws. */
export type ListBoxEdge = "top" | "middle" | "bottom" | "only";

/** The one folder whose uncommitted changes a project header may show. */
export interface ProjectDiffFolder {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

export interface FinckeHeadingItem {
  readonly type: "fincke-heading";
  readonly key: string;
  readonly label: string;
}

export interface FinckeProjectHeaderItem {
  readonly type: "fincke-project";
  readonly key: string;
  readonly scopeKey: string;
  readonly title: string;
  readonly project: EnvironmentProject;
  readonly collapsed: boolean;
  readonly disabled: boolean;
  /** Listed threads in any section, plus the older archived ones this phone hasn't loaded. */
  readonly threadCount: number;
  /** When its latest thread last moved; empty without threads. */
  readonly timeLabel: string;
  /** The most urgent state among the threads the folder hides. */
  readonly status: SidebarStatus | null;
  readonly diffFolder: ProjectDiffFolder | null;
}

export interface FinckeProjectMoreItem {
  readonly type: "fincke-project-more";
  readonly key: string;
  readonly scopeKey: string;
  readonly hiddenCount: number;
}

export interface FinckeArchivedMoreItem {
  readonly type: "fincke-archived-more";
  readonly key: string;
  readonly hiddenCount: number;
  readonly state: "loading" | "failed" | null;
}

export type FinckeProjectListItem =
  | FinckeHeadingItem
  | FinckeProjectHeaderItem
  | FinckeProjectMoreItem
  | FinckeArchivedMoreItem;
/** Only the projects view boxes its rows, so Activity's have no edge. */
export type FinckeSidebarListItem = (ThreadListRowItem | FinckeProjectListItem) & {
  readonly box?: ListBoxEdge;
};

function isFinckeProjectListItem(item: { readonly type: string }): item is FinckeProjectListItem {
  return (
    item.type === "fincke-heading" ||
    item.type === "fincke-project" ||
    item.type === "fincke-project-more" ||
    item.type === "fincke-archived-more"
  );
}

export function finckeSidebarItemsAreEqual(
  previous: FinckeSidebarListItem,
  item: FinckeSidebarListItem,
): boolean {
  if (previous.box !== item.box) return false;
  switch (item.type) {
    case "fincke-heading":
      return previous.type === "fincke-heading" && previous.key === item.key;
    case "fincke-project":
      return (
        previous.type === "fincke-project" &&
        previous.key === item.key &&
        previous.title === item.title &&
        previous.project === item.project &&
        previous.collapsed === item.collapsed &&
        previous.disabled === item.disabled &&
        previous.threadCount === item.threadCount &&
        previous.timeLabel === item.timeLabel &&
        previous.status?.tone === item.status?.tone &&
        previous.diffFolder?.environmentId === item.diffFolder?.environmentId &&
        previous.diffFolder?.cwd === item.diffFolder?.cwd
      );
    case "fincke-project-more":
      return (
        previous.type === "fincke-project-more" &&
        previous.key === item.key &&
        previous.hiddenCount === item.hiddenCount
      );
    case "fincke-archived-more":
      return (
        previous.type === "fincke-archived-more" &&
        previous.hiddenCount === item.hiddenCount &&
        previous.state === item.state
      );
    default:
      return !isFinckeProjectListItem(previous) && threadListRowsAreEqual(previous, item);
  }
}

// projects start closed, but the saved list was made for ones that start open. a prefix keeps the
// ones opened here apart from closed ones saved by an earlier build
const OPEN_PROJECT_PREFIX = "open:";

export const openProjectPreferenceKey = (scopeKey: string) => `${OPEN_PROJECT_PREFIX}${scopeKey}`;

export function openProjectKeys(saved: ReadonlySet<string>): ReadonlySet<string> {
  return new Set(
    [...saved].flatMap((key) =>
      key.startsWith(OPEN_PROJECT_PREFIX) ? [key.slice(OPEN_PROJECT_PREFIX.length)] : [],
    ),
  );
}

export function buildProjectSidebarItems(input: {
  /** The list's own rows, built w/ Needs you & Working above its project folders. */
  readonly items: ReadonlyArray<ThreadListRowItem>;
  readonly visibleThreads: ReadonlyArray<EnvironmentThreadShell>;
  /** Every thread this phone holds, listed or not. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly olderSettled: ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>;
  readonly scopeByKey: ReadonlyMap<string, HomeProjectScope>;
  readonly archivedMore: Pick<FinckeArchivedMoreItem, "hiddenCount" | "state"> | null;
  readonly now: string;
  readonly resolve: M;
}): FinckeSidebarListItem[] {
  const activity = projectActivity(input);
  const nowMs = Date.parse(input.now);
  const rows: Array<ThreadListRowItem | FinckeProjectListItem> = [];
  let listsProjects = false;
  for (const item of input.items) {
    if (item.type === "list-pending" && item.showPendingDivider) {
      rows.push(heading("unsent", "Unsent"), { ...item, showPendingDivider: false });
      continue;
    }
    if (item.type === "list-project-folder-more") {
      rows.push({
        type: "fincke-project-more",
        key: `fincke-project-more:${item.folderKey}`,
        scopeKey: item.folderKey,
        hiddenCount: item.hiddenCount,
      });
      continue;
    }
    if (item.type !== "list-project-folder") {
      rows.push(item);
      continue;
    }
    const scope = input.scopeByKey.get(item.folderKey);
    if (scope === undefined) continue;
    if (!listsProjects) rows.push(heading("projects", "Projects"));
    listsProjects = true;
    const { count, latestMs } = activity.get(scope.key) ?? NO_ACTIVITY;
    const elapsedMs = latestMs === null ? null : relativeTimeElapsedMs(latestMs, nowMs);
    rows.push({
      type: "fincke-project",
      key: `fincke-project:${scope.key}`,
      scopeKey: scope.key,
      title: scope.title,
      project: scope.representative,
      collapsed: item.collapsed,
      disabled: item.disabled,
      threadCount: count,
      timeLabel: elapsedMs === null ? "" : formatCompactRelativeElapsed(elapsedMs, input.resolve),
      status: item.dot === null ? null : FOLDER_STATUS[item.dot],
      diffFolder: diffFolderOf(scope),
    });
  }
  if (input.archivedMore) {
    rows.push({ type: "fincke-archived-more", key: "fincke-archived-more", ...input.archivedMore });
  }
  return rows.map((row, index) => ({ ...row, box: boxEdge(rows, index) }));
}

function heading(id: string, label: string): FinckeHeadingItem {
  return { type: "fincke-heading", key: `fincke-heading:${id}`, label };
}

const FOLDER_STATUS: Record<ProjectFolderDot, SidebarStatus | null> = {
  attention: resolveSidebarStatus("action", false),
  failed: resolveSidebarStatus("failed", false),
  unread: resolveSidebarStatus("ready", true),
  working: resolveSidebarStatus("working", false),
};

interface ProjectActivity {
  readonly count: number;
  readonly latestMs: number | null;
}

const NO_ACTIVITY: ProjectActivity = { count: 0, latestMs: null };

function projectActivity(input: {
  readonly visibleThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly olderSettled: ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>;
  readonly scopeByKey: ReadonlyMap<string, HomeProjectScope>;
}): ReadonlyMap<string, ProjectActivity> {
  const scopeKeyByProject = new Map<string, string>();
  for (const scope of input.scopeByKey.values()) {
    for (const ref of scope.projectRefs) {
      scopeKeyByProject.set(scopedProjectKey(ref.environmentId, ref.projectId), scope.key);
    }
  }
  const byScope = (threads: ReadonlyArray<EnvironmentThreadShell>) => {
    const buckets = new Map<string, EnvironmentThreadShell[]>();
    for (const thread of threads) {
      const key = scopeKeyByProject.get(scopedProjectKey(thread.environmentId, thread.projectId));
      if (key === undefined || thread.archivedAt !== null) continue;
      const bucket = buckets.get(key);
      if (bucket) bucket.push(thread);
      else buckets.set(key, [thread]);
    }
    return buckets;
  };
  const listed = byScope(input.visibleThreads);
  const held = byScope(input.threads);
  return new Map(
    [...input.scopeByKey.values()].map((scope) => {
      const threads = listed.get(scope.key) ?? [];
      const unloaded = unloadedOlderSettledCount({
        olderSettled: (environmentId) => input.olderSettled.get(environmentId)?.older ?? null,
        scopes: [...new Set(scope.projectRefs.map((ref) => ref.environmentId))].map(
          (environmentId) => ({
            environmentId,
            projectIds: scope.projectRefs.flatMap((ref) =>
              ref.environmentId === environmentId ? [ref.projectId] : [],
            ),
          }),
        ),
        threads: held.get(scope.key) ?? [],
      });
      const latestMs = threads.reduce<number | null>((latest, thread) => {
        const at = Date.parse(resolveThreadActivityTimestamp(thread) ?? thread.createdAt);
        return Number.isNaN(at) || (latest !== null && latest >= at) ? latest : at;
      }, null);
      return [scope.key, { count: threads.length + unloaded, latestMs }] as const;
    }),
  );
}

// w/ several folders, or a project's extra ones, a count for one of them would mislead
function diffFolderOf(scope: HomeProjectScope): ProjectDiffFolder | null {
  const project = scope.representative;
  if (
    project.isScratch ||
    scope.projects.length !== 1 ||
    (project.trackedFolders?.length ?? 0) > 0
  ) {
    return null;
  }
  return { environmentId: project.environmentId, cwd: project.workspaceRoot };
}

const HEADER_TYPES: ReadonlySet<string> = new Set([
  "fincke-heading",
  "list-needs-you",
  "list-working-shelf",
  "list-snoozed-shelf",
  "list-settled-shelf",
]);

function startsBox(rows: ReadonlyArray<{ readonly type: string }>, index: number): boolean {
  const row = rows[index];
  const above = rows[index - 1];
  if (row === undefined || above === undefined || HEADER_TYPES.has(row.type)) return true;
  // pinned rows & search results have no header of their own, so they start below the drafts
  return above.type === "list-pending" && row.type !== "list-pending";
}

function boxEdge(rows: ReadonlyArray<{ readonly type: string }>, index: number): ListBoxEdge {
  const first = startsBox(rows, index);
  const last = startsBox(rows, index + 1);
  if (first) return last ? "only" : "top";
  return last ? "bottom" : "middle";
}

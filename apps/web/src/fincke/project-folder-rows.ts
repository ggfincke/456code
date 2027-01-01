// apps/web/src/fincke/project-folder-rows.ts
// what the projects view draws & in which order, shared by its rows & its keyboard order
import { scopedThreadKey, scopeThreadRef } from "@456code/client-runtime/environment";
import type { EnvironmentThreadShell } from "@456code/client-runtime/state/shell";

import { filterSidebarV2VisibleThreads } from "../components/Sidebar.logic";

type RowThread = Pick<EnvironmentThreadShell, "environmentId" | "id">;

export function threadRowKey(thread: RowThread): string {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

// archived threads live in the activity view's Archived shelf, so the projects tree skips them
export function filterProjectTreeThreads(
  threads: readonly EnvironmentThreadShell[],
  delegatedUnderParent: ReadonlySet<string>,
): EnvironmentThreadShell[] {
  return filterSidebarV2VisibleThreads(threads, null, delegatedUnderParent).filter(
    (thread) => thread.settledOverride !== "settled",
  );
}

export interface ProjectFolderRows<T> {
  readonly shownThreads: readonly T[];
  /** Threads the folder holds back; their status shows on Show more or on the closed header. */
  readonly hiddenThreads: readonly T[];
  readonly toggle: "more" | "less" | null;
  readonly showEmptyState: boolean;
}

export function resolveProjectFolderRows<T extends RowThread>(input: {
  /** Every listed thread of the project in order, including the lifted ones. */
  readonly threads: readonly T[];
  readonly liftedKeys: ReadonlySet<string>;
  readonly openThreadKey: string | null;
  readonly renamingThreadKey: string | null;
  readonly expanded: boolean;
  readonly showAll: boolean;
  readonly previewCount: number;
}): ProjectFolderRows<T> {
  const { threads, liftedKeys, expanded, showAll, previewCount } = input;
  const keptKeys = new Set([input.openThreadKey, input.renamingThreadKey]);
  const remaining = threads.filter((thread) => !liftedKeys.has(threadRowKey(thread)));
  // the open thread stays listed in a closed folder & past the cut, so it alone never overflows;
  // so does one being renamed, whose field would close when newer threads push it past the cut
  const cut = expanded ? previewCount : 0;
  const pastCut = remaining.filter(
    (thread, index) => index >= cut && !keptKeys.has(threadRowKey(thread)),
  );
  const hiddenThreads = expanded && showAll ? [] : pastCut;
  const hidden = new Set(hiddenThreads);
  return {
    shownThreads: remaining.filter((thread) => !hidden.has(thread)),
    hiddenThreads,
    toggle: !expanded || pastCut.length === 0 ? null : showAll ? "less" : "more",
    showEmptyState: expanded && threads.length === 0,
  };
}

/** A folded group still draws the open thread. */
export function resolveGroupRows<T extends RowThread>(
  threads: readonly T[],
  expanded: boolean,
  openThreadKey: string | null,
): readonly T[] {
  return expanded ? threads : threads.filter((thread) => threadRowKey(thread) === openThreadKey);
}

export interface ProjectSidebarGroup<T> {
  readonly threads: readonly T[];
  readonly expanded: boolean;
}

export function resolveProjectSidebarRows<T extends RowThread>(input: {
  readonly needsYou: ProjectSidebarGroup<T>;
  readonly working: ProjectSidebarGroup<T>;
  readonly projectsExpanded: boolean;
  readonly folders: ReadonlyArray<{
    readonly projectKey: string;
    readonly threads: readonly T[];
    readonly expanded: boolean;
    readonly showAll: boolean;
  }>;
  readonly liftedKeys: ReadonlySet<string>;
  readonly openThreadKey: string | null;
  readonly renamingThreadKey: string | null;
  readonly previewCount: number;
}) {
  const { liftedKeys, openThreadKey, renamingThreadKey, previewCount } = input;
  const threadKeys: string[] = [];
  const layout: string[] = [];
  const addRows = (threads: readonly T[]) => {
    for (const thread of threads) {
      const key = threadRowKey(thread);
      threadKeys.push(key);
      layout.push(key);
    }
  };
  for (const group of [input.needsYou, input.working]) {
    layout.push(`group:${group.threads.length > 0}`);
    addRows(resolveGroupRows(group.threads, group.expanded, openThreadKey));
  }
  layout.push(`projects:${input.projectsExpanded}`);
  // the one row a folded Projects keeps
  let foldedOpenThread: T | null = null;
  for (const folder of input.folders) {
    const rows = resolveProjectFolderRows({
      ...folder,
      expanded: input.projectsExpanded && folder.expanded,
      liftedKeys,
      openThreadKey,
      renamingThreadKey,
      previewCount,
    });
    if (input.projectsExpanded) {
      layout.push(`folder:${folder.projectKey}:${rows.toggle}:${rows.showEmptyState}`);
    } else {
      foldedOpenThread ??= rows.shownThreads[0] ?? null;
    }
    addRows(rows.shownThreads);
  }
  return {
    /** Every thread row on screen, top to bottom. */
    threadKeys,
    foldedOpenThread,
    /** Changes whenever something in the list can have moved. */
    layoutKey: layout.join("\n"),
  };
}

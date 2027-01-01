// apps/web/src/fincke/sidebar-listed-threads.ts
// the threads the projects sidebar lists, held through streaming ticks, & how many a project has
import { useAtomValue } from "@effect/atom-react";
import {
  parseScopedProjectKey,
  scopedProjectKey,
  scopeProjectRef,
} from "@456code/client-runtime/environment";
import { arrayElementsEqual } from "@456code/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@456code/client-runtime/state/models";
import { resolveOlderSettledScopes } from "@456code/client-runtime/state/thread-list";
import { unloadedOlderSettledCount } from "@456code/client-runtime/state/threads";
import * as Atom from "effect/reactivity/Atom";

import { filterSidebarV2VisibleThreads } from "../components/Sidebar.logic";
import { environmentThreadShells, olderSettledThreads } from "../state/threads";
import { filterProjectTreeThreads } from "./project-folder-rows";

const sameThreads = (
  left: readonly EnvironmentThreadShell[],
  right: readonly EnvironmentThreadShell[],
) => arrayElementsEqual(left, right);

export const projectKeyOf = (thread: EnvironmentThreadShell) =>
  scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId));

/** Every thread with a row of its own, archived ones included. */
export const sidebarVisibleThreadsAtom = Atom.make((get) =>
  filterSidebarV2VisibleThreads(
    get(environmentThreadShells.quietThreadShellsAtom),
    null,
    get(environmentThreadShells.delegatedUnderParentAtom),
  ),
).pipe(Atom.withEquality(sameThreads));

/** The ones that are not archived. The folders & the keyboard order read the same list. */
export const sidebarListedThreadsAtom = Atom.make((get) =>
  filterProjectTreeThreads(
    get(environmentThreadShells.quietThreadShellsAtom),
    get(environmentThreadShells.delegatedUnderParentAtom),
  ),
).pipe(Atom.withEquality(sameThreads));

/** One folder's share, so a change in another project doesn't reach it. */
export const sidebarFolderThreadsAtom = Atom.family((memberKeys: string) => {
  const members = new Set(memberKeys.split("\n"));
  return Atom.make((get) =>
    get(sidebarListedThreadsAtom).filter((thread) => members.has(projectKeyOf(thread))),
  ).pipe(Atom.withEquality(sameThreads));
});

const projectTotalAtom = Atom.family((memberKeys: string) => {
  const members = new Set(memberKeys.split("\n"));
  const scopes = resolveOlderSettledScopes({
    environmentIds: [
      ...new Set([...members].flatMap((key) => parseScopedProjectKey(key)?.environmentId ?? [])),
    ],
    scopedProjectKeys: members,
  });
  return Atom.make((get) => {
    const threads = get(sidebarVisibleThreadsAtom).filter((thread) =>
      members.has(projectKeyOf(thread)),
    );
    return (
      threads.length +
      unloadedOlderSettledCount({
        olderSettled: (environmentId) => get(olderSettledThreads.olderSettledAtom(environmentId)),
        scopes,
        threads,
      })
    );
  });
});

/**
 * Every thread of a sidebar project, wherever its row is: the folder, Needs you, Working, Snoozed
 * or Archived, plus the older archived ones this client has not loaded.
 */
export function useSidebarProjectTotal(memberKeys: string): number {
  return useAtomValue(projectTotalAtom(memberKeys));
}

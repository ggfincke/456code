// apps/web/src/fincke/sidebar-parked-threads.ts
// the projects sidebar's Snoozed & Archived lists, & the way back out of each
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@456code/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import {
  deriveThreadListShelves,
  resolveOlderSettledScopes,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@456code/client-runtime/state/thread-list";
import { sortSettledThreads } from "@456code/client-runtime/state/thread-sort";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { useGT } from "gt-react";
import { useState } from "react";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useStableCallback } from "../hooks/useStableCallback";
import { useThreadActions } from "../hooks/useThreadActions";
import { useServerConfigEnvironmentIds } from "../state/entities";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { sidebarVisibleThreadsAtom } from "./sidebar-listed-threads";

const NO_THREADS: readonly EnvironmentThreadShell[] = [];

/** Which parked list a row is in, & so what takes it back out. */
export type SidebarParkedKind = "snoozed" | "archived";

/** Older archived threads load in pages, so the list grows only as far as they are loaded. */
export function useSidebarParkedThreads(input: {
  readonly snoozedThreads: readonly EnvironmentThreadShell[];
  readonly snoozedExpanded: boolean;
  readonly archivedExpanded: boolean;
  readonly openThreadKey: string | null;
}) {
  const { archivedExpanded } = input;
  const visibleThreads = useAtomValue(sidebarVisibleThreadsAtom);
  const environmentIds = useServerConfigEnvironmentIds();
  const [visibleCount, setVisibleCount] = useState(THREAD_LIST_SETTLED_INITIAL_COUNT);
  const older = useOlderSettledShelf({
    scopes: resolveOlderSettledScopes({ environmentIds: [...environmentIds] }),
    expanded: archivedExpanded,
    visibleCount,
  });
  const shelves = deriveThreadListShelves({
    workingThreads: NO_THREADS,
    snoozedThreads: input.snoozedThreads,
    settledThreads: sortSettledThreads(
      visibleThreads.filter((thread) => thread.settledOverride === "settled"),
    ),
    workingShelfExpanded: false,
    snoozedShelfExpanded: input.snoozedExpanded,
    settledShelfExpanded: archivedExpanded,
    workingRouteThreadKey: null,
    parkedRouteThreadKey: input.openThreadKey,
    settledLimit: visibleCount,
    isListedSettled: older.isListed,
    unloadedSettledCount: older.unloadedCount(visibleThreads),
  });
  const failed = useOlderSettledShelfGrowth(older, shelves.listedSettledThreads);
  return {
    snoozedThreads: shelves.visibleSnoozedThreads,
    snoozedCount: shelves.snoozedCount,
    archivedThreads: shelves.renderedSettledThreads,
    /** Every archived thread, including the ones not loaded yet. */
    archivedCount: shelves.settledCount,
    hiddenArchivedCount: archivedExpanded ? shelves.hiddenSettledCount : 0,
    loading: older.loading,
    failed,
    showMoreArchived: useStableCallback(() => {
      if (older.loading) return;
      older.retry();
      // a failed page was already counted when it was first asked for
      if (!failed) setVisibleCount((count) => count + THREAD_LIST_SETTLED_PAGE_COUNT);
    }),
  };
}

export type SidebarParkedThreads = ReturnType<typeof useSidebarParkedThreads>;

/** Wakes or unarchives a thread, which puts its row back under its project. */
export function useRestoreParkedThread() {
  const gt = useGT();
  const { unsettleThread, unsnoozeThread } = useThreadActions();
  return useStableCallback(async (threadRef: ScopedThreadRef, parked: SidebarParkedKind) => {
    const result =
      parked === "snoozed" ? await unsnoozeThread(threadRef) : await unsettleThread(threadRef);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: parked === "snoozed" ? gt`Failed to wake thread` : gt`Failed to unarchive thread`,
        description: error instanceof Error ? error.message : gt`An error occurred.`,
      }),
    );
  });
}

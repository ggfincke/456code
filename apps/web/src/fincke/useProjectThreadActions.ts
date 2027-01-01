// apps/web/src/fincke/useProjectThreadActions.ts
// everything a projects sidebar thread row can do, held once so a rename survives a move
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type { ThreadId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import {
  parseScopedThreadKey,
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
} from "@456code/client-runtime/environment";
import { threadRuntimeCanArchive } from "@456code/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { useRouter } from "@tanstack/react-router";
import { mSource } from "gt-react";
import { type MouseEvent as ReactMouseEvent, type SetStateAction, useRef } from "react";
import { createStore } from "zustand";

import {
  archiveSelectedThreadEntries,
  buildMultiSelectThreadContextMenuItems,
  deleteSelectedThreadEntries,
  isSidebarNestedLinkClick,
  isTrailingDoubleClick,
} from "../components/Sidebar.logic";
import { useSidebar } from "../components/ui/sidebar";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useComposerHandleContext } from "../composerHandleContext";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import type { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useClientSettings } from "../hooks/useSettings";
import { useStableCallback } from "../hooks/useStableCallback";
import { useThreadActions } from "../hooks/useThreadActions";
import { effectiveSnoozed } from "@456code/client-runtime/state/thread-settled";
import { useRestoreParkedThread } from "./sidebar-parked-threads";
import { useOpenPrLink } from "../lib/openPullRequestLink";
import { refocusThreadFromSidebar } from "../lib/terminalFocus";
import { isMacPlatform } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { useSidebarPendingFileDropStore } from "../sidebarPendingFileDropStore";
import type { SidebarProjectGroupMember, SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { readThreadShell } from "../state/entities";
import { readEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { popOutThread } from "../threadPopoutActions";
import { closeThreadPopout, isThreadPoppedOut, threadPopoutsSupported } from "../threadPopoutStore";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  getThreadKeysToDeselectAfterDelete,
  useThreadSelectionStore,
} from "../threadSelectionStore";
import { checkTaskPermission, type ProjectThreadRowProps } from "./ProjectThreadRow";

/** Outside React state, so typing a title renders the one row being renamed. */
export const createThreadRowState = () =>
  createStore(() => ({
    renamingThreadKey: null as string | null,
    renamingTitle: "",
    confirmingArchiveThreadKey: null as string | null,
  }));

type ThreadRowState = ReturnType<typeof createThreadRowState>;

type RowProp =
  | "setRenamingTitle"
  | "startThreadRename"
  | "renamingInputRef"
  | "renamingCommittedRef"
  | "setConfirmingArchiveThreadKey"
  | "confirmArchiveButtonRefs"
  | "handleThreadClick"
  | "navigateToThread"
  | "showThread"
  | "handleMultiSelectContextMenu"
  | "handleThreadContextMenu"
  | "clearSelection"
  | "commitRename"
  | "cancelRename"
  | "attemptArchiveThread"
  | "openPrLink"
  | "onFileDropThreads";

/** Row props that keep their identity, so a change in one thread leaves other rows alone. */
export type ProjectThreadActions = Pick<ProjectThreadRowProps, RowProp> & {
  readonly rowState: ThreadRowState;
};

export interface SidebarMemberProject {
  readonly project: SidebarProjectSnapshot;
  readonly member: SidebarProjectGroupMember;
}

export function useCopyPath() {
  const { copyToClipboard } = useCopyToClipboard<{ path: string }>({
    onCopy: (ctx) => {
      toastManager.add({
        type: "success",
        title: "Path copied",
        description: ctx.path,
      });
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Failed to copy path",
          description: error instanceof Error ? error.message : "An error occurred.",
        }),
      );
    },
  });
  return (path: string) => copyToClipboard(path, { path });
}

export function useProjectThreadActions(input: {
  readonly rowState: ThreadRowState;
  /** The thread on screen, which may be a subagent w/o a row of its own. */
  readonly routeThreadKey: string | null;
  /** The row that stands for it. */
  readonly openThreadKey: string | null;
  /** Settings or Usage covers the thread. */
  readonly pageOpen: boolean;
  /** Every row on screen in order, for shift-click. */
  readonly drawnThreadKeys: readonly string[];
  /** Real projects by scoped project key, each w/ the sidebar project it is grouped in. */
  readonly memberProjectByKey: ReadonlyMap<string, SidebarMemberProject>;
  readonly handleNewThread: ReturnType<typeof useNewThreadHandler>;
}): ProjectThreadActions {
  const { rowState, routeThreadKey, drawnThreadKeys, memberProjectByKey, handleNewThread } = input;
  const openThreadKey =
    input.openThreadKey !== null && drawnThreadKeys.includes(input.openThreadKey)
      ? input.openThreadKey
      : null;
  const { archiveThread, deleteThread, markThreadUnread } = useThreadActions();
  const restoreParkedThread = useRestoreParkedThread();
  const threadPopoutWindowsEnabled = useClientSettings<boolean>(
    (settings) => settings.threadPopoutWindowsEnabled,
  );
  const appSettingsConfirmThreadDelete = useClientSettings<boolean>(
    (settings) => settings.confirmThreadDelete,
  );
  const appSettingsConfirmThreadArchive = useClientSettings<boolean>(
    (settings) => settings.confirmThreadArchive,
  );
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const router = useRouter();
  const queuePendingFileDrop = useSidebarPendingFileDropStore((s) => s.queuePendingFileDrop);
  const clearPendingFileDrop = useSidebarPendingFileDropStore((s) => s.clearPendingFileDrop);
  const { isMobile, setOpenMobile } = useSidebar();
  const toggleThreadSelection = useThreadSelectionStore((state) => state.toggleThread);
  const rangeSelectTo = useThreadSelectionStore((state) => state.rangeSelectTo);
  const clearSelection = useThreadSelectionStore((state) => state.clearSelection);
  const removeFromSelection = useThreadSelectionStore((state) => state.removeFromSelection);
  const setSelectionAnchor = useThreadSelectionStore((state) => state.setAnchor);
  const { copyToClipboard: copyThreadIdToClipboard } = useCopyToClipboard<{
    threadId: ThreadId;
  }>({
    onCopy: (ctx) => {
      toastManager.add({
        type: "success",
        title: "Thread ID copied",
        description: ctx.threadId,
      });
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Failed to copy thread ID",
          description: error instanceof Error ? error.message : "An error occurred.",
        }),
      );
    },
  });
  const copyPath = useCopyPath();
  const openPrLink = useOpenPrLink();
  const composerRef = useComposerHandleContext();
  const renamingCommittedRef = useRef(false);
  const renamingOriginalTitleRef = useRef("");
  const renamingInputRef = useRef<HTMLInputElement | null>(null);
  const confirmArchiveButtonRefs = useRef(new Map<string, HTMLButtonElement>());

  const navigateToThread = (threadRef: ScopedThreadRef) => {
    if (useThreadSelectionStore.getState().selectedThreadKeys.size > 0) {
      clearSelection();
    }
    setSelectionAnchor(scopedThreadKey(threadRef));
    if (isMobile) {
      setOpenMobile(false);
    }
    return router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };
  // a parent's row stands for its open subagent, so the row being active doesn't mean it is on screen
  const showThread = (threadRef: ScopedThreadRef) => {
    if (input.pageOpen || routeThreadKey !== scopedThreadKey(threadRef)) {
      void navigateToThread(threadRef);
    }
  };
  const handleThreadFileDrop = async (threadRef: ScopedThreadRef, files: File[]) => {
    const dropId = queuePendingFileDrop({ target: threadRef, files });
    const targetPathname = router.buildLocation({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    }).pathname;
    if (targetPathname === router.state.location.pathname) return;
    try {
      await navigateToThread(threadRef);
      if (targetPathname !== router.state.location.pathname) {
        clearPendingFileDrop(dropId);
      }
    } catch {
      clearPendingFileDrop(dropId);
    }
  };

  const handleThreadClick = (event: ReactMouseEvent, threadRef: ScopedThreadRef) => {
    if (isSidebarNestedLinkClick(event.target)) return;
    const isMac = isMacPlatform(navigator.platform);
    const isModClick = isMac ? event.metaKey : event.ctrlKey;
    const isShiftClick = event.shiftKey;
    const threadKey = scopedThreadKey(threadRef);
    const currentSelectionCount = useThreadSelectionStore.getState().selectedThreadKeys.size;

    if (isModClick) {
      event.preventDefault();
      toggleThreadSelection(threadKey, openThreadKey);
      return;
    }

    if (isShiftClick) {
      event.preventDefault();
      rangeSelectTo(threadKey, drawnThreadKeys, openThreadKey);
      return;
    }

    // Ignore trailing double-clicks after modifier handling so rename does not navigate or break selection.
    // macOS keeps counting quick clicks across rows, so only the open row's trailing click is a double-click.
    if (isTrailingDoubleClick(event.detail) && routeThreadKey === threadKey) {
      return;
    }

    if (currentSelectionCount > 0) {
      clearSelection();
    }
    setSelectionAnchor(threadKey);
    if (isMobile) {
      setOpenMobile(false);
    }
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
    if (routeThreadKey !== threadKey) return;
    refocusThreadFromSidebar(
      threadRef,
      event.currentTarget.ownerDocument,
      event.detail === 1 && !isMobile ? composerRef : null,
      rowState.getState().renamingThreadKey === threadKey
        ? null
        : () => {
            const thread = readThreadShell(threadRef);
            if (thread) startThreadRename(threadKey, thread.title);
          },
    );
  };

  const handleMultiSelectContextMenu = async (position: { x: number; y: number }) => {
    const api = readLocalApi();
    if (!api) return;
    const threadKeys = [...useThreadSelectionStore.getState().selectedThreadKeys];
    if (threadKeys.length === 0) return;
    const count = threadKeys.length;
    const selectedThreadEntries = threadKeys.flatMap((threadKey) => {
      const threadRef = parseScopedThreadKey(threadKey);
      const thread = threadRef ? readThreadShell(threadRef) : null;
      return threadRef && thread ? [{ threadKey, threadRef, thread }] : [];
    });
    const hasRunningThread = selectedThreadEntries.some(
      ({ thread }) => !threadRuntimeCanArchive(thread.runtime),
    );
    const canOperateSelection = selectedThreadEntries.every(({ threadRef }) =>
      readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope),
    );

    const clicked = await api.contextMenu.show(
      buildMultiSelectThreadContextMenuItems({ count, hasRunningThread }).map((item) =>
        item.id === "archive" || item.id === "delete"
          ? { ...item, disabled: item.disabled || !canOperateSelection }
          : item,
      ),
      position,
    );

    if (clicked === "mark-unread") {
      for (const { threadRef } of selectedThreadEntries) {
        markThreadUnread(threadRef);
      }
      clearSelection();
      return;
    }

    if (
      (clicked === "archive" || clicked === "delete") &&
      !selectedThreadEntries.every(({ threadRef }) => checkTaskPermission(threadRef.environmentId))
    ) {
      return;
    }

    if (clicked === "archive") {
      if (appSettingsConfirmThreadArchive) {
        const confirmed = await api.dialogs.confirm(
          `Archive ${count} thread${count === 1 ? "" : "s"}?`,
        );
        if (!confirmed) return;
      }
      if (
        !selectedThreadEntries.every(({ threadRef }) =>
          checkTaskPermission(threadRef.environmentId),
        )
      ) {
        return;
      }

      const archiveOutcome = await archiveSelectedThreadEntries({
        entries: selectedThreadEntries,
        archive: ({ threadRef }, onArchived) => archiveThread(threadRef, { onArchived }),
      });
      for (const failure of archiveOutcome.followupFailures) {
        if (isAtomCommandInterrupted(failure)) continue;
        const error = squashAtomCommandFailure(failure);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Thread archived, but navigation failed",
            description: error instanceof Error ? error.message : "An error occurred.",
          }),
        );
      }
      if (archiveOutcome.mutationFailure) {
        removeFromSelection(archiveOutcome.archivedThreadKeys);
        if (!isAtomCommandInterrupted(archiveOutcome.mutationFailure)) {
          const error = squashAtomCommandFailure(archiveOutcome.mutationFailure);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: "Failed to archive threads",
              description: error instanceof Error ? error.message : "An error occurred.",
            }),
          );
        }
        return;
      }
      removeFromSelection(threadKeys);
      return;
    }

    if (clicked !== "delete") return;

    if (appSettingsConfirmThreadDelete) {
      const confirmed = await api.dialogs.confirm(
        [
          `Delete ${count} thread${count === 1 ? "" : "s"}?`,
          "This permanently clears conversation history for these threads.",
        ].join("\n"),
        { variant: "destructive" },
      );
      if (!confirmed) return;
    }
    if (
      !selectedThreadEntries.every(({ threadRef }) => checkTaskPermission(threadRef.environmentId))
    ) {
      return;
    }

    const { deletedThreadKeys, firstFailure } = await deleteSelectedThreadEntries({
      entries: selectedThreadEntries,
      delete: ({ threadRef }, deletedThreadKeys) => deleteThread(threadRef, { deletedThreadKeys }),
    });
    if (firstFailure !== null) {
      const firstError = squashAtomCommandFailure(firstFailure);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Failed to delete threads",
          description: firstError instanceof Error ? firstError.message : "An error occurred.",
        }),
      );
    }
    removeFromSelection(
      getThreadKeysToDeselectAfterDelete(threadKeys, deletedThreadKeys, (threadKey) => {
        const threadRef = parseScopedThreadKey(threadKey);
        return threadRef !== null && readThreadShell(threadRef) !== null;
      }),
    );
  };

  const attemptArchiveThread = async (threadRef: ScopedThreadRef) => {
    if (!checkTaskPermission(threadRef.environmentId)) return;
    const result = await archiveThread(threadRef);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Failed to archive thread",
          description: error instanceof Error ? error.message : "An error occurred.",
        }),
      );
    }
  };

  const cancelRename = () => {
    rowState.setState({ renamingThreadKey: null });
    renamingInputRef.current = null;
  };

  const startThreadRename = (threadKey: string, title: string) => {
    const threadRef = parseScopedThreadKey(threadKey);
    if (!threadRef || !checkTaskPermission(threadRef.environmentId)) return;
    rowState.setState({ renamingThreadKey: threadKey, renamingTitle: title });
    renamingOriginalTitleRef.current = title;
    renamingCommittedRef.current = false;
  };

  const commitRename = async (threadRef: ScopedThreadRef, newTitle: string) => {
    const originalTitle = renamingOriginalTitleRef.current;
    const threadKey = scopedThreadKey(threadRef);
    if (rowState.getState().renamingThreadKey === threadKey) {
      rowState.setState({ renamingThreadKey: null });
      renamingInputRef.current = null;
    }

    const trimmed = newTitle.trim();
    if (trimmed.length === 0) {
      toastManager.add({
        type: "warning",
        title: "Thread title cannot be empty",
      });
      return;
    }
    if (trimmed === originalTitle) {
      return;
    }
    const result = await updateThreadMetadata({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        title: trimmed,
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Failed to rename thread",
          description: error instanceof Error ? error.message : "An error occurred.",
        }),
      );
    }
  };

  const handleThreadContextMenu = async (
    threadRef: ScopedThreadRef,
    position: { x: number; y: number },
  ) => {
    const api = readLocalApi();
    if (!api) return;
    const threadKey = scopedThreadKey(threadRef);
    const thread = readThreadShell(threadRef);
    if (!thread) return;
    const owner = memberProjectByKey.get(
      scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
    );
    const threadWorkspacePath = thread.worktreePath ?? owner?.member.workspaceRoot ?? null;
    const canOperateThread = readEnvironmentScope(
      thread.environmentId,
      AuthOrchestrationOperateScope,
    );
    const wasPoppedOut = isThreadPoppedOut(threadRef);
    const archived = thread.settledOverride === "settled";
    const snoozed = effectiveSnoozed(thread, { now: new Date().toISOString() });
    const clicked = await api.contextMenu.show(
      [
        // w/ the Labs switch off, an open window still offers its way back
        ...(threadPopoutsSupported && (threadPopoutWindowsEnabled || wasPoppedOut)
          ? [
              {
                id: "popout",
                label: wasPoppedOut ? "Return to main window" : "Pop out into window",
              },
            ]
          : []),
        ...(thread.branch
          ? [{ id: "new-thread-on-branch", label: `New thread on ${thread.branch}` }]
          : []),
        { id: "rename", label: "Rename thread", disabled: !canOperateThread },
        { id: "mark-unread", label: "Mark unread" },
        { id: "copy-path", label: "Copy Path" },
        { id: "copy-thread-id", label: "Copy Thread ID" },
        { id: "project-settings", label: "Project settings", disabled: owner === undefined },
        ...(snoozed ? [{ id: "wake", label: "Wake thread", disabled: !canOperateThread }] : []),
        archived
          ? { id: "unarchive", label: "Unarchive thread", disabled: !canOperateThread }
          : {
              id: "archive",
              label: "Archive thread",
              icon: "archive",
              disabled: !canOperateThread || !threadRuntimeCanArchive(thread.runtime),
            },
        {
          id: "delete",
          label: "Delete",
          destructive: true,
          icon: "trash",
          disabled: !canOperateThread,
        },
      ],
      position,
    );

    if (clicked === "popout") {
      if (wasPoppedOut) closeThreadPopout(threadRef);
      else popOutThread(threadRef, mSource);
      return;
    }
    if (clicked === "project-settings") {
      if (!owner) return;
      if (isMobile) setOpenMobile(false);
      void router.navigate({
        to: "/projects/$projectKey",
        params: { projectKey: owner.project.projectKey },
      });
      return;
    }

    if (clicked === "new-thread-on-branch") {
      const result = await settlePromise(() =>
        handleNewThread(scopeProjectRef(thread.environmentId, thread.projectId), {
          branch: thread.branch,
          worktreePath: thread.worktreePath,
          envMode: thread.worktreePath ? "worktree" : "local",
          startFromOrigin: false,
        }),
      );
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not create thread",
            description: error instanceof Error ? error.message : "An error occurred.",
          }),
        );
      }
      return;
    }

    if (clicked === "rename") {
      startThreadRename(threadKey, thread.title);
      return;
    }

    if (clicked === "mark-unread") {
      markThreadUnread(threadRef);
      return;
    }
    if (clicked === "copy-path") {
      if (!threadWorkspacePath) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Path unavailable",
            description: "This thread does not have a workspace path to copy.",
          }),
        );
        return;
      }
      copyPath(threadWorkspacePath);
      return;
    }
    if (clicked === "copy-thread-id") {
      copyThreadIdToClipboard(thread.id, { threadId: thread.id });
      return;
    }
    if (clicked === "wake" || clicked === "unarchive") {
      if (checkTaskPermission(threadRef.environmentId)) {
        await restoreParkedThread(threadRef, clicked === "wake" ? "snoozed" : "archived");
      }
      return;
    }
    if (clicked === "archive") {
      if (!checkTaskPermission(threadRef.environmentId)) return;
      if (appSettingsConfirmThreadArchive) {
        const confirmed = await api.dialogs.confirm(`Archive thread "${thread.title}"?`);
        if (!confirmed) return;
      }
      await attemptArchiveThread(threadRef);
      return;
    }
    if (clicked !== "delete") return;
    if (!checkTaskPermission(threadRef.environmentId)) return;
    if (appSettingsConfirmThreadDelete) {
      const confirmed = await api.dialogs.confirm(
        [
          `Delete thread "${thread.title}"?`,
          "This permanently clears conversation history for this thread.",
        ].join("\n"),
        { variant: "destructive" },
      );
      if (!confirmed) {
        return;
      }
    }
    if (!checkTaskPermission(threadRef.environmentId)) return;
    const result = await deleteThread(threadRef);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Failed to delete thread",
          description: error instanceof Error ? error.message : "An error occurred.",
        }),
      );
    }
  };

  // each is a constant, so the compiler caches the object & every row's props with it
  return {
    rowState,
    renamingInputRef,
    renamingCommittedRef,
    confirmArchiveButtonRefs,
    clearSelection,
    setRenamingTitle: useStableCallback((title: string) =>
      rowState.setState({ renamingTitle: title }),
    ),
    setConfirmingArchiveThreadKey: useStableCallback((next: SetStateAction<string | null>) =>
      rowState.setState((state) => ({
        confirmingArchiveThreadKey:
          typeof next === "function" ? next(state.confirmingArchiveThreadKey) : next,
      })),
    ),
    startThreadRename: useStableCallback(startThreadRename),
    commitRename: useStableCallback(commitRename),
    cancelRename: useStableCallback(cancelRename),
    handleThreadClick: useStableCallback(handleThreadClick),
    navigateToThread: useStableCallback(navigateToThread),
    showThread: useStableCallback(showThread),
    onFileDropThreads: useStableCallback(handleThreadFileDrop),
    handleMultiSelectContextMenu: useStableCallback(handleMultiSelectContextMenu),
    handleThreadContextMenu: useStableCallback(handleThreadContextMenu),
    attemptArchiveThread: useStableCallback(attemptArchiveThread),
    openPrLink: useStableCallback(openPrLink),
  };
}

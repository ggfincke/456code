// apps/web/src/fincke/ProjectThreadRow.tsx
// shared thread row for the projects view: one line in lists, two in needs you & working
import "./sidebarTokens.css";
import { textDirection } from "~/textDirection";
import { useSupportsMultiplePullRequests } from "~/hooks/useSupportsMultiplePullRequests";
import { resolveThreadCurrentPullRequestLink } from "@456code/client-runtime/thread-pull-requests";
import {
  AlarmClockOffIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  EllipsisIcon,
  Globe2Icon,
  PinIcon,
} from "lucide-react";
import {
  prStatusIndicator,
  PrStatusTooltipContent,
  resolveThreadPullRequestBadgePresentation,
  ThreadTerminalStatusButton,
  useLinkedThreadPullRequest,
} from "../components/ThreadStatusIndicators";
import { useSharedThreadPullRequestBadge } from "~/state/pullRequests";
import { ThreadWorktreeIndicator } from "./ThreadWorktreeIndicator";
import { useSidebarLinkedIssueState } from "../state/issues";
import { ThreadDetailsIssueRows } from "../components/chat/ThreadDetailsIssueRows";
import { IssueGlyph, issueStatePresentation } from "../components/issue/issuePresentation";
import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import React, { createContext, memo, useContext, useState } from "react";
import { cn } from "~/lib/utils";
import { AuthOrchestrationOperateScope, AuthPreviewOperateScope } from "@456code/contracts/auth";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { resolveEnvironmentMachineKind } from "@456code/contracts/server";
import { scopedThreadKey, scopeThreadRef } from "@456code/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { threadRuntimeCanArchive } from "@456code/client-runtime/state/models";
import { threadWokeAt } from "@456code/client-runtime/state/thread-settled";
import { resolveSettledThreadTimestamp } from "@456code/client-runtime/state/thread-sort";
import { isDesktopLocalConnectionTarget } from "../connection/desktopLocal";
import { useRightPanelStore } from "../rightPanelStore";
import { makeWorkspaceFileDropHandlers } from "../components/chat/workspaceFileDrop";
import { useThreadRunningTerminalIds } from "../state/terminalSessions";
import { useThreadDiscoveredPorts } from "../portDiscoveryState";
import { openDiscoveredPort } from "../components/preview/openDiscoveredPort";
import { useAtomCommand } from "../state/use-atom-command";
import { ORCHESTRATION_OPERATE_DENIED_MESSAGE } from "../state/use-orchestration-command";
import { mSource, useGT, useMessages } from "gt-react";
import { previewEnvironment } from "../state/preview";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useUiStateStore } from "../uiStateStore";
import { useEnvironment, usePrimaryEnvironmentId } from "../state/environments";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useRelativeTimeState } from "../hooks/useRelativeTimeState";
import { SnoozeWakeLabel } from "../components/sidebar/SidebarThreadRow";
import {
  isThreadInterrupted,
  resolveSidebarRowReason,
  SidebarRowContextLine,
  useVisitInView,
} from "./sidebar-row-context";
import type { SidebarParkedKind } from "./sidebar-parked-threads";
import {
  SIDEBAR_WAIT_LABELS,
  SidebarStatusIcon,
  sidebarStatusKindForPill,
} from "./SidebarStatusIcon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { SidebarMenuSubItem } from "../components/ui/sidebar";
import { useThreadSelectionStore } from "../threadSelectionStore";
import {
  hasUnseenCompletion,
  resolveSidebarRowAccessibility,
  resolveSidebarThreadStatus,
  shouldRecedeSidebarThread,
  resolveThreadLastVisitedAt,
  resolveThreadStatusPill,
  useSidebarRowSubscriptionLease,
  setFileDragActive,
} from "../components/Sidebar.logic";
import { useIsMobile } from "~/hooks/useMediaQuery";
import type { SidebarThreadSummary } from "../types";

export const SIDEBAR_ICON_ACTION_BUTTON_CLASS =
  "inline-flex h-6 min-w-6 cursor-pointer items-center justify-center rounded-md px-0.75 text-icon-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring";

function CompactRelativeTime(props: { timestamp: string }) {
  const relative = useRelativeTimeState(props.timestamp);
  if (relative.status !== "relative") return null;
  return relative.value === "just now" ? "now" : relative.value;
}

export interface ProjectThreadRowProps {
  projectLabel: string | null;
  parentRowKey: string;
  /** In Needs you or Working, where a second line says why, in which project & on which host. */
  promoted?: boolean;
  /** In Snoozed or Archived, where the row's action takes the thread back out. */
  parked?: SidebarParkedKind | null;
  onRestore?: (threadRef: ScopedThreadRef, parked: SidebarParkedKind) => void;
  thread: SidebarThreadSummary;
  orderedProjectThreadKeys: readonly string[];
  isActive: boolean;
  openPullRequestsInRightPanel: boolean;
  jumpLabel: string | null;
  appSettingsConfirmThreadArchive: boolean;
  renamingThreadKey: string | null;
  renamingTitle: string;
  setRenamingTitle: (title: string) => void;
  startThreadRename: (threadKey: string, title: string) => void;
  renamingInputRef: React.RefObject<HTMLInputElement | null>;
  renamingCommittedRef: React.RefObject<boolean>;
  confirmingArchiveThreadKey: string | null;
  setConfirmingArchiveThreadKey: React.Dispatch<React.SetStateAction<string | null>>;
  confirmArchiveButtonRefs: React.RefObject<Map<string, HTMLButtonElement>>;
  handleThreadClick: (
    event: React.MouseEvent,
    threadRef: ScopedThreadRef,
    orderedProjectThreadKeys: readonly string[],
  ) => void;
  navigateToThread: (threadRef: ScopedThreadRef) => Promise<void>;
  /** Navigates unless this very thread is already on screen. */
  showThread: (threadRef: ScopedThreadRef) => void;
  handleMultiSelectContextMenu: (position: { x: number; y: number }) => Promise<void>;
  handleThreadContextMenu: (
    threadRef: ScopedThreadRef,
    position: { x: number; y: number },
  ) => Promise<void>;
  clearSelection: () => void;
  commitRename: (threadRef: ScopedThreadRef, newTitle: string) => Promise<void>;
  cancelRename: () => void;
  attemptArchiveThread: (threadRef: ScopedThreadRef) => Promise<void>;
  openPrLink: (
    event: React.MouseEvent<HTMLElement>,
    prUrl: string,
    threadRef?: ScopedThreadRef,
  ) => boolean;
  onFileDropThreads: (threadRef: ScopedThreadRef, files: File[]) => void;
}

export function checkTaskPermission(environmentId: EnvironmentId): boolean {
  if (readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return true;
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: "Action unavailable",
      description: mSource(ORCHESTRATION_OPERATE_DENIED_MESSAGE),
    }),
  );
  return false;
}

// the active row reports itself, so a route change scrolls to it once it mounts.
export const RevealActiveRowContext = createContext<
  (row: HTMLElement | null, threadKey: string) => void
>(() => {});

export const ProjectThreadRow = memo(function ProjectThreadRow(props: ProjectThreadRowProps) {
  const {
    projectLabel,
    parentRowKey,
    promoted = false,
    parked = null,
    onRestore,
    orderedProjectThreadKeys,
    isActive,
    openPullRequestsInRightPanel,
    jumpLabel,
    appSettingsConfirmThreadArchive,
    renamingThreadKey,
    renamingTitle,
    setRenamingTitle,
    startThreadRename,
    renamingInputRef,
    renamingCommittedRef,
    confirmingArchiveThreadKey,
    setConfirmingArchiveThreadKey,
    confirmArchiveButtonRefs,
    handleThreadClick,
    navigateToThread,
    showThread,
    handleMultiSelectContextMenu,
    handleThreadContextMenu,
    clearSelection,
    commitRename,
    cancelRename,
    attemptArchiveThread,
    openPrLink,
    onFileDropThreads,
    thread,
  } = props;
  const gt = useGT();
  const m = useMessages();
  const canOperateThread = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const canOperatePreview = useEnvironmentScope(thread.environmentId, AuthPreviewOperateScope);
  const threadKey = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const revealActiveRow = useContext(RevealActiveRowContext);
  const { leaseLiveStatus, rowRef } = useSidebarRowSubscriptionLease(isActive);
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById[threadKey]);
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt);
  const isSelected = useThreadSelectionStore((state) => state.selectedThreadKeys.has(threadKey));
  const runningTerminalIds = useThreadRunningTerminalIds({
    environmentId: thread.environmentId,
    threadId: thread.id,
  });
  const isMobile = useIsMobile();
  const discoveredPorts = useThreadDiscoveredPorts({
    environmentId: thread.environmentId,
    threadId: thread.id,
  });
  const openPreview = useAtomCommand(previewEnvironment.open, {
    reportFailure: false,
  });
  const environment = useEnvironment(thread.environmentId);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const isRemoteThread = thread.environmentId !== primaryEnvironmentId;
  const remoteEnvLabel = environment?.label ?? null;
  const remoteMachine = resolveEnvironmentMachineKind(environment?.serverConfig ?? null);
  const isDesktopLocalThread =
    environment !== null && isDesktopLocalConnectionTarget(environment.entry.target);
  const threadEnvironmentLabel = isRemoteThread
    ? (remoteEnvLabel ?? (isDesktopLocalThread ? "Local" : "Remote"))
    : null;
  // a parked row's action takes it back out instead
  const canArchive = canOperateThread && parked === null && threadRuntimeCanArchive(thread.runtime);
  const canRestore = canOperateThread && parked !== null && onRestore !== undefined;
  const visitedThread = {
    ...thread,
    lastVisitedAt: useVisitInView(isActive, thread.latestRun?.completedAt, lastVisitedAt),
  };
  // only Needs you lists a woken thread nobody has opened yet, so its wake time has passed there
  const wokeAt =
    parentRowKey === "section:needs-you" && thread.snoozedUntil != null
      ? threadWokeAt(thread, { now: thread.snoozedUntil })
      : null;
  const threadStatus = resolveThreadStatusPill({ thread: visitedThread, wokeAt });
  const statusKind = threadStatus
    ? sidebarStatusKindForPill(threadStatus.label)
    : isThreadInterrupted(thread)
      ? "interrupted"
      : "idle";
  const asksUser = statusKind in SIDEBAR_WAIT_LABELS;
  const statusLabel = threadStatus
    ? m(threadStatus.label)
    : statusKind === "interrupted"
      ? gt`Interrupted`
      : null;
  const reason = promoted
    ? resolveSidebarRowReason({
        thread,
        kind: statusKind,
        pillLabel: threadStatus?.label ?? null,
        wokeAt,
      })
    : null;
  const hostLabel = promoted ? (threadEnvironmentLabel ?? remoteEnvLabel ?? gt`Local`) : null;
  const accessibility = resolveSidebarRowAccessibility({
    title: thread.title,
    statusLabel: reason?.label ? m(reason.label) : statusLabel,
    projectDisplayName: [projectLabel, hostLabel].filter(Boolean).join(", ") || null,
    isActive,
  });
  const linkedPullRequestStatus = useLinkedThreadPullRequest(
    thread.environmentId,
    thread.linkedPullRequest,
    leaseLiveStatus,
    thread.pullRequests,
    thread.branchPullRequest,
  );
  const pr = linkedPullRequestStatus?.pr ?? null;
  const supportsMultiplePullRequests = useSupportsMultiplePullRequests(thread.environmentId);
  const prBadgeShape = useSharedThreadPullRequestBadge(
    thread.environmentId,
    thread.projectId,
    supportsMultiplePullRequests && (thread.pullRequests?.length ?? 0) >= 2
      ? thread.pullRequests
      : undefined,
  );
  const issueState = useSidebarLinkedIssueState(
    thread.environmentId,
    leaseLiveStatus ? thread.issues : undefined,
  );
  // hooks must precede this ref's plain uses for the compiler to cache it.
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const fileDropHandlers = makeWorkspaceFileDropHandlers({
    setDragActive: (active) => setFileDragActive(setIsFileDragOver, active),
    addFiles: (files) => {
      onFileDropThreads(threadRef, files);
    },
    addFolders: () => {},
  });
  const highlighted = isActive || isSelected;
  const shouldRecede = shouldRecedeSidebarThread({
    status: resolveSidebarThreadStatus(thread),
    isUnread: hasUnseenCompletion(visitedThread),
    isWoke: threadStatus?.label === "Woke",
    isActive,
    isSelected,
  });
  const handleOpenDiscoveredPort = (event: React.MouseEvent<HTMLButtonElement>) => {
    const port = discoveredPorts[0];
    if (!port || !canOperatePreview) return;
    event.preventDefault();
    event.stopPropagation();
    navigateToThread(threadRef);
    void (async () => {
      const result = await openDiscoveredPort({ threadRef, port, openPreview });
      if (result._tag === "Success" || isAtomCommandInterrupted(result)) {
        return;
      }
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Unable to open preview",
          description: error instanceof Error ? error.message : "The preview could not be opened.",
        }),
      );
    })();
  };
  const currentLinkedPr = supportsMultiplePullRequests
    ? resolveThreadCurrentPullRequestLink(thread.pullRequests)
    : null;
  const prStatus = prStatusIndicator(pr, linkedPullRequestStatus?.sourceControlProvider, m);
  const prBadgePresentation = resolveThreadPullRequestBadgePresentation(
    {
      badge: prBadgeShape,
      number: pr?.number ?? currentLinkedPr?.number,
      url: pr?.url ?? currentLinkedPr?.url,
      status: prStatus,
    },
    m,
  );
  const prOpensList =
    prBadgeShape !== null && (prBadgeShape.kind === "stack" || prBadgeShape.others > 0);
  const firstIssue = thread.issues?.[0];
  const issueCount = thread.issues?.length ?? 0;
  const issueStatus = issueState === null ? null : issueStatePresentation(issueState);
  const IssueIcon = issueStatus?.Icon ?? IssueGlyph.issue;
  const issueLabel =
    issueCount === 1 && firstIssue
      ? `Issue ${firstIssue.displayKey}: ${firstIssue.title}${issueStatus ? `, ${issueStatus.label}` : ""}`
      : `${issueCount} linked ${issueCount === 1 ? "issue" : "issues"}`;
  const isConfirmingArchive = canArchive && confirmingArchiveThreadKey === threadKey;
  const metaColor = highlighted
    ? "text-(--sidebar-selected-meta)"
    : "text-sidebar-muted-foreground group-hover/project-thread-row:text-(--sidebar-selected-meta)";
  const clearConfirmingArchive = () => {
    setConfirmingArchiveThreadKey((current) => (current === threadKey ? null : current));
  };
  const handleMouseLeave = () => {
    clearConfirmingArchive();
  };
  const handleBlurCapture = (event: React.FocusEvent<HTMLLIElement>) => {
    const currentTarget = event.currentTarget;
    requestAnimationFrame(() => {
      if (currentTarget.contains(document.activeElement)) {
        return;
      }
      clearConfirmingArchive();
    });
  };
  const handleRowClick = (event: React.MouseEvent) => {
    handleThreadClick(event, threadRef, orderedProjectThreadKeys);
  };
  const handleRowDoubleClick = (event: React.MouseEvent) => {
    if (!readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) return;
    if (renamingThreadKey === threadKey) return;
    // mobile navigation closes the sidebar on the first tap, so rename stays in the context menu.
    if (isMobile) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if ((event.target as HTMLElement).closest("button, a")) return;
    event.preventDefault();
    startThreadRename(threadKey, thread.title);
  };
  const handleRowKeyDown = (event: React.KeyboardEvent) => {
    if (event.target !== event.currentTarget) return;
    if (
      event.key === "F2" &&
      renamingThreadKey !== threadKey &&
      readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)
    ) {
      event.preventDefault();
      startThreadRename(threadKey, thread.title);
      return;
    }
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    navigateToThread(threadRef);
  };
  const handleRowContextMenu = async (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const { selectedThreadKeys } = useThreadSelectionStore.getState();
    const inSelection = selectedThreadKeys.has(threadKey);
    if (!inSelection && selectedThreadKeys.size > 0) clearSelection();

    const position = { x: event.clientX, y: event.clientY };
    if (event.type === "click" && event.detail === 0) {
      const bounds = event.currentTarget.getBoundingClientRect();
      position.x = bounds.left;
      position.y = bounds.bottom;
    }
    const result = await settlePromise(() =>
      inSelection
        ? handleMultiSelectContextMenu(position)
        : handleThreadContextMenu(threadRef, position),
    );
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Thread action failed",
          description: error instanceof Error ? error.message : "An error occurred.",
        }),
      );
    }
  };
  const handlePrClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    const url = prStatus?.url ?? currentLinkedPr?.url;
    if (!url) return;
    const openedInRightPanel = openPrLink(
      event,
      url,
      openPullRequestsInRightPanel ? threadRef : undefined,
    );
    if (openedInRightPanel && openPullRequestsInRightPanel) showThread(threadRef);
  };
  const handleRenameInputRef = (element: HTMLInputElement | null) => {
    if (element && renamingInputRef.current !== element) {
      renamingInputRef.current = element;
      element.focus();
      element.select();
    }
  };
  const handleRenameInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setRenamingTitle(event.target.value);
  };
  const handleRenameInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      renamingCommittedRef.current = true;
      void commitRename(threadRef, renamingTitle);
    } else if (event.key === "Escape") {
      event.preventDefault();
      renamingCommittedRef.current = true;
      cancelRename();
    }
  };
  const handleRenameInputBlur = () => {
    if (!renamingCommittedRef.current) {
      renamingCommittedRef.current = true;
      void commitRename(threadRef, renamingTitle);
    }
  };
  // stop dblclick propagation so word selection cannot restart rename and discard edits.
  const handleRenameInputClick = (event: React.MouseEvent<HTMLInputElement>) => {
    event.stopPropagation();
  };
  const handleConfirmArchiveRef = (element: HTMLButtonElement | null) => {
    if (element) {
      confirmArchiveButtonRefs.current.set(threadKey, element);
    } else {
      confirmArchiveButtonRefs.current.delete(threadKey);
    }
  };
  const stopPropagationOnPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
  };
  const handleConfirmArchiveClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    clearConfirmingArchive();
    void attemptArchiveThread(threadRef);
  };
  const handleStartArchiveConfirmation = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!checkTaskPermission(thread.environmentId)) return;
    setConfirmingArchiveThreadKey(threadKey);
    requestAnimationFrame(() => {
      confirmArchiveButtonRefs.current.get(threadKey)?.focus();
    });
  };
  const handleArchiveImmediateClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    void attemptArchiveThread(threadRef);
  };

  const handleRestoreClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (parked === null || !checkTaskPermission(thread.environmentId)) return;
    onRestore?.(threadRef, parked);
  };
  const restoreLabel = parked === "snoozed" ? gt`Wake thread now` : gt`Unarchive thread`;
  const RestoreIcon = parked === "snoozed" ? AlarmClockOffIcon : ArchiveRestoreIcon;
  const hasTrailingContent =
    !promoted ||
    isConfirmingArchive ||
    Boolean(jumpLabel) ||
    (isRemoteThread && !isDesktopLocalThread);
  const hasHoverTrailingAction = canArchive || canRestore;

  return (
    <SidebarMenuSubItem
      ref={rowRef}
      className="w-full"
      data-thread-item
      {...fileDropHandlers}
      onMouseLeave={handleMouseLeave}
      onBlurCapture={handleBlurCapture}
    >
      <div
        ref={isActive ? (node) => revealActiveRow(node, threadKey) : undefined}
        role="button"
        tabIndex={0}
        data-active={isActive}
        aria-label={accessibility.label}
        aria-current={accessibility.current}
        data-sidebar-row={threadKey}
        data-sidebar-parent={parentRowKey}
        data-slot="sidebar-menu-sub-button"
        data-sidebar="menu-sub-button"
        data-size="sm"
        data-testid={`thread-row-${thread.id}`}
        className={cn(
          "group/project-thread-row relative isolate flex w-full min-w-0 cursor-pointer select-none overflow-hidden pr-2.5 pl-8.5 text-left text-xs text-sidebar-foreground outline-hidden before:absolute before:inset-y-0 before:left-[19px] before:w-px before:bg-(--frame-border) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring group-data-[collapsible=icon]:hidden",
          promoted
            ? "h-[42px] flex-col justify-center pointer-coarse:h-[60px]"
            : "h-[25px] items-center gap-2 pointer-coarse:h-[44px]",
          highlighted ? "bg-sidebar-row-selected" : "hover:bg-sidebar-row-hover",
          isFileDragOver && "ring-1 ring-inset ring-primary/70",
        )}
        onClick={handleRowClick}
        onDoubleClick={handleRowDoubleClick}
        onKeyDown={handleRowKeyDown}
        onContextMenu={handleRowContextMenu}
      >
        {/* an ordinary row is this one line, so the wrapper draws no box of its own there */}
        <div className={promoted ? "flex h-5 w-full min-w-0 items-center gap-2" : "contents"}>
          <span className="flex h-full w-[16px] shrink-0 items-center justify-center">
            <SidebarStatusIcon
              kind={statusKind}
              label={statusLabel ?? "Idle"}
              colorClass={threadStatus?.colorClass ?? metaColor}
            />
          </span>
          {canOperateThread && renamingThreadKey === threadKey ? (
            <input
              ref={handleRenameInputRef}
              className="min-w-0 flex-1 truncate rounded border border-ring bg-transparent px-0.5 text-xs outline-none"
              value={renamingTitle}
              onChange={handleRenameInputChange}
              onKeyDown={handleRenameInputKeyDown}
              onBlur={handleRenameInputBlur}
              onClick={handleRenameInputClick}
              onDoubleClick={handleRenameInputClick}
            />
          ) : (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    className={cn(
                      "min-w-12 flex-1 truncate",
                      shouldRecede &&
                        "text-(--sidebar-selected-meta) group-hover/project-thread-row:text-sidebar-foreground group-focus-visible/project-thread-row:text-sidebar-foreground",
                    )}
                    dir={textDirection(thread.title)}
                    data-testid={`thread-title-${thread.id}`}
                  >
                    {thread.title}
                  </span>
                }
              />
              <TooltipPopup side="top">{accessibility.label}</TooltipPopup>
            </Tooltip>
          )}
          <div className="ml-auto flex min-w-0 items-center gap-1.5 overflow-clip empty:hidden">
            {prBadgePresentation !== null ? (
              prOpensList ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={prBadgePresentation.label}
                        className={cn(
                          "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-sm outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                          prBadgePresentation.toneClassName,
                        )}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          useRightPanelStore.getState().open(threadRef, "pull-requests");
                          showThread(threadRef);
                        }}
                      />
                    }
                  >
                    <prBadgePresentation.Icon aria-hidden className="size-3" />
                  </TooltipTrigger>
                  <TooltipPopup side="top">{prBadgePresentation.label}</TooltipPopup>
                </Tooltip>
              ) : prStatus && pr ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <a
                        href={prStatus.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={prBadgePresentation.label}
                        className={cn(
                          "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-sm outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                          prBadgePresentation.toneClassName,
                        )}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={handlePrClick}
                      >
                        <prBadgePresentation.Icon aria-hidden className="size-3" />
                      </a>
                    }
                  />
                  <TooltipPopup side="top">
                    <PrStatusTooltipContent status={prStatus} />
                  </TooltipPopup>
                </Tooltip>
              ) : currentLinkedPr ? (
                <a
                  href={currentLinkedPr.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={handlePrClick}
                  className={cn("shrink-0", prBadgePresentation.toneClassName)}
                  aria-label={prBadgePresentation.label}
                >
                  <prBadgePresentation.Icon aria-hidden className="size-3" />
                </a>
              ) : null
            ) : null}
            {firstIssue ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={issueLabel}
                      className={cn(
                        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-sm outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                        issueStatus?.toneClassName ?? "text-muted-foreground",
                      )}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        useRightPanelStore.getState().open(threadRef, "pull-requests");
                        showThread(threadRef);
                      }}
                    />
                  }
                >
                  <IssueIcon aria-hidden className="size-3" />
                </TooltipTrigger>
                <TooltipPopup
                  side="top"
                  sideOffset={0}
                  variant="glass"
                  className="pointer-events-auto w-80 max-w-[calc(100vw-2rem)] text-left whitespace-normal"
                  onContextMenu={(event) => event.stopPropagation()}
                >
                  <div className="-mx-1 max-h-[calc(var(--available-height)-0.5rem-2px)] overflow-y-auto overscroll-contain">
                    <ThreadDetailsIssueRows
                      links={thread.issues ?? []}
                      threadRef={threadRef}
                      compact={false}
                      mountScope="sidebar-tooltip"
                      onOpen={() => showThread(threadRef)}
                    />
                  </div>
                </TooltipPopup>
              </Tooltip>
            ) : null}
            {canOperatePreview && discoveredPorts.length > 0 && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={`Open localhost:${discoveredPorts[0]?.port ?? ""}`}
                      className="inline-flex cursor-pointer items-center justify-center text-success-foreground outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                      onClick={handleOpenDiscoveredPort}
                    />
                  }
                >
                  <Globe2Icon className="size-3" />
                </TooltipTrigger>
                <TooltipPopup side="top">
                  Open localhost:{discoveredPorts[0]?.port}
                  {discoveredPorts.length > 1 ? ` (+${discoveredPorts.length - 1})` : ""}
                </TooltipPopup>
              </Tooltip>
            )}
            <ThreadWorktreeIndicator thread={thread} />
            <ThreadTerminalStatusButton
              threadRef={threadRef}
              terminalIds={runningTerminalIds}
              onThreadActivate={navigateToThread}
            />
            {thread.pinnedAt != null && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      role="img"
                      aria-label="Pinned"
                      data-testid={`project-thread-pin-${thread.id}`}
                      className={cn("inline-flex shrink-0 items-center justify-center", metaColor)}
                    />
                  }
                >
                  <PinIcon aria-hidden className="size-3" />
                </TooltipTrigger>
                <TooltipPopup side="top">Pinned</TooltipPopup>
              </Tooltip>
            )}
          </div>
          <div
            className={cn(
              "flex shrink-0 items-center gap-1.5",
              !hasTrailingContent &&
                (hasHoverTrailingAction
                  ? "pointer-fine:-ml-2 pointer-fine:group-hover/menu-sub-item:ml-0 pointer-fine:group-focus-within/menu-sub-item:ml-0"
                  : "pointer-fine:-ml-2"),
            )}
          >
            <button
              type="button"
              data-thread-selection-safe
              aria-label={`More actions for ${thread.title}`}
              aria-haspopup="menu"
              className="hidden size-[44px] shrink-0 items-center justify-center text-(--sidebar-selected-meta) outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:inline-flex"
              onPointerDown={stopPropagationOnPointerDown}
              onClick={handleRowContextMenu}
            >
              <EllipsisIcon aria-hidden className="size-4" />
            </button>
            <div
              className={cn(
                "relative flex items-center justify-end",
                hasTrailingContent
                  ? "min-w-5.5"
                  : hasHoverTrailingAction &&
                      "pointer-fine:group-hover/menu-sub-item:min-w-5.5 pointer-fine:group-focus-within/menu-sub-item:min-w-5.5",
              )}
            >
              {isConfirmingArchive ? (
                <button
                  ref={handleConfirmArchiveRef}
                  type="button"
                  data-thread-selection-safe
                  data-testid={`thread-archive-confirm-${thread.id}`}
                  aria-label={`Confirm archive ${thread.title}`}
                  className="inline-flex h-5 cursor-pointer items-center rounded-md bg-destructive/12 px-2 text-3xs font-medium text-sidebar-foreground hover:bg-destructive/18 focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-destructive/40 pointer-coarse:hidden"
                  onPointerDown={stopPropagationOnPointerDown}
                  onClick={handleConfirmArchiveClick}
                >
                  Confirm
                </button>
              ) : canRestore ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        data-thread-selection-safe
                        data-testid={`thread-restore-${thread.id}`}
                        aria-label={restoreLabel}
                        className={cn(
                          SIDEBAR_ICON_ACTION_BUTTON_CLASS,
                          "pointer-coarse:size-[44px] pointer-fine:pointer-events-none pointer-fine:absolute pointer-fine:-right-2 pointer-fine:opacity-0 pointer-fine:group-hover/menu-sub-item:pointer-events-auto pointer-fine:group-hover/menu-sub-item:opacity-100 pointer-fine:group-focus-within/menu-sub-item:pointer-events-auto pointer-fine:group-focus-within/menu-sub-item:opacity-100",
                        )}
                        onPointerDown={stopPropagationOnPointerDown}
                        onClick={handleRestoreClick}
                      />
                    }
                  >
                    <RestoreIcon aria-hidden className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipPopup side="top">{restoreLabel}</TooltipPopup>
                </Tooltip>
              ) : canArchive ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        data-thread-selection-safe
                        data-testid={`thread-archive-${thread.id}`}
                        aria-label={`Archive ${thread.title}`}
                        className={cn(
                          SIDEBAR_ICON_ACTION_BUTTON_CLASS,
                          "pointer-events-none absolute -right-2 opacity-0 group-hover/menu-sub-item:pointer-events-auto group-hover/menu-sub-item:opacity-100 group-focus-within/menu-sub-item:pointer-events-auto group-focus-within/menu-sub-item:opacity-100 pointer-coarse:hidden",
                        )}
                        onPointerDown={stopPropagationOnPointerDown}
                        onClick={
                          appSettingsConfirmThreadArchive
                            ? handleStartArchiveConfirmation
                            : handleArchiveImmediateClick
                        }
                      />
                    }
                  >
                    <ArchiveIcon className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipPopup side="top">Archive</TooltipPopup>
                </Tooltip>
              ) : null}
              <span
                className={cn(
                  "inline-flex items-center gap-1",
                  metaColor,
                  isConfirmingArchive
                    ? "hidden pointer-coarse:inline-flex"
                    : (canArchive || canRestore) &&
                        "pointer-fine:group-hover/menu-sub-item:invisible pointer-fine:group-focus-within/menu-sub-item:invisible",
                )}
              >
                {isRemoteThread && !isDesktopLocalThread && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span
                          aria-label={threadEnvironmentLabel ?? "Remote"}
                          className="inline-flex items-center justify-center"
                        />
                      }
                    >
                      <EnvironmentMachineIcon kind={remoteMachine} className="size-3" />
                    </TooltipTrigger>
                    <TooltipPopup side="top">{threadEnvironmentLabel}</TooltipPopup>
                  </Tooltip>
                )}
                {jumpLabel ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span
                          aria-label={jumpLabel}
                          data-jump-hint
                          className="inline-flex h-5 items-center rounded-full border border-border/80 bg-background/90 px-1.5 font-mono text-3xs font-medium tracking-tight text-foreground shadow-sm"
                        />
                      }
                    >
                      {jumpLabel}
                    </TooltipTrigger>
                    <TooltipPopup side="top">{jumpLabel}</TooltipPopup>
                  </Tooltip>
                ) : promoted ? null : (
                  <span className="font-mono text-2xs tabular-nums">
                    {parked === "snoozed" && thread.snoozedUntil != null ? (
                      <SnoozeWakeLabel snoozedUntil={thread.snoozedUntil} />
                    ) : (
                      <CompactRelativeTime
                        timestamp={
                          (parked === "archived" ? resolveSettledThreadTimestamp(thread) : null) ??
                          thread.latestUserMessageAt ??
                          thread.updatedAt ??
                          thread.createdAt
                        }
                      />
                    )}
                  </span>
                )}
              </span>
            </div>
          </div>
        </div>
        {reason === null ? null : (
          // ends short of the touch menu button, which is taller than line one
          <div
            className={cn("flex h-4 w-full min-w-0 pl-6 text-2xs pointer-coarse:pr-11", metaColor)}
          >
            <SidebarRowContextLine
              reason={reason}
              reasonClassName={asksUser ? threadStatus?.colorClass : undefined}
              projectLabel={projectLabel}
              environmentId={thread.environmentId}
            />
          </div>
        )}
      </div>
    </SidebarMenuSubItem>
  );
});

// apps/web/src/fincke/ProjectThreadRow.tsx
// shared compact thread row for project folders, needs you & working
import "./sidebarTokens.css";
import { textDirection } from "~/textDirection";
import { useSupportsMultiplePullRequests } from "~/hooks/useSupportsMultiplePullRequests";
import { resolveThreadCurrentPullRequestLink } from "@456code/client-runtime/thread-pull-requests";
import { ArchiveIcon, EllipsisIcon, Globe2Icon } from "lucide-react";
import {
  ChangeRequestStatusIcon,
  prStatusIndicator,
  PrStatusTooltipContent,
  ThreadTerminalStatusButton,
  useLinkedThreadPullRequest,
} from "../components/ThreadStatusIndicators";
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
import { isDesktopLocalConnectionTarget } from "../connection/desktopLocal";
import { useRightPanelStore } from "../rightPanelStore";
import { makeWorkspaceFileDropHandlers } from "../components/chat/workspaceFileDrop";
import { useThreadRunningTerminalIds } from "../state/terminalSessions";
import { useThreadDiscoveredPorts } from "../portDiscoveryState";
import { openDiscoveredPort } from "../components/preview/openDiscoveredPort";
import { useAtomCommand } from "../state/use-atom-command";
import { ORCHESTRATION_OPERATE_DENIED_MESSAGE } from "../state/use-orchestration-command";
import { mSource } from "gt-react";
import { previewEnvironment } from "../state/preview";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useUiStateStore } from "../uiStateStore";
import { useEnvironment, usePrimaryEnvironmentId } from "../state/environments";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useRelativeTimeState } from "../hooks/useRelativeTimeState";
import { SidebarStatusIcon, sidebarStatusKindForPill } from "./SidebarStatusIcon";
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
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";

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
  const canArchive = canOperateThread && threadRuntimeCanArchive(thread.runtime);
  const visitedThread = { ...thread, lastVisitedAt };
  // only Needs you lists a woken thread nobody has opened yet, so its wake time has passed there
  const wokeAt =
    parentRowKey === "section:needs-you" && thread.snoozedUntil != null
      ? threadWokeAt(thread, { now: thread.snoozedUntil })
      : null;
  const threadStatus = resolveThreadStatusPill({ thread: visitedThread, wokeAt });
  const accessibility = resolveSidebarRowAccessibility({
    title: thread.title,
    statusLabel: threadStatus?.label ?? null,
    projectDisplayName: projectLabel,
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
  const prStatus = prStatusIndicator(pr, linkedPullRequestStatus?.sourceControlProvider);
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
          "group/project-thread-row relative isolate flex h-[27px] w-full min-w-0 cursor-pointer select-none items-center gap-2 overflow-hidden pr-2.5 pl-8.5 text-left text-(length:--fincke-sidebar-row-text) text-sidebar-foreground outline-hidden before:absolute before:inset-y-0 before:left-[19px] before:w-px before:bg-(--frame-border) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring group-data-[collapsible=icon]:hidden pointer-coarse:h-[44px]",
          highlighted ? "bg-sidebar-row-selected" : "hover:bg-sidebar-row-hover",
          isFileDragOver && "ring-1 ring-inset ring-primary/70",
        )}
        onClick={handleRowClick}
        onDoubleClick={handleRowDoubleClick}
        onKeyDown={handleRowKeyDown}
        onContextMenu={handleRowContextMenu}
      >
        <span className="flex h-full w-[16px] shrink-0 items-center justify-center">
          <SidebarStatusIcon
            kind={threadStatus ? sidebarStatusKindForPill(threadStatus.label) : "idle"}
            label={threadStatus?.label ?? "Idle"}
            colorClass={threadStatus?.colorClass ?? metaColor}
          />
        </span>
        {canOperateThread && renamingThreadKey === threadKey ? (
          <input
            ref={handleRenameInputRef}
            className="min-w-0 flex-1 truncate rounded border border-ring bg-transparent px-0.5 text-(length:--fincke-sidebar-row-text) outline-none"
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
          {prStatus && pr && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <a
                    href={prStatus.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={prStatus.tooltip}
                    className={`inline-flex shrink-0 items-center justify-center ${prStatus.colorClass} cursor-pointer rounded-sm outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring`}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={handlePrClick}
                  >
                    <ChangeRequestStatusIcon
                      state={pr.state}
                      isDraft={pr.isDraft}
                      className="size-3"
                    />
                  </a>
                }
              />
              <TooltipPopup side="top">
                <PrStatusTooltipContent status={prStatus} />
              </TooltipPopup>
            </Tooltip>
          )}
          {!pr && currentLinkedPr ? (
            <a
              href={currentLinkedPr.url}
              target="_blank"
              rel="noopener noreferrer"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={handlePrClick}
              className="shrink-0 text-muted-foreground"
              aria-label={`PR #${currentLinkedPr.number}, status pending`}
            >
              <PullRequestGlyph.pullRequest className="size-3" />
            </a>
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
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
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
          <div className="relative flex min-w-[22px] items-center justify-end">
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
                  : canArchive &&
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
              ) : (
                <span className="font-mono text-2xs tabular-nums">
                  <CompactRelativeTime
                    timestamp={thread.latestUserMessageAt ?? thread.updatedAt ?? thread.createdAt}
                  />
                </span>
              )}
            </span>
          </div>
        </div>
      </div>
    </SidebarMenuSubItem>
  );
});

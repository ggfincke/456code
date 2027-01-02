// apps/web/src/components/chat/ChatHeader.tsx
// thread actions, workspace tabs & the active checkout
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { scopedThreadKey, scopeThreadRef } from "@456code/client-runtime/environment";
import { thrownErrorMessage } from "@456code/client-runtime/errors";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@456code/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";
import { EllipsisIcon } from "lucide-react";
import {
  memo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import {
  isTrailingDoubleClick,
  resolveThreadLastVisitedAt,
  resolveThreadStatusPill,
} from "../Sidebar.logic";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { useThreadActionMenu } from "~/hooks/useThreadActionMenu";
import { useIsMobile } from "~/hooks/useMediaQuery";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { readLocalApi } from "~/localApi";
import { threadEnvironment } from "../../state/threads";
import { shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useAtomValue } from "@effect/atom-react";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { MiddleTabs } from "../../fincke/MiddleTabs";
import { useComposerDraftStore } from "../../composerDraftStore";
import { PanelTitleTab } from "../../fincke/PanelTitleTab";
import { SidebarStatusIcon, sidebarStatusKindForPill } from "../../fincke/SidebarStatusIcon";
import { ThreadPathRow, type ThreadCheckoutProps } from "../../fincke/ThreadPathRow";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { useUiStateStore } from "../../uiStateStore";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface ChatHeaderProps extends ThreadCheckoutProps {
  activeThreadShell: EnvironmentThreadShell | null;
  provider: ProviderInstanceEntry | null;
  activeThreadEnvironmentId: EnvironmentId;
  activeThreadId: ThreadId;
  activeThreadTitle: string;
  activeThreadLinkOrigin?: string | null | undefined;
  isServerThread: boolean;
  activeProject: EnvironmentProject | null;
  /** Where the thread came from: its parent, the thread it was forked from or that launched it. */
  originTitle: string | null;
  /** How it came from there, for the link's tooltip and accessible name. */
  originDescription: string | null;
  onOpenOrigin: () => void;
  /** The origin thread, for its own menu. Omitted when the thread came from a workflow run. */
  originThreadEnvironmentId?: EnvironmentId | undefined;
  originThreadId?: ThreadId | undefined;
  rightPanelOpen: boolean;
  /** Positioned header control placed after the tabs in DOM order (e.g. the details toggle). */
  trailingControls?: ReactNode;
  /** Omitted where the project is a plain label: a thread pop-out starts no threads. */
  onNewThreadInProject?: (() => void) | undefined;
  onOpenProjectSettings?: (() => void) | undefined;
  onFindInThread?: ((threadRef: ScopedThreadRef) => void) | undefined;
}

const PANEL_MOTION_CLASS =
  "[[data-panel-animations=true]_&]:motion-safe:transition-[padding-left] [[data-panel-animations=true]_&]:motion-safe:duration-(--panel-animation-duration) [[data-panel-animations=true]_&]:motion-safe:ease-out";

function resolveRenameCommit(input: {
  readonly title: string;
  readonly originalTitle: string;
}): { action: "commit"; title: string } | { action: "reject-empty" } | { action: "noop" } {
  const trimmed = input.title.trim();
  if (trimmed.length === 0) return { action: "reject-empty" };
  if (trimmed === input.originalTitle) return { action: "noop" };
  return { action: "commit", title: trimmed };
}

function ThreadTabStatus({ thread }: { thread: EnvironmentThreadShell }) {
  const m = useMessages();
  const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById[key]);
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt);
  const summary = { ...thread, lastVisitedAt };
  const status = resolveThreadStatusPill({ thread: summary });
  if (!status) return null;
  const kind = sidebarStatusKindForPill(status.label);
  if (kind === "done" || kind === "unread" || kind === "plan" || kind === "connection") return null;
  return <SidebarStatusIcon kind={kind} label={m(status.label)} colorClass={status.colorClass} />;
}

export const ChatHeader = memo(function ChatHeader({
  activeThreadShell,
  provider,
  activeThreadEnvironmentId,
  activeThreadId,
  activeThreadTitle,
  activeThreadLinkOrigin,
  isServerThread,
  activeProject,
  originTitle,
  originDescription,
  onOpenOrigin,
  originThreadEnvironmentId,
  originThreadId,
  rightPanelOpen,
  trailingControls,
  onNewThreadInProject,
  onOpenProjectSettings,
  onFindInThread,
  ...checkout
}: ChatHeaderProps) {
  const gt = useGT();
  const m = useMessages();
  const activeProjectCwd = activeProject?.workspaceRoot ?? null;
  const activeThreadRef = scopeThreadRef(activeThreadEnvironmentId, activeThreadId);
  const canOperateThread = useEnvironmentScope(
    activeThreadEnvironmentId,
    AuthOrchestrationOperateScope,
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [renaming, setRenaming] = useState<{
    threadId: ThreadId;
    environmentId: EnvironmentId;
    title: string;
  } | null>(null);
  if (
    renaming !== null &&
    (renaming.threadId !== activeThreadId ||
      renaming.environmentId !== activeThreadEnvironmentId ||
      !canOperateThread)
  ) {
    setRenaming(null);
  }
  const renamingTitle =
    canOperateThread &&
    renaming?.threadId === activeThreadId &&
    renaming.environmentId === activeThreadEnvironmentId
      ? renaming.title
      : null;
  const renameCommittedRef = useRef(false);
  const titleButtonRef = useRef<HTMLButtonElement>(null);
  const startRename = () => {
    if (
      !isServerThread ||
      !readEnvironmentScope(activeThreadEnvironmentId, AuthOrchestrationOperateScope)
    )
      return;
    renameCommittedRef.current = false;
    setRenaming({
      environmentId: activeThreadEnvironmentId,
      threadId: activeThreadId,
      title: activeThreadTitle,
    });
  };
  const closeRename = () => {
    flushSync(() => setRenaming(null));
    titleButtonRef.current?.focus({ preventScroll: true });
  };
  const commitRename = (title: string) => {
    setRenaming(null);
    if (!readEnvironmentScope(activeThreadEnvironmentId, AuthOrchestrationOperateScope)) return;
    const resolution = resolveRenameCommit({
      title,
      originalTitle: renamingTitle ?? activeThreadTitle,
    });
    if (resolution.action === "reject-empty") {
      toastManager.add({ type: "warning", title: gt`Thread title cannot be empty` });
      return;
    }
    if (resolution.action === "noop") return;
    void updateThreadMetadata({
      environmentId: activeThreadEnvironmentId,
      input: { threadId: activeThreadId, title: resolution.title },
    }).then((result) => {
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Failed to rename thread`,
          description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
        });
      }
    });
  };
  const { openMenu, closeMenu } = useThreadActionMenu({
    threadRef: isServerThread ? activeThreadRef : null,
    projectCwd: activeProjectCwd,
    onStartRename: startRename,
    onFind: onFindInThread,
    shortcutLabel: (command) => shortcutLabelForCommand(keybindings, command),
  });
  const originThreadRef =
    originThreadEnvironmentId !== undefined && originThreadId !== undefined
      ? scopeThreadRef(originThreadEnvironmentId, originThreadId)
      : null;
  const { openMenu: openOriginMenu } = useThreadActionMenu({
    threadRef: originThreadRef,
    projectCwd: null,
  });
  const handleOriginContextMenu = (event: ReactMouseEvent) => {
    // The header's own handler opens the current thread's menu.
    event.stopPropagation();
    if (originThreadRef === null) return;
    event.preventDefault();
    openOriginMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
  };
  // A native menu takes the second click, so only the in-page menu lets a double-click reach here.
  const handleTitleDoubleClick = (event: ReactMouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    closeMenu();
    startRename();
  };
  const openHeaderMenu = (
    event: ReactMouseEvent,
    position: { x: number; y: number },
    skipSidebarActions = false,
  ) => {
    if (!isServerThread) {
      const api = readLocalApi();
      if (!api) return;
      void api.contextMenu
        .show(
          [{ id: "project-settings", label: gt`Project settings`, icon: "settings" }],
          position,
          contextMenuSourceOf(event),
        )
        .then((action) => {
          if (action === "project-settings") onOpenProjectSettings?.();
        });
      return;
    }
    openMenu(position, contextMenuSourceOf(event), { skipSidebarActions });
  };
  const openMenuFromButton = (
    event: ReactMouseEvent<HTMLButtonElement>,
    skipSidebarActions = false,
  ) => {
    if (isTrailingDoubleClick(event.detail)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    openHeaderMenu(event, { x: rect.left, y: rect.bottom + 4 }, skipSidebarActions);
  };
  const hasMenu = isServerThread || onOpenProjectSettings !== undefined;
  const handleHeaderContextMenu = (event: ReactMouseEvent) => {
    if (renamingTitle !== null || !hasMenu) return;
    event.preventDefault();
    openHeaderMenu(event, { x: event.clientX, y: event.clientY });
  };
  const handleRenameKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      renameCommittedRef.current = true;
      commitRename(event.currentTarget.value);
      closeRename();
    } else if (event.key === "Escape") {
      event.preventDefault();
      renameCommittedRef.current = true;
      closeRename();
    }
  };
  const moreLabel = gt`More thread actions`;
  // a pop-out shows one thread, & a phone has no room for tabs
  const inMainWindow = useOwnerWindow() === window;
  const isMobile = useIsMobile();
  const showsTabs = inMainWindow && !isMobile;
  const draftId = useComposerDraftStore((store) =>
    !isServerThread && inMainWindow && canOperateThread
      ? store.getDraftIdByRef(activeThreadRef)
      : null,
  );
  const title =
    renamingTitle !== null ? (
      <input
        autoFocus
        dir="auto"
        aria-label={gt`Thread title`}
        className="min-w-0 flex-1 rounded-sm bg-transparent text-sm font-medium text-foreground outline-none ring-1 ring-inset ring-ring/50 focus:ring-ring"
        defaultValue={renamingTitle}
        onBlur={(event) => {
          if (renameCommittedRef.current) return;
          // Leaving by a breadcrumb button abandons an unfinished title; every other blur saves it.
          if (
            event.relatedTarget instanceof HTMLElement &&
            event.relatedTarget.closest("[data-abandons-rename]")
          ) {
            setRenaming(null);
            return;
          }
          commitRename(event.currentTarget.value);
        }}
        onFocus={(event) => event.currentTarget.select()}
        onKeyDown={handleRenameKeyDown}
      />
    ) : isServerThread ? (
      <SharedTooltipTrigger
        render={
          <button
            ref={titleButtonRef}
            type="button"
            aria-label={gt`Thread actions for ${{ title: activeThreadTitle }}`}
            aria-haspopup="menu"
            onClick={(event) => openMenuFromButton(event)}
            onDoubleClick={canOperateThread ? handleTitleDoubleClick : undefined}
            className="inline-flex min-w-0 max-w-full cursor-pointer items-center rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
        label={<div dir={textDirection(activeThreadTitle)}>{activeThreadTitle}</div>}
      >
        <h2 className="min-w-0 truncate" dir={textDirection(activeThreadTitle)}>
          {activeThreadTitle}
        </h2>
      </SharedTooltipTrigger>
    ) : (
      <SharedTooltipTrigger
        render={
          <h2
            aria-label={activeThreadTitle}
            className="min-w-0 flex-1 truncate"
            dir={textDirection(activeThreadTitle)}
          />
        }
        label={<div dir={textDirection(activeThreadTitle)}>{activeThreadTitle}</div>}
      >
        {activeThreadTitle}
      </SharedTooltipTrigger>
    );
  const menuButton = hasMenu ? (
    <SharedTooltipTrigger
      render={
        <Button
          data-slot="thread-actions-trigger"
          variant="ghost-muted"
          size="icon-sm"
          className="ml-auto"
          aria-label={moreLabel}
          aria-haspopup="menu"
          // a pop-out or a phone has no sidebar beside it, so there the button keeps every action
          onClick={(event) => openMenuFromButton(event, showsTabs)}
        />
      }
      label={moreLabel}
      side="bottom"
    >
      <EllipsisIcon aria-hidden />
    </SharedTooltipTrigger>
  ) : null;
  return (
    <div
      className={cn(
        "flex h-full min-w-0 items-center max-md:pr-(--chat-controls-inset) md:flex-col md:items-stretch",
        rightPanelOpen
          ? "[--chat-controls-inset:calc(env(safe-area-inset-right)+var(--workspace-titlebar-control-size)+1rem)]"
          : "[--chat-controls-inset:calc(env(safe-area-inset-right)+3*var(--workspace-titlebar-control-size)+1.5rem)]",
      )}
      onContextMenu={handleHeaderContextMenu}
    >
      {showsTabs ? (
        <MiddleTabs
          activeTitle={title}
          className={cn("pr-(--chat-controls-inset)", PANEL_MOTION_CLASS)}
        >
          {menuButton}
        </MiddleTabs>
      ) : (
        <div
          className={cn(
            "flex min-w-0 items-center max-md:flex-auto md:h-(--workspace-topbar-height) md:shrink-0 md:border-b md:border-(--frame-border) md:bg-sidebar md:pr-(--chat-controls-inset) max-md:pl-0!",
            PANEL_MOTION_CLASS,
            COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
            hasMenu
              ? "max-md:min-w-[min(12rem,100%-1.5rem)]"
              : "max-md:min-w-[min(10rem,100%-1.5rem)]",
          )}
        >
          <PanelTitleTab
            icon={
              provider ? (
                <ProviderInstanceIcon
                  driverKind={provider.driverKind}
                  displayName={provider.displayName}
                  accentColor={provider.accentColor}
                  acpRegistryAgentId={provider.acpRegistryAgentId}
                  acpRegistryIconUrl={provider.acpRegistryIconUrl}
                  size="compact"
                />
              ) : null
            }
            status={activeThreadShell ? <ThreadTabStatus thread={activeThreadShell} /> : null}
          >
            {title}
          </PanelTitleTab>
          {menuButton}
        </div>
      )}
      {trailingControls}
      <ThreadPathRow
        {...checkout}
        draftId={draftId}
        environmentId={activeThreadEnvironmentId}
        activeProject={activeProject}
        onNewThreadInProject={isMobile ? undefined : onNewThreadInProject}
        originTitle={originTitle}
        originDescription={originDescription}
        onOpenOrigin={onOpenOrigin}
        onOriginContextMenu={handleOriginContextMenu}
        linkOrigin={renamingTitle === null ? (activeThreadLinkOrigin ?? null) : null}
      />
    </div>
  );
});

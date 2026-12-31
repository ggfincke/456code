// apps/web/src/fincke/ActivityThreadRow.tsx
// owned copy of the activity sidebar row w/ a two-line card, from components/sidebar/SidebarThreadRow.tsx
import "./sidebarTokens.css";
import { formatModelSlugName } from "@456code/shared/model";
import { useSharedThreadPullRequestBadge } from "~/state/pullRequests";
import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { ThreadHoverCard, ThreadHoverCardPopup } from "../components/ThreadHoverCard";
import { ThreadTerminalStatusButton } from "../components/ThreadStatusIndicators";
import { discardComposerDraft } from "../lib/discardComposerDraft";
import { contextMenuSourceOf } from "../contextMenuSource";
import { requestCustomSnooze } from "../components/customSnoozeDialogStore";
import { useSupportsMultiplePullRequests } from "~/hooks/useSupportsMultiplePullRequests";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { resolveThreadCurrentPullRequestLink } from "@456code/client-runtime/thread-pull-requests";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  canSnooze,
  hasQueuedTurnStart,
  QUEUED_TURN_START_GRACE_MS,
} from "@456code/client-runtime/state/thread-settled";
import { waitsOnlyOnUserAction } from "@456code/client-runtime/state/thread-status";
import { formatDiffCount } from "@456code/client-runtime/diff-count";
import {
  resolveSettledThreadTimestamp,
  resolveThreadActivityTimestamp,
} from "@456code/client-runtime/state/thread-sort";
import { formatWorkingDurationLabel } from "@456code/client-runtime/state/models";
import { scopeThreadRef, scopedThreadKey } from "@456code/client-runtime/environment";
import { toServerClock } from "@456code/client-runtime/clock";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { EnvironmentMachineKind, ScopedThreadRef } from "@456code/contracts/environment";
import type { ContextMenuSource } from "@456code/contracts/ipc";
import type { ProjectIconColor } from "@456code/contracts/project";
import type { TimestampFormat } from "@456code/contracts/settings";

import {
  AlarmClockIcon,
  AlarmClockOffIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowRightLeftIcon,
  CheckIcon,
  CircleAlertIcon,
  ClockIcon,
  GitBranchIcon,
  PinIcon,
  PinOffIcon,
  SquarePenIcon,
  TerminalIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import {
  memo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { projectHueStyle } from "./projectHue";

import { useRightPanelStore } from "../rightPanelStore";
import { useOpenPrLink } from "../lib/openPullRequestLink";
import { useUiStateStore } from "../uiStateStore";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { useNowMinute } from "../hooks/useNowMinute";
import { useNowSecond } from "../hooks/useNowSecond";
import { vcsEnvironment, vcsBranchRevalidation } from "../state/vcs";
import { useEnvironmentQuery } from "../state/query";
import { threadEnvironment } from "../state/threads";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "../state/session";
import { formatCompactRelativeTime } from "@456code/client-runtime/relative-time";
import { useMessages } from "gt-react";
import { parseTimestampDate } from "../timestampFormat";
import type { SidebarThreadSummary } from "../types";
import type { EnvironmentProject } from "@456code/client-runtime/state/shell";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import {
  animateSidebarLayoutChanges,
  hasUnseenCompletion,
  resolveSidebarRowAccessibility,
  type SidebarDropVerb,
  type SidebarSection,
  resolveSidebarRowStatus,
  resolveThreadLastVisitedAt,
  shouldRecedeSidebarThread,
  resolveWorkingStartedAt,
  useRetainedValue,
  withoutRemovedCheckout,
  useSidebarRowSubscriptionLease,
  setFileDragActive,
} from "../components/Sidebar.logic";
import { resolveLocalCheckoutBranchMismatch } from "../components/BranchToolbar.logic";
import {
  ThreadLinkedIssueBadgeControl,
  ThreadPullRequestBadgeControl,
  ThreadPullRequestsMiniList,
  prStatusIndicator,
  terminalStatusFromRunningIds,
  type TerminalStatusIndicator,
  useLinkedThreadPullRequest,
} from "../components/ThreadStatusIndicators";
import { ThreadWorktreeIndicator } from "./ThreadWorktreeIndicator";
import { useThreadIntentPrefetch } from "../components/sidebar/useThreadIntentPrefetch";
import { ActivityShimmerOverlay } from "../components/chat/TimelineRowParts";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { resolveSnoozePresets, type SnoozePreset } from "../components/Sidebar.snooze";
import { useThreadShell } from "../state/entities";
import { ProjectFavicon, type ProjectFaviconProject } from "../components/ProjectFavicon";
import { makeWorkspaceFileDropHandlers } from "../components/chat/workspaceFileDrop";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { getTriggerDisplayModelName } from "../components/chat/providerIconUtils";
import { shouldShowInstanceBadge } from "../providerInstances";
import { useThreadRunningTerminalIds } from "../state/terminalSessions";
import { InlineButton } from "../components/ui/button";
import {
  Menu,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { MiddleTruncate } from "../components/ui/middle-truncate";
import { useThreadHasUnsentDraft } from "../composerDraftStore";
import {
  SortableThreadRow as FolderThreadRow,
  SnoozeWakeLabel,
  draftPenClassName,
  draftSurfaceClassName,
  SIDEBAR_GROUP_DRAG_OFFSET,
  SIDEBAR_SORTABLE_DRAG_DISABLED,
  SIDEBAR_SORTABLE_DRAG_ENABLED,
  type SidebarProviderEntry,
  type SidebarSweepAction,
} from "../components/sidebar/SidebarThreadRow";
import {
  SIDEBAR_WAIT_LABELS,
  SidebarStatusGlyph,
  type SidebarStatusKind,
} from "./SidebarStatusIcon";

// Subscribes to the minute tick itself, so only the label re-renders each
// minute. The minute is passed as the clock so it is the formatter's input.
export function RelativeTimeLabel(props: { timestamp: string | null }) {
  const nowMinute = useNowMinute();
  const m = useMessages();
  return props.timestamp === null
    ? null
    : formatCompactRelativeTime(props.timestamp, m, Date.parse(`${nowMinute}:00.000Z`));
}

// an archive or snooze queued while the thread's machine is offline
function PendingSyncLabel() {
  return (
    <Tooltip>
      <TooltipTrigger render={<span />}>Pending</TooltipTrigger>
      <TooltipPopup side="top">Waiting to sync with its environment</TooltipPopup>
    </Tooltip>
  );
}

export function JumpHintBadge(props: { label: string }) {
  return (
    <span
      aria-hidden
      data-jump-hint
      className="pointer-events-none absolute right-1.5 top-1/2 z-10 inline-flex h-5 -translate-y-1/2 items-center rounded-full border border-border/80 bg-background/95 px-1.5 font-mono text-3xs font-medium tracking-tight text-foreground shadow-sm"
    >
      {props.label}
    </span>
  );
}

function WorkingDuration(props: { environmentId: EnvironmentId; startedAt: string | null }) {
  const startedMs = props.startedAt !== null ? Date.parse(props.startedAt) : Number.NaN;
  if (Number.isNaN(startedMs)) return null;
  return <WorkingDurationLabel environmentId={props.environmentId} startedMs={startedMs} />;
}

// Self-ticking so only this span re-renders each second, not the whole row;
// the shared tick lands every working row's update in the same frame.
function WorkingDurationLabel(props: { environmentId: EnvironmentId; startedMs: number }) {
  const nowMs = useNowSecond();
  return (
    <span className="tabular-nums">
      {formatWorkingDurationLabel(toServerClock(props.environmentId, nowMs) - props.startedMs)}
    </span>
  );
}

function terminalProcessLabel(count: number): string {
  return `${count} terminal ${count === 1 ? "process" : "processes"} running`;
}

function SidebarThreadTooltip({
  thread,
  project,
  projectDisplayName,
  environmentLabel,
  environmentMachine,
  providerEntry,
  providerEntryByInstanceId,
  showInstanceBadge,
  modelInstanceId,
  modelLabel,
  branchMismatch,
  terminalStatus,
  terminalProcessCount,
}: {
  thread: SidebarThreadSummary;
  project: ProjectFaviconProject | null;
  projectDisplayName: string | null;
  environmentLabel: string | null;
  environmentMachine: EnvironmentMachineKind;
  providerEntry: SidebarProviderEntry | null;
  providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>;
  showInstanceBadge: boolean;
  modelInstanceId: string;
  modelLabel: string;
  branchMismatch: {
    threadBranch: string;
    currentBranch: string;
  } | null;
  terminalStatus: TerminalStatusIndicator | null;
  terminalProcessCount: number;
}) {
  const driverKind = providerEntry?.driverKind ?? null;
  const previousProviderNames = thread.providerInstanceHistory
    .filter((instanceId) => instanceId !== modelInstanceId)
    .map((instanceId) => providerEntryByInstanceId.get(instanceId)?.displayName ?? instanceId);
  const supportsMultiplePullRequests = useSupportsMultiplePullRequests(thread.environmentId);
  return (
    <ThreadHoverCardPopup side="right" align="start" sideOffset={4}>
      <ThreadHoverCard
        title={thread.title}
        footer={
          supportsMultiplePullRequests && thread.pullRequests.length > 0 ? (
            <div className="border-t border-border/60 pt-2 pl-0.5 text-xs text-muted-foreground">
              <ThreadPullRequestsMiniList
                environmentId={thread.environmentId}
                projectId={thread.projectId}
                pullRequests={thread.pullRequests}
              />
            </div>
          ) : null
        }
      >
        {projectDisplayName ? (
          <div className="flex min-w-0 items-center gap-2">
            {project ? <ProjectFavicon project={project} className="size-3 shrink-0" /> : null}
            <div
              className="min-w-0 truncate text-foreground/75"
              dir={textDirection(projectDisplayName)}
            >
              {projectDisplayName}
            </div>
          </div>
        ) : null}
        {environmentLabel ? (
          <div className="flex min-w-0 items-center gap-2">
            <EnvironmentMachineIcon
              kind={environmentMachine}
              className="size-3 shrink-0 stroke-muted-foreground"
            />
            <div
              className="min-w-0 truncate text-foreground/75"
              dir={textDirection(environmentLabel)}
            >
              {environmentLabel}
            </div>
          </div>
        ) : null}
        {thread.branch ? (
          <div className="flex min-w-0 items-center gap-2">
            <GitBranchIcon className="size-3 shrink-0 stroke-muted-foreground" />
            <MiddleTruncate value={thread.branch} className="flex" />
          </div>
        ) : null}
        {branchMismatch ? (
          <div className="flex min-w-0 items-start gap-2 text-warning">
            <CircleAlertIcon aria-hidden className="mt-0.5 size-3 shrink-0 stroke-current" />
            <div className="min-w-0 flex-1 wrap-break-word">
              You're currently checked out on another branch.
            </div>
          </div>
        ) : null}
        {driverKind ? (
          <div className="flex min-w-0 items-center gap-2">
            <ProviderInstanceIcon
              driverKind={driverKind}
              displayName={
                providerEntry?.displayName ?? thread.runtime?.providerName ?? modelInstanceId
              }
              accentColor={providerEntry?.accentColor}
              acpRegistryAgentId={providerEntry?.acpRegistryAgentId}
              acpRegistryIconUrl={providerEntry?.acpRegistryIconUrl}
              showBadge={showInstanceBadge && providerEntry?.accentColor !== undefined}
              badgeContent="none"
              badgeClassName="h-2 min-w-2 px-0"
              iconClassName="size-3 shrink-0 opacity-60"
            />
            <div className="min-w-0 truncate text-foreground/75">
              {showInstanceBadge && providerEntry
                ? `${modelLabel} · ${providerEntry.displayName}`
                : modelLabel}
            </div>
          </div>
        ) : null}
        {previousProviderNames.length > 0 ? (
          <div className="flex min-w-0 items-center gap-2">
            <ArrowRightLeftIcon className="size-3 shrink-0 stroke-muted-foreground" />
            <div className="min-w-0 truncate text-foreground/75">
              Handed off from {previousProviderNames.join(", ")}
            </div>
          </div>
        ) : null}
        {terminalStatus ? (
          <div className="flex min-w-0 items-center gap-2">
            <TerminalIcon
              aria-hidden
              className={cn("size-3 shrink-0", terminalStatus.colorClass)}
            />
            <div className="min-w-0 truncate text-foreground/75">
              {terminalProcessLabel(terminalProcessCount)}
            </div>
          </div>
        ) : null}
        {thread.runtime?.lastError ? (
          <div
            className={cn(
              "flex min-w-0 items-center gap-2",
              thread.runtime.lastErrorClass === "usage_limit" ? "text-warning" : "text-error",
            )}
          >
            <CircleAlertIcon className="size-3 shrink-0 stroke-current" />
            <div className="min-w-0 truncate">
              {thread.runtime.lastErrorClass === "usage_limit"
                ? "Usage limit reached"
                : "Error occurred"}
            </div>
          </div>
        ) : null}
      </ThreadHoverCard>
    </ThreadHoverCardPopup>
  );
}

function SnoozeMenuButton(props: {
  environmentId: EnvironmentId;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSnooze: (preset: Pick<SnoozePreset, "snoozedUntil">) => void;
  timestampFormat: TimestampFormat;
}) {
  const { open, onOpenChange, onSnooze, timestampFormat } = props;
  const [openedAt, setOpenedAt] = useState<Date | null>(null);
  const presets =
    open && openedAt ? resolveSnoozePresets(openedAt, timestampFormat, props.environmentId) : [];
  return (
    <Menu
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) setOpenedAt(new Date());
        onOpenChange(nextOpen);
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label="Snooze thread"
                  onClick={(event) => event.stopPropagation()}
                  onDoubleClick={(event) => event.stopPropagation()}
                  className="inline-flex h-full cursor-pointer items-center gap-0.5 rounded-md bg-transparent px-1.5 text-xs text-muted-foreground hover:text-foreground"
                />
              }
            />
          }
        >
          <ClockIcon className="size-3" />
        </TooltipTrigger>
        <TooltipPopup>Snooze thread</TooltipPopup>
      </Tooltip>
      <MenuPopup side="bottom" align="end">
        {presets.map((preset) => (
          <MenuItem
            key={preset.id}
            onClick={(event) => {
              event.stopPropagation();
              onSnooze(preset);
            }}
          >
            {preset.label}
            <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem
          onClick={async (event) => {
            event.stopPropagation();
            const choice = await requestCustomSnooze();
            if (choice) onSnooze(choice);
          }}
        >
          Custom…
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

type SortableThreadRowBag = Pick<
  ReturnType<typeof useSortable>,
  "listeners" | "setNodeRef" | "transform" | "transition" | "isDragging"
>;

// Takes the row's props rather than a render function: a closure from the
// sidebar body is new on every sidebar render, which rebuilt the bag and
// re-rendered every memoized row with it.
function SortableActivityThreadRow(
  props: Omit<SidebarThreadRowProps, "sortable"> & {
    sortableId: string;
    sortableDisabled: boolean;
    contextDrag: boolean;
  },
) {
  const { sortableId, sortableDisabled, contextDrag, ...rowProps } = props;
  const canOperateThread = useEnvironmentScope(
    rowProps.thread.environmentId,
    AuthOrchestrationOperateScope,
  );
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sortableId,
    disabled:
      sortableDisabled || !canOperateThread
        ? SIDEBAR_SORTABLE_DRAG_DISABLED
        : SIDEBAR_SORTABLE_DRAG_ENABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  // dnd-kit memoizes each field but not the bag, so the memoized row would
  // rerender on every shell update without this.
  const bag = {
    listeners,
    setNodeRef,
    // a drag gives every row a zero offset when it finds its first target; null keeps the
    // rows that stay in place from rendering again
    transform: contextDrag || (transform?.y === 0 && transform.scaleY === 1) ? null : transform,
    transition: contextDrag && isDragging ? "transform 150ms ease-out" : transition,
    isDragging: isDragging && !contextDrag,
  };
  // The sidebar arranges rows from quiet shells, which hold still while a
  // thread streams; reading the live shell here re-renders only this row.
  const thread =
    useThreadShell(scopeThreadRef(rowProps.thread.environmentId, rowProps.thread.id)) ??
    rowProps.thread;
  // keyed by the drawn shape so a card/slim switch remounts the row, under a heading or not
  return (
    <SidebarThreadRow
      key={`${rowProps.variant}:${isSlimRow(rowProps)}`}
      {...rowProps}
      thread={thread}
      sortable={bag}
    />
  );
}
export function SortableThreadRow(
  props: Omit<Parameters<typeof SortableActivityThreadRow>[0], "variant"> & {
    variant: "card" | "slim" | "folder" | "folder-multiline" | "outline";
  },
) {
  if (props.variant === "folder" || props.variant === "folder-multiline") {
    return <FolderThreadRow {...props} />;
  }
  return <SortableActivityThreadRow {...props} variant={props.variant} />;
}

const dropVerbBadge: Record<SidebarDropVerb, ReactNode> = {
  pin: (
    <>
      <PinIcon aria-hidden className="size-3" />
      Pin
    </>
  ),
  unpin: (
    <>
      <PinOffIcon aria-hidden className="size-3" />
      Unpin
    </>
  ),
  settle: (
    <>
      <ArchiveIcon aria-hidden className="size-3" />
      Archive
    </>
  ),
  unsettle: (
    <>
      <ArchiveRestoreIcon aria-hidden className="size-3" />
      Unarchive
    </>
  ),
  wake: (
    <>
      <AlarmClockOffIcon aria-hidden className="size-3" />
      Wake
    </>
  ),
};

type SidebarThreadRowProps = {
  thread: SidebarThreadSummary;
  // "outline" is a row under a thread group: a card, or a slim row on a parked shelf,
  // hung off the heading's connector line
  variant: "card" | "slim" | "outline";
  // outline rows: the last row ends the group's connector line
  lastInGroup?: boolean | undefined;
  // the heading of this row's group is being dragged, & the row moves with it
  followsGroupDrag?: boolean | undefined;
  // while this row is dragged: whether the drop puts it in a group, null when it isn't dragged
  dragInGroup?: boolean | null | undefined;
  // outline rows: the open thread is in this group
  activeGroup?: boolean | undefined;
  /** Outline rows: the group's color, drawn behind the row. */
  groupTint?: ProjectIconColor | undefined;
  navigationParent?: string | undefined;
  // read by the list motion, which fades a row that moves into or out of Working
  section?: SidebarSection | undefined;
  variantAction: SidebarSweepAction;
  settlementSupported: boolean;
  snoozeSupported: boolean;
  pinningSupported: boolean;
  isPinned: boolean;
  sortable?: SortableThreadRowBag | undefined;
  dropVerb: SidebarDropVerb | null;
  dragOverPinned: boolean;
  sweepAction: SidebarSweepAction | null;
  snoozedUntil: string | null;
  wokeAt: string | null;
  isActive: boolean;
  // everything in Needs you is waiting on the user, so it never fades
  needsYou: boolean;
  // Set on the active row only; scrolls it into view when a reveal is owed.
  revealRef?: ((row: HTMLElement, threadKey: string) => (() => void) | undefined) | undefined;
  // Unlike isActive, never true for the ancestor standing in for an open
  // subagent: drafts and PR clicks care about which composer is on screen.
  isRouteThread: boolean;
  // Read at click time; a prop would re-render every row on entering or leaving a thread route.
  readOpensPullRequestsInRightPanel: () => boolean;
  jumpLabel: string | null;
  currentEnvironmentId: string | null;
  environmentLabel: string | null;
  environmentMachine: EnvironmentMachineKind;
  scratchMachineLabel: string | null;
  project: EnvironmentProject | null;
  projectDisplayName: string | null;
  providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>;
  timestampFormat: TimestampFormat;
  onThreadClick: (event: ReactMouseEvent, threadRef: ScopedThreadRef) => void;
  onThreadActivate: (threadRef: ScopedThreadRef) => void;
  onStartRename: (threadRef: ScopedThreadRef, title: string) => void;
  onRenameTitleChange: (title: string) => void;
  onCommitRename: (threadRef: ScopedThreadRef, title: string) => void;
  onCancelRename: () => void;
  isRenaming: boolean;
  renamingTitle: string;
  onContextMenu: (
    threadRef: ScopedThreadRef,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  onSettle: (threadRef: ScopedThreadRef) => void;
  onActionSweepStart: (
    threadRef: ScopedThreadRef,
    action: SidebarSweepAction,
    event: PointerEvent,
  ) => void;
  onUnsettle: (threadRef: ScopedThreadRef) => void;
  onSnooze: (threadRef: ScopedThreadRef, preset: Pick<SnoozePreset, "snoozedUntil">) => void;
  onUnsnooze: (threadRef: ScopedThreadRef) => void;
  onUnpin: (threadRef: ScopedThreadRef) => void;
  onAcknowledgeWoke: (threadRef: ScopedThreadRef, visitedAt: string) => void;
  onFileDropThreads?: ((threadRef: ScopedThreadRef, files: File[]) => void) | undefined;
};

// grouped rows on a parked shelf draw slim like the shelf's other rows
function isSlimRow(row: Pick<SidebarThreadRowProps, "variant" | "variantAction">) {
  return row.variant === "outline" ? row.variantAction !== "settle" : row.variant === "slim";
}

// Mounted only while renaming, so each rename starts uncommitted.
function ThreadRenameInput(props: {
  title: string;
  onTitleChange: (title: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  // Enter and Escape blur the input as it unmounts; that blur must not commit again.
  const settledRef = useRef(false);
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      settledRef.current = true;
      props.onCommit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      settledRef.current = true;
      props.onCancel();
    }
  };
  return (
    <input
      autoFocus
      value={props.title}
      dir="auto"
      aria-label="Thread title"
      onChange={(event) => props.onTitleChange(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={handleKeyDown}
      onBlur={() => {
        if (!settledRef.current) props.onCommit();
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      className="-mx-1 min-w-0 flex-1 rounded-sm bg-card px-1 text-sm font-medium text-card-foreground outline-none ring-1 ring-inset ring-input focus:ring-foreground"
    />
  );
}

// hover & keyboard focus take the status glyph out of the slot so the controls can have it
const statusHoverSwapClassName =
  "pointer-events-none group-has-[:focus-visible]/sidebar-status-slot:absolute group-has-[:focus-visible]/sidebar-status-slot:right-0 group-has-[:focus-visible]/sidebar-status-slot:opacity-0 group-any-hover/sidebar-row:absolute group-any-hover/sidebar-row:right-0 group-any-hover/sidebar-row:opacity-0";

// one opacity group: the rail & the branch share pixels where they meet, & two translucent
// lines would add up there. the branch meets the middle of the row
function GroupConnector(props: { slim: boolean; last: boolean; active: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute start-3 -top-px bottom-0 w-2 text-sidebar-foreground",
        props.active ? "opacity-40" : "opacity-20",
      )}
    >
      {props.last ? null : <span className="absolute inset-y-0 start-0 w-px bg-current" />}
      <span
        className={cn(
          "absolute start-0 top-0 w-full rounded-es border-s border-b border-current",
          props.slim ? "h-[calc(--spacing(4.5)+1px)]" : "h-[calc(--spacing(6.75)+1px)]",
        )}
      />
    </span>
  );
}

const SidebarThreadRow = memo(function SidebarThreadRow(props: SidebarThreadRowProps) {
  const {
    isRenaming,
    onCancelRename,
    onCommitRename,
    onContextMenu,
    onAcknowledgeWoke,
    onFileDropThreads,
    onRenameTitleChange,
    onSettle,
    onActionSweepStart,
    onSnooze,
    onStartRename,
    onThreadActivate,
    onThreadClick,
    onUnsettle,
    onUnsnooze,
    onUnpin,
    readOpensPullRequestsInRightPanel,
    renamingTitle,
    thread,
    variantAction,
  } = props;
  const m = useMessages();
  const outline = props.variant === "outline";
  const slim = isSlimRow(props);
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const threadKey = scopedThreadKey(threadRef);
  const canOperateThread = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const canTriageThread = !useEnvironmentScopeDenied(
    thread.environmentId,
    AuthOrchestrationOperateScope,
  );
  const pendingSync = useAtomValue(
    threadEnvironment.pendingSyncAtom(thread.environmentId),
    (threads) => threads.has(thread.id),
  );
  const { leaseLiveStatus, rowRef: leaseRowRef } = useSidebarRowSubscriptionLease(props.isActive);
  const { revealRef } = props;
  const rowRef = (row: HTMLElement | null) => {
    const stopReveal = row === null ? undefined : revealRef?.(row, threadKey);
    const releaseLease = leaseRowRef(row);
    if (!stopReveal) return releaseLease;
    return () => {
      stopReveal();
      releaseLease?.();
    };
  };
  const isRegeneratingTitle = thread.titleRegeneration != null;
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById[threadKey]);
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt);
  const isSelected = useThreadSelectionStore((state) => state.selectedThreadKeys.has(threadKey));
  const openPrLink = useOpenPrLink();
  const runningTerminalIds = useThreadRunningTerminalIds({
    environmentId: thread.environmentId,
    threadId: thread.id,
  });
  const terminalStatus = terminalStatusFromRunningIds(runningTerminalIds);
  const terminalProcessCount = runningTerminalIds.length;
  const hasUnsentDraft = useThreadHasUnsentDraft(threadRef) && !props.isRouteThread;
  const handleDiscardDraftClick = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    discardComposerDraft(threadRef);
  };

  const gitCwd = thread.worktreePath ?? props.project?.workspaceRoot ?? null;
  const linkedPullRequestStatus = useLinkedThreadPullRequest(
    thread.environmentId,
    thread.linkedPullRequest,
    leaseLiveStatus,
    thread.pullRequests,
    thread.branchPullRequest,
  );
  const branchTarget =
    leaseLiveStatus && (thread.branch != null || thread.worktreePath !== null) && gitCwd !== null
      ? { environmentId: thread.environmentId, cwd: gitCwd }
      : null;
  const gitStatus = useEnvironmentQuery(
    branchTarget === null
      ? null
      : vcsEnvironment.branch({
          environmentId: branchTarget.environmentId,
          input: { cwd: branchTarget.cwd },
        }),
  );
  useAtomMount(vcsBranchRevalidation(branchTarget));
  const visibleGitStatus = useRetainedValue(
    JSON.stringify([thread.environmentId, gitCwd]),
    gitStatus.data,
  );
  const checkoutThread = withoutRemovedCheckout(thread, visibleGitStatus, props.project);
  const pr = linkedPullRequestStatus?.pr ?? null;
  const supportsMultiplePullRequests = useSupportsMultiplePullRequests(thread.environmentId);
  const currentLinkedPr = supportsMultiplePullRequests
    ? resolveThreadCurrentPullRequestLink(thread.pullRequests)
    : null;

  const isUnread = hasUnseenCompletion({ ...thread, lastVisitedAt });
  const status = resolveSidebarRowStatus({ ...thread, lastVisitedAt });
  const lastVisitedDate = lastVisitedAt === undefined ? null : parseTimestampDate(lastVisitedAt);
  const wokeAtDate = props.wokeAt === null ? null : parseTimestampDate(props.wokeAt);
  const isWoke =
    wokeAtDate !== null &&
    (lastVisitedDate === null || lastVisitedDate < wokeAtDate) &&
    thread.settledOverride !== "settled";
  const shouldRecede =
    !props.needsYou &&
    shouldRecedeSidebarThread({
      status,
      isUnread,
      isWoke,
      isActive: props.isActive,
      isSelected,
    });
  // fincke: the scoped classes recolor statuses to the material palette
  const runStatus =
    status === "preparing" || status === "working"
      ? {
          label:
            status === "preparing"
              ? "Setting up"
              : thread.goal?.status === "active"
                ? "Goal"
                : "Working",
          icon: "working" as const,
          className:
            "text-info-foreground [html[data-theme-id=fincke-ocean]_&]:text-(--fincke-teal)",
        }
      : status === "waiting"
        ? {
            label: "Waiting",
            icon: "waiting" as const,
            className:
              "text-muted-foreground [html[data-theme-id=fincke-ocean]_&]:text-(--fincke-teal)",
          }
        : status === "approval"
          ? {
              label: m(SIDEBAR_WAIT_LABELS.approval),
              icon: "approval" as const,
              className:
                "text-warning-foreground [html[data-theme-id=fincke-ocean]_&]:text-(--fincke-yellow)",
            }
          : status === "input"
            ? {
                ...(waitsOnlyOnUserAction(thread)
                  ? { label: m(SIDEBAR_WAIT_LABELS.action), icon: "action" as const }
                  : { label: m(SIDEBAR_WAIT_LABELS.question), icon: "question" as const }),
                className:
                  "text-indigo-600 dark:text-indigo-300 [html[data-theme-id=fincke-ocean]_&]:text-(--fincke-yellow)",
              }
            : status === "limited"
              ? {
                  label: "Limited",
                  icon: "failed" as const,
                  className:
                    "text-warning-foreground [html[data-theme-id=fincke-ocean]_&]:text-(--fincke-orange)",
                }
              : status === "failed"
                ? {
                    label: "Failed",
                    icon: "failed" as const,
                    className:
                      "text-error-foreground [html[data-theme-id=fincke-ocean]_&]:text-(--fincke-red)",
                  }
                : isWoke
                  ? {
                      label: "Woke",
                      icon: "woke" as const,
                      className: "text-warning-foreground",
                    }
                  : isUnread
                    ? {
                        label: "Done",
                        icon: "done" as const,
                        className:
                          "text-success-foreground [html[data-theme-id=fincke-ocean]_&]:text-(--fincke-blue)",
                      }
                    : null;
  const topStatus =
    status === "connecting" || status === "reconnecting" || status === "offline"
      ? {
          label:
            status === "connecting"
              ? "Connecting"
              : status === "reconnecting"
                ? "Reconnecting"
                : "Offline",
          icon: "connection" as const,
          className: "text-muted-foreground",
        }
      : runStatus;
  const isWokeStatus = topStatus?.icon === "woke";
  const asksUser = status === "approval" || status === "input";
  const statusGlyphKind: SidebarStatusKind =
    topStatus === null || topStatus.icon === "woke" || topStatus.icon === "done"
      ? "unread"
      : topStatus.icon === "waiting"
        ? "working"
        : topStatus.icon;

  const branchMismatch = resolveLocalCheckoutBranchMismatch({
    effectiveEnvMode: thread.worktreePath === null ? "local" : "worktree",
    activeWorktreePath: thread.worktreePath,
    activeThreadBranch: thread.branch,
    currentGitBranch: visibleGitStatus?.refName ?? null,
  });
  const prStatus = prStatusIndicator(pr, linkedPullRequestStatus?.sourceControlProvider);

  const modelInstanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  const providerEntry = props.providerEntryByInstanceId.get(modelInstanceId) ?? null;
  const showInstanceBadge =
    providerEntry !== null &&
    shouldShowInstanceBadge(providerEntry, props.providerEntryByInstanceId.values());
  const selectedModel = providerEntry?.models.find(
    (model) => model.slug === thread.modelSelection.model,
  );
  const modelLabel = selectedModel
    ? getTriggerDisplayModelName(selectedModel, providerEntry?.driverKind)
    : formatModelSlugName(thread.modelSelection.model);

  const isRemote = thread.environmentId !== props.currentEnvironmentId;
  const showsScratchMachine = !checkoutThread.branch && props.scratchMachineLabel !== null;
  // the project's folder-icon hue tints its name, & the bar & title while open
  const projectHue = props.projectDisplayName ? projectHueStyle(props.project) : undefined;

  const detailsTooltip = (
    <SidebarThreadTooltip
      thread={checkoutThread}
      project={props.project}
      projectDisplayName={props.projectDisplayName}
      environmentLabel={props.environmentLabel}
      environmentMachine={props.environmentMachine}
      providerEntry={providerEntry}
      providerEntryByInstanceId={props.providerEntryByInstanceId}
      showInstanceBadge={showInstanceBadge}
      modelInstanceId={modelInstanceId}
      modelLabel={modelLabel}
      branchMismatch={branchMismatch}
      terminalStatus={terminalStatus}
      terminalProcessCount={terminalProcessCount}
    />
  );

  const intentPrefetch = useThreadIntentPrefetch(threadRef);
  const handleClick = (event: ReactMouseEvent) => {
    onThreadClick(event, threadRef);
  };
  const handleAcknowledgeWokeClick = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (props.wokeAt === null) return;
    onAcknowledgeWoke(threadRef, props.wokeAt);
  };
  const handleContextMenu = (event: ReactMouseEvent) => {
    event.preventDefault();
    onContextMenu(threadRef, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
  };
  const handleKeyDown = (event: ReactKeyboardEvent) => {
    if (event.target !== event.currentTarget) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onThreadActivate(threadRef);
  };
  const handleDoubleClick = (event: ReactMouseEvent) => {
    if (
      !readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope) ||
      isRenaming ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    if ((event.target as HTMLElement).closest("button, a, input")) return;
    event.preventDefault();
    onStartRename(threadRef, thread.title);
  };
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const fileDropHandlers = onFileDropThreads
    ? makeWorkspaceFileDropHandlers({
        setDragActive: (active) => setFileDragActive(setIsFileDragOver, active),
        addFiles: (files) => {
          onFileDropThreads(threadRef, files);
        },
        addFolders: () => {},
      })
    : null;
  const handleSettleClick = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onSettle(threadRef);
  };
  const handleActionPointerDown = (event: ReactPointerEvent) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.stopPropagation();
    onActionSweepStart(threadRef, variantAction, event.nativeEvent);
  };
  const handleUnsettleClick = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onUnsettle(threadRef);
  };
  const handleUnsnoozeClick = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onUnsnooze(threadRef);
  };
  const handleUnpinClick = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onUnpin(threadRef);
  };
  const handleSnoozePreset = (preset: Pick<SnoozePreset, "snoozedUntil">) => {
    onSnooze(threadRef, preset);
  };
  const [snoozeMenuOpenRaw, setSnoozeMenuOpen] = useState(false);
  // The React Compiler caches render results on their inputs, so a clock read
  // here would stay frozen until `thread` changes and a queued-turn gate would
  // never reopen. The gate's clock is state, reset with the thread.
  const [snoozeGateClock, setSnoozeGateClock] = useState(() => ({
    thread,
    now: new Date().toISOString(),
  }));
  if (snoozeGateClock.thread !== thread) {
    // oxlint-disable-next-line react/purity -- Reseeds the snooze gate clock only in the render-phase adjustment that runs when the thread changes.
    setSnoozeGateClock({ thread, now: new Date().toISOString() });
  }
  const snoozeGateNow = snoozeGateClock.now;
  const snoozeGateExpiryMs = hasQueuedTurnStart(thread, { now: snoozeGateNow })
    ? Date.parse(thread.latestUserMessageAt ?? "") + QUEUED_TURN_START_GRACE_MS
    : Number.NaN;
  // A gate still closed past its expiry is held by runtime status, not time,
  // so no clock tick can open it.
  const snoozeGateOpensAt =
    Number.isFinite(snoozeGateExpiryMs) && snoozeGateExpiryMs > Date.parse(snoozeGateNow)
      ? snoozeGateExpiryMs + 50
      : null;
  const snoozeGateOpened = useDeadlinePassed(snoozeGateOpensAt);
  if (snoozeGateOpened && snoozeGateOpensAt !== null) {
    setSnoozeGateClock({ thread, now: new Date(snoozeGateOpensAt).toISOString() });
  }
  const showSnoozeButton =
    canTriageThread && props.snoozeSupported && canSnooze(thread, { now: snoozeGateNow });
  // Closing here, not just masking, keeps the menu from reopening when the button returns.
  if (snoozeMenuOpenRaw && !showSnoozeButton) setSnoozeMenuOpen(false);
  const snoozeMenuOpen = snoozeMenuOpenRaw && showSnoozeButton;
  const hasStatusSlotControls = props.settlementSupported || showSnoozeButton || hasUnsentDraft;
  const handlePrClick = (event: ReactMouseEvent<HTMLElement>, targetUrl?: string) => {
    const url = targetUrl ?? pr?.url ?? currentLinkedPr?.url;
    if (!url) return;
    const showInRightPanel = targetUrl !== undefined || readOpensPullRequestsInRightPanel();
    const openedInRightPanel = openPrLink(event, url, showInRightPanel ? threadRef : undefined);
    if (openedInRightPanel && showInRightPanel && !props.isRouteThread) {
      onThreadActivate(threadRef);
    }
  };

  const rowSurfaceClassName = cn(
    "group/sidebar-row relative w-full cursor-pointer overflow-hidden rounded-md text-left outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    variantAction === "unsettle" &&
      !props.isActive &&
      status !== "approval" &&
      "[&:not(:hover):not(:focus-within)_*:not(.live-activity-focus_*)]:text-secondary-label/70 redesign:[&:not(:hover):not(:focus-within)_*:not(.live-activity-focus_*)]:text-secondary-label",
    // fincke: the open thread gets an accent bar on every theme; under fincke ocean
    // the bar is teal over a faint wash instead of the row-active fill
    props.isActive
      ? "bg-(--fincke-sidebar-selected-row) text-sidebar-foreground light:shadow-xs light:ring-1 light:ring-inset light:ring-sidebar-border/70 redesign:light:shadow-none before:absolute before:inset-y-1.5 before:left-0 before:z-20 before:w-0.5 before:rounded-full before:bg-(--fincke-sidebar-accent) forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
      : isSelected || props.sweepAction !== null
        ? "bg-sidebar-row-selected text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70"
        : hasUnsentDraft
          ? cn(draftSurfaceClassName, "text-sidebar-foreground")
          : shouldRecede
            ? "text-sidebar-muted-foreground/75 hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
            : "bg-transparent text-sidebar-foreground hover:bg-sidebar-row-hover",
    shouldRecede &&
      (status === "preparing" || status === "working") &&
      "opacity-70 transition-opacity hover:opacity-100 focus-within:opacity-100 motion-reduce:transition-none",
    isFileDragOver && "ring-1 ring-inset ring-primary/70",
    isFileDragOver && !props.isActive && !isSelected && "bg-sidebar-row-hover",
    props.sortable?.isDragging &&
      "bg-sidebar bg-linear-to-b from-sidebar-row-active to-sidebar-row-active text-sidebar-foreground opacity-100 shadow-lg",
  );
  const sortable = props.sortable;
  const sortableRootProps = sortable
    ? {
        ref: sortable.setNodeRef,
        style: {
          transform: props.followsGroupDrag
            ? `translate3d(0, var(${SIDEBAR_GROUP_DRAG_OFFSET}, 0px), 0)`
            : CSS.Translate.toString(sortable.transform),
          transition: props.followsGroupDrag ? "none" : sortable.transition,
          // A zero-height boundary also makes dnd-kit scale the source to
          // zero. Only projected peers use scaleY as a visibility sentinel.
          visibility:
            !sortable.isDragging && !props.followsGroupDrag && sortable.transform?.scaleY === 0
              ? ("hidden" as const)
              : undefined,
        },
        ...sortable.listeners,
      }
    : {};
  const destinationVerb = sortable?.isDragging
    ? props.dropVerb
    : props.sweepAction === "unsnooze"
      ? "wake"
      : props.sweepAction;
  const dragDestination =
    destinationVerb !== null ? (
      <span
        role="status"
        className="pointer-events-none ml-auto inline-flex h-5 shrink-0 items-center gap-1 rounded-sm border border-primary/40 bg-primary/10 px-1.5 text-2xs font-medium text-primary"
      >
        {dropVerbBadge[destinationVerb]}
      </span>
    ) : null;

  const accessibility = resolveSidebarRowAccessibility({
    title: thread.title,
    statusLabel: pendingSync ? "Pending" : (topStatus?.label ?? null),
    projectDisplayName: props.projectDisplayName,
    isActive: props.isActive,
  });

  const title = isRenaming ? (
    <ThreadRenameInput
      title={renamingTitle}
      onTitleChange={onRenameTitleChange}
      onCommit={() => onCommitRename(threadRef, renamingTitle)}
      onCancel={onCancelRename}
    />
  ) : (
    <span
      ref={isRegeneratingTitle ? observeVisibleAnimation : undefined}
      className={cn(
        "min-w-0 flex-1 text-start transition-opacity motion-reduce:transition-none",
        isRegeneratingTitle
          ? cn(
              "relative truncate text-muted-foreground",
              !slim ? "text-(length:--fincke-sidebar-row-text) font-normal" : "text-sm font-medium",
            )
          : !slim
            ? cn(
                "truncate text-(length:--fincke-sidebar-row-text) font-normal",
                props.isActive
                  ? "text-(--fincke-sidebar-selected-text)"
                  : shouldRecede
                    ? "text-secondary-label redesign:text-sidebar-foreground/75 redesign:group-hover/sidebar-row:text-sidebar-foreground redesign:group-focus-visible/sidebar-row:text-sidebar-foreground"
                    : isUnread || isWoke || asksUser
                      ? "text-sidebar-foreground [html[data-theme-id=fincke-ocean]_&]:text-white"
                      : status === "failed"
                        ? "text-sidebar-foreground/95"
                        : "text-sidebar-foreground/90 redesign:text-sidebar-foreground",
              )
            : cn(
                "truncate text-sm group-focus-within/sidebar-row:text-foreground group-hover/sidebar-row:text-foreground",
                shouldRecede ? "font-normal" : "font-medium",
                shouldRecede
                  ? "text-secondary-label/70 redesign:text-secondary-label"
                  : props.isActive
                    ? "text-(--fincke-sidebar-selected-text)"
                    : isWoke || asksUser
                      ? "text-foreground"
                      : isUnread
                        ? "text-muted-foreground"
                        : "text-secondary-label/70",
              ),
      )}
      dir={textDirection(thread.title)}
    >
      {thread.title}
      {isRegeneratingTitle ? (
        <ActivityShimmerOverlay className="truncate">{thread.title}</ActivityShimmerOverlay>
      ) : null}
    </span>
  );

  const prBadgeShape = useSharedThreadPullRequestBadge(
    thread.environmentId,
    thread.projectId,
    supportsMultiplePullRequests ? thread.pullRequests : undefined,
  );
  const handlePrListClick = () => {
    useRightPanelStore.getState().open(threadRef, "pull-requests");
    if (!props.isRouteThread) onThreadActivate(threadRef);
  };
  const prBadge =
    prBadgeShape?.kind === "stack" || pr || currentLinkedPr ? (
      <ThreadPullRequestBadgeControl
        render={<InlineButton />}
        badge={prBadgeShape}
        environmentId={thread.environmentId}
        projectId={thread.projectId}
        pullRequests={thread.pullRequests}
        number={pr?.number ?? currentLinkedPr?.number}
        url={pr?.url ?? currentLinkedPr?.url}
        status={prStatus}
        onOpenList={handlePrListClick}
        onOpenPullRequest={handlePrClick}
      />
    ) : null;
  const issueBadge =
    (thread.issues?.length ?? 0) > 0 ? (
      <ThreadLinkedIssueBadgeControl
        // starts at the old capped width (icon & 4rem of key) & grows up to the whole key
        render={<InlineButton className="min-w-0 max-w-max shrink basis-[4.875rem] grow" />}
        environmentId={thread.environmentId}
        threadRef={threadRef}
        issues={thread.issues ?? []}
        liveStatus={leaseLiveStatus}
        onOpenList={handlePrListClick}
        onActivate={() => {
          if (!props.isRouteThread) onThreadActivate(threadRef);
        }}
      />
    ) : null;
  const terminalStatusIcon = (
    <ThreadTerminalStatusButton
      threadRef={threadRef}
      terminalIds={runningTerminalIds}
      onThreadActivate={onThreadActivate}
    />
  );
  const draftIndicator = hasUnsentDraft ? (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label="Unsent draft"
            data-testid={`sidebar-draft-indicator-${thread.id}`}
            className="inline-flex shrink-0 items-center"
          />
        }
      >
        <SquarePenIcon aria-hidden className={draftPenClassName} />
      </TooltipTrigger>
      <TooltipPopup side="top">Unsent draft</TooltipPopup>
    </Tooltip>
  ) : null;
  const showPin =
    props.isPinned && (!sortable?.isDragging || (props.dragOverPinned && props.dropVerb === null));
  const pinIndicator = showPin ? (
    props.pinningSupported && canOperateThread && !sortable?.isDragging ? (
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label="Unpin thread"
              onClick={handleUnpinClick}
              className="group/unpin inline-flex cursor-pointer items-center rounded-sm text-muted-foreground/65 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
        >
          <PinIcon
            aria-hidden
            className="size-3 shrink-0 group-hover/unpin:hidden group-focus-visible/unpin:hidden"
          />
          <PinOffIcon
            aria-hidden
            className="hidden size-3 shrink-0 group-hover/unpin:block group-focus-visible/unpin:block"
          />
        </TooltipTrigger>
        <TooltipPopup>Unpin thread</TooltipPopup>
      </Tooltip>
    ) : (
      <PinIcon
        aria-label="Pinned"
        role="img"
        className="size-3 shrink-0 text-muted-foreground/65"
      />
    )
  ) : null;

  // content-visibility clips a box to itself & the connector crosses the 1px gap above the
  // row, so an outline row skips its surface offscreen instead of the whole item
  const skipOffscreenClassName = cn(
    "[content-visibility:auto]",
    slim
      ? "[contain-intrinsic-size:auto_36px]"
      : outline
        ? "[contain-intrinsic-size:auto_50px]"
        : "[contain-intrinsic-size:auto_54px]",
  );
  const rowItemClassName = cn(
    "list-none",
    !slim && "py-0.5",
    outline ? "relative" : skipOffscreenClassName,
    sortable?.isDragging && "relative z-20",
    props.followsGroupDrag && "z-20 bg-sidebar",
    // a dragged row sits at the depth the drop gives it
    (props.dragInGroup ?? outline) && "ps-5",
  );
  const groupConnector =
    outline && props.dragInGroup !== false ? (
      <GroupConnector
        slim={slim}
        last={props.lastInGroup === true}
        active={props.activeGroup === true}
      />
    ) : null;

  if (slim) {
    return (
      <li
        data-thread-item={threadKey}
        data-sidebar-section={props.section}
        {...sortableRootProps}
        {...(fileDropHandlers ?? {})}
        className={rowItemClassName}
      >
        {groupConnector}
        <Tooltip disabled={isRenaming || sortable?.isDragging}>
          <TooltipTrigger
            render={
              <div
                ref={rowRef}
                role="button"
                tabIndex={0}
                data-sidebar-row={threadKey}
                data-sidebar-parent={props.navigationParent}
                aria-label={accessibility.label}
                aria-current={accessibility.current}
                data-testid={outline ? "sidebar-row-outline" : "sidebar-row-slim"}
                aria-busy={isRegeneratingTitle || undefined}
                className={cn(
                  rowSurfaceClassName,
                  outline && skipOffscreenClassName,
                  "flex h-9 items-center gap-2.5 px-2.5",
                )}
                data-project-hue={projectHue ? "" : undefined}
                style={projectHue}
                onClick={handleClick}
                onPointerEnter={intentPrefetch.onPointerEnter}
                onPointerLeave={intentPrefetch.onPointerLeave}
                onPointerDown={intentPrefetch.onPointerDown}
                onDoubleClick={handleDoubleClick}
                onKeyDown={handleKeyDown}
                onContextMenu={handleContextMenu}
              />
            }
          >
            <span className="flex shrink-0 items-center">
              {props.project ? <ProjectFavicon project={props.project} className="size-4" /> : null}
            </span>
            {draftIndicator}
            {title}
            {pinIndicator}
            {terminalStatusIcon}
            {isRegeneratingTitle ? (
              <span role="status" className="sr-only">
                Regenerating title
              </span>
            ) : null}
            {/* Shelf rows are one line; the New design gives the title the room a PR number takes. */}
            {prBadge ? <span className="contents redesign:hidden">{prBadge}</span> : null}
            {issueBadge}
            {sortable?.isDragging ? (
              dragDestination
            ) : (
              <span
                className={cn(
                  "relative ml-auto flex h-6 min-w-8 shrink-0 items-center justify-end",
                  props.sweepAction !== null && "hidden",
                )}
              >
                <span
                  className={cn(
                    "inline-flex justify-end tabular-nums text-secondary-label transition-opacity",
                    !isWoke && "group-any-hover/sidebar-row:opacity-0",
                    asksUser && "items-center gap-1",
                  )}
                >
                  {asksUser && topStatus && !pendingSync ? (
                    <SidebarStatusGlyph
                      kind={statusGlyphKind}
                      label={topStatus.label}
                      colorClass={topStatus.className}
                    />
                  ) : null}
                  {pendingSync ? (
                    <span className="text-xs">
                      <PendingSyncLabel />
                    </span>
                  ) : variantAction === "unsnooze" && props.snoozedUntil !== null ? (
                    <span className="inline-flex items-center gap-1 text-xs text-info-foreground tabular-nums">
                      {/* The clock tells a wake time from an age at a glance. */}
                      <AlarmClockIcon aria-hidden className="hidden size-3 redesign:block" />
                      <SnoozeWakeLabel snoozedUntil={props.snoozedUntil} />
                    </span>
                  ) : isWoke ? (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <button
                            type="button"
                            aria-label="Dismiss Woke notification"
                            onClick={handleAcknowledgeWokeClick}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-sm text-xs font-medium text-warning-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          >
                            <AlarmClockIcon aria-hidden className="size-3" />
                            <span role="status">Woke</span>
                          </button>
                        }
                      />
                      <TooltipPopup side="top">Dismiss Woke notification</TooltipPopup>
                    </Tooltip>
                  ) : (
                    <span className="text-xs">
                      <RelativeTimeLabel
                        timestamp={
                          variantAction === "unsettle"
                            ? resolveSettledThreadTimestamp(thread)
                            : resolveThreadActivityTimestamp(thread)
                        }
                      />
                    </span>
                  )}
                </span>
                {variantAction === "unsnooze" ? (
                  !props.snoozeSupported ? null : (
                    <button
                      type="button"
                      aria-label="Wake thread now"
                      onClick={handleUnsnoozeClick}
                      onPointerDown={handleActionPointerDown}
                      className={cn(
                        "pointer-events-none absolute inset-y-0 right-0 -mr-1 inline-flex cursor-pointer items-center gap-1 rounded-md bg-transparent px-1.5 text-xs text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:opacity-100",
                        isWoke && "group-any-hover/sidebar-row:static",
                      )}
                    >
                      <AlarmClockOffIcon className="mb-px size-3" />
                    </button>
                  )
                ) : !props.settlementSupported ? null : variantAction === "unsettle" ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          aria-label="Unarchive thread"
                          onClick={handleUnsettleClick}
                          onPointerDown={handleActionPointerDown}
                          className={cn(
                            "pointer-events-none absolute inset-y-0 right-0 -mr-1 inline-flex cursor-pointer items-center gap-1 rounded-md bg-transparent px-1.5 text-xs text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:opacity-100",
                            isWoke && "group-any-hover/sidebar-row:static",
                          )}
                        />
                      }
                    >
                      <Undo2Icon className="mb-px size-3.5" />
                    </TooltipTrigger>
                    <TooltipPopup side="top">Unarchive thread</TooltipPopup>
                  </Tooltip>
                ) : (
                  <button
                    type="button"
                    aria-label="Archive thread"
                    onClick={handleSettleClick}
                    onPointerDown={handleActionPointerDown}
                    className={cn(
                      "pointer-events-none absolute inset-y-0 right-0 -mr-2 inline-flex cursor-pointer items-center gap-1 rounded-md bg-transparent px-2 text-xs text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:opacity-100",
                      isWoke && "group-any-hover/sidebar-row:static",
                    )}
                  >
                    <CheckIcon className="size-3" />
                  </button>
                )}
              </span>
            )}
            {props.sweepAction !== null ? dragDestination : null}
            {props.jumpLabel ? <JumpHintBadge label={props.jumpLabel} /> : null}
          </TooltipTrigger>
          {detailsTooltip}
        </Tooltip>
      </li>
    );
  }

  const diff = latestRunDiff(thread);
  // fincke: line one carries a glyph instead of the status label, so the
  // working duration (or the usual relative time) moves to line two
  const timeLabel =
    status === "preparing" || status === "working" ? (
      <WorkingDuration
        environmentId={thread.environmentId}
        startedAt={resolveWorkingStartedAt(thread)}
      />
    ) : status === "waiting" ? (
      <WorkingDuration
        environmentId={thread.environmentId}
        startedAt={thread.latestRun?.completedAt ?? null}
      />
    ) : (
      <RelativeTimeLabel timestamp={resolveThreadActivityTimestamp(thread)} />
    );

  return (
    <li
      data-thread-item={threadKey}
      data-sidebar-section={props.section}
      {...sortableRootProps}
      {...(fileDropHandlers ?? {})}
      className={rowItemClassName}
    >
      {groupConnector}
      <Tooltip disabled={isRenaming || snoozeMenuOpen || sortable?.isDragging}>
        <TooltipTrigger
          render={
            <div
              ref={rowRef}
              role="button"
              tabIndex={0}
              data-sidebar-row={threadKey}
              data-sidebar-parent={props.navigationParent}
              aria-label={accessibility.label}
              aria-current={accessibility.current}
              data-testid={outline ? "sidebar-row-outline" : "sidebar-row-card"}
              aria-busy={isRegeneratingTitle || undefined}
              className={cn(rowSurfaceClassName, outline && skipOffscreenClassName)}
              data-project-hue={projectHue ? "" : undefined}
              style={projectHue}
              onClick={handleClick}
              onPointerEnter={intentPrefetch.onPointerEnter}
              onPointerLeave={intentPrefetch.onPointerLeave}
              onPointerDown={intentPrefetch.onPointerDown}
              onDoubleClick={handleDoubleClick}
              onKeyDown={handleKeyDown}
              onContextMenu={handleContextMenu}
            />
          }
        >
          <div className="relative z-10 flex h-12.5 items-center gap-2.5 px-(--sidebar-row-content-inset) py-1.5">
            {props.project ? (
              <span className="flex shrink-0 items-center">
                <ProjectFavicon project={props.project} className="size-5" />
              </span>
            ) : null}
            <div className="min-w-0 flex-1">
              <div className="flex h-5 min-w-0 items-center gap-1.5">
                {draftIndicator}
                {pinIndicator}
                {title}
                {isRegeneratingTitle ? (
                  <span role="status" className="sr-only">
                    Regenerating title
                  </span>
                ) : null}
                {sortable?.isDragging ? (
                  dragDestination
                ) : (
                  <span
                    className={cn(
                      "group/sidebar-status-slot relative ml-auto flex h-5 shrink-0 items-stretch justify-end text-xs",
                      props.sweepAction !== null && "hidden",
                    )}
                  >
                    {pendingSync ? (
                      <span
                        className={cn(
                          "flex items-center self-center justify-self-end text-muted-foreground",
                          hasStatusSlotControls && statusHoverSwapClassName,
                          snoozeMenuOpen && "absolute right-0 opacity-0",
                        )}
                      >
                        <PendingSyncLabel />
                      </span>
                    ) : topStatus ? (
                      <span
                        className={cn(
                          // w/ no controls to swap in, the glyph stays put on hover
                          isWokeStatus
                            ? "pointer-events-auto"
                            : hasStatusSlotControls && statusHoverSwapClassName,
                          "flex items-center self-center justify-self-end",
                          snoozeMenuOpen && "pointer-events-none absolute right-0 opacity-0",
                        )}
                      >
                        {isWokeStatus ? (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <button
                                  type="button"
                                  aria-label="Dismiss Woke notification"
                                  onClick={handleAcknowledgeWokeClick}
                                  className={cn(
                                    "inline-flex cursor-pointer items-center gap-1 rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                                    topStatus.className,
                                  )}
                                >
                                  <AlarmClockIcon aria-hidden className="size-4 shrink-0" />
                                  <span role="status">{topStatus.label}</span>
                                </button>
                              }
                            />
                            <TooltipPopup side="top">Dismiss Woke notification</TooltipPopup>
                          </Tooltip>
                        ) : (
                          <SidebarStatusGlyph
                            kind={statusGlyphKind}
                            label={topStatus.label}
                            colorClass={topStatus.className}
                          />
                        )}
                      </span>
                    ) : null}
                    {hasStatusSlotControls ? (
                      <span
                        className={cn(
                          // Mouse clicks leave Settle focused; focus-within would pin controls over
                          // the status label after the pointer leaves. Use focus-visible instead.
                          "pointer-events-none absolute inset-y-0 right-0 flex items-stretch opacity-0 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:static has-[:focus-visible]:opacity-100 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:static group-any-hover/sidebar-row:opacity-100",
                          snoozeMenuOpen && "pointer-events-auto static opacity-100",
                        )}
                      >
                        {hasUnsentDraft ? (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <button
                                  type="button"
                                  aria-label="Discard draft"
                                  onClick={handleDiscardDraftClick}
                                  className="inline-flex cursor-pointer items-center rounded-md bg-transparent px-1.5 text-xs text-muted-foreground hover:text-foreground"
                                />
                              }
                            >
                              <XIcon className="size-3.5" />
                            </TooltipTrigger>
                            <TooltipPopup side="top">Discard draft</TooltipPopup>
                          </Tooltip>
                        ) : null}
                        {showSnoozeButton ? (
                          <SnoozeMenuButton
                            environmentId={props.thread.environmentId}
                            open={snoozeMenuOpen}
                            onOpenChange={setSnoozeMenuOpen}
                            onSnooze={handleSnoozePreset}
                            timestampFormat={props.timestampFormat}
                          />
                        ) : null}
                        {props.settlementSupported ? (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <button
                                  type="button"
                                  aria-label="Archive thread"
                                  onClick={handleSettleClick}
                                  onPointerDown={handleActionPointerDown}
                                  className="-mr-1 inline-flex cursor-pointer items-center gap-1 rounded-md bg-transparent px-1.5 text-xs text-muted-foreground hover:text-foreground"
                                />
                              }
                            >
                              <ArchiveIcon className="size-3.5" />
                              Archive
                            </TooltipTrigger>
                            <TooltipPopup>Archive thread</TooltipPopup>
                          </Tooltip>
                        ) : null}
                      </span>
                    ) : null}
                  </span>
                )}
                {props.sweepAction !== null ? dragDestination : null}
              </div>
              <div
                className={cn(
                  "mt-0.5 flex h-4 min-w-0 items-center gap-1.5 text-xs",
                  props.isActive || isSelected
                    ? "text-(--sidebar-selected-meta)"
                    : "text-muted-foreground/70 [html[data-theme-id=fincke-ocean]_&]:text-(--fincke-dim)",
                )}
              >
                {showsScratchMachine ? (
                  <EnvironmentMachineIcon
                    aria-hidden
                    kind={props.environmentMachine}
                    className="size-3 shrink-0"
                  />
                ) : null}
                <span className="min-w-0 flex-1 truncate">
                  {props.projectDisplayName || showsScratchMachine ? (
                    <>
                      <span
                        className={cn(
                          !(props.isActive || isSelected) && "text-secondary-label",
                          projectHue
                            ? "[html[data-theme-id=fincke-ocean]_&]:text-(--project-hue)"
                            : !(props.isActive || isSelected) &&
                                "[html[data-theme-id=fincke-ocean]_&]:text-(--fincke-muted)",
                        )}
                      >
                        {props.projectDisplayName ?? props.scratchMachineLabel}
                      </span>
                      {" · "}
                    </>
                  ) : null}
                  <span className="tabular-nums">{timeLabel}</span>
                </span>
                {checkoutThread.branch ? <ThreadWorktreeIndicator thread={checkoutThread} /> : null}
                {terminalStatusIcon}
                {prBadge}
                {issueBadge}
                {diff ? (
                  <span className="shrink-0 font-mono">
                    <span className="text-diff-addition-foreground">
                      +{formatDiffCount(diff.insertions)}
                    </span>{" "}
                    <span className="text-diff-deletion-foreground">
                      −{formatDiffCount(diff.deletions)}
                    </span>
                  </span>
                ) : null}
                {isRemote && !showsScratchMachine ? (
                  <EnvironmentMachineIcon
                    aria-hidden
                    kind={props.environmentMachine}
                    className="size-3 shrink-0"
                  />
                ) : null}
              </div>
            </div>
          </div>
          {props.jumpLabel ? <JumpHintBadge label={props.jumpLabel} /> : null}
        </TooltipTrigger>
        {detailsTooltip}
      </Tooltip>
    </li>
  );
});

function latestRunDiff(
  thread: SidebarThreadSummary,
): { insertions: number; deletions: number } | null {
  void thread;
  return null;
}

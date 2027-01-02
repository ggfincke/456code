// apps/web/src/fincke/ProjectSidebar.tsx
// owned copy of the per-project sidebar tree w/ compact rows, from components/LegacySidebar.tsx
import "./sidebarTokens.css";
import { WORKBENCH_SIDEBAR_PANEL_CLASS } from "./workbenchFrame";
import { Spinner } from "~/components/ui/spinner";
import {
  ArrowDownUpIcon,
  ChevronRightIcon,
  FolderPlusIcon,
  SearchIcon,
  SquarePenIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { useStore } from "zustand";
import React, {
  createContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  memo,
  useContext,
  useRef,
  useState,
} from "react";
import { cn } from "~/lib/utils";
import { useShallow } from "zustand/react/shallow";
import {
  DndContext,
  type DragCancelEvent,
  type CollisionDetection,
  PointerSensor,
  type DragStartEvent,
  closestCorners,
  pointerWithin,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import { ProjectId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { ContextMenuItem, ContextMenuSource } from "@456code/contracts/ipc";
import type { ResolvedKeybindingsConfig } from "@456code/contracts/keybindings";
import {
  type SidebarProjectGroupingMode,
  MAX_SIDEBAR_THREAD_PREVIEW_COUNT,
  MIN_SIDEBAR_THREAD_PREVIEW_COUNT,
  type SidebarProjectSortOrder,
  type SidebarThreadPreviewCount,
  type SidebarThreadSortOrder,
} from "@456code/contracts/settings";
import {
  parseScopedThreadKey,
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@456code/client-runtime/environment";
import { safeErrorLogAttributes } from "@456code/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { useRouter } from "@tanstack/react-router";

import { isDesktopLocalConnectionTarget, isWslConnectionTarget } from "../connection/desktopLocal";
import { useDesktopLocalBootstraps } from "../connection/useDesktopLocalBootstraps";
import { isElectron } from "../env";
import { useStableCallback } from "../hooks/useStableCallback";
import { releaseProjectDraftUploads } from "../lib/composerDraftUploads";
import { isPreviewFocused } from "../lib/previewFocus";
import { isTerminalFocused } from "../lib/terminalFocus";
import { selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { isMacPlatform } from "../lib/utils";
import {
  useQuietThreadShells,
  useDelegatedUnderParent,
  useProjects,
  useVisibleThreadShells,
  waitForProjectRemoval,
} from "../state/entities";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { mSource, part, plural, useGT } from "gt-react";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import {
  legacyProjectCwdPreferenceKey,
  resolveProjectExpanded,
  useUiStateStore,
} from "../uiStateStore";
import {
  resolveShortcutCommand,
  shortcutLabelForCommand,
  threadJumpCommandForIndex,
  threadJumpIndexFromCommand,
  threadTraversalDirectionFromCommand,
} from "../keybindings";
import { blockConfirmationShortcut, isInsideKeybindingCapture } from "../shortcuts/dispatcher";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { ensureLocalApi, readLocalApi } from "../localApi";
import {
  DraftId,
  useComposerDraftStore,
  type ComposerThreadDraftState,
} from "../composerDraftStore";
import { useHandleNewThread, useNewThreadHandler } from "../hooks/useHandleNewThread";
import { startNewThreadFromContext } from "../lib/chatThreadActions";
import { useDesktopUpdateState } from "../state/desktopUpdate";

import { projectEnvironment } from "../state/projects";
import { environmentThreadShells, useEnvironmentThread } from "../state/threads";
import { readUnloadedThreadCount } from "../state/olderSettledShelf";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import { resolveActiveThreadRouteRef } from "../threadRoutes";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { SidebarStatusIcon, sidebarStatusKindForPill } from "./SidebarStatusIcon";
import { ProjectFolderIcon } from "./ProjectFolderIcon";
import { SidebarViewToggle } from "./SidebarViewToggle";
import {
  getArm64IntelBuildWarningDescription,
  getDesktopUpdateActionError,
  getDesktopUpdateInstallConfirmationMessage,
  isDesktopUpdateButtonDisabled,
  resolveDesktopUpdateButtonAction,
  shouldShowArm64IntelBuildWarning,
} from "../components/desktopUpdate.logic";
import { showDesktopUpdateDownloadedToast } from "../components/desktopUpdate.toast";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import {
  Menu,
  MenuGroup,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../components/ui/menu";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../components/ui/number-field";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "../components/ui/sidebar";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import {
  filterSidebarV2VisibleThreads,
  getSidebarThreadIdsToPrewarm,
  resolveAdjacentThreadId,
  isContextMenuPointerDown,
  resolveProjectStatusIndicator,
  resolveThreadLastVisitedAt,
  resolveThreadStatusPill,
  orderItemsByPreferredIds,
  shouldClearThreadSelectionOnMouseDown,
  shouldCreateNewThreadInCurrentProject,
  sortProjectsForSidebar,
  useThreadJumpHintsVisible,
} from "../components/Sidebar.logic";
import { THREAD_LIST_SETTLED_PAGE_COUNT } from "@456code/client-runtime/state/thread-list";
import { sortThreads } from "@456code/client-runtime/state/thread-sort";
import { SidebarChromeFooter, SidebarChromeHeader } from "../components/sidebar/SidebarChrome";
import { SidebarFolderDrop } from "../components/sidebar/SidebarFolderDrop";
import { SidebarHeaderIconButton } from "../components/sidebar/SidebarThreadHeader";
import { useClientSettings, updateClientSettings } from "~/hooks/useSettings";
import { primaryServerKeybindingsAtom } from "../state/server";
import {
  derivePhysicalProjectKey,
  deriveProjectGroupingOverrideKey,
  getProjectOrderKey,
  selectProjectGroupingSettings,
} from "@456code/client-runtime/state/project-grouping";
import type { SidebarThreadSummary } from "../types";
import {
  buildPhysicalToLogicalProjectKeyMap,
  buildSidebarProjectSnapshots,
  type SidebarProjectGroupMember,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { attachSidebarTree } from "../lib/sidebarTree";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { resolveListedAncestorThreadRef } from "@456code/client-runtime/state/threads";
import { resolveGroupRows, resolveProjectFolderRows, threadRowKey } from "./project-folder-rows";
import { SidebarDraftBlock } from "./ActivityDraftBlock";
import { ProjectDiffStat } from "./ProjectDiffStat";
import {
  checkTaskPermission,
  ProjectThreadRow,
  RevealActiveRowContext,
  SIDEBAR_ICON_ACTION_BUTTON_CLASS,
} from "./ProjectThreadRow";
import { ScheduledSidebar } from "./ScheduledSidebar";
import {
  projectKeyOf,
  sidebarFolderThreadsAtom,
  sidebarListedThreadsAtom,
  useSidebarProjectTotal,
} from "./sidebar-listed-threads";
import {
  type SidebarParkedKind,
  type SidebarParkedThreads,
  useRestoreParkedThread,
  useSidebarParkedThreads,
} from "./sidebar-parked-threads";
import { createSidebarShiftGuards } from "./sidebar-shift-guards";
import {
  SidebarSection,
  SidebarSectionAttentionCount,
  SidebarSectionCount,
} from "./SidebarSection";
import {
  createThreadRowState,
  type ProjectThreadActions,
  type SidebarMemberProject,
  useCopyPath,
  useProjectThreadActions,
} from "./useProjectThreadActions";
import {
  draftRowKey,
  EMPTY_DRAFT_IDS,
  EMPTY_DRAFT_PROJECT_NAMES,
  shownFolderDraftIds,
  useProjectSidebarDrafts,
} from "./useProjectSidebarDrafts";
import { useNeedsYouReveal, useSidebarAttention } from "./useSidebarAttention";
import { type SidebarRouteReveal, useActiveRowReveal } from "~/components/sidebar/routeReveal";
const SIDEBAR_SORT_LABELS: Record<SidebarProjectSortOrder, string> = {
  updated_at: "Last user message",
  created_at: "Created at",
  manual: "Manual",
};
const SIDEBAR_THREAD_SORT_LABELS: Record<SidebarThreadSortOrder, string> = {
  updated_at: "Last user message",
  created_at: "Created at",
};
const NEEDS_YOU_SECTION_KEY = "section:needs-you";
const WORKING_SECTION_KEY = "section:working";
const PROJECTS_SECTION_KEY = "section:projects";
const SNOOZED_SECTION_KEY = "section:snoozed";
const ARCHIVED_SECTION_KEY = "section:archived";
const EMPTY_THREAD_JUMP_LABELS = new Map<string, string>();
const PROJECT_GROUPING_MODE_LABELS: Record<SidebarProjectGroupingMode, string> = {
  repository: "Group by repository",
  repository_path: "Group by repository path",
  separate: "Keep separate",
};
// a row w/o a glyph: its text lines up w/ the thread titles & its guide w/ the chevrons above
const FOLDER_NOTE_ROW_CLASS =
  "relative flex h-[25px] w-full min-w-0 items-center gap-1.5 pr-2.5 pl-14.5 text-left text-xs text-sidebar-muted-foreground before:absolute before:inset-y-0 before:left-[19px] before:w-px before:bg-(--frame-border) pointer-coarse:h-11";
const FOLDER_MORE_ROW_CLASS = cn(
  FOLDER_NOTE_ROW_CLASS,
  "cursor-pointer outline-hidden hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
);
function SidebarThreadDetailPrewarmer({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  useEnvironmentThread(threadRef.environmentId, threadRef.threadId);
  return null;
}

function clampSidebarThreadPreviewCount(value: number): SidebarThreadPreviewCount {
  return Math.min(
    MAX_SIDEBAR_THREAD_PREVIEW_COUNT,
    Math.max(MIN_SIDEBAR_THREAD_PREVIEW_COUNT, value),
  ) as SidebarThreadPreviewCount;
}

function formatProjectMemberActionLabel(
  member: SidebarProjectGroupMember,
  groupedProjectCount: number,
): string {
  if (groupedProjectCount <= 1) {
    return member.title;
  }

  return member.environmentLabel
    ? `${member.environmentLabel}: ${member.workspaceRoot}`
    : member.workspaceRoot;
}

function projectExpansionPreferenceKeys(project: SidebarProjectSnapshot): string[] {
  return [
    project.projectKey,
    ...project.memberProjects.map((member) => member.physicalProjectKey),
    ...project.memberProjects.map((member) => legacyProjectCwdPreferenceKey(member.workspaceRoot)),
  ];
}

function projectGroupingModeDescription(mode: SidebarProjectGroupingMode): string {
  switch (mode) {
    case "repository":
      return "Projects from the same repository share one sidebar row.";
    case "repository_path":
      return "Projects group only when both the repository and repo-relative path match.";
    case "separate":
      return "Every project path gets its own sidebar row.";
  }
}

function buildThreadJumpLabelMap(input: {
  keybindings: ResolvedKeybindingsConfig;
  platform: string;
  terminalOpen: boolean;
  threadJumpCommandByKey: ReadonlyMap<
    string,
    NonNullable<ReturnType<typeof threadJumpCommandForIndex>>
  >;
}): ReadonlyMap<string, string> {
  if (input.threadJumpCommandByKey.size === 0) {
    return EMPTY_THREAD_JUMP_LABELS;
  }

  const shortcutLabelOptions = {
    platform: input.platform,
    context: {
      terminalFocus: false,
      terminalOpen: input.terminalOpen,
    },
  } as const;
  const mapping = new Map<string, string>();
  for (const [threadKey, command] of input.threadJumpCommandByKey) {
    const label = shortcutLabelForCommand(input.keybindings, command, shortcutLabelOptions);
    if (label) {
      mapping.set(threadKey, label);
    }
  }
  return mapping.size > 0 ? mapping : EMPTY_THREAD_JUMP_LABELS;
}

const EMPTY_THREAD_KEYS: readonly string[] = [];

interface ThreadRowContextValue {
  readonly actions: ProjectThreadActions;
  readonly openPullRequestsInRightPanel: boolean;
  readonly onRestore: (threadRef: ScopedThreadRef, parked: SidebarParkedKind) => void;
}

const ThreadRowContext = createContext<ThreadRowContextValue | null>(null);

// reads the shared row state for one thread, so a rename or a confirmation renders one row
const SidebarThread = memo(function SidebarThread(props: {
  thread: SidebarThreadSummary;
  isActive: boolean;
  jumpLabel: string | null;
  projectLabel: string | null;
  parentRowKey: string;
  promoted?: boolean | undefined;
  parked?: SidebarParkedKind | undefined;
}) {
  const context = useContext(ThreadRowContext);
  if (context === null) throw new Error("SidebarThread needs ThreadRowContext");
  const { rowState, ...actions } = context.actions;
  const threadKey = threadRowKey(props.thread);
  const confirmThreadArchive = useClientSettings<boolean>(
    (settings) => settings.confirmThreadArchive,
  );
  const renamingThreadKey = useStore(rowState, (state) =>
    state.renamingThreadKey === threadKey ? threadKey : null,
  );
  const renamingTitle = useStore(rowState, (state) =>
    state.renamingThreadKey === threadKey ? state.renamingTitle : "",
  );
  const confirmingArchiveThreadKey = useStore(rowState, (state) =>
    state.confirmingArchiveThreadKey === threadKey ? threadKey : null,
  );
  return (
    <ProjectThreadRow
      {...actions}
      thread={props.thread}
      isActive={props.isActive}
      jumpLabel={props.jumpLabel}
      projectLabel={props.projectLabel}
      parentRowKey={props.parentRowKey}
      promoted={props.promoted ?? false}
      parked={props.parked ?? null}
      onRestore={context.onRestore}
      // shift-click reads the drawn order from the actions, so rows don't follow every move
      orderedProjectThreadKeys={EMPTY_THREAD_KEYS}
      openPullRequestsInRightPanel={context.openPullRequestsInRightPanel}
      appSettingsConfirmThreadArchive={confirmThreadArchive}
      renamingThreadKey={renamingThreadKey}
      renamingTitle={renamingTitle}
      confirmingArchiveThreadKey={confirmingArchiveThreadKey}
    />
  );
});

// the hidden first child keeps a list that fills from empty under the shift guard
function SidebarThreadList(props: { label: string; children: React.ReactNode }) {
  return (
    <ul
      data-shift-list
      aria-label={props.label}
      className="relative flex w-full min-w-0 flex-col group-data-[collapsible=icon]:hidden"
    >
      <li hidden />
      {props.children}
    </ul>
  );
}

/** A section's header line. Its rows are a sibling list, so folding leaves the open row alone. */
function SidebarGroupHeader(props: {
  rowKey: string;
  label: string;
  expanded: boolean;
  onToggle: () => void;
  /** Null leaves the header out. */
  count?: number | null;
  /** The count is of threads that wait on the user. */
  attention?: boolean | undefined;
}) {
  return (
    <div data-shift-list className="relative">
      <span hidden />
      {props.count === null ? null : (
        <SidebarSection
          size="lg"
          rowKey={props.rowKey}
          label={props.label}
          expanded={props.expanded}
          onToggle={props.onToggle}
          trailing={
            props.count === undefined ? null : props.attention ? (
              <SidebarSectionAttentionCount count={props.count} />
            ) : (
              <SidebarSectionCount>{props.count}</SidebarSectionCount>
            )
          }
        />
      )}
    </div>
  );
}

function SidebarThreadGroup(props: {
  rowKey: string;
  label: string;
  threads: readonly SidebarThreadSummary[];
  /** The group's whole size, when `threads` holds only the rows to draw. */
  count?: number | undefined;
  attention?: boolean | undefined;
  /** Parked rows stay on one line & offer the way out; the others are promoted to two. */
  parked?: SidebarParkedKind | undefined;
  expanded: boolean;
  onToggle: () => void;
  openThreadKey: string | null;
  threadJumpLabelByKey: ReadonlyMap<string, string>;
  memberProjectByKey: ReadonlyMap<string, SidebarMemberProject>;
  /** A last row below the threads. */
  children?: React.ReactNode;
}) {
  const { threads, openThreadKey } = props;
  const count = props.count ?? threads.length;
  return (
    <>
      <SidebarGroupHeader
        rowKey={props.rowKey}
        label={props.label}
        expanded={props.expanded}
        onToggle={props.onToggle}
        count={count === 0 ? null : count}
        attention={props.attention}
      />
      <SidebarThreadList label={props.label}>
        {resolveGroupRows(threads, props.expanded, openThreadKey).map((thread) => {
          const threadKey = threadRowKey(thread);
          return (
            <SidebarThread
              key={threadKey}
              thread={thread}
              isActive={threadKey === openThreadKey}
              jumpLabel={props.threadJumpLabelByKey.get(threadKey) ?? null}
              projectLabel={
                props.memberProjectByKey.get(projectKeyOf(thread))?.project.displayName ?? null
              }
              parentRowKey={props.rowKey}
              promoted={props.parked === undefined}
              parked={props.parked}
            />
          );
        })}
        {props.children}
      </SidebarThreadList>
    </>
  );
}

// hidden work stays reachable here, so finding it takes no trip to the Activity view
function SidebarParkedGroups(props: {
  parked: SidebarParkedThreads;
  sections: ProjectSidebarSections;
  openThreadKey: string | null;
  threadJumpLabelByKey: ReadonlyMap<string, string>;
  memberProjectByKey: ReadonlyMap<string, SidebarMemberProject>;
}) {
  const gt = useGT();
  const { parked, sections, ...rows } = props;
  const nextPage = Math.min(parked.hiddenArchivedCount, THREAD_LIST_SETTLED_PAGE_COUNT);
  return (
    <>
      <SidebarThreadGroup
        {...rows}
        rowKey={SNOOZED_SECTION_KEY}
        label={gt`Snoozed`}
        parked="snoozed"
        threads={parked.snoozedThreads}
        count={parked.snoozedCount}
        expanded={sections.snoozedExpanded}
        onToggle={sections.toggleSnoozed}
      />
      <SidebarThreadGroup
        {...rows}
        rowKey={ARCHIVED_SECTION_KEY}
        label={gt`Archived`}
        parked="archived"
        threads={parked.archivedThreads}
        count={parked.archivedCount}
        expanded={sections.archivedExpanded}
        onToggle={sections.toggleArchived}
      >
        {parked.hiddenArchivedCount > 0 ? (
          <li>
            <button
              type="button"
              data-thread-selection-safe
              data-sidebar-row="more:archived"
              data-sidebar-parent={ARCHIVED_SECTION_KEY}
              aria-disabled={parked.loading}
              className={FOLDER_MORE_ROW_CLASS}
              onClick={parked.showMoreArchived}
            >
              {parked.loading
                ? gt`Loading`
                : parked.failed
                  ? gt`Could not load older threads. Retry`
                  : gt`${plural(
                      { count: nextPage },
                      {
                        one: part`Show ${{ count: nextPage }} more`,
                        other: part`Show ${{ count: nextPage }} more`,
                      },
                    )}`}
            </button>
          </li>
        ) : null}
      </SidebarThreadGroup>
    </>
  );
}

interface SidebarProjectDrafts {
  readonly routeDraftId: string | null;
  readonly routeDraftComposer: ComposerThreadDraftState | null;
  readonly terminalLabels: ReadonlyMap<string, string>;
  readonly jumpLabelByDraftId: ReadonlyMap<DraftId, string> | null;
  readonly onNavigateToDraft: (draftId: DraftId) => void;
  readonly onDraftContextMenu: (
    draftId: DraftId,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}

interface SidebarProjectItemProps {
  project: SidebarProjectSnapshot;
  isThreadListExpanded: boolean;
  /** Only in the project that lists the open thread. */
  openThreadKey: string | null;
  renamingThreadKey: string | null;
  /** Keys of this project's threads listed in a section instead, joined so an equal set is equal. */
  liftedThreadKeys: string;
  projectDraftIds: readonly DraftId[];
  drafts: SidebarProjectDrafts;
  handleNewThread: ReturnType<typeof useNewThreadHandler>;
  threadJumpLabelByKey: ReadonlyMap<string, string>;
  toggleThreadListForProject: (projectKey: string) => void;
  dragInProgressRef: React.RefObject<boolean>;
  suppressProjectClickAfterDragRef: React.RefObject<boolean>;
  suppressProjectClickForContextMenuRef: React.RefObject<boolean>;
  isManualProjectSorting: boolean;
  dragHandleProps: SortableProjectHandleProps | null;
}

function useProjectFolderRows(input: {
  project: SidebarProjectSnapshot;
  liftedThreadKeys: string;
  openThreadKey: string | null;
  renamingThreadKey: string | null;
  expanded: boolean;
  showAll: boolean;
}) {
  const threadSortOrder = useClientSettings<SidebarThreadSortOrder>(
    (settings) => settings.sidebarThreadSortOrder,
  );
  const previewCount = useClientSettings<SidebarThreadPreviewCount>(
    (settings) => settings.sidebarThreadPreviewCount,
  );
  const memberKeys = input.project.memberProjectRefs.map(scopedProjectKey).join("\n");
  const threads = useAtomValue(sidebarFolderThreadsAtom(memberKeys));
  const total = useSidebarProjectTotal(memberKeys);
  const rows = resolveProjectFolderRows({
    threads: sortThreads(threads, threadSortOrder),
    liftedKeys: new Set(input.liftedThreadKeys.split("\n")),
    openThreadKey: input.openThreadKey,
    renamingThreadKey: input.renamingThreadKey,
    expanded: input.expanded,
    showAll: input.showAll,
    previewCount,
  });
  const hiddenVisits = useUiStateStore(
    useShallow((state) =>
      rows.hiddenThreads.map(
        (thread) => state.threadLastVisitedAtById[threadRowKey(thread)] ?? null,
      ),
    ),
  );
  const hiddenStatus = resolveProjectStatusIndicator(
    rows.hiddenThreads.map((thread, index) => {
      const lastVisitedAt = resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        hiddenVisits[index] ?? undefined,
      );
      return resolveThreadStatusPill({
        thread: { ...thread, ...(lastVisitedAt != null ? { lastVisitedAt } : {}) },
      });
    }),
  );
  return { ...rows, hiddenStatus, total, activeCount: threads.length };
}

// every thread of a real project, including the archived & hidden ones its folder leaves out
function readMemberThreads(member: SidebarProjectGroupMember) {
  return appAtomRegistry.get(
    environmentThreadShells.threadShellsForProjectRefsAtom([
      scopeProjectRef(member.environmentId, member.id),
    ]),
  );
}

const SidebarProjectItem = memo(function SidebarProjectItem(props: SidebarProjectItemProps) {
  const {
    project,
    isThreadListExpanded,
    openThreadKey,
    renamingThreadKey,
    liftedThreadKeys,
    projectDraftIds,
    drafts,
    handleNewThread,
    threadJumpLabelByKey,
    toggleThreadListForProject,
    dragInProgressRef,
    suppressProjectClickAfterDragRef,
    suppressProjectClickForContextMenuRef,
    isManualProjectSorting,
    dragHandleProps,
  } = props;
  const gt = useGT();
  const isRemoteOnly = project.environmentPresence === "remote-only";
  const environmentMachine = project.allRemoteMembersAreWsl
    ? "linux"
    : project.allRemoteMembersAreDesktopLocal
      ? "laptop"
      : "cloud";
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    reportFailure: false,
  });
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const setProjectExpanded = useUiStateStore((state) => state.setProjectExpanded);
  const clearSelection = useThreadSelectionStore((state) => state.clearSelection);
  const copyPath = useCopyPath();
  const rowKey = `project:${project.projectKey}`;
  const projectPreferenceKeys = projectExpansionPreferenceKeys(project);
  const projectExpanded = useUiStateStore((state) =>
    resolveProjectExpanded(state.projectExpandedById, projectPreferenceKeys),
  );
  const [projectRenameTarget, setProjectRenameTarget] = useState<SidebarProjectGroupMember | null>(
    null,
  );
  const [projectRenameTitle, setProjectRenameTitle] = useState("");
  const canRenameProject = useEnvironmentScope(
    projectRenameTarget?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const [projectGroupingTarget, setProjectGroupingTarget] =
    useState<SidebarProjectGroupMember | null>(null);
  const [projectGroupingSelection, setProjectGroupingSelection] = useState<
    SidebarProjectGroupingMode | "inherit"
  >("inherit");
  const folder = useProjectFolderRows({
    project,
    liftedThreadKeys,
    openThreadKey,
    renamingThreadKey,
    expanded: projectExpanded,
    showAll: isThreadListExpanded,
  });
  const shownDraftIds = shownFolderDraftIds(projectDraftIds, projectExpanded, drafts.routeDraftId);
  // counts active threads drawn in Needs you, Working & Snoozed too, leaving out archived ones
  const threadTotalLabel = gt`${plural(
    { count: folder.activeCount },
    {
      one: part`${{ count: folder.activeCount }} thread`,
      other: part`${{ count: folder.activeCount }} threads`,
    },
  )}`;

  const handleProjectButtonClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (suppressProjectClickForContextMenuRef.current) {
      suppressProjectClickForContextMenuRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (dragInProgressRef.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (suppressProjectClickAfterDragRef.current) {
      suppressProjectClickAfterDragRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (useThreadSelectionStore.getState().hasSelection()) {
      clearSelection();
    }
    setProjectExpanded(projectPreferenceKeys, !projectExpanded);
  };

  const handleProjectButtonKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (dragInProgressRef.current) {
      return;
    }
    clearSelection();
    setProjectExpanded(projectPreferenceKeys, !projectExpanded);
  };

  const handleProjectButtonPointerDownCapture = (event: React.PointerEvent<HTMLButtonElement>) => {
    suppressProjectClickForContextMenuRef.current = false;
    if (
      isContextMenuPointerDown({
        button: event.button,
        ctrlKey: event.ctrlKey,
        isMac: isMacPlatform(navigator.platform),
      })
    ) {
      event.stopPropagation();
    }

    suppressProjectClickAfterDragRef.current = false;
  };

  const openProjectRenameDialog = (member: SidebarProjectGroupMember) => {
    if (!checkTaskPermission(member.environmentId)) return;
    setProjectRenameTarget(member);
    setProjectRenameTitle(member.title);
  };

  const openProjectGroupingDialog = (member: SidebarProjectGroupMember) => {
    const overrideKey = deriveProjectGroupingOverrideKey(member);
    setProjectGroupingTarget(member);
    setProjectGroupingSelection(
      projectGroupingSettings.sidebarProjectGroupingOverrides?.[overrideKey] ?? "inherit",
    );
  };

  const removeProject = async (member: SidebarProjectGroupMember) => {
    const memberProjectRef = scopeProjectRef(member.environmentId, member.id);
    // read before the removal takes them out of the store
    const memberThreads = readMemberThreads(member);
    const result = await deleteProject({
      environmentId: member.environmentId,
      input: {
        projectId: member.id,
        force: true,
      },
    });
    if (result._tag === "Failure") {
      return result;
    }
    await waitForProjectRemoval(memberProjectRef);
    const draftStore = useComposerDraftStore.getState();
    releaseProjectDraftUploads(
      memberProjectRef,
      memberThreads.map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
    );
    const projectDraftThread = draftStore.getDraftThreadByProjectRef(memberProjectRef);
    if (projectDraftThread) {
      draftStore.clearDraftThread(projectDraftThread.draftId);
    }
    draftStore.clearProjectDraftThreadId(memberProjectRef);
    return result;
  };

  const handleRemoveProject = async (member: SidebarProjectGroupMember) => {
    if (!checkTaskPermission(member.environmentId)) return;
    const api = readLocalApi();
    if (!api) {
      return;
    }

    const readThreadCount = () => {
      const threads = readMemberThreads(member);
      return (
        threads.length +
        readUnloadedThreadCount([{ environmentId: member.environmentId, id: member.id }], threads)
      );
    };
    const memberThreadCount = readThreadCount();
    if (memberThreadCount > 0) {
      const warningToastId = toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: "Project is not empty",
          description: "Delete all threads in this project before removing it.",
          actionVariant: "destructive",
          actionProps: {
            children: "Delete anyway",
            onClick: () => {
              void (async () => {
                toastManager.close(warningToastId);
                await new Promise<void>((resolve) => {
                  window.setTimeout(resolve, 180);
                });
                if (!checkTaskPermission(member.environmentId)) return;

                const threadCount = readThreadCount();
                const confirmed = await api.dialogs.confirm(
                  threadCount > 0
                    ? [
                        `Remove project "${member.title}" and delete its ${threadCount} thread${
                          threadCount === 1 ? "" : "s"
                        }?`,
                        `Path: ${member.workspaceRoot}`,
                        ...(member.environmentLabel
                          ? [`Environment: ${member.environmentLabel}`]
                          : []),
                        "This permanently clears conversation history for those threads and any archived threads.",
                        "This removes only this project entry.",
                        "This action cannot be undone.",
                      ].join("\n")
                    : [
                        `Remove project "${member.title}"?`,
                        `Path: ${member.workspaceRoot}`,
                        ...(member.environmentLabel
                          ? [`Environment: ${member.environmentLabel}`]
                          : []),
                        "This permanently clears any archived conversation history.",
                        "This removes only this project entry.",
                      ].join("\n"),
                  { variant: "destructive", confirmLabel: "Remove" },
                );
                if (!confirmed) {
                  return;
                }

                const result = await removeProject(member);
                if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                  const error = squashAtomCommandFailure(result);
                  toastManager.add(
                    stackedThreadToast({
                      type: "error",
                      title: `Failed to remove "${member.title}"`,
                      description:
                        error instanceof Error ? error.message : "Unknown error removing project.",
                    }),
                  );
                }
              })().catch((error) => {
                const message =
                  error instanceof Error ? error.message : "Unknown error removing project.";
                console.error("Failed to remove project", {
                  projectId: member.id,
                  environmentId: member.environmentId,
                  ...safeErrorLogAttributes(error),
                });
                toastManager.add(
                  stackedThreadToast({
                    type: "error",
                    title: `Failed to remove "${member.title}"`,
                    description: message,
                  }),
                );
              });
            },
          },
        }),
      );
      return;
    }

    const message = [
      `Remove project "${member.title}"?`,
      `Path: ${member.workspaceRoot}`,
      ...(member.environmentLabel ? [`Environment: ${member.environmentLabel}`] : []),
      "This permanently clears any archived conversation history.",
      "This removes only this project entry.",
    ].join("\n");
    const confirmed = await api.dialogs.confirm(message, {
      variant: "destructive",
      confirmLabel: "Remove",
    });
    if (!confirmed) {
      return;
    }

    const result = await removeProject(member);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      const message = error instanceof Error ? error.message : "Unknown error removing project.";
      console.error("Failed to remove project", {
        projectId: member.id,
        environmentId: member.environmentId,
        ...safeErrorLogAttributes(error),
      });
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: `Failed to remove "${member.title}"`,
          description: message,
        }),
      );
    }
  };

  const handleProjectButtonContextMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    // a menu opened from the keyboard leaves no click behind to swallow
    suppressProjectClickForContextMenuRef.current = event.button >= 0;
    void (async () => {
      const api = readLocalApi();
      if (!api) return;

      const actionHandlers = new Map<string, () => Promise<void> | void>();
      const makeLeaf = (
        action: "rename" | "grouping" | "copy-path" | "delete",
        member: SidebarProjectGroupMember,
        options?: {
          destructive?: boolean;
          disabled?: boolean;
        },
      ): ContextMenuItem<string> => {
        const id = `${action}:${member.physicalProjectKey}`;
        actionHandlers.set(id, () => {
          switch (action) {
            case "rename":
              openProjectRenameDialog(member);
              return;
            case "grouping":
              openProjectGroupingDialog(member);
              return;
            case "copy-path":
              copyPath(member.workspaceRoot);
              return;
            case "delete":
              return handleRemoveProject(member);
          }
        });

        return {
          id,
          label: formatProjectMemberActionLabel(member, project.groupedProjectCount),
          ...(options?.destructive ? { destructive: true } : {}),
          ...(options?.disabled ? { disabled: true } : {}),
        };
      };

      const buildTargetedItem = (
        action: "rename" | "grouping" | "copy-path" | "delete",
        label: string,
        options?: {
          destructive?: boolean;
          isDisabled?: (member: SidebarProjectGroupMember) => boolean;
        },
      ): ContextMenuItem<string> => {
        if (project.memberProjects.length === 1) {
          const singleMember = project.memberProjects[0]!;
          return {
            ...makeLeaf(action, singleMember, {
              ...(options?.destructive ? { destructive: true } : {}),
              ...(options?.isDisabled?.(singleMember) ? { disabled: true } : {}),
            }),
            label,
            ...(action === "delete" ? { icon: "trash" } : {}),
          };
        }

        return {
          id: `${action}:submenu`,
          label,
          ...(action === "delete" ? { icon: "trash" } : {}),
          children: project.memberProjects.map((member) =>
            makeLeaf(action, member, {
              ...(options?.destructive ? { destructive: true } : {}),
              ...(options?.isDisabled?.(member) ? { disabled: true } : {}),
            }),
          ),
        };
      };

      actionHandlers.set("project-settings", () => {
        if (isMobile) setOpenMobile(false);
        void router.navigate({
          to: "/projects/$projectKey",
          params: { projectKey: project.projectKey },
        });
      });

      const clicked = await api.contextMenu.show(
        [
          buildTargetedItem("rename", "Rename", {
            isDisabled: (member) =>
              !readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope),
          }),
          buildTargetedItem("grouping", "Group into..."),
          buildTargetedItem("copy-path", "Copy path"),
          { id: "project-settings", label: "Project settings", icon: "settings" },
          buildTargetedItem("delete", "Remove", {
            destructive: true,
            isDisabled: (member) =>
              !readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope),
          }),
        ],
        {
          x: event.clientX,
          y: event.clientY,
        },
      );

      if (!clicked) {
        return;
      }

      await actionHandlers.get(clicked)?.();
    })();
  };

  const createThreadForProjectMember = (member: SidebarProjectGroupMember) => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void (async () => {
      const result = await settlePromise(() =>
        handleNewThread(scopeProjectRef(member.environmentId, member.id)),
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
    })();
  };

  const handleCreateThreadClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();

    if (project.memberProjects.length === 1) {
      createThreadForProjectMember(project.memberProjects[0]!);
      return;
    }

    void (async () => {
      const api = readLocalApi();
      if (!api) {
        return;
      }
      const clickedResult = await settlePromise(() =>
        api.contextMenu.show(
          project.memberProjects.map((member) => ({
            id: member.physicalProjectKey,
            label: formatProjectMemberActionLabel(member, project.groupedProjectCount),
          })),
          {
            x: event.clientX,
            y: event.clientY,
          },
        ),
      );
      if (clickedResult._tag === "Failure") {
        const error = squashAtomCommandFailure(clickedResult);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not choose environment",
            description: error instanceof Error ? error.message : "An error occurred.",
          }),
        );
        return;
      }
      const clicked = clickedResult.value;
      if (!clicked) {
        return;
      }
      const targetMember = project.memberProjects.find(
        (member) => member.physicalProjectKey === clicked,
      );
      if (!targetMember) {
        return;
      }
      createThreadForProjectMember(targetMember);
    })();
  };

  const closeProjectRenameDialog = () => {
    setProjectRenameTarget(null);
    setProjectRenameTitle("");
  };

  const submitProjectRename = async () => {
    if (!projectRenameTarget) {
      return;
    }

    const trimmed = projectRenameTitle.trim();
    if (trimmed.length === 0) {
      toastManager.add({
        type: "warning",
        title: "Project title cannot be empty",
      });
      return;
    }

    if (trimmed === projectRenameTarget.title) {
      closeProjectRenameDialog();
      return;
    }

    const result = await updateProject({
      environmentId: projectRenameTarget.environmentId,
      input: {
        projectId: projectRenameTarget.id,
        title: trimmed,
      },
    });
    if (result._tag === "Success") {
      closeProjectRenameDialog();
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Failed to rename project",
          description: error instanceof Error ? error.message : "An error occurred.",
        }),
      );
    }
  };

  const closeProjectGroupingDialog = () => {
    setProjectGroupingTarget(null);
    setProjectGroupingSelection("inherit");
  };

  const saveProjectGroupingPreference = () => {
    if (!projectGroupingTarget) {
      return;
    }

    const overrideKey = deriveProjectGroupingOverrideKey(projectGroupingTarget);
    const nextOverrides = {
      ...projectGroupingSettings.sidebarProjectGroupingOverrides,
    };
    if (projectGroupingSelection === "inherit") {
      delete nextOverrides[overrideKey];
    } else {
      nextOverrides[overrideKey] = projectGroupingSelection;
    }
    updateClientSettings({
      sidebarProjectGroupingOverrides: nextOverrides,
    });
    closeProjectGroupingDialog();
  };

  return (
    <>
      <div data-shift-list className="group/project-header relative">
        {/* the icon turns into the fold chevron on hover; a closed project's status sits on the right */}
        <button
          type="button"
          ref={isManualProjectSorting ? dragHandleProps?.setActivatorNodeRef : undefined}
          data-sidebar="menu-button"
          data-slot="sidebar-menu-button"
          className={cn(
            "flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 overflow-hidden pl-3 text-left text-(length:--fincke-sidebar-row-text) font-semibold text-sidebar-foreground outline-hidden hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:h-11",
            // room for the machine icon, plus the new thread button where it shows
            isRemoteOnly
              ? "pr-7.5 max-sm:pr-13.5 pointer-coarse:pr-17 sm:pointer-fine:group-hover/project-header:pr-9 sm:pointer-fine:group-has-focus-visible/project-header:pr-9"
              : "pr-2.5 max-sm:pr-9 pointer-coarse:pr-12 sm:pointer-fine:group-hover/project-header:pr-9 sm:pointer-fine:group-has-focus-visible/project-header:pr-9",
            isManualProjectSorting && "cursor-grab active:cursor-grabbing",
          )}
          {...(isManualProjectSorting && dragHandleProps ? dragHandleProps.attributes : {})}
          {...(isManualProjectSorting && dragHandleProps ? dragHandleProps.listeners : {})}
          data-sidebar-row={rowKey}
          data-sidebar-parent={PROJECTS_SECTION_KEY}
          aria-expanded={projectExpanded}
          onPointerDownCapture={handleProjectButtonPointerDownCapture}
          onClick={handleProjectButtonClick}
          onKeyDown={handleProjectButtonKeyDown}
          onContextMenu={handleProjectButtonContextMenu}
        >
          <span className="relative flex size-3.5 shrink-0 items-center justify-center">
            <span className="flex group-hover/project-header:opacity-0">
              <ProjectFolderIcon project={project} />
            </span>
            <ChevronRightIcon
              aria-hidden
              className={cn(
                "absolute inset-0 m-auto size-3.5 text-icon-muted opacity-0 group-hover/project-header:opacity-100",
                projectExpanded && "rotate-90",
              )}
            />
          </span>
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <span className="truncate">{project.displayName}</span>
            {project.groupedProjectCount > 1 ? (
              <span className="shrink-0 text-3xs font-normal text-secondary-label">
                {project.groupedProjectCount} projects
              </span>
            ) : null}
            {folder.activeCount > 0 ? (
              <span className="shrink-0 font-mono text-3xs font-normal text-secondary-label tabular-nums">
                <span aria-hidden>{folder.activeCount}</span>
                <span className="sr-only">{threadTotalLabel}</span>
              </span>
            ) : null}
          </span>
          {!projectExpanded && folder.hiddenStatus ? (
            <SidebarStatusIcon
              kind={sidebarStatusKindForPill(folder.hiddenStatus.label)}
              label={folder.hiddenStatus.label}
              colorClass={folder.hiddenStatus.colorClass}
            />
          ) : null}
          {/* full height even when empty: the count reads this box to know the row is on screen */}
          <span className="-ml-2 flex h-full min-w-px shrink-0 items-center has-[>:nth-child(2)]:ml-0">
            <ProjectDiffStat project={project} />
          </span>
        </button>

        {isRemoteOnly && (
          <Tooltip>
            <TooltipTrigger
              render={
                <span
                  aria-label={
                    project.allRemoteMembersAreDesktopLocal
                      ? "Local sandbox project"
                      : "Remote project"
                  }
                  className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-icon-muted max-sm:right-8.5 pointer-coarse:right-12 sm:pointer-fine:group-hover/project-header:opacity-0 sm:pointer-fine:group-has-focus-visible/project-header:opacity-0"
                />
              }
            >
              <EnvironmentMachineIcon kind={environmentMachine} className="size-3" />
            </TooltipTrigger>
            <TooltipPopup side="top">
              {project.allRemoteMembersAreDesktopLocal
                ? `Local sandbox: ${project.remoteEnvironmentLabels.join(", ")}`
                : `Remote environment: ${project.remoteEnvironmentLabels.join(", ")}`}
            </TooltipPopup>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={`Create new thread in ${project.displayName}`}
                data-testid="new-thread-button"
                data-sidebar-action-for={rowKey}
                className={cn(
                  SIDEBAR_ICON_ACTION_BUTTON_CLASS,
                  "absolute inset-y-0 right-1.5 my-auto pointer-coarse:right-0 pointer-coarse:size-11",
                  "sm:pointer-fine:pointer-events-none sm:pointer-fine:opacity-0 sm:pointer-fine:group-hover/project-header:pointer-events-auto sm:pointer-fine:group-hover/project-header:opacity-100 sm:pointer-fine:group-has-focus-visible/project-header:pointer-events-auto sm:pointer-fine:group-has-focus-visible/project-header:opacity-100",
                )}
                onClick={handleCreateThreadClick}
              />
            }
          >
            <SquarePenIcon className="size-3.5" />
          </TooltipTrigger>
          <TooltipPopup side="top">New thread</TooltipPopup>
        </Tooltip>
      </div>

      <SidebarThreadList label={project.displayName}>
        {shownDraftIds.length > 0 ? (
          <SidebarDraftBlock
            draftIds={shownDraftIds}
            routeDraftComposer={drafts.routeDraftComposer}
            terminalLabels={drafts.terminalLabels}
            jumpLabelByDraftId={drafts.jumpLabelByDraftId}
            projectDisplayNameByKey={EMPTY_DRAFT_PROJECT_NAMES}
            navigationParent={rowKey}
            nested
            routeDraftId={drafts.routeDraftId}
            onNavigateToDraft={drafts.onNavigateToDraft}
            onDraftContextMenu={drafts.onDraftContextMenu}
          />
        ) : null}
        {folder.showEmptyState && shownDraftIds.length === 0 ? (
          <li data-thread-selection-safe className={FOLDER_NOTE_ROW_CLASS}>
            {folder.total > 0 ? gt`No active threads` : gt`No threads yet`}
          </li>
        ) : null}
        {folder.shownThreads.map((thread) => {
          const threadKey = threadRowKey(thread);
          return (
            <SidebarThread
              key={threadKey}
              thread={thread}
              isActive={threadKey === openThreadKey}
              jumpLabel={threadJumpLabelByKey.get(threadKey) ?? null}
              projectLabel={null}
              parentRowKey={rowKey}
            />
          );
        })}
        {folder.toggle === null ? null : (
          <li>
            <button
              type="button"
              data-thread-selection-safe
              data-sidebar-row={`more:${project.projectKey}`}
              data-sidebar-parent={rowKey}
              className={FOLDER_MORE_ROW_CLASS}
              onClick={() => toggleThreadListForProject(project.projectKey)}
            >
              <span>{folder.toggle === "more" ? "Show more" : "Show less"}</span>
              {folder.toggle === "more" && folder.hiddenStatus && (
                <SidebarStatusIcon
                  kind={sidebarStatusKindForPill(folder.hiddenStatus.label)}
                  label={folder.hiddenStatus.label}
                  colorClass={folder.hiddenStatus.colorClass}
                />
              )}
            </button>
          </li>
        )}
      </SidebarThreadList>

      <Dialog
        open={projectRenameTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            closeProjectRenameDialog();
          }
        }}
      >
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Rename project</DialogTitle>
            <DialogDescription>
              {projectRenameTarget
                ? `Update the title for ${projectRenameTarget.workspaceRoot}.`
                : "Update the project title."}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-1.5">
              <span className="text-xs font-medium text-foreground">Project title</span>
              <Input
                aria-label="Project title"
                disabled={!canRenameProject}
                value={projectRenameTitle}
                onChange={(event) => setProjectRenameTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void submitProjectRename();
                  }
                }}
              />
            </div>
            {projectRenameTarget?.environmentLabel ? (
              <p className="text-xs text-muted-foreground">
                Environment: {projectRenameTarget.environmentLabel}
              </p>
            ) : null}
            {!canRenameProject ? (
              <p className="text-xs text-muted-foreground">
                This connection cannot change projects.
              </p>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={closeProjectRenameDialog}>
              Cancel
            </Button>
            <Button disabled={!canRenameProject} onClick={() => void submitProjectRename()}>
              Save
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      <Dialog
        open={projectGroupingTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            closeProjectGroupingDialog();
          }
        }}
      >
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Project grouping</DialogTitle>
            <DialogDescription>
              {projectGroupingTarget
                ? `Choose how ${projectGroupingTarget.workspaceRoot} should be grouped in the sidebar.`
                : "Choose how this project should be grouped in the sidebar."}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-1.5">
              <span className="text-xs font-medium text-foreground">Grouping rule</span>
              <Select
                value={projectGroupingSelection}
                onValueChange={(value) => {
                  if (
                    value === "inherit" ||
                    value === "repository" ||
                    value === "repository_path" ||
                    value === "separate"
                  ) {
                    setProjectGroupingSelection(value);
                  }
                }}
              >
                <SelectTrigger className="w-full" aria-label="Project grouping rule">
                  <SelectValue>
                    {projectGroupingSelection === "inherit"
                      ? `Use global default (${PROJECT_GROUPING_MODE_LABELS[projectGroupingSettings.sidebarProjectGroupingMode]})`
                      : PROJECT_GROUPING_MODE_LABELS[projectGroupingSelection]}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem hideIndicator value="inherit">
                    Use global default
                  </SelectItem>
                  <SelectItem hideIndicator value="repository">
                    {PROJECT_GROUPING_MODE_LABELS.repository}
                  </SelectItem>
                  <SelectItem hideIndicator value="repository_path">
                    {PROJECT_GROUPING_MODE_LABELS.repository_path}
                  </SelectItem>
                  <SelectItem hideIndicator value="separate">
                    {PROJECT_GROUPING_MODE_LABELS.separate}
                  </SelectItem>
                </SelectPopup>
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">
              {projectGroupingSelection === "inherit"
                ? projectGroupingModeDescription(projectGroupingSettings.sidebarProjectGroupingMode)
                : projectGroupingModeDescription(projectGroupingSelection)}
            </p>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={closeProjectGroupingDialog}>
              Cancel
            </Button>
            <Button onClick={saveProjectGroupingPreference}>Save</Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
});

function LocalSecondaryStatus() {
  const { environments } = useEnvironments();
  // Poll desktop-local backends because the bridge has no change event.
  const secondaries = useDesktopLocalBootstraps();

  const localEnvByUrl = (() => {
    const map = new Map<string, { phase: string; error: string | null }>();
    for (const environment of environments) {
      if (
        isDesktopLocalConnectionTarget(environment.entry.target) &&
        environment.displayUrl !== null
      ) {
        map.set(environment.displayUrl, {
          phase: environment.connection.phase,
          error: environment.connection.error,
        });
      }
    }
    return map;
  })();

  const connecting: string[] = [];
  const failed: Array<{ label: string; error: string | null }> = [];
  for (const bootstrap of secondaries) {
    const env =
      bootstrap.httpBaseUrl !== null ? localEnvByUrl.get(bootstrap.httpBaseUrl) : undefined;
    if (env?.phase === "connected") {
      continue;
    }
    if (env?.phase === "error") {
      failed.push({ label: bootstrap.label, error: env.error });
      continue;
    }
    connecting.push(bootstrap.label);
  }

  if (connecting.length === 0 && failed.length === 0) {
    return null;
  }

  return (
    <SidebarGroup>
      {connecting.length > 0 ? (
        <Alert variant="sidebar">
          <Spinner />
          <AlertTitle>Connecting {connecting.join(", ")}</AlertTitle>
        </Alert>
      ) : null}
      {failed.length > 0 ? (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertTitle>Couldn't connect {failed.map((entry) => entry.label).join(", ")}</AlertTitle>
          <AlertDescription>
            {failed
              .map((entry) => entry.error)
              .filter(Boolean)
              .join("; ") || "The backend didn't respond."}
          </AlertDescription>
        </Alert>
      ) : null}
    </SidebarGroup>
  );
}

type SortableProjectHandleProps = Pick<
  ReturnType<typeof useSortable>,
  "attributes" | "listeners" | "setActivatorNodeRef"
>;

function ProjectSortMenu({
  projectSortOrder,
  threadSortOrder,
  threadPreviewCount,
  onProjectSortOrderChange,
  onThreadSortOrderChange,
  onThreadPreviewCountChange,
}: {
  projectSortOrder: SidebarProjectSortOrder;
  threadSortOrder: SidebarThreadSortOrder;
  threadPreviewCount: SidebarThreadPreviewCount;
  onProjectSortOrderChange: (sortOrder: SidebarProjectSortOrder) => void;
  onThreadSortOrderChange: (sortOrder: SidebarThreadSortOrder) => void;
  onThreadPreviewCountChange: (count: SidebarThreadPreviewCount) => void;
}) {
  const handleThreadPreviewCountChange = (nextValue: number | null) => {
    if (nextValue === null) {
      return;
    }

    const clampedValue = clampSidebarThreadPreviewCount(nextValue);
    if (clampedValue !== threadPreviewCount) {
      onThreadPreviewCountChange(clampedValue);
    }
  };

  return (
    <Menu>
      <MenuTrigger render={<SidebarHeaderIconButton label="Sort & display" />}>
        <ArrowDownUpIcon />
      </MenuTrigger>
      <MenuPopup align="end" side="bottom">
        <MenuGroup>
          <div className="px-2 py-1 sm:text-xs font-medium text-muted-foreground">
            Sort projects
          </div>
          <MenuRadioGroup
            value={projectSortOrder}
            onValueChange={(value) => {
              onProjectSortOrderChange(value as SidebarProjectSortOrder);
            }}
          >
            {(Object.entries(SIDEBAR_SORT_LABELS) as Array<[SidebarProjectSortOrder, string]>).map(
              ([value, label]) => (
                <MenuRadioItem key={value} value={value}>
                  {label}
                </MenuRadioItem>
              ),
            )}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuGroup>
          <div className="px-2 pt-2 pb-1 sm:text-xs font-medium text-muted-foreground">
            Sort threads
          </div>
          <MenuRadioGroup
            value={threadSortOrder}
            onValueChange={(value) => {
              onThreadSortOrderChange(value as SidebarThreadSortOrder);
            }}
          >
            {(
              Object.entries(SIDEBAR_THREAD_SORT_LABELS) as Array<[SidebarThreadSortOrder, string]>
            ).map(([value, label]) => (
              <MenuRadioItem key={value} value={value}>
                {label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuGroup>
          <div className="px-2 pt-2 pb-1 text-muted-foreground sm:text-xs font-medium">
            Visible threads
          </div>
          <div className="px-2 py-1">
            <NumberField
              aria-label="Visible thread count"
              className="w-28"
              max={MAX_SIDEBAR_THREAD_PREVIEW_COUNT}
              min={MIN_SIDEBAR_THREAD_PREVIEW_COUNT}
              onValueChange={handleThreadPreviewCountChange}
              size="sm"
              step={1}
              value={threadPreviewCount}
            >
              <NumberFieldGroup>
                <NumberFieldDecrement
                  aria-label="Decrease visible thread count"
                  className="[&_svg]:size-3.5"
                />
                <NumberFieldInput
                  aria-label="Visible thread count"
                  inputMode="numeric"
                  onKeyDownCapture={(event) => {
                    // the menu would read typed digits & arrows as its own; Escape still closes it
                    if (event.key !== "Escape") event.stopPropagation();
                  }}
                />
                <NumberFieldIncrement
                  aria-label="Increase visible thread count"
                  className="[&_svg]:size-3.5"
                />
              </NumberFieldGroup>
            </NumberField>
          </div>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

function SortableProjectItem({
  projectId,
  disabled = false,
  children,
}: {
  projectId: string;
  disabled?: boolean;
  children: (handleProps: SortableProjectHandleProps) => React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
    isOver,
  } = useSortable({ id: projectId, disabled });
  return (
    <li
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
      }}
      // positioned only while dragged, or the shift guard measures its lists from here
      className={cn(
        isDragging && "relative z-20 opacity-80",
        isOver && !isDragging && "ring-1 ring-inset ring-primary/40",
      )}
      data-sidebar="menu-item"
      data-slot="sidebar-menu-item"
    >
      {children({ attributes, listeners, setActivatorNodeRef })}
    </li>
  );
}

interface SidebarProjectsContentProps {
  showArm64IntelBuildWarning: boolean;
  arm64IntelBuildWarningDescription: string | null;
  desktopUpdateButtonAction: "download" | "install" | "none";
  desktopUpdateButtonDisabled: boolean;
  desktopUpdateActionPending: boolean;
  handleDesktopUpdateButtonClick: () => void;
  projectSortOrder: SidebarProjectSortOrder;
  threadSortOrder: SidebarThreadSortOrder;
  threadPreviewCount: SidebarThreadPreviewCount;
  openAddProject: () => void;
  isManualProjectSorting: boolean;
  projectDnDSensors: ReturnType<typeof useSensors>;
  projectCollisionDetection: CollisionDetection;
  handleProjectDragStart: (event: DragStartEvent) => void;
  handleProjectDragEnd: (event: DragEndEvent) => void;
  handleProjectDragCancel: (event: DragCancelEvent) => void;
  handleNewThread: ReturnType<typeof useNewThreadHandler>;
  attachSidebarLists: (node: HTMLDivElement) => () => void;
  sections: ProjectSidebarSections;
  parked: SidebarParkedThreads;
  needsYouThreads: readonly SidebarThreadSummary[];
  workingThreads: readonly SidebarThreadSummary[];
  foldedOpenThread: SidebarThreadSummary | null;
  foldedOpenDraftId: DraftId | null;
  draftIdsByProject: ReadonlyMap<string, readonly DraftId[]>;
  drafts: SidebarProjectDrafts;
  memberProjectByKey: ReadonlyMap<string, SidebarMemberProject>;
  projectDisplayNameByKey: ReadonlyMap<string, string>;
  liftedKeysByProject: ReadonlyMap<string, string>;
  sortedProjects: readonly SidebarProjectSnapshot[];
  sortedProjectKeys: string[];
  expandedThreadListsByProject: ReadonlySet<string>;
  openThreadProjectKey: string | null;
  openThreadKey: string | null;
  renamingThreadKey: string | null;
  newThreadShortcutLabel: string | null;
  threadJumpLabelByKey: ReadonlyMap<string, string>;
  toggleThreadListForProject: (projectKey: string) => void;
  dragInProgressRef: React.RefObject<boolean>;
  suppressProjectClickAfterDragRef: React.RefObject<boolean>;
  suppressProjectClickForContextMenuRef: React.RefObject<boolean>;
  projectsLength: number;
}

// mirrors the activity view's new thread button: shift-click or a lone project starts in
// the current project, otherwise the palette asks where
function SidebarNewThreadButton({
  projectCount,
  shortcutLabel,
}: {
  projectCount: number;
  shortcutLabel: string | null;
}) {
  const newThreadContext = useHandleNewThread();
  const { isMobile, setOpenMobile } = useSidebar();
  const startsDirectly = shouldCreateNewThreadInCurrentProject(false, projectCount, projectCount);

  return (
    <SidebarHeaderIconButton
      label="New thread"
      tooltip={
        startsDirectly ? (
          shortcutLabel ? (
            `New thread (${shortcutLabel})`
          ) : (
            "New thread"
          )
        ) : (
          <span className="flex flex-col gap-0.5">
            <span>New thread</span>
            <span className="text-muted-foreground">
              {shortcutLabel
                ? `New thread in current project: Shift+click (${shortcutLabel})`
                : "New thread in current project: Shift+click"}
            </span>
          </span>
        )
      }
      disabled={projectCount === 0}
      onClick={(event) => {
        if (isMobile) setOpenMobile(false);
        if (shouldCreateNewThreadInCurrentProject(event.shiftKey, projectCount, projectCount)) {
          void startNewThreadFromContext({
            activeDraftThread: newThreadContext.activeDraftThread,
            activeThread: newThreadContext.activeThread ?? undefined,
            defaultProjectRef: newThreadContext.defaultProjectRef,
            handleNewThread: newThreadContext.handleNewThread,
          });
          return;
        }
        openCommandPalette({ open: "new-thread-in" });
      }}
    >
      <SquarePenIcon />
    </SidebarHeaderIconButton>
  );
}

const SidebarProjectsContent = memo(function SidebarProjectsContent(
  props: SidebarProjectsContentProps,
) {
  const { isMobile, setOpenMobile } = useSidebar();
  const openSearch = () => {
    if (isMobile) setOpenMobile(false);
    openCommandPalette();
  };
  const {
    showArm64IntelBuildWarning,
    arm64IntelBuildWarningDescription,
    desktopUpdateButtonAction,
    desktopUpdateButtonDisabled,
    desktopUpdateActionPending,
    handleDesktopUpdateButtonClick,
    projectSortOrder,
    threadSortOrder,
    threadPreviewCount,
    openAddProject,
    isManualProjectSorting,
    projectDnDSensors,
    projectCollisionDetection,
    handleProjectDragStart,
    handleProjectDragEnd,
    handleProjectDragCancel,
    handleNewThread,
    attachSidebarLists,
    sections,
    parked,
    needsYouThreads,
    workingThreads,
    foldedOpenThread,
    foldedOpenDraftId,
    draftIdsByProject,
    drafts,
    memberProjectByKey,
    projectDisplayNameByKey,
    liftedKeysByProject,
    sortedProjects,
    sortedProjectKeys,
    expandedThreadListsByProject,
    openThreadProjectKey,
    openThreadKey,
    renamingThreadKey,
    newThreadShortcutLabel,
    threadJumpLabelByKey,
    toggleThreadListForProject,
    dragInProgressRef,
    suppressProjectClickAfterDragRef,
    suppressProjectClickForContextMenuRef,
    projectsLength,
  } = props;

  const handleProjectSortOrderChange = (sortOrder: SidebarProjectSortOrder) => {
    updateClientSettings({ sidebarProjectSortOrder: sortOrder });
  };
  const handleThreadSortOrderChange = (sortOrder: SidebarThreadSortOrder) => {
    updateClientSettings({ sidebarThreadSortOrder: sortOrder });
  };
  const handleThreadPreviewCountChange = (count: SidebarThreadPreviewCount) => {
    updateClientSettings({ sidebarThreadPreviewCount: count });
  };
  const renderProject = (
    project: SidebarProjectSnapshot,
    dragHandleProps: SortableProjectHandleProps | null,
  ) => (
    <SidebarProjectItem
      project={project}
      isThreadListExpanded={expandedThreadListsByProject.has(project.projectKey)}
      openThreadKey={openThreadProjectKey === project.projectKey ? openThreadKey : null}
      renamingThreadKey={renamingThreadKey}
      liftedThreadKeys={liftedKeysByProject.get(project.projectKey) ?? ""}
      projectDraftIds={draftIdsByProject.get(project.projectKey) ?? EMPTY_DRAFT_IDS}
      drafts={drafts}
      handleNewThread={handleNewThread}
      threadJumpLabelByKey={threadJumpLabelByKey}
      toggleThreadListForProject={toggleThreadListForProject}
      dragInProgressRef={dragInProgressRef}
      suppressProjectClickAfterDragRef={suppressProjectClickAfterDragRef}
      suppressProjectClickForContextMenuRef={suppressProjectClickForContextMenuRef}
      isManualProjectSorting={isManualProjectSorting}
      dragHandleProps={dragHandleProps}
    />
  );

  return (
    <SidebarContent
      fixedHeader={
        <SidebarGroup className="z-[1]">
          {/* mirrors the activity view's search row so the view toggle keeps its slot */}
          <div className="flex items-center gap-1">
            <SidebarMenu className="min-w-0 flex-1">
              <SidebarMenuItem>
                {/* A dialog trigger here would belong to the phone's sidebar sheet, and close it. */}
                <SidebarMenuButton
                  data-testid="command-palette-trigger"
                  aria-haspopup="dialog"
                  onClick={openSearch}
                >
                  <SearchIcon />
                  <span className="flex-1 truncate text-sidebar-muted-foreground">Search</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
            <div className="flex shrink-0 items-center">
              <ProjectSortMenu
                projectSortOrder={projectSortOrder}
                threadSortOrder={threadSortOrder}
                threadPreviewCount={threadPreviewCount}
                onProjectSortOrderChange={handleProjectSortOrderChange}
                onThreadSortOrderChange={handleThreadSortOrderChange}
                onThreadPreviewCountChange={handleThreadPreviewCountChange}
              />
              <SidebarViewToggle />
              <SidebarHeaderIconButton
                label="Add project"
                data-testid="sidebar-add-project-trigger"
                onClick={openAddProject}
              >
                <FolderPlusIcon />
              </SidebarHeaderIconButton>
              <SidebarNewThreadButton
                projectCount={sortedProjects.length}
                shortcutLabel={newThreadShortcutLabel}
              />
            </div>
          </div>
        </SidebarGroup>
      }
    >
      {showArm64IntelBuildWarning && arm64IntelBuildWarningDescription ? (
        <SidebarGroup>
          <Alert variant="warning">
            <TriangleAlertIcon />
            <AlertTitle>Intel build on Apple Silicon</AlertTitle>
            <AlertDescription>{arm64IntelBuildWarningDescription}</AlertDescription>
            {desktopUpdateButtonAction !== "none" ? (
              <AlertAction>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={desktopUpdateButtonDisabled || desktopUpdateActionPending}
                  onClick={handleDesktopUpdateButtonClick}
                >
                  {desktopUpdateButtonAction === "download"
                    ? "Download ARM build"
                    : "Install ARM build"}
                </Button>
              </AlertAction>
            ) : null}
          </Alert>
        </SidebarGroup>
      ) : null}
      <LocalSecondaryStatus />
      <div ref={attachSidebarLists} className="relative flex w-full min-w-0 flex-col">
        <SidebarThreadGroup
          rowKey={NEEDS_YOU_SECTION_KEY}
          label="Needs you"
          attention
          threads={needsYouThreads}
          expanded={sections.needsYouExpanded}
          onToggle={sections.toggleNeedsYou}
          openThreadKey={openThreadKey}
          threadJumpLabelByKey={threadJumpLabelByKey}
          memberProjectByKey={memberProjectByKey}
        />
        <SidebarThreadGroup
          rowKey={WORKING_SECTION_KEY}
          label="Working"
          threads={workingThreads}
          expanded={sections.workingExpanded}
          onToggle={sections.toggleWorking}
          openThreadKey={openThreadKey}
          threadJumpLabelByKey={threadJumpLabelByKey}
          memberProjectByKey={memberProjectByKey}
        />
        <SidebarGroupHeader
          rowKey={PROJECTS_SECTION_KEY}
          label="Projects"
          expanded={sections.projectsExpanded}
          onToggle={sections.toggleProjects}
        />
        {!sections.projectsExpanded ? (
          <SidebarThreadList label="Projects">
            {foldedOpenDraftId ? (
              <SidebarDraftBlock
                draftIds={[foldedOpenDraftId]}
                routeDraftComposer={drafts.routeDraftComposer}
                terminalLabels={drafts.terminalLabels}
                jumpLabelByDraftId={drafts.jumpLabelByDraftId}
                projectDisplayNameByKey={projectDisplayNameByKey}
                navigationParent={PROJECTS_SECTION_KEY}
                routeDraftId={drafts.routeDraftId}
                onNavigateToDraft={drafts.onNavigateToDraft}
                onDraftContextMenu={drafts.onDraftContextMenu}
              />
            ) : null}
            {foldedOpenThread ? (
              <SidebarThread
                thread={foldedOpenThread}
                isActive
                jumpLabel={threadJumpLabelByKey.get(threadRowKey(foldedOpenThread)) ?? null}
                projectLabel={
                  memberProjectByKey.get(projectKeyOf(foldedOpenThread))?.project.displayName ??
                  null
                }
                parentRowKey={PROJECTS_SECTION_KEY}
              />
            ) : null}
          </SidebarThreadList>
        ) : isManualProjectSorting ? (
          <DndContext
            sensors={projectDnDSensors}
            collisionDetection={projectCollisionDetection}
            modifiers={PROJECT_DND_MODIFIERS}
            onDragStart={handleProjectDragStart}
            onDragEnd={handleProjectDragEnd}
            onDragCancel={handleProjectDragCancel}
          >
            <ul className="flex w-full min-w-0 flex-col">
              <SortableContext items={sortedProjectKeys} strategy={verticalListSortingStrategy}>
                {sortedProjects.map((project) => (
                  <SortableProjectItem key={project.projectKey} projectId={project.projectKey}>
                    {(dragHandleProps) => renderProject(project, dragHandleProps)}
                  </SortableProjectItem>
                ))}
              </SortableContext>
            </ul>
          </DndContext>
        ) : (
          <ul className="flex w-full min-w-0 flex-col">
            {sortedProjects.map((project) => (
              <li key={project.projectKey} data-sidebar="menu-item" data-slot="sidebar-menu-item">
                {renderProject(project, null)}
              </li>
            ))}
          </ul>
        )}

        {sections.projectsExpanded && projectsLength === 0 && (
          <div className="px-2 pt-4 text-center text-secondary-label text-xs">No projects yet</div>
        )}
        <SidebarParkedGroups
          parked={parked}
          sections={sections}
          openThreadKey={openThreadKey}
          threadJumpLabelByKey={threadJumpLabelByKey}
          memberProjectByKey={memberProjectByKey}
        />
      </div>
    </SidebarContent>
  );
});

const PROJECT_POINTER_SENSOR_OPTIONS = { activationConstraint: { distance: 6 } };
const PROJECT_DND_MODIFIERS = [restrictToVerticalAxis, restrictToFirstScrollableAncestor];

const projectCollisionDetection: CollisionDetection = (args) => {
  const pointerCollisions = pointerWithin(args);
  if (pointerCollisions.length > 0) {
    return pointerCollisions;
  }

  return closestCorners(args);
};

function openAddProjectCommandPalette() {
  openCommandPalette({ open: "add-project" });
}

// Separate hooks cache real inputs; later sidebar hooks would invalidate every row's props.
function useLegacySidebarProjects() {
  const projects = useProjects();
  const projectOrder = useUiStateStore((store) => store.projectOrder);
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const desktopLocalEnvironmentIds = new Set(
    environments
      .filter((environment) => isDesktopLocalConnectionTarget(environment.entry.target))
      .map((environment) => environment.environmentId),
  );
  const wslEnvironmentIds = new Set(
    environments
      .filter((environment) => isWslConnectionTarget(environment.entry.target))
      .map((environment) => environment.environmentId),
  );
  const orderedProjects = orderItemsByPreferredIds({
    items: projects,
    preferredIds: projectOrder,
    getId: getProjectOrderKey,
    getPreferenceIds: (project) => [
      getProjectOrderKey(project),
      legacyProjectCwdPreferenceKey(project.workspaceRoot),
    ],
  });
  const physicalToLogicalKey = buildPhysicalToLogicalProjectKeyMap({
    projects: orderedProjects,
    settings: projectGroupingSettings,
    primaryEnvironmentId,
  });
  const projectPhysicalKeyByScopedRef = new Map(
    orderedProjects.map((project) => [
      scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
      derivePhysicalProjectKey(project),
    ]),
  );
  const sidebarProjects: SidebarProjectSnapshot[] = buildSidebarProjectSnapshots({
    projects: orderedProjects,
    settings: projectGroupingSettings,
    primaryEnvironmentId,
    resolveEnvironmentLabel: (environmentId) => environmentLabelById.get(environmentId) ?? null,
    isDesktopLocalEnvironment: (environmentId) => desktopLocalEnvironmentIds.has(environmentId),
    isWslEnvironment: (environmentId) => wslEnvironmentIds.has(environmentId),
  });
  const memberProjectByKey: ReadonlyMap<string, SidebarMemberProject> = new Map(
    sidebarProjects.flatMap((project) =>
      project.memberProjects.map(
        (member) =>
          [
            scopedProjectKey(scopeProjectRef(member.environmentId, member.id)),
            { project, member },
          ] as const,
      ),
    ),
  );
  return {
    projectsLength: projects.length,
    physicalToLogicalKey,
    projectPhysicalKeyByScopedRef,
    sidebarProjects,
    memberProjectByKey,
  };
}

// Re-sort on thread changes without rebuilding project snapshots used as row keys.
function useSortedLegacySidebarProjects(input: {
  sidebarProjects: readonly SidebarProjectSnapshot[];
  physicalToLogicalKey: ReadonlyMap<string, string>;
  projectPhysicalKeyByScopedRef: ReadonlyMap<string, string>;
  sidebarProjectSortOrder: SidebarProjectSortOrder;
}) {
  const {
    sidebarProjects,
    physicalToLogicalKey,
    projectPhysicalKeyByScopedRef,
    sidebarProjectSortOrder,
  } = input;
  const sidebarThreads = useVisibleThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const sidebarProjectByKey = new Map(
    sidebarProjects.map((project) => [project.projectKey, project] as const),
  );
  const sortableProjects = sidebarProjects.map((project) => ({
    ...project,
    id: project.projectKey,
  }));
  const sortableThreads = filterSidebarV2VisibleThreads(
    sidebarThreads,
    null,
    delegatedUnderParent,
  ).map((thread) => {
    const physicalKey =
      projectPhysicalKeyByScopedRef.get(
        scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
      ) ?? scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId));
    return {
      ...thread,
      projectId: (physicalToLogicalKey.get(physicalKey) ?? physicalKey) as ProjectId,
    };
  });
  const sortedProjects = sortProjectsForSidebar(
    sortableProjects,
    sortableThreads,
    sidebarProjectSortOrder,
  ).flatMap((project) => {
    const resolvedProject = sidebarProjectByKey.get(project.id);
    return resolvedProject ? [resolvedProject] : [];
  });
  return {
    sortedProjects,
    sortedProjectKeys: sortedProjects.map((project) => project.projectKey),
  };
}

const sectionStorageKey = (section: string) => `456code:projects-sidebar:${section}-expanded`;

function useProjectSidebarSections() {
  const [needsYouExpanded, setNeedsYouExpanded] = useLocalStorage(
    sectionStorageKey("needs-you"),
    true,
    Schema.Boolean,
  );
  const [workingExpanded, setWorkingExpanded] = useLocalStorage(
    sectionStorageKey("working"),
    true,
    Schema.Boolean,
  );
  const [projectsExpanded, setProjectsExpanded] = useLocalStorage(
    sectionStorageKey("projects"),
    true,
    Schema.Boolean,
  );
  const [snoozedExpanded, setSnoozedExpanded] = useLocalStorage(
    sectionStorageKey("snoozed"),
    false,
    Schema.Boolean,
  );
  const [archivedExpanded, setArchivedExpanded] = useLocalStorage(
    sectionStorageKey("archived"),
    false,
    Schema.Boolean,
  );
  // a hidden row must not stay selected, or a bulk delete would reach it unseen
  const clearSelection = useThreadSelectionStore((state) => state.clearSelection);
  const toggle = (setExpanded: (update: (expanded: boolean) => boolean) => void) => () => {
    clearSelection();
    setExpanded((expanded) => !expanded);
  };
  return {
    needsYouExpanded,
    workingExpanded,
    projectsExpanded,
    snoozedExpanded,
    archivedExpanded,
    expandNeedsYou: () => setNeedsYouExpanded(true),
    toggleNeedsYou: toggle(setNeedsYouExpanded),
    toggleWorking: toggle(setWorkingExpanded),
    toggleProjects: toggle(setProjectsExpanded),
    toggleSnoozed: toggle(setSnoozedExpanded),
    toggleArchived: toggle(setArchivedExpanded),
  };
}

type ProjectSidebarSections = ReturnType<typeof useProjectSidebarSections>;

function useProjectSidebarRows(input: {
  sortedProjects: readonly SidebarProjectSnapshot[];
  memberProjectByKey: ReadonlyMap<string, SidebarMemberProject>;
  sections: ProjectSidebarSections;
  openThreadKey: string | null;
  routeDraftId: string | null;
  draftIdsByProject: ReadonlyMap<string, readonly DraftId[]>;
  renamingThreadKey: string | null;
  sidebarThreadSortOrder: SidebarThreadSortOrder;
  sidebarThreadPreviewCount: number;
  expandedThreadListsByProject: ReadonlySet<string>;
}) {
  const { sortedProjects, memberProjectByKey, sections, openThreadKey, routeDraftId } = input;
  const listedThreads = useAtomValue(sidebarListedThreadsAtom);
  const projectExpandedById = useUiStateStore((store) => store.projectExpandedById);
  const { needsYouThreads, workingThreads, snoozedThreads, liftedKeys } = useSidebarAttention({
    threads: listedThreads,
    routeThreadKey: openThreadKey,
    renamingThreadKey: input.renamingThreadKey,
  });
  const parked = useSidebarParkedThreads({
    snoozedThreads,
    snoozedExpanded: sections.snoozedExpanded,
    archivedExpanded: sections.archivedExpanded,
    openThreadKey,
  });
  const threadsByProject = new Map<string, SidebarThreadSummary[]>();
  const liftedByProject = new Map<string, string[]>();
  let openThreadProjectKey: string | null = null;
  for (const thread of listedThreads) {
    const projectKey = memberProjectByKey.get(projectKeyOf(thread))?.project.projectKey;
    if (projectKey === undefined) continue;
    const threadKey = threadRowKey(thread);
    if (threadKey === openThreadKey) openThreadProjectKey = projectKey;
    const threads = threadsByProject.get(projectKey);
    if (threads) threads.push(thread);
    else threadsByProject.set(projectKey, [thread]);
    if (!liftedKeys.has(threadKey)) continue;
    const lifted = liftedByProject.get(projectKey);
    if (lifted) lifted.push(threadKey);
    else liftedByProject.set(projectKey, [threadKey]);
  }
  const navigableKeys: string[] = [];
  const drawnThreadKeys: string[] = [];
  const layout: string[] = [];
  const addThreadRows = (threads: readonly SidebarThreadSummary[]) => {
    for (const thread of threads) {
      const key = threadRowKey(thread);
      navigableKeys.push(key);
      drawnThreadKeys.push(key);
      layout.push(key);
    }
  };
  for (const group of [
    { threads: needsYouThreads, expanded: sections.needsYouExpanded },
    { threads: workingThreads, expanded: sections.workingExpanded },
  ]) {
    layout.push(`group:${group.threads.length > 0}`);
    addThreadRows(resolveGroupRows(group.threads, group.expanded, openThreadKey));
  }
  layout.push(`projects:${sections.projectsExpanded}`);
  let foldedOpenThread: SidebarThreadSummary | null = null;
  let foldedOpenDraftId: DraftId | null = null;
  for (const project of sortedProjects) {
    const expanded =
      sections.projectsExpanded &&
      resolveProjectExpanded(projectExpandedById, projectExpansionPreferenceKeys(project));
    const folderDrafts = shownFolderDraftIds(
      input.draftIdsByProject.get(project.projectKey),
      expanded,
      routeDraftId,
    );
    const rows = resolveProjectFolderRows({
      threads: sortThreads(
        threadsByProject.get(project.projectKey) ?? [],
        input.sidebarThreadSortOrder,
      ),
      liftedKeys,
      openThreadKey,
      renamingThreadKey: input.renamingThreadKey,
      expanded,
      showAll: input.expandedThreadListsByProject.has(project.projectKey),
      previewCount: input.sidebarThreadPreviewCount,
    });
    if (sections.projectsExpanded) {
      layout.push(
        `folder:${project.projectKey}:${rows.toggle}:${rows.showEmptyState && folderDrafts.length === 0}`,
      );
    } else {
      foldedOpenDraftId ??= folderDrafts[0] ?? null;
      foldedOpenThread ??= rows.shownThreads[0] ?? null;
    }
    for (const draftId of folderDrafts) {
      const key = draftRowKey(draftId);
      navigableKeys.push(key);
      layout.push(key);
    }
    addThreadRows(rows.shownThreads);
  }
  // the parked sections sit below every project, so their rows come last
  const snoozedKeys = parked.snoozedThreads.map(threadRowKey);
  const archivedKeys = parked.archivedThreads.map(threadRowKey);
  navigableKeys.push(...snoozedKeys, ...archivedKeys);
  drawnThreadKeys.push(...snoozedKeys, ...archivedKeys);
  const layoutKey = [
    ...layout,
    `snoozed:${parked.snoozedCount > 0}`,
    ...snoozedKeys,
    `archived:${parked.archivedCount > 0}:${parked.hiddenArchivedCount > 0}`,
    ...archivedKeys,
  ].join("\n");
  const threadJumpCommandByKey = new Map<
    string,
    NonNullable<ReturnType<typeof threadJumpCommandForIndex>>
  >();
  for (const [index, rowKey] of navigableKeys.entries()) {
    const jumpCommand = threadJumpCommandForIndex(index);
    if (!jumpCommand) break;
    threadJumpCommandByKey.set(rowKey, jumpCommand);
  }
  return {
    needsYouThreads,
    workingThreads,
    parked,
    foldedOpenThread,
    foldedOpenDraftId,
    openThreadProjectKey,
    liftedKeysByProject: new Map(
      [...liftedByProject].map(([projectKey, keys]) => [projectKey, keys.sort().join("\n")]),
    ),
    drawnThreadKeys,
    navigableKeys,
    layoutKey,
    threadJumpCommandByKey,
    prewarmedSidebarThreadRefs: getSidebarThreadIdsToPrewarm(drawnThreadKeys).flatMap(
      (threadKey) => {
        const ref = parseScopedThreadKey(threadKey);
        return ref ? [ref] : [];
      },
    ),
  };
}

// arrow keys inside the lists, & no click handed to a row that just slid under the pointer
function useSidebarLists(layoutKey: string, listNodeRef: React.RefObject<HTMLDivElement | null>) {
  const shiftGuardsRef = useRef<ReturnType<typeof createSidebarShiftGuards> | null>(null);
  const measuredLayoutKeyRef = useRef(layoutKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records which rows a background change moved, after the commit that moved them
  useLayoutEffect(() => {
    if (measuredLayoutKeyRef.current === layoutKey) return;
    measuredLayoutKeyRef.current = layoutKey;
    shiftGuardsRef.current?.update();
  }, [layoutKey]);
  return (node: HTMLDivElement) => {
    listNodeRef.current = node;
    const detachTree = attachSidebarTree(node);
    const guards = createSidebarShiftGuards(node);
    shiftGuardsRef.current = guards;
    return () => {
      detachTree?.();
      guards.dispose();
      if (shiftGuardsRef.current === guards) shiftGuardsRef.current = null;
      if (listNodeRef.current === node) listNodeRef.current = null;
    };
  };
}

function clearThreadSelectionOnOutsideMouseDown(event: globalThis.MouseEvent) {
  const selection = useThreadSelectionStore.getState();
  if (!selection.hasSelection()) return;
  const target = event.target instanceof Element ? event.target : null;
  if (shouldClearThreadSelectionOnMouseDown(target)) selection.clearSelection();
}

export default function LegacySidebar({ routeReveal }: { routeReveal: SidebarRouteReveal }) {
  const reorderProjects = useUiStateStore((store) => store.reorderProjects);
  const sidebarThreadSortOrder = useClientSettings((s) => s.sidebarThreadSortOrder);
  const sidebarProjectSortOrder = useClientSettings((s) => s.sidebarProjectSortOrder);
  const sidebarThreadPreviewCount = useClientSettings((s) => s.sidebarThreadPreviewCount);
  const handleNewThread = useNewThreadHandler();
  // Settings & Usage open over a thread, which stays the open one
  const { shownTarget: routeTarget, modalOpen } = useShownThreadRouteTarget();
  const routeDraftThread = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );
  const routeDraftRedirect = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getPromotedDraftRedirect(routeTarget.draftId) : null,
  );
  const routeThreadRef = resolveActiveThreadRouteRef(
    routeTarget,
    routeDraftThread,
    routeDraftRedirect,
  );
  const routeDraftId =
    routeTarget?.kind === "draft" && routeThreadRef === null ? routeTarget.draftId : null;
  const routeThreadKey = routeThreadRef ? scopedThreadKey(routeThreadRef) : null;
  // an open subagent or side chat has no row, so its nearest listed parent stands in
  const allThreads = useQuietThreadShells();
  const openThreadKey = routeThreadRef
    ? scopedThreadKey(resolveListedAncestorThreadRef(routeThreadRef, allThreads))
    : null;
  const routeTerminalOpen = useTerminalUiStateStore((state) =>
    routeThreadRef
      ? selectThreadTerminalUiState(state.terminalUiStateByThreadKey, routeThreadRef).terminalOpen
      : false,
  );
  const routePreviewOpen = useRightPanelStore(
    (state) => selectActiveRightPanel(state.byThreadKey, routeThreadRef) === "preview",
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [expandedThreadListsByProject, setExpandedThreadListsByProject] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const dragInProgressRef = useRef(false);
  const suppressProjectClickAfterDragRef = useRef(false);
  const suppressProjectClickForContextMenuRef = useRef(false);
  const sidebarListsRef = useRef<HTMLDivElement | null>(null);
  const desktopUpdateState = useDesktopUpdateState();
  const [desktopUpdateActionPending, setDesktopUpdateActionPending] = useState(false);
  const platform = navigator.platform;
  const {
    projectsLength,
    physicalToLogicalKey,
    projectPhysicalKeyByScopedRef,
    sidebarProjects,
    memberProjectByKey,
  } = useLegacySidebarProjects();
  const { sortedProjects, sortedProjectKeys } = useSortedLegacySidebarProjects({
    sidebarProjects,
    physicalToLogicalKey,
    projectPhysicalKeyByScopedRef,
    sidebarProjectSortOrder,
  });
  const sections = useProjectSidebarSections();
  useNeedsYouReveal(() => {
    sections.expandNeedsYou();
    requestAnimationFrame(() => {
      sidebarListsRef.current
        ?.querySelector<HTMLElement>(`[data-sidebar-row="${NEEDS_YOU_SECTION_KEY}"]`)
        ?.scrollIntoView({ block: "start" });
    });
  });
  const [rowState] = useState(createThreadRowState);
  const renamingThreadKey = useStore(rowState, (state) => state.renamingThreadKey);
  const projectDrafts = useProjectSidebarDrafts({
    routeDraftId,
    memberProjectByKey,
  });
  const {
    needsYouThreads,
    workingThreads,
    parked,
    foldedOpenThread,
    foldedOpenDraftId,
    openThreadProjectKey,
    liftedKeysByProject,
    drawnThreadKeys,
    navigableKeys,
    layoutKey,
    threadJumpCommandByKey,
    prewarmedSidebarThreadRefs,
  } = useProjectSidebarRows({
    sortedProjects,
    memberProjectByKey,
    sections,
    openThreadKey,
    routeDraftId,
    draftIdsByProject: projectDrafts.draftIdsByProject,
    renamingThreadKey,
    sidebarThreadSortOrder,
    sidebarThreadPreviewCount,
    expandedThreadListsByProject,
  });
  // manual sorting draws its own list elements, which the guards have to find again
  const attachSidebarLists = useSidebarLists(
    `${sidebarProjectSortOrder}\n${layoutKey}`,
    sidebarListsRef,
  );
  const threadActions = useProjectThreadActions({
    rowState,
    routeThreadKey,
    openThreadKey,
    pageOpen: modalOpen,
    drawnThreadKeys,
  });
  const restoreParkedThread = useRestoreParkedThread();
  const threadRowContext: ThreadRowContextValue = {
    actions: threadActions,
    openPullRequestsInRightPanel: routeThreadRef !== null && !modalOpen,
    onRestore: restoreParkedThread,
  };
  const revealActiveRow = useActiveRowReveal(routeReveal, openThreadKey);
  const newThreadShortcutLabelOptions = {
    platform,
    context: {
      terminalFocus: false,
      terminalOpen: false,
    },
  };
  const newThreadShortcutLabel =
    shortcutLabelForCommand(keybindings, "chat.newLocal", newThreadShortcutLabelOptions) ??
    shortcutLabelForCommand(keybindings, "chat.new", newThreadShortcutLabelOptions);

  const projectDnDSensors = useSensors(useSensor(PointerSensor, PROJECT_POINTER_SENSOR_OPTIONS));

  const handleProjectDragEnd = useStableCallback((event: DragEndEvent) => {
    if (sidebarProjectSortOrder !== "manual") {
      dragInProgressRef.current = false;
      return;
    }
    dragInProgressRef.current = false;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const activeIndex = sidebarProjects.findIndex((project) => project.projectKey === active.id);
    const overIndex = sidebarProjects.findIndex((project) => project.projectKey === over.id);
    if (activeIndex < 0 || overIndex < 0) return;
    reorderProjects(sidebarProjects, activeIndex, overIndex);
  });

  const handleProjectDragStart = useStableCallback((_event: DragStartEvent) => {
    if (sidebarProjectSortOrder !== "manual") {
      return;
    }
    dragInProgressRef.current = true;
    suppressProjectClickAfterDragRef.current = true;
  });

  const handleProjectDragCancel = (_event: DragCancelEvent) => {
    dragInProgressRef.current = false;
  };

  const isManualProjectSorting = sidebarProjectSortOrder === "manual";
  // Build before modifier-dependent context to give the compiler a separate cache used by every row.
  const threadJumpLabelByKey = buildThreadJumpLabelMap({
    keybindings,
    platform,
    terminalOpen: routeTerminalOpen,
    threadJumpCommandByKey,
  });
  const showThreadJumpHints = useThreadJumpHintsVisible(keybindings, routeThreadRef);
  const visibleThreadJumpLabelByKey = showThreadJumpHints
    ? threadJumpLabelByKey
    : EMPTY_THREAD_JUMP_LABELS;
  const draftJumpLabelById = (() => {
    if (visibleThreadJumpLabelByKey.size === 0 || projectDrafts.draftIds.length === 0) return null;
    const labels = new Map<DraftId, string>();
    for (const draftId of projectDrafts.draftIds) {
      const label = visibleThreadJumpLabelByKey.get(draftRowKey(draftId));
      if (label) labels.set(draftId, label);
    }
    return labels.size > 0 ? labels : null;
  })();
  const sidebarDrafts: SidebarProjectDrafts = {
    routeDraftId,
    routeDraftComposer: projectDrafts.routeDraftComposer,
    terminalLabels: projectDrafts.terminalLabels,
    jumpLabelByDraftId: draftJumpLabelById,
    onNavigateToDraft: projectDrafts.navigateToDraft,
    onDraftContextMenu: projectDrafts.handleDraftContextMenu,
  };
  const projectDisplayNameByKey = new Map(
    [...memberProjectByKey].map(([key, entry]) => [key, entry.project.displayName] as const),
  );
  const currentNavigableKey = routeDraftId
    ? draftRowKey(DraftId.make(routeDraftId))
    : openThreadKey;

  const onWindowKeyDown = useEffectEvent((event: globalThis.KeyboardEvent, capture: boolean) => {
    const shortcutContext = {
      terminalFocus: isTerminalFocused(),
      terminalOpen: routeTerminalOpen,
      previewFocus: isPreviewFocused(),
      previewOpen: routePreviewOpen,
      modelPickerOpen: isModelPickerOpen(),
    };

    if (event.defaultPrevented || event.repeat || isCommandPaletteOpen() || isModelPickerOpen()) {
      return;
    }
    if (isInsideKeybindingCapture(event.target)) return;

    const command = resolveShortcutCommand(event, keybindings, {
      platform,
      context: shortcutContext,
    });
    // traversal runs before a focused editor can consume the key; jumps wait for bubble
    const traversalDirection = capture ? threadTraversalDirectionFromCommand(command) : null;
    const jumpIndex = capture ? null : threadJumpIndexFromCommand(command ?? "");
    if (traversalDirection === null && jumpIndex === null) return;
    if (blockConfirmationShortcut(event)) return;
    const targetKey =
      traversalDirection !== null
        ? resolveAdjacentThreadId({
            threadIds: navigableKeys,
            currentThreadId: currentNavigableKey,
            direction: traversalDirection,
          })
        : navigableKeys[jumpIndex ?? 0];
    if (!targetKey) return;
    if (targetKey.startsWith("draft:")) {
      event.preventDefault();
      event.stopPropagation();
      projectDrafts.navigateToDraft(DraftId.make(targetKey.slice("draft:".length)));
      return;
    }
    const targetThreadRef = parseScopedThreadKey(targetKey);
    if (!targetThreadRef) return;
    event.preventDefault();
    event.stopPropagation();
    void threadActions.navigateToThread(targetThreadRef);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to window shortcuts for the mounted sidebar
  useEffect(() => {
    const onCaptureKeyDown = (event: globalThis.KeyboardEvent) => onWindowKeyDown(event, true);
    const onBubbleKeyDown = (event: globalThis.KeyboardEvent) => onWindowKeyDown(event, false);
    window.addEventListener("keydown", onCaptureKeyDown, true);
    window.addEventListener("keydown", onBubbleKeyDown);
    return () => {
      window.removeEventListener("keydown", onCaptureKeyDown, true);
      window.removeEventListener("keydown", onBubbleKeyDown);
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears sidebar selection on outside window clicks
  useEffect(() => {
    window.addEventListener("mousedown", clearThreadSelectionOnOutsideMouseDown);
    return () => window.removeEventListener("mousedown", clearThreadSelectionOnOutsideMouseDown);
  }, []);

  const desktopUpdateButtonDisabled = isDesktopUpdateButtonDisabled(desktopUpdateState);
  const desktopUpdateButtonAction = desktopUpdateState
    ? resolveDesktopUpdateButtonAction(desktopUpdateState)
    : "none";
  const showArm64IntelBuildWarning =
    isElectron && shouldShowArm64IntelBuildWarning(desktopUpdateState);
  const arm64IntelBuildWarningDescription =
    desktopUpdateState && showArm64IntelBuildWarning
      ? getArm64IntelBuildWarningDescription(desktopUpdateState)
      : null;
  const handleDesktopUpdateButtonClick = async () => {
    const bridge = window.desktopBridge;
    if (!bridge || !desktopUpdateState) return;
    if (
      desktopUpdateButtonDisabled ||
      desktopUpdateButtonAction === "none" ||
      desktopUpdateActionPending
    ) {
      return;
    }

    setDesktopUpdateActionPending(true);

    if (desktopUpdateButtonAction === "download") {
      void bridge
        .downloadUpdate()
        .then((result) => {
          if (result.completed) {
            showDesktopUpdateDownloadedToast(bridge, result.state, mSource);
          }
          const actionError = getDesktopUpdateActionError(result);
          if (!actionError) return;
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: "Could not download update",
              description: actionError,
            }),
          );
        })
        .catch((error) => {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: "Could not start update download",
              description: error instanceof Error ? error.message : "An unexpected error occurred.",
            }),
          );
        })
        .finally(() => setDesktopUpdateActionPending(false));
      return;
    }

    if (desktopUpdateButtonAction === "install") {
      let confirmed = false;
      try {
        confirmed = await ensureLocalApi().dialogs.confirm(
          getDesktopUpdateInstallConfirmationMessage(desktopUpdateState),
          { confirmLabel: "Install and restart" },
        );
      } catch (error) {
        setDesktopUpdateActionPending(false);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not confirm update",
            description: error instanceof Error ? error.message : "Update confirmation failed.",
          }),
        );
        return;
      }
      if (!confirmed) {
        setDesktopUpdateActionPending(false);
        return;
      }
      void bridge
        .installUpdate()
        .then((result) => {
          const actionError = getDesktopUpdateActionError(result);
          if (!actionError) return;
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: "Could not install update",
              description: actionError,
            }),
          );
        })
        .catch((error) => {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: "Could not install update",
              description: error instanceof Error ? error.message : "An unexpected error occurred.",
            }),
          );
        })
        .finally(() => setDesktopUpdateActionPending(false));
    }
  };

  const toggleThreadListForProject = useStableCallback((projectKey: string) => {
    if (expandedThreadListsByProject.has(projectKey)) {
      useThreadSelectionStore.getState().clearSelection();
    }
    setExpandedThreadListsByProject((current) => {
      const next = new Set(current);
      if (!next.delete(projectKey)) next.add(projectKey);
      return next;
    });
  });

  return (
    <RevealActiveRowContext value={revealActiveRow}>
      <ThreadRowContext value={threadRowContext}>
        {prewarmedSidebarThreadRefs.map((threadRef) => (
          <SidebarThreadDetailPrewarmer key={scopedThreadKey(threadRef)} threadRef={threadRef} />
        ))}
        <SidebarFolderDrop>
          <SidebarChromeHeader isElectron={isElectron} />
          <div className={WORKBENCH_SIDEBAR_PANEL_CLASS}>
            {/* the scroll area inherits its parent's corners, which would cut the first section's line */}
            <div className="flex min-h-0 flex-1 flex-col">
              <SidebarProjectsContent
                showArm64IntelBuildWarning={showArm64IntelBuildWarning}
                arm64IntelBuildWarningDescription={arm64IntelBuildWarningDescription}
                desktopUpdateButtonAction={desktopUpdateButtonAction}
                desktopUpdateButtonDisabled={desktopUpdateButtonDisabled}
                desktopUpdateActionPending={desktopUpdateActionPending}
                handleDesktopUpdateButtonClick={handleDesktopUpdateButtonClick}
                projectSortOrder={sidebarProjectSortOrder}
                threadSortOrder={sidebarThreadSortOrder}
                threadPreviewCount={sidebarThreadPreviewCount}
                openAddProject={openAddProjectCommandPalette}
                isManualProjectSorting={isManualProjectSorting}
                projectDnDSensors={projectDnDSensors}
                projectCollisionDetection={projectCollisionDetection}
                handleProjectDragStart={handleProjectDragStart}
                handleProjectDragEnd={handleProjectDragEnd}
                handleProjectDragCancel={handleProjectDragCancel}
                handleNewThread={handleNewThread}
                attachSidebarLists={attachSidebarLists}
                sections={sections}
                parked={parked}
                needsYouThreads={needsYouThreads}
                workingThreads={workingThreads}
                foldedOpenThread={foldedOpenThread}
                foldedOpenDraftId={foldedOpenDraftId}
                draftIdsByProject={projectDrafts.draftIdsByProject}
                drafts={sidebarDrafts}
                memberProjectByKey={memberProjectByKey}
                projectDisplayNameByKey={projectDisplayNameByKey}
                liftedKeysByProject={liftedKeysByProject}
                sortedProjects={sortedProjects}
                sortedProjectKeys={sortedProjectKeys}
                expandedThreadListsByProject={expandedThreadListsByProject}
                openThreadProjectKey={openThreadProjectKey}
                openThreadKey={openThreadKey}
                renamingThreadKey={renamingThreadKey}
                newThreadShortcutLabel={newThreadShortcutLabel}
                threadJumpLabelByKey={visibleThreadJumpLabelByKey}
                toggleThreadListForProject={toggleThreadListForProject}
                dragInProgressRef={dragInProgressRef}
                suppressProjectClickAfterDragRef={suppressProjectClickAfterDragRef}
                suppressProjectClickForContextMenuRef={suppressProjectClickForContextMenuRef}
                projectsLength={projectsLength}
              />
            </div>
            <ScheduledSidebar />
            <SidebarChromeFooter isElectron={isElectron} />
          </div>
        </SidebarFolderDrop>
      </ThreadRowContext>
    </RevealActiveRowContext>
  );
}

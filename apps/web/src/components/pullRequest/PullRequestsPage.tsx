// apps/web/src/components/pullRequest/PullRequestsPage.tsx
// keeps pull request navigation and reads alive across sidebar layouts
import {
  PULL_REQUEST_GROUP_ORDER,
  pullRequestBulkCloseKey,
  pullRequestListCountIsPartial,
} from "@456code/client-runtime/pull-request-list";
import { formatConjunctionList } from "@456code/client-runtime/list-format";
import * as Schema from "effect/Schema";
import { usePublishPullRequestNeedsYouCount } from "~/fincke/pull-request-count";
import { SidebarPageSlot } from "~/fincke/SidebarPageSlot";
import { SidebarSection, SidebarSectionCount } from "~/fincke/SidebarSection";
import { WORKBENCH_PANEL_CLASS } from "~/fincke/workbenchFrame";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { isEditableFocused } from "~/lib/editableFocus";
import { attachSidebarTree } from "~/lib/sidebarTree";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { heldPullRequestListEntriesAtom } from "@456code/client-runtime/state/pull-requests";
import {
  type EnvironmentPullRequestEntry,
  type MergedPullRequestList,
  sortPullRequestsByRecency,
  rememberPullRequestHosts,
  resetPullRequestHosts,
  type PullRequestHostRead,
} from "@456code/client-runtime/pull-request-list-merge";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  pullRequestAuthenticationSettingsProvider,
  sourceControlClients,
} from "@456code/client-runtime/source-control-clients";
import {
  applyPullRequestFilterChange,
  pullRequestMenuFilters,
} from "@456code/client-runtime/pull-request-query";
import { parsePullRequestReference } from "@456code/client-runtime/pull-request-link-input";
import { parsePullRequestAnchor } from "@456code/shared/pullRequestAnchor";
import { Spinner } from "~/components/ui/spinner";
import type { PullRequestSpeedActionResult } from "~/components/pullRequest/PullRequestSpeedActions";
import { usePullRequestCloseBatch } from "~/components/pullRequest/usePullRequestActions";
import { SidebarPointerSensor } from "~/components/Sidebar.pointer";
import { resolveSidebarSweepKeys } from "~/components/Sidebar.logic";
import { sortProjectsByGroupOrder } from "@456code/client-runtime/state/project-grouping";
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import type {
  PullRequestAction,
  PullRequestInvolvement,
  PullRequestListCursors,
  PullRequestListInput,
  PullRequestListResult,
  PullRequestListState,
  PullRequestSummary,
} from "@456code/contracts/pullRequest";
import { resolveEnvironmentMachineKind } from "@456code/contracts/server";
import { useAtomValue } from "@effect/atom-react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowDownUpIcon, LayersIcon, Plug2Icon } from "lucide-react";
import { part, plural, T, useGT, useLocale, useMessages } from "gt-react";

import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";

import {
  collectPullRequestListFacets,
  isSelectedPullRequest,
  narrowPullRequestsToFilters,
  mergePullRequestDiffStats,
  pullRequestDiffStatKey,
  pullRequestDisplaySections,
  pullRequestEntryKey,
  pullRequestEntryViewer,
  everyProjectFailed,
  pullRequestListAnsweredEmpty,
  rankPullRequestMatches,
  pullRequestStatsRefreshBatches,
  pullRequestStatsRequestBatches,
  retainVisiblePullRequestStatsBatches,
  type PullRequestDiffStats,
  type PullRequestStatsBatch,
  type PullRequestStatsPolicy,
  type PullRequestStatsScope,
  type PullRequestPartitionsSnapshot,
  type PullRequestListOverride,
  pullRequestOverrideAfterAction,
  reusePullRequestEntries,
  settlePullRequestOverrides,
  largestPullRequestReadCount,
  samePullRequestListCursors,
} from "./pullRequestList.logic";
import {
  pullRequestListSort,
  pullRequestListPreferences,
  type PullRequestListPreferencePatch,
  writePullRequestListPreferences,
} from "./pullRequestListPreferences";
import { SavedViewsMenu } from "../SavedViewsMenu";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { PULL_REQUEST_SAVED_VIEWS, pullRequestSavedViewPatch } from "./pullRequestSavedViews";
import { environmentMachineIcon } from "../EnvironmentMachineIcon";
import { PullRequestDetailPanel } from "./PullRequestDetailPanel";
import type { PullRequestListPosition } from "./pullRequestListPosition";
import {
  PullRequestFiltersMenu,
  PullRequestSearchInput,
  pullRequestHostLabel,
  pullRequestProjectKey,
  type PullRequestFilterOption,
} from "./PullRequestListFilters";
import { PullRequestCompactFilterMenu } from "./PullRequestCompactFilterMenu";
import {
  INVOLVEMENT_TABS,
  resolveFilterOptions,
  SORT_OPTIONS,
  STATE_TABS,
} from "./pullRequestListOptions";
import { PullRequestsColumn } from "./PullRequestsColumn";
import { PullRequestListGroups } from "./PullRequestListGroups";
import { pullRequestPanelReference } from "./usePullRequestDetail";
import { usePullRequestIntentPrefetch } from "./usePullRequestIntentPrefetch";
import {
  usePullRequestDisplayGroups,
  usePullRequestQueryFilters,
  usePullRequestScope,
  type PullRequestsSearch,
} from "./usePullRequestListView";
import { pullRequestGroups, pullRequestListEntryId } from "./pullRequestListGroups.logic";
import { PullRequestListEmptyState } from "./PullRequestListEmptyState";
import { PullRequestDetailGhost, PullRequestListGhost } from "./PullRequestGhosts";
import { type PullRequestRowTarget } from "./PullRequestRow";
import { PullRequestsUnavailableState } from "./PullRequestsUnavailableState";
import { PreviewPanelShell } from "../preview/PreviewPanelShell";
import { preventThumbButtonFocus, takeThumbButtonNavigation } from "../preview/thumbButtons";
import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { isElectron } from "~/env";
import {
  findMiddleTab,
  type MiddleTabPullRequestState,
  type MiddleTabTarget,
  useMiddleTabsStore,
} from "~/fincke/middle-tabs";
import { MiddleTabsHeader } from "~/fincke/MiddleTabs";
import { PanelBackButton } from "~/fincke/PanelBackButton";
import { describePageTab } from "~/fincke/use-middle-tabs";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { registerCommands } from "~/shortcuts/dispatcher";
import { isRightPanelShortcutBlockedByContextMenu } from "~/shortcuts/rightPanelShortcuts";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { PanelLayoutControls, RightPanelMaximizeControl } from "../chat/PanelLayoutControls";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset, useMobileSidebarSheetMounted } from "../ui/sidebar";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { useIsMobile } from "~/hooks/useMediaQuery";
import { SIBLING_COLUMN_MIN_WIDTH } from "~/hooks/usePreviewPanelInlineSize";
import { uncoverList, useRightPanelLayout } from "~/hooks/useRightPanelSheetLayout";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useActiveCopyReferenceReader } from "~/hooks/useActiveCopyReferenceTarget";
import { copyActiveReference } from "~/lib/copyThreadReference";
import { usePanelAnimationSettings, usePanelPresence } from "~/panelAnimations";
import {
  PULL_REQUESTS_PANEL_REF,
  isRightPanelOpen,
  pullRequestSurface,
  pullRequestSurfaceId,
  selectSelectedRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import {
  pullRequestEnvironment,
  withObservedMergeability,
  usePullRequestHostList,
  usePullRequestListStats,
  restoredPullRequestList,
  usePullRequestTurnRefreshes,
  useSharedPullRequestSummary,
  type EnvironmentQueryTarget,
} from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { readPagePanelRef } from "~/state/pagePanel";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { pullRequestLinkPanelTarget } from "~/lib/openPullRequestLink";
import { getSourceControlPresentationForKind } from "~/sourceControlPresentation";
import { APP_BASE_NAME } from "~/branding";

import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "../chat/composerFocusRedirect";

function getShortcutContext() {
  return {
    terminalFocus: isTerminalFocused(),
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    rightPanelOpen: isRightPanelOpen(readPagePanelRef("/pull-requests")),
    modelPickerOpen: false,
    isWeb: !isElectron,
    isDesktop: isElectron,
  };
}

/**
 * One whole page from the host and no more: every provider asks for one row beyond the page as
 * its "is there more" probe, and GitHub serves a hundred per request — so asking for ninety-nine
 * costs one round trip where a hundred costs two.
 */
const PAGE_SIZE = 99;
const MAX_PAGE_SIZE = 500;
const EMPTY_VIEWERS: PullRequestListResult["viewers"] = {};
const EMPTY_PARTITIONS: PullRequestPartitionsSnapshot = { authored: [], reviewing: [] };
const NO_LIST_TARGETS: ReadonlyArray<EnvironmentQueryTarget<PullRequestListInput>> = [];
type PullRequestTabTarget = Extract<MiddleTabTarget, { kind: "pull-request" }>;
const heldRowReaders = new WeakMap<
  EnvironmentPullRequestEntry,
  Map<string, ReturnType<typeof heldPullRequestListEntriesAtom<EnvironmentPullRequestEntry>>>
>();

function usePendingListEntries(
  input: PullRequestListInput,
  entries: ReadonlyArray<EnvironmentPullRequestEntry> | undefined,
) {
  const key = JSON.stringify(input);
  return useAtomValue(
    Atom.make((get) =>
      (entries ?? []).flatMap((entry) => {
        let readers = heldRowReaders.get(entry);
        if (readers === undefined) {
          readers = new Map();
          heldRowReaders.set(entry, readers);
        }
        let reader = readers.get(key);
        if (reader === undefined) {
          reader = heldPullRequestListEntriesAtom(entry.environmentId, input, [entry]);
          readers.set(key, reader);
        }
        const [row] = AsyncResult.getOrElse(get(reader), () => []);
        return row === undefined ? [] : [withObservedMergeability(get, entry.environmentId, row)];
      }),
    ).pipe(
      // A detail answer records an observation for its row; unchanged rows must not re-render the page.
      Atom.withEquality(
        (previous: ReadonlyArray<EnvironmentPullRequestEntry>, next) =>
          previous.length === next.length && previous.every((row, index) => row === next[index]),
      ),
    ),
  );
}

const foldedGroupsSchema = Schema.Array(
  Schema.Literals([...PULL_REQUEST_GROUP_ORDER, "merged", "closed"]),
);

export function PullRequestsPage() {
  const gt = useGT();
  const resolve = useMessages();
  const locale = useLocale();
  const isMobile = useIsMobile();
  const search = useSearch({ from: "/_chat/pull-requests" });
  const sort = pullRequestListSort(search);
  const [sidebarList, setSidebarList] = useState<HTMLDivElement | null>(null);
  const inSidebar = sidebarList !== null;
  const [folded, setFolded] = useLocalStorage("t3.pullRequests.folded", [], foldedGroupsSchema);
  const [detailsHidden, setDetailsHidden] = useLocalStorage(
    "t3.detailPanel.detailsHidden",
    false,
    Schema.Boolean,
  );
  const [detailsColumnAvailable, setDetailsColumnAvailable] = useState(false);
  const statsPolicy: PullRequestStatsPolicy =
    sort === "largest" || sort === "smallest" ? "eager" : "visible";
  const navigate = useNavigate({ from: "/pull-requests" });
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const [hostReads, setHostReads] = useState<ReadonlyMap<EnvironmentId, PullRequestHostRead>>(
    () => new Map(),
  );
  const {
    capableEnvironments,
    scopedEnvironmentId,
    environmentKey,
    capabilityKnown,
    pullRequestsSupported,
    projects,
    environmentLabels,
    scopedProjectId,
    scopedProject,
    scopedProjects,
    selectedProject,
    queryEnvironmentIds,
    environmentQueries,
    preferredEnvironmentQueries,
    assignmentKey,
    linkedSelection,
    expectedHosts,
    projectsKnown,
  } = usePullRequestScope(search, hostReads);
  const rightPanelRef = capableEnvironments.length === 0 ? null : PULL_REQUESTS_PANEL_REF;
  const readActiveCopyTarget = useActiveCopyReferenceReader({
    panelRef: rightPanelRef,
    thread: null,
  });
  const rightPanelState = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, rightPanelRef),
  );
  const selectedRightPanelSurface = useRightPanelStore((state) =>
    selectSelectedRightPanelSurface(state.byThreadKey, rightPanelRef),
  );
  // the list's host filter is the last resort, since changing it must not change what is open
  const linkedHost =
    search.selectedHost ??
    (selectedProject?.repositoryIdentity
      ? sourceControlClients.changeRequestHost(
          selectedProject.repositoryIdentity,
          selectedProject.repositoryIdentity.provider,
        )
      : undefined) ??
    search.host;
  const linked =
    linkedSelection === null
      ? null
      : { ...linkedSelection, ...(linkedHost === undefined ? {} : { host: linkedHost }) };
  const urlNamesPullRequest = search.repository !== undefined && search.number !== undefined;
  // the URL alone says which pull request is open, as its tab does; the store follows it
  const linkedSurface = (() => {
    if (linked !== null) {
      const id = pullRequestSurfaceId(linked);
      const known = rightPanelState.surfaces.find((surface) => surface.id === id);
      return known?.kind === "pull-request" ? known : pullRequestSurface(linked);
    }
    // its project can drop out of the lists for a moment while a server reconnects
    return selectedRightPanelSurface?.kind === "pull-request" &&
      selectedRightPanelSurface.number === search.number &&
      selectedRightPanelSurface.repository === search.repository &&
      (search.selectedProjectId === undefined ||
        selectedRightPanelSurface.projectId === search.selectedProjectId)
      ? selectedRightPanelSurface
      : null;
  })();
  const panelOpen = rightPanelState.isOpen && linkedSurface !== null;
  const activePullRequestSurface = panelOpen ? linkedSurface : null;
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  const rightPanelPresence = usePanelPresence(
    panelOpen,
    linkedSurface,
    panelAnimationsActive,
    rightPanelRef?.threadId ?? null,
    panelAnimationDurationMs,
  );
  const rightPanelPresent = rightPanelPresence.present;
  // the list has the page to itself until a pull request is open, or its link is still resolving.
  const queueOpen = urlNamesPullRequest || rightPanelPresent;
  const renderedPullRequestSurface = rightPanelPresence.value;
  const panelEnvironmentId =
    (renderedPullRequestSurface?.environmentId as EnvironmentId | undefined) ??
    selectedProject?.environmentId ??
    null;
  const panelSummary = useSharedPullRequestSummary(
    panelEnvironmentId,
    renderedPullRequestSurface === null
      ? null
      : {
          ...renderedPullRequestSurface,
          projectId: renderedPullRequestSurface.projectId as ProjectId,
        },
  );
  const updateSearch = (
    patch: {
      [Key in keyof PullRequestsSearch]?: PullRequestsSearch[Key] | undefined;
    },
    options?: { readonly replace?: boolean },
  ) =>
    void navigate({
      search: (previous: PullRequestsSearch): PullRequestsSearch => {
        const next = { ...previous, ...patch };
        return {
          involvement: next.involvement ?? previous.involvement,
          state: next.state ?? previous.state,
          ...(next.sort ? { sort: next.sort } : {}),
          ...(next.repository ? { repository: next.repository } : {}),
          ...(next.number ? { number: next.number } : {}),
          ...(next.projectId ? { projectId: next.projectId } : {}),
          ...(next.environmentId ? { environmentId: next.environmentId } : {}),
          ...(next.host ? { host: next.host } : {}),
          ...(next.selectedHost ? { selectedHost: next.selectedHost } : {}),
          ...(next.selectedProjectId ? { selectedProjectId: next.selectedProjectId } : {}),
          ...(next.selectedEnvironmentId
            ? { selectedEnvironmentId: next.selectedEnvironmentId }
            : {}),
          ...(next.q ? { q: next.q } : {}),
          ...(next.draft ? { draft: next.draft } : {}),
          ...(next.review ? { review: next.review } : {}),
          ...(next.checks ? { checks: next.checks } : {}),
          ...(next.author ? { author: next.author } : {}),
          ...(next.labels && next.labels.length > 0 ? { labels: next.labels } : {}),
        };
      },
      replace: options?.replace ?? true,
    });

  const clearedSelection = {
    repository: undefined,
    number: undefined,
    selectedProjectId: undefined,
    selectedEnvironmentId: undefined,
    selectedHost: undefined,
  };
  const updateListScope = (patch: PullRequestListPreferencePatch) => {
    const currentPreferences = pullRequestListPreferences({
      ...search,
      ...patch,
      involvement: patch.involvement ?? search.involvement,
      state: patch.state ?? search.state,
    });
    writePullRequestListPreferences(currentPreferences);
    updateSearch(patch);
  };

  const typedQuery = (search.q ?? "").trim();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const {
    sentQuery,
    submitQuery,
    querySettled,
    typedParsed,
    sentParsed,
    menuFilters,
    menuFiltered,
    filters,
    hasFilters,
    localFilters,
    hasLocalFilters,
  } = usePullRequestQueryFilters(search, typedQuery);
  const turnRefreshes = usePullRequestTurnRefreshes([
    ...new Set(environmentQueries.map(({ environmentId }) => environmentId)),
  ]);
  const turnRefreshToken = turnRefreshes
    .map(([environmentId, revision]) => `${environmentId}:${revision}`)
    .join("|");
  const scopeKey = `${environmentKey}:${assignmentKey}:${search.state}:${search.involvement}:${scopedProjectId ?? ""}:${search.host ?? ""}:${search.draft ?? ""}:${search.review ?? ""}:${search.checks ?? ""}:${search.author ?? ""}:${search.labels?.join("\u0000") ?? ""}`;
  const filterKey = `${scopeKey}:${sentQuery}`;
  const statsScope: PullRequestStatsScope = { key: filterKey, policy: statsPolicy };
  const [page, setPage] = useState<{
    key: string;
    size: number;
    cursors: Readonly<Record<string, PullRequestListCursors>> | null;
    /**
     * An environment can say it has more without saying where to carry on from — its provider has
     * no cursor to give — and a continuation naming only the others would strand its rows on the
     * host forever.
     */
    regrown: ReadonlyArray<string>;
    /** The turn refreshes a continuation was read under; a later turn makes its cursors stale. */
    turn: string;
    /** Reads that failed before this page, kept as they were asked so Retry can repeat them. */
    failed: ReadonlyArray<EnvironmentQueryTarget<PullRequestListInput>>;
  }>({
    key: filterKey,
    size: PAGE_SIZE,
    cursors: null,
    regrown: [],
    turn: turnRefreshToken,
    failed: [],
  });
  const pageSize = page.key === filterKey ? page.size : PAGE_SIZE;
  const sentCursors = page.key === filterKey ? page.cursors : null;
  const sentRegrown = page.key === filterKey ? page.regrown : [];
  const sentFailed = page.key === filterKey ? page.failed : [];

  if (page.key !== filterKey) {
    setPage({
      key: filterKey,
      size: PAGE_SIZE,
      cursors: null,
      regrown: [],
      turn: turnRefreshToken,
      failed: [],
    });
  }

  const listTargetsFor = (queries: typeof environmentQueries) =>
    queries.flatMap(({ environmentId, projectIds }) => {
      const cursors = sentCursors?.[environmentId];
      if (sentCursors !== null && cursors === undefined && !sentRegrown.includes(environmentId)) {
        return [];
      }
      return [
        {
          environmentId,
          input: {
            state: search.state,
            involvement: search.involvement,
            limit: pageSize,
            ...(scopedProjectId ? { projectId: scopedProjectId } : {}),
            ...(projectIds ? { projectIds } : {}),
            ...(search.host ? { host: search.host } : {}),
            ...(hasFilters ? { filters } : {}),
            ...(sentParsed.text ? { query: sentParsed.text } : {}),
            ...(cursors === undefined ? {} : { cursors }),
          } satisfies PullRequestListInput,
        },
      ];
    });
  const pagedTargets = listTargetsFor(environmentQueries);
  const pagedKeys = new Set(pagedTargets.map((target) => JSON.stringify(target)));
  const listTargets = [
    ...pagedTargets,
    ...sentFailed.filter((target) => !pagedKeys.has(JSON.stringify(target))),
  ];
  const listQuery = usePullRequestHostList(listTargets);

  /**
   * Kept as its own read rather than remembered from an earlier answer because an answer cannot
   * say which question it belongs to: mid-switch the text has already changed and the data has
   * not, and a search's answer would file itself under the workspace.
   */
  const baselineTargetsFor = (queries: typeof environmentQueries) =>
    queries.map(({ environmentId, projectIds }) => ({
      environmentId,
      input: {
        state: search.state,
        involvement: search.involvement,
        limit: PAGE_SIZE,
        ...(scopedProjectId ? { projectId: scopedProjectId } : {}),
        ...(projectIds ? { projectIds } : {}),
        ...(search.host ? { host: search.host } : {}),
        ...(menuFiltered ? { filters: menuFilters } : {}),
      } satisfies PullRequestListInput,
    }));
  const baselineTargets = baselineTargetsFor(environmentQueries);
  const baselineQuery = usePullRequestHostList(baselineTargets);
  const observedHosts = rememberPullRequestHosts(
    rememberPullRequestHosts(hostReads, baselineQuery.observations),
    listQuery.observations,
  );
  if (observedHosts !== hostReads) setHostReads(observedHosts);
  const baselineEmpty = pullRequestListAnsweredEmpty(baselineQuery);
  const facetTargets = (() => {
    if (!filtersOpen) return NO_LIST_TARGETS;
    return environmentQueries.map(({ environmentId, projectIds }) => ({
      environmentId,
      input: {
        state: "all",
        involvement: search.involvement,
        limit: PAGE_SIZE,
        ...(scopedProjectId ? { projectId: scopedProjectId } : {}),
        ...(projectIds ? { projectIds } : {}),
        ...(search.host ? { host: search.host } : {}),
      } satisfies PullRequestListInput,
    }));
  })();
  const facetQuery = usePullRequestHostList(facetTargets);
  const filterOptionScope = environmentQueries.map(({ environmentId, projectIds }) => ({
    environmentId,
    input: {
      ...(scopedProjectId ? { projectId: scopedProjectId } : {}),
      ...(projectIds ? { projectIds } : {}),
      ...(search.host ? { host: search.host } : {}),
    },
  }));
  const partitionsWanted = search.involvement === "all" && typedQuery.length === 0;
  const partitionTargets = (() => {
    // The main list goes first. Besides putting the visible rows on screen sooner, it proves
    // which repositories the host search indexes, so an empty partition does not trigger the
    // expensive per-repository fallback.
    if (
      !partitionsWanted ||
      baselineQuery.data === null ||
      baselineQuery.data.entries.length === 0
    ) {
      return { authored: NO_LIST_TARGETS, reviewing: NO_LIST_TARGETS };
    }
    const targetsFor = (involvement: PullRequestInvolvement) =>
      environmentQueries.map(({ environmentId, projectIds }) => ({
        environmentId,
        input: {
          state: search.state,
          involvement,
          limit: PAGE_SIZE,
          ...(scopedProjectId ? { projectId: scopedProjectId } : {}),
          ...(projectIds ? { projectIds } : {}),
          ...(search.host ? { host: search.host } : {}),
          ...(menuFiltered ? { filters: menuFilters } : {}),
        } satisfies PullRequestListInput,
      }));
    return { authored: targetsFor("authored"), reviewing: targetsFor("reviewing") };
  })();
  const authoredQuery = usePullRequestHostList(partitionTargets.authored);
  const reviewingQuery = usePullRequestHostList(partitionTargets.reviewing);
  const invalidate = useAtomCommand(pullRequestEnvironment.invalidate, { reportFailure: false });
  const [detailRefreshToken, setDetailRefreshToken] = useState(0);
  const [invalidating, setInvalidating] = useState(false);
  const refreshing = invalidating || listQuery.isPending;

  const [loaded, setLoaded] = useState<{
    environmentKey: string;
    scope: string;
    query: string;
    /** The answer this was built from, so a re-render with the same answer leaves it alone. */
    source: MergedPullRequestList | null;
    data: MergedPullRequestList;
    partitions?: PullRequestPartitionsSnapshot;
  } | null>(null);
  const [ordered, setOrdered] = useState<{
    key: string;
    source: MergedPullRequestList;
    entries: ReadonlyArray<EnvironmentPullRequestEntry>;
  } | null>(null);
  const [overrides, setOverrides] = useState<ReadonlyMap<string, PullRequestListOverride>>(
    () => new Map(),
  );
  const overrideToken = useRef(0);
  const overrideEntry = (
    entry: EnvironmentPullRequestEntry,
    action: PullRequestAction,
    reply?: PullRequestSummary,
  ): number | null => {
    const token = ++overrideToken.current;
    const override = pullRequestOverrideAfterAction(entry, action, new Date(), token, reply);
    if (override === null) return null;
    setOverrides((current) => new Map(current).set(pullRequestEntryKey(entry), override));
    return token;
  };
  const revertOverride = (key: string, token: number | null) => {
    if (token === null) return;
    setOverrides((current) => {
      if (current.get(key)?.token !== token) return current;
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  };
  const detailOverrideTokens = useRef(new Map<string, number | null>());
  const onSpeedAction = useStableCallback(
    ({ entry, action, reply }: PullRequestSpeedActionResult) => {
      // Some hosts accept a merge before it completes. Without a reply, let the next read say so.
      if (reply !== undefined || action !== "merge") overrideEntry(entry, action, reply);
    },
  );
  const onBatchClosed = useStableCallback(
    (entry: EnvironmentPullRequestEntry, reply: PullRequestSummary | undefined) => {
      onSpeedAction({ entry, action: "close", reply });
    },
  );
  const { close: closeBatch, closingKeys } = usePullRequestCloseBatch(onBatchClosed);
  const [snapshotEnvironmentKey, setSnapshotEnvironmentKey] = useState("");
  if (environmentKey.length > 0 && snapshotEnvironmentKey !== environmentKey) {
    setSnapshotEnvironmentKey(environmentKey);
    if (loaded?.environmentKey !== environmentKey) {
      const restored = restoredPullRequestList(baselineTargets);
      const restoredPartition = (involvement: PullRequestInvolvement) =>
        restoredPullRequestList(
          baselineTargets.map((target) => ({ ...target, input: { ...target.input, involvement } })),
        )?.entries;
      const authored = partitionsWanted ? restoredPartition("authored") : undefined;
      const reviewing = partitionsWanted ? restoredPartition("reviewing") : undefined;
      setLoaded(
        restored === null
          ? null
          : {
              environmentKey,
              scope: scopeKey,
              query: "",
              source: null,
              data: restored,
              ...(authored === undefined || reviewing === undefined
                ? {}
                : { partitions: { authored, reviewing } }),
            },
      );
    }
  }
  const settledList = listQuery.data !== null && !listQuery.isPending ? listQuery.data : null;
  const answeredPartitions =
    partitionsWanted && baselineEmpty
      ? EMPTY_PARTITIONS
      : partitionsWanted && authoredQuery.data !== null && reviewingQuery.data !== null
        ? { authored: authoredQuery.data.entries, reviewing: reviewingQuery.data.entries }
        : null;
  const heldPartitions =
    loaded !== null && loaded.environmentKey === environmentKey && loaded.scope === scopeKey
      ? loaded.partitions
      : undefined;
  const nextPartitions = answeredPartitions ?? heldPartitions;
  const loadedEntries =
    settledList === null
      ? null
      : ordered?.key === filterKey
        ? ordered.entries
        : settledList.entries;
  if (
    settledList !== null &&
    loadedEntries !== null &&
    (loaded === null ||
      loaded.source !== settledList ||
      loaded.environmentKey !== environmentKey ||
      loaded.scope !== scopeKey ||
      loaded.query !== sentQuery ||
      loaded.data.entries !== loadedEntries ||
      loaded.partitions?.authored !== nextPartitions?.authored ||
      loaded.partitions?.reviewing !== nextPartitions?.reviewing)
  ) {
    setLoaded({
      environmentKey,
      scope: scopeKey,
      query: sentQuery,
      source: settledList,
      data: { ...settledList, entries: loadedEntries },
      ...(nextPartitions === undefined ? {} : { partitions: nextPartitions }),
    });
  }
  const narrowed = (() => {
    if (loaded === null || loaded.environmentKey !== environmentKey || loaded.scope === scopeKey) {
      return null;
    }
    const entries = narrowPullRequestsToFilters(loaded.data.entries, {
      state: search.state,
      projectId: scopedProjectId,
      host: search.host,
    });
    return entries.length === 0 ? null : { ...loaded.data, entries };
  })();
  // A grown page is read by the list and nothing else: the baseline always asks for one page, so
  // a host with no cursor to continue from — where "more" means asking for a longer page — would
  // have its extra rows thrown away for the ninety-nine the baseline keeps answering with.
  const activeQuery =
    sentQuery.length === 0 && sentCursors === null && pageSize === PAGE_SIZE
      ? baselineQuery
      : listQuery;
  const answered =
    activeQuery.data ??
    (loaded?.scope === scopeKey && loaded.query === sentQuery ? loaded.data : null);
  const carried =
    (sentQuery.length === 0 ? baselineQuery.data : undefined) ??
    (loaded?.scope === scopeKey ? loaded.data : null) ??
    narrowed;
  const listData = answered ?? carried;
  const showingCarried = answered === null && carried !== null;
  const loadingMore = listQuery.isPending && listData !== null;
  const firstLoad = listQuery.awaitingFirstAnswer && listData === null;

  if (
    answered !== null &&
    !listQuery.isPending &&
    !(listQuery.error && listQuery.data === null) &&
    (ordered === null || ordered.key !== filterKey || ordered.source !== answered)
  ) {
    if (ordered === null || ordered.key !== filterKey) {
      setOrdered({
        key: filterKey,
        source: answered,
        entries: rankPullRequestMatches(answered.entries, sentParsed.text),
      });
    } else if (sentCursors !== null) {
      const held = new Set(ordered.entries.map(pullRequestEntryKey));
      const arrived = answered.entries.filter((entry) => !held.has(pullRequestEntryKey(entry)));
      const appended = rankPullRequestMatches(sortPullRequestsByRecency(arrived), sentParsed.text);
      setOrdered({ key: filterKey, source: answered, entries: [...ordered.entries, ...appended] });
    } else {
      setOrdered({
        key: filterKey,
        source: answered,
        entries: reusePullRequestEntries(
          ordered.entries,
          rankPullRequestMatches(answered.entries, sentParsed.text),
          pullRequestEntryKey,
        ),
      });
    }
    const answeredEntries = answered.entries;
    setOverrides((current) =>
      settlePullRequestOverrides(current, answeredEntries, pullRequestEntryKey, Date.now()),
    );
  }

  // From this question's own answer, never from the rows being held while it travels: a
  // continuation is a boundary in one listing, and carrying one across a search would ask the new
  // question to start where the old one stopped — skipping its newest matches entirely.
  const nextCursors = answered?.nextCursors ?? {};
  const regrown = (answered?.truncatedEnvironments ?? []).filter(
    (environmentId) => nextCursors[environmentId] === undefined,
  );
  const canContinue = !showingCarried && Object.keys(nextCursors).length > 0;
  const loadMore = () => {
    if (
      canContinue &&
      regrown.length === 0 &&
      samePullRequestListCursors(nextCursors, sentCursors)
    ) {
      listQuery.refresh(listTargets);
      return;
    }
    if (canContinue) {
      setPage({
        key: filterKey,
        size: regrown.length === 0 ? pageSize : Math.min(pageSize + PAGE_SIZE, MAX_PAGE_SIZE),
        cursors: nextCursors,
        regrown,
        turn: turnRefreshToken,
        // A failed read has no next cursor; keeping it listed keeps its Retry and its later rows.
        failed: listQuery.failed,
      });
      return;
    }
    setPage({
      key: filterKey,
      size: Math.min(pageSize + PAGE_SIZE, MAX_PAGE_SIZE),
      cursors: null,
      regrown: [],
      turn: turnRefreshToken,
      failed: [],
    });
  };

  const collapsedPage = () => {
    const loadedCount =
      ordered?.key === filterKey ? largestPullRequestReadCount(ordered.entries) : pageSize;
    return {
      key: filterKey,
      regrown: [],
      size: Math.min(
        Math.max(pageSize, Math.ceil(loadedCount / PAGE_SIZE) * PAGE_SIZE),
        MAX_PAGE_SIZE,
      ),
      cursors: null,
      turn: turnRefreshToken,
      failed: [],
    };
  };
  // Every list read refetches itself when a turn completes, but a continuation would refetch only
  // its later page and strand the rows before it, so the whole loaded list is asked for again.
  if (sentCursors !== null && page.turn !== turnRefreshToken) setPage(collapsedPage());

  const refreshList = (includeRelated = false, actedEnvironmentId?: EnvironmentId) => {
    const related = (
      includeRelated
        ? [
            ...baselineTargets,
            ...facetTargets,
            ...partitionTargets.authored,
            ...partitionTargets.reviewing,
          ]
        : []
    ).filter(
      ({ environmentId }) =>
        actedEnvironmentId === undefined || environmentId === actedEnvironmentId,
    );
    if (sentCursors === null) {
      listQuery.refresh([
        ...listTargets.filter(
          ({ environmentId }) =>
            actedEnvironmentId === undefined || environmentId === actedEnvironmentId,
        ),
        ...related,
      ]);
      return;
    }
    if (related.length > 0) listQuery.refresh(related);
    setPage(collapsedPage());
  };

  useLiveRefresh(
    () => {
      refreshList(true);
    },
    { enabled: pullRequestsSupported },
  );

  const viewers = baselineQuery.data?.viewers ?? listData?.viewers ?? EMPTY_VIEWERS;
  const listErrors = baselineQuery.data?.errors ?? listData?.errors ?? [];
  const facets = collectPullRequestListFacets(
    [
      ...(facetQuery.data?.entries ?? []),
      ...(baselineQuery.data?.entries ?? listData?.entries ?? []),
    ],
    search.state,
  );

  const heldEntries = ordered?.key === filterKey ? ordered.entries : (listData?.entries ?? []);
  const overlayInput = { state: search.state, filters };
  const shownEntries = usePendingListEntries(overlayInput, heldEntries);
  const shownBaseline = usePendingListEntries(
    overlayInput,
    typedParsed.filters.checks === undefined ? baselineQuery.data?.entries : undefined,
  );
  const shownAuthored = usePendingListEntries(
    overlayInput,
    partitionsWanted ? authoredQuery.data?.entries : undefined,
  );
  const shownReviewing = usePendingListEntries(
    overlayInput,
    partitionsWanted ? reviewingQuery.data?.entries : undefined,
  );
  const shownHeldAuthored = usePendingListEntries(overlayInput, heldPartitions?.authored);
  const shownHeldReviewing = usePendingListEntries(overlayInput, heldPartitions?.reviewing);
  const scrollRef = useRef<HTMLDivElement>(null);
  const listPositionRef = useRef<PullRequestListPosition | null>(null);
  const { entries, groups, entriesByStatsKey, heldPullRequestsBySurface } = pullRequestGroups({
    known: shownEntries,
    // The baseline was read without typed qualifiers, and rows cannot be checked for `checks:`.
    baseline:
      typedParsed.filters.checks === undefined && baselineQuery.data !== null
        ? shownBaseline
        : undefined,
    providers: baselineQuery.data?.providers ?? listData?.providers ?? [],
    viewers,
    involvement: search.involvement,
    localFilters,
    hasLocalFilters,
    text: typedParsed.text,
    answeredLocally: querySettled && !showingCarried,
    baselineEmpty,
    held:
      heldPartitions === undefined
        ? undefined
        : {
            authored: shownHeldAuthored,
            reviewing: shownHeldReviewing,
          },
    authored: partitionsWanted && authoredQuery.data !== null ? shownAuthored : undefined,
    reviewing: partitionsWanted && reviewingQuery.data !== null ? shownReviewing : undefined,
    partitionsWanted,
  });

  const visibleStatsKeys = useRef({ key: filterKey, values: new Set<string>() });
  const [statsByRow, setStatsByRow] = useState<PullRequestDiffStats>(() => new Map());
  // A panel without a host could be showing the same repository on another host.
  if (
    panelEnvironmentId !== null &&
    renderedPullRequestSurface?.host !== undefined &&
    panelSummary?.additions !== undefined &&
    panelSummary.deletions !== undefined
  ) {
    const stat = {
      ...panelSummary,
      host: renderedPullRequestSurface?.host,
      environmentId: panelEnvironmentId,
      additions: panelSummary.additions,
      deletions: panelSummary.deletions,
    };
    const previous = statsByRow.get(pullRequestDiffStatKey(stat));
    if (previous?.additions !== stat.additions || previous.deletions !== stat.deletions) {
      setStatsByRow(mergePullRequestDiffStats(statsByRow, [stat]));
    }
  }
  const [statsTargetState, setStatsTargetState] = useState<{
    readonly key: string;
    readonly batches: ReadonlyArray<PullRequestStatsBatch>;
  }>({ key: filterKey, batches: [] });
  const statsBatches = statsTargetState.key === filterKey ? statsTargetState.batches : [];
  const statsTargets = statsBatches.map(({ environmentId, input }) => ({
    environmentId,
    input,
  }));
  const statsQuery = usePullRequestListStats(statsTargets);
  const statsObserver = useRef<IntersectionObserver | null>(null);
  const statsRows = useRef(new Set<HTMLDivElement>());
  // Called from a row's ref cleanup, which keeps the render it attached in; this reads the latest.
  const releaseStatsRow = useStableCallback((key: string | undefined) => {
    const visible = visibleStatsKeys.current;
    if (
      statsPolicy !== "visible" ||
      key === undefined ||
      !visible.values.delete(key) ||
      statsQuery.isPending
    ) {
      return;
    }
    setStatsTargetState((current) => {
      if (current.key !== visible.key) return current;
      const batches = retainVisiblePullRequestStatsBatches(current.batches, visible.values);
      return batches.length === current.batches.length ? current : { key: current.key, batches };
    });
  });
  // Every row takes this as its ref, so a new identity would detach and reattach them all.
  const registerStatsRow = useStableCallback((node: HTMLDivElement | null) => {
    if (node === null || typeof IntersectionObserver === "undefined") return;
    statsRows.current.add(node);
    statsObserver.current?.observe(node);
    return () => {
      statsRows.current.delete(node);
      statsObserver.current?.unobserve(node);
      releaseStatsRow(node.dataset.pullRequestStatsKey);
    };
  });
  // Arriving stats must not re-run the effects that ask for them.
  const readStatsProgress = useEffectEvent(() => ({
    statsByRow,
    pending: statsQuery.isPending,
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- queues eager stats batches for the rows, reading known stats and visible keys held outside render
  useEffect(() => {
    if (statsPolicy !== "eager") return;
    const { statsByRow: known } = readStatsProgress();
    const candidateKeys = visibleStatsKeys.current.values;
    setStatsTargetState((current) => {
      const batches = current.key === filterKey ? current.batches : [];
      const added = pullRequestStatsRequestBatches({
        entriesByKey: entriesByStatsKey,
        candidateKeys,
        policy: statsPolicy,
        activeBatches: batches,
        statsByRow: known,
      });
      if (added.length === 0 && current.key === filterKey) return current;
      return { key: filterKey, batches: [...batches, ...added] };
    });
  }, [filterKey, entriesByStatsKey, statsPolicy]);
  // The observer outlives the rows it watches, so it reads the rows held at the time it fires.
  const readStatsRows = useEffectEvent(() => entriesByStatsKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- IntersectionObserver on rows requests stats for rows that scroll into view
  useEffect(() => {
    if (statsPolicy !== "visible" || typeof IntersectionObserver === "undefined") return;
    visibleStatsKeys.current = { key: filterKey, values: new Set() };
    const observer = new IntersectionObserver(
      (observed) => {
        const visible = visibleStatsKeys.current;
        if (visible.key !== filterKey) return;
        let changed = false;
        const entered = new Set<string>();
        const entriesByKey = readStatsRows();
        for (const item of observed) {
          const key = (item.target as HTMLElement).dataset.pullRequestStatsKey;
          if (key === undefined) continue;
          const wasVisible = visible.values.has(key);
          if (item.isIntersecting && entriesByKey.has(key)) {
            visible.values.add(key);
            if (!wasVisible) entered.add(key);
          } else {
            visible.values.delete(key);
          }
          if (wasVisible !== visible.values.has(key)) changed = true;
        }
        if (!changed) return;
        const progress = readStatsProgress();
        setStatsTargetState((current) => {
          const batches = current.key === filterKey ? current.batches : [];
          const retained = progress.pending
            ? batches
            : retainVisiblePullRequestStatsBatches(batches, visible.values);
          const added = pullRequestStatsRequestBatches({
            entriesByKey,
            candidateKeys: entered,
            policy: statsPolicy,
            activeBatches: batches,
            statsByRow: progress.statsByRow,
          });
          if (added.length === 0 && retained.length === batches.length) return current;
          return { key: filterKey, batches: [...retained, ...added] };
        });
      },
      { root: scrollRef.current, rootMargin: "480px" },
    );
    statsObserver.current = observer;
    for (const row of statsRows.current) observer.observe(row);
    return () => {
      observer.disconnect();
      if (statsObserver.current === observer) statsObserver.current = null;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the portal remounts the scroll root when the sidebar opens or closes
  }, [filterKey, statsPolicy, sidebarList, queueOpen]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prunes stats batches to the observer's visible rows once a stats request settles
  useEffect(() => {
    if (statsPolicy !== "visible" || statsQuery.isPending) return;
    const visible = visibleStatsKeys.current;
    setStatsTargetState((current) => {
      if (current.key !== filterKey || visible.key !== filterKey) return current;
      const batches = retainVisiblePullRequestStatsBatches(current.batches, visible.values);
      return batches.length === current.batches.length ? current : { key: current.key, batches };
    });
  }, [filterKey, statsPolicy, statsQuery.isPending]);
  const [mergedStats, setMergedStats] = useState<typeof statsQuery.stats>(null);
  if (statsQuery.stats !== null && statsQuery.stats !== mergedStats) {
    const stats = statsQuery.stats;
    setMergedStats(stats);
    setStatsByRow((previous) => mergePullRequestDiffStats(previous, stats));
  }
  // Stable so a refresh that resumes after awaiting the host compares against the scope on screen
  // by then, not the one it started from.
  const refreshListAndStats = useStableCallback(
    (
      requestedStatsScope: PullRequestStatsScope = statsScope,
      actedEnvironmentId?: EnvironmentId,
    ) => {
      refreshList(true, actedEnvironmentId);
      const visible = visibleStatsKeys.current;
      const batches = pullRequestStatsRefreshBatches({
        requestedScope: requestedStatsScope,
        currentScope: statsScope,
        entriesByKey: entriesByStatsKey,
        candidateKeys: visible.key === requestedStatsScope.key ? visible.values : new Set(),
        statsByRow,
      });
      if (batches !== null) {
        setStatsTargetState({ key: requestedStatsScope.key, batches });
        statsQuery.refresh(
          batches
            .filter(({ environmentId }) =>
              actedEnvironmentId === undefined ? true : environmentId === actedEnvironmentId,
            )
            .map(({ environmentId, input }) => ({ environmentId, input })),
        );
      }
    },
  );
  const refreshFromHost = async () => {
    const requestedStatsScope = statsScope;
    setInvalidating(true);
    // Atom commands settle into results rather than throwing.
    await Promise.all(
      queryEnvironmentIds.map((environmentId) => invalidate({ environmentId, input: {} })),
    );
    listQuery.refresh([
      ...listTargetsFor(preferredEnvironmentQueries),
      ...baselineTargetsFor(preferredEnvironmentQueries),
    ]);
    setHostReads(resetPullRequestHosts);
    setInvalidating(false);
    refreshListAndStats(requestedStatsScope);
    setDetailRefreshToken((token) => token + 1);
  };
  // only the saved blocked sort ranks authors and reviewers separately
  const sortGroups =
    sort === "blocked" && !typedParsed.text
      ? groups
      : [
          {
            key: "others" as const,
            label: "",
            entries: partitionsWanted
              ? sortPullRequestsByRecency(groups.flatMap((group) => group.entries))
              : entries,
          },
        ];
  const {
    hostEntries,
    displayGroups,
    shownCount,
    hostActionsOf,
    closeSweepRows,
    listedPullRequestsBySurface,
  } = usePullRequestDisplayGroups({
    answered,
    allHostsAnswered:
      !sentCursors && !activeQuery.isPending && !activeQuery.error && activeQuery.data !== null,
    host: search.host,
    hostScopeKey: `${environmentKey}:${scopedProject ? pullRequestProjectKey(scopedProject) : (scopedProjectId ?? "")}`,
    expectedHosts,
    groups: sortGroups,
    statsByRow,
    overrides,
    state: search.state,
    localFilters,
    hasLocalFilters,
    viewers,
    sort,
    text: typedParsed.text,
    involvement: search.involvement,
  });
  const sections = pullRequestDisplaySections(displayGroups, viewers, search.state);
  const feedPartial =
    showingCarried ||
    !querySettled ||
    activeQuery.error !== null ||
    pullRequestListCountIsPartial([listData]);
  const readsOwnRows = partitionsWanted && !baselineEmpty;
  const ownRowsAnswered =
    !readsOwnRows ||
    (authoredQuery.data !== null &&
      reviewingQuery.data !== null &&
      authoredQuery.error === null &&
      reviewingQuery.error === null &&
      !everyProjectFailed(authoredQuery.data) &&
      !everyProjectFailed(reviewingQuery.data));
  const ownRowsPartial = readsOwnRows
    ? !ownRowsAnswered || pullRequestListCountIsPartial([authoredQuery.data, reviewingQuery.data])
    : feedPartial;
  // Needs you holds only authored and requested rows, and those have reads of their own
  const missesRows = (key: (typeof sections)[number]["key"]) =>
    key === "needs-you" ? ownRowsPartial : feedPartial;
  const needsYou = sections.find((section) => section.key === "needs-you")?.entries.length ?? 0;
  const unfiltered =
    partitionsWanted &&
    search.state === "open" &&
    !menuFiltered &&
    !search.environmentId &&
    !search.projectId &&
    !search.host &&
    querySettled &&
    !showingCarried &&
    listData !== null &&
    !everyProjectFailed(listData);
  usePublishPullRequestNeedsYouCount(unfiltered && ownRowsAnswered ? needsYou : null);
  const showProvider = hostEntries.length > 1;
  const [closeSweepKeys, setCloseSweepKeys] = useState<ReadonlySet<string>>(() => new Set());
  const closeSensorRef = useRef<SidebarPointerSensor | null>(null);
  // A sweep spans many renders; each step reads the rows on screen at that moment.
  const readCloseSweep = useStableCallback(() => ({
    closeSweepRows,
    viewers,
    closingKeys,
    closeBatch,
    hostActionsOf,
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the pointer close-sweep sensor when the list changes or on unmount
  useEffect(
    () => () => closeSensorRef.current?.cancel(),
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The pointer sensor lives outside React; a new list under a sweep in progress must end it.
    [filterKey, search.q, sort, sidebarList, queueOpen],
  );
  const startCloseSweep = useStableCallback(
    (entry: EnvironmentPullRequestEntry, event: PointerEvent) => {
      closeSensorRef.current?.cancel();
      const originKey = pullRequestEntryKey(entry);
      const viewport = scrollRef.current;
      const ownerKey = pullRequestBulkCloseKey(
        entry,
        pullRequestEntryViewer(entry, readCloseSweep().viewers),
      );
      if (!viewport || ownerKey === null) return;
      // the deferred renderer can still show the previous answer. require both the row pressed
      // and its current data to agree, and never extend a sweep into newly mounted rows.
      const mounted = () =>
        Array.from(viewport.querySelectorAll<HTMLElement>("[data-pull-request-key]"));
      const rows = mounted();
      const orderedKeys = rows.map((row) => row.dataset.pullRequestKey!);
      const byKey = new Map(
        rows
          .filter((row) => row.dataset.bulkCloseKey === ownerKey)
          .map((row) => [row.dataset.pullRequestKey!, row]),
      );
      const canClose = (key: string) => {
        const current = readCloseSweep();
        const row = current.closeSweepRows.get(key)?.entry;
        const node = byKey.get(key);
        return (
          row !== undefined &&
          node?.isConnected === true &&
          node.dataset.bulkCloseKey === ownerKey &&
          pullRequestBulkCloseKey(row, pullRequestEntryViewer(row, current.viewers)) === ownerKey &&
          current.hostActionsOf(row).has("close") &&
          !current.closingKeys.has(key) &&
          !node.querySelector('[data-pull-request-action-pending="true"]')
        );
      };
      if (!canClose(originKey)) return;
      let sweptKeys: string[] = [];
      let targetKey: string | null = null;
      const sweepTo = (key: string) => {
        if (key === targetKey) return;
        targetKey = key;
        sweptKeys = resolveSidebarSweepKeys(orderedKeys, originKey, key, canClose);
        setCloseSweepKeys(new Set(sweptKeys));
      };
      const pointerOutsideList = (point: { x: number; y: number }) => {
        const bounds = scrollRef.current?.getBoundingClientRect();
        return bounds !== undefined && (point.x < bounds.left || point.x > bounds.right);
      };
      // Only while a sweep runs: Escape ends it, ahead of any other scope that would also take it.
      const releaseEscape = registerCommands(
        {},
        {
          capture: true,
          onKeyDown: (keyEvent) => {
            if (keyEvent.key !== "Escape") return false;
            keyEvent.preventDefault();
            sensor.cancel();
          },
        },
      );
      const sensor = new SidebarPointerSensor({
        active: originKey,
        event,
        options: {
          distance: 6,
          onAttach: () => {},
          onFinish: () => {
            releaseEscape();
            if (closeSensorRef.current === sensor) closeSensorRef.current = null;
            setCloseSweepKeys(new Set());
          },
          // Leaving the list backs out of the press: show no sweep, and a release there closes nothing.
          onMove: (point) => {
            if (!pointerOutsideList(point)) return false;
            targetKey = null;
            sweptKeys = [];
            setCloseSweepKeys(new Set());
            return true;
          },
          onDrop: pointerOutsideList,
        },
        onPending: () => {},
        onStart: () => sweepTo(originKey),
        onMove: ({ y }) => {
          if (viewport !== scrollRef.current) return;
          const bounds = viewport.getBoundingClientRect();
          const visibleY = Math.min(Math.max(y, bounds.top), bounds.bottom - 1);
          let key: string | null = null;
          for (const row of rows) {
            if (key !== null && row.getBoundingClientRect().top > visibleY) break;
            key = row.dataset.pullRequestKey ?? null;
          }
          if (key !== null) sweepTo(key);
        },
        onEnd: () => {
          const current = mounted();
          if (
            !canClose(originKey) ||
            rows.length !== current.length ||
            rows.some((node, index) => node !== current[index])
          )
            return;
          const batch = sweptKeys.filter(canClose).flatMap((key) => {
            const row = readCloseSweep().closeSweepRows.get(key);
            return row ? [row.entry] : [];
          });
          void readCloseSweep().closeBatch(batch);
        },
        onCancel: () => {},
        onAbort: () => {},
      });
      closeSensorRef.current = sensor;
    },
  );
  const hasPullRequestTab = useMiddleTabsStore((state) =>
    state.tabs.some((tab) => tab.target.kind === "pull-request"),
  );
  const rightPanelAvailable = panelOpen || hasPullRequestTab;
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  const [maximized, setMaximized] = useState(false);
  const [panelRow, setPanelRow] = useState<HTMLDivElement | null>(null);
  const fitsBeside = useRightPanelLayout(panelRow, SIBLING_COLUMN_MIN_WIDTH) === "beside";
  // Without a panel to draw, a covered list would leave the page blank.
  const coversList =
    !inSidebar &&
    panelOpen &&
    renderedPullRequestSurface !== null &&
    panelEnvironmentId !== null &&
    (maximized || !fitsBeside);
  if (!rightPanelState.isOpen && maximized) setMaximized(false);
  // A panel that already covers the list for lack of room drops the request, so that growing the
  // window brings the list back.
  const maximizeWhereItFits = () => {
    if (!inSidebar && fitsBeside) setMaximized(true);
  };
  const toggleRightPanelMaximized = () => {
    if (panelOpen) {
      if (!inSidebar && fitsBeside) setMaximized((value) => !value);
      return;
    }
    // A closed panel opens straight into maximized where the list has room beside it.
    if (!rightPanelAvailable) return;
    toggleRightPanel();
    maximizeWhereItFits();
  };
  const keepsSurface = linkedSurface !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the URL's pull request into the right panel store, which shortcuts & link copying read, before paint so a switched tab never shows an empty page
  useLayoutEffect(() => {
    if (rightPanelRef === null) return;
    const store = useRightPanelStore.getState();
    if (linked !== null) store.openPullRequest(rightPanelRef, linked);
    else if (!keepsSurface && isRightPanelOpen(rightPanelRef)) store.close(rightPanelRef);
  }, [linked, keepsSurface, rightPanelRef]);
  // without its project in the URL, a later answer could still find it on another host
  const pinsHost =
    linked !== null &&
    search.selectedHost === undefined &&
    linkedHost !== undefined &&
    (projectsKnown || search.selectedProjectId !== undefined);
  // updateSearch leaves selectedUrl out, so a reload does not reveal the link again.
  const settleLinkedUrl = useEffectEvent(() =>
    updateSearch(pinsHost ? { selectedHost: linkedHost } : {}),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- completes the address: the selection names its own host, & a revealed link is spent
  useEffect(() => {
    if (linked?.revealUrl !== undefined || pinsHost) settleLinkedUrl();
  }, [linked, pinsHost]);

  const selected =
    activePullRequestSurface === null
      ? null
      : {
          environmentId: activePullRequestSurface.environmentId,
          repository: activePullRequestSurface.repository,
          number: activePullRequestSurface.number,
          projectId: activePullRequestSurface.projectId as ProjectId,
          host: activePullRequestSurface.host,
        };

  const selectedEntry = sections
    .filter((section) => !section.label || !folded.includes(section.key))
    .flatMap((section) => section.entries)
    .find((entry) => isSelectedPullRequest(entry, selected));
  const selectionInList = selectedEntry !== undefined;
  const selectedKey = selectedEntry === undefined ? null : pullRequestEntryKey(selectedEntry);
  // kept once the selection clears, so the full list comes back at the row that was open.
  const [openKey, setOpenKey] = useState(selectedKey);
  if (selectedKey !== null && selectedKey !== openKey) setOpenKey(selectedKey);

  const toggleRightPanel = () => {
    if (rightPanelRef === null) return;
    if (panelOpen) {
      useRightPanelStore.getState().close(rightPanelRef);
      updateSearch(clearedSelection, { replace: false });
      return;
    }
    const latest = useMiddleTabsStore
      .getState()
      .tabs.filter((tab) => tab.target.kind === "pull-request")
      .toSorted((left, right) => right.used - left.used)[0]?.target;
    if (latest?.kind !== "pull-request") return;
    // open at once, or the closed panel would drop a request to maximize it
    useRightPanelStore.getState().show(rightPanelRef);
    updateSearch(
      {
        repository: latest.repository,
        number: latest.number,
        selectedProjectId: latest.projectId,
        selectedEnvironmentId: latest.environmentId,
        selectedHost: latest.host,
      },
      { replace: false },
    );
  };

  const backToList = () =>
    uncoverList(scrollRef.current, fitsBeside ? toggleRightPanelMaximized : toggleRightPanel);

  const unavailableProjects = new Map(
    listErrors.map(
      (error) =>
        [
          pullRequestProjectKey({ id: error.projectId, environmentId: error.environmentId }),
          error.message,
        ] as const,
    ),
  );

  const prefetchEntry = usePullRequestIntentPrefetch((entry) =>
    listedPullRequestsBySurface.has(pullRequestListEntryId(entry)),
  );
  const selectEntry = (entry: PullRequestRowTarget) => {
    if (rightPanelRef === null) return;
    useRightPanelStore.getState().openPullRequest(rightPanelRef, entry);
    updateSearch(
      {
        repository: entry.repository,
        number: entry.number,
        selectedProjectId: entry.projectId,
        selectedEnvironmentId: entry.environmentId,
        selectedHost: entry.host,
      },
      { replace: false },
    );
  };

  // A pasted pull request URL opens it, as a click on that link would, instead of searching its text.
  const openPullRequestReference = (query: string) => {
    const reference = parsePullRequestReference(query);
    if (reference === null || rightPanelRef === null) return false;
    const target = pullRequestLinkPanelTarget({
      url: reference,
      environmentId: scopedEnvironmentId ?? undefined,
      projectId: scopedProjectId,
      primaryEnvironmentId,
      lendHostProject: true,
    });
    if (target === null) return false;
    const selection = {
      environmentId: target.project.environmentId,
      projectId: target.project.id,
      repository: target.repository,
      number: target.number,
      ...(target.host === undefined ? {} : { host: target.host }),
    };
    useRightPanelStore.getState().openPullRequest(rightPanelRef, {
      ...selection,
      url: reference,
      ...(parsePullRequestAnchor(reference) === null ? {} : { revealUrl: reference }),
    });
    writePullRequestListPreferences(pullRequestListPreferences({ ...search, q: undefined }));
    updateSearch(
      {
        q: undefined,
        repository: selection.repository,
        number: selection.number,
        selectedProjectId: selection.projectId,
        selectedEnvironmentId: selection.environmentId,
        selectedHost: selection.host,
      },
      { replace: false },
    );
    return true;
  };

  const searchInput = (
    <PullRequestSearchInput
      value={search.q ?? ""}
      label={gt`Search pull requests`}
      placeholder={inSidebar ? gt`Search pull requests` : gt`Search pull requests, or label:bug`}
      busy={typedQuery.length > 0 && (!querySettled || showingCarried)}
      onChange={(query) => updateListScope({ q: query || undefined })}
      onSubmit={(query) => openPullRequestReference(query) || submitQuery(query)}
    />
  );
  const detailsToggleMode = inSidebar && panelOpen;
  const panelToggleControls = (
    <PanelLayoutControls
      showTerminalControl={false}
      showThreadPanelControl={false}
      terminalAvailable={false}
      terminalOpen={false}
      terminalShortcutLabel={null}
      threadPanelOpen={false}
      threadPanelPresentation="inline"
      threadPanelShortcutLabel={null}
      onToggleThreadPanel={() => undefined}
      rightPanelAvailable={detailsToggleMode ? detailsColumnAvailable : rightPanelAvailable}
      rightPanelOpen={detailsToggleMode ? !detailsHidden : panelOpen}
      rightPanelShortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggle")}
      rightPanelUnavailableLabel={gt`Select a pull request first`}
      onToggleTerminal={() => undefined}
      onToggleRightPanel={
        detailsToggleMode ? () => setDetailsHidden((hidden) => !hidden) : toggleRightPanel
      }
    />
  );
  const openPanelControls = (
    <div
      className={cn(
        "absolute top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] z-50 mr-px flex h-[var(--workspace-topbar-height)] items-center gap-1 [-webkit-app-region:no-drag]",
        // beside the panels rather than inside one, so it has no frame border to sit within
        rightPanelPresent && "md:mt-px md:mr-[2px]",
        mobileSidebarSheetMounted && "hidden",
      )}
      data-workspace-titlebar-controls
    >
      {panelOpen && fitsBeside ? (
        <RightPanelMaximizeControl
          maximized={maximized}
          onToggle={toggleRightPanelMaximized}
          shortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggleMaximized")}
        />
      ) : null}
      {panelToggleControls}
    </div>
  );
  const listError = listQuery.error
    ? `${environmentLabels.get(listQuery.error.environmentId) || gt`Environment`}: ${listQuery.error.message}`
    : null;
  const settingsEnvironmentId = pullRequestAuthenticationSettingsProvider(listQuery.error?.failure)
    ? listQuery.error?.environmentId
    : undefined;
  const carriedToNothing =
    shownCount === 0 &&
    typedQuery.length === 0 &&
    (!querySettled || (showingCarried && listQuery.isPending));
  const unreadProjects = [...new Set(listErrors.map((error) => error.projectTitle))];
  // A search that finds nothing names its own failures, and a failed list replaces the rows.
  const showsUnread =
    unreadProjects.length > 0 &&
    !firstLoad &&
    listError === null &&
    (shownCount > 0 || typedQuery.length === 0);
  const listBody = (
    <>
      {showsUnread ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs"
        >
          <SharedTooltipTrigger
            render={<span className="min-w-0 wrap-anywhere" />}
            label={listErrors.map((error) => error.message).join("\n")}
          >
            {gt`${plural(
              { count: unreadProjects.length },
              {
                one: part`${{ count: unreadProjects.length }} repository didn't load`,
                other: part`${{ count: unreadProjects.length }} repositories didn't load`,
              },
            )}: ${{ names: formatConjunctionList(unreadProjects, locale, resolve) }}`}
          </SharedTooltipTrigger>
          <Button
            size="xs"
            variant="outline"
            disabled={refreshing}
            onClick={() => void refreshFromHost()}
          >
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
      {!capabilityKnown ? (
        <PullRequestListGhost rows={7} caption={gt`Loading pull requests…`} />
      ) : !pullRequestsSupported ? (
        <PullRequestsUnavailableState
          title={gt`Pull requests unavailable`}
          error={gt`Update your ${{ app: APP_BASE_NAME }} servers to browse pull requests.`}
        />
      ) : firstLoad ? (
        <PullRequestListGhost rows={7} caption={gt`Loading pull requests…`} />
      ) : listError && shownCount === 0 ? (
        <PullRequestsUnavailableState
          error={listError}
          {...(settingsEnvironmentId === undefined ? {} : { settingsEnvironmentId })}
          refreshing={listQuery.isPending}
          onRetry={listQuery.retry}
        />
      ) : carriedToNothing ? (
        <PullRequestListGhost rows={7} />
      ) : shownCount === 0 ? (
        <PullRequestListEmptyState
          hasProjects={!projectsKnown || projects.length > 0}
          incomplete={showsUnread}
          refreshing={refreshing}
          onRefresh={() => void refreshFromHost()}
          query={typedQuery}
          filtered={
            menuFiltered ||
            search.state !== "open" ||
            search.involvement !== "all" ||
            scopedEnvironmentId !== undefined ||
            scopedProjectId !== undefined ||
            search.host !== undefined
          }
          searching={typedQuery.length > 0 && (!querySettled || showingCarried)}
          searchErrors={answered?.errors ?? []}
          canLoadMore={answered?.truncated === true && (canContinue || pageSize < MAX_PAGE_SIZE)}
          loadingMore={loadingMore}
          onClearQuery={() => updateListScope({ q: undefined })}
          onClearFilters={() =>
            updateListScope(
              pullRequestSavedViewPatch({
                involvement: "all",
                state: "open",
                sort,
              }),
            )
          }
          onLoadMore={loadMore}
        />
      ) : (
        <div ref={attachSidebarTree} className="flex min-w-0 flex-col">
          {sections.map((section) => {
            const rows = (
              <PullRequestListGroups
                key={section.key}
                groups={[{ key: "others", label: "", entries: section.entries }]}
                environmentLabels={capableEnvironments.length > 1 ? environmentLabels : null}
                query={typedParsed.text}
                selected={selected}
                showProvider={showProvider}
                statsRef={registerStatsRow}
                onSelect={selectEntry}
                onIntent={prefetchEntry}
                hostActionsOf={hostActionsOf}
                onActed={onSpeedAction}
                closingKeys={closingKeys}
                sweepingKeys={closeSweepKeys}
                onCloseSweepStart={startCloseSweep}
              />
            );
            if (!section.label) return rows;
            const count = section.entries.length;
            return (
              <SidebarSection
                key={section.key}
                rowKey={`pull-requests:${section.key}`}
                label={resolve(section.label)}
                expanded={!folded.includes(section.key)}
                onToggle={() =>
                  setFolded((current) =>
                    current.includes(section.key)
                      ? current.filter((key) => key !== section.key)
                      : [...current, section.key],
                  )
                }
                trailing={
                  <SidebarSectionCount>
                    {missesRows(section.key) ? gt`${{ count }}+` : count}
                  </SidebarSectionCount>
                }
              >
                {rows}
              </SidebarSection>
            );
          })}
        </div>
      )}

      {listError && shownCount > 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs">
          <span>{gt`${{ error: listError }} Showing the last pull requests loaded.`}</span>
          <div className="flex shrink-0 items-center gap-2">
            {settingsEnvironmentId ? (
              <Button
                size="xs"
                variant="outline"
                render={
                  <Link to="/settings/source-control" search={{ machine: settingsEnvironmentId }} />
                }
              >
                {gt`Open settings`}
              </Button>
            ) : null}
            <Button size="xs" variant="outline" onClick={listQuery.retry}>
              <T>Retry</T>
            </Button>
          </div>
        </div>
      ) : null}
      {listData?.truncated && shownCount > 0 ? (
        <div className="flex justify-center py-3 text-xs text-muted-foreground">
          {loadingMore ? (
            <span className="flex items-center gap-2">
              <Spinner aria-hidden size="sm" />
              {sentCursors === null ? gt`Updating pull requests` : gt`Loading more`}
            </span>
          ) : canContinue || pageSize < MAX_PAGE_SIZE ? (
            <Button
              size="sm"
              variant="outline"
              onClick={loadMore}
              disabled={listQuery.isPending || showingCarried}
            >
              <T>Load more pull requests</T>
            </Button>
          ) : (
            <span>
              <T>Narrow your search to find more pull requests.</T>
            </span>
          )}
        </div>
      ) : null}
    </>
  );
  const hostMenuOptions: ReadonlyArray<PullRequestFilterOption<string>> = [
    { value: "", label: gt({ context: "all hosts" })`All`, Icon: Plug2Icon },
    ...hostEntries.map((entry) => {
      const summary = "configured" in entry ? entry : undefined;
      return {
        value: entry.host,
        label: pullRequestHostLabel(hostEntries, entry),
        Icon: getSourceControlPresentationForKind(entry.kind).Icon,
        ...(summary === undefined || summary.configured
          ? {}
          : { unavailable: summary.detail ?? gt`This host could not be read.` }),
      };
    }),
  ];
  const serverMenuOptions: ReadonlyArray<PullRequestFilterOption<string>> = [
    { value: "", label: gt`All servers`, Icon: LayersIcon },
    ...capableEnvironments.map((environment) => ({
      value: environment.environmentId,
      label: environment.label,
      Icon: environmentMachineIcon(resolveEnvironmentMachineKind(environment.serverConfig)),
    })),
  ];
  const sortMenu = (
    <PullRequestCompactFilterMenu
      label={gt`Sort pull requests`}
      triggerIcon={<ArrowDownUpIcon aria-hidden className="size-4" />}
      triggerLabel={gt({ context: "verb, sort a list" })`Sort`}
      outlined
      iconOnly={inSidebar}
      value={sort}
      options={resolveFilterOptions(
        SORT_OPTIONS.filter((option) => option.value !== "blocked" || sort === "blocked"),
        resolve,
      )}
      onChange={(next) => updateListScope({ sort: next })}
    />
  );
  const filtersMenu = (
    <PullRequestFiltersMenuInSidebarOrder
      onOpenChange={setFiltersOpen}
      state={search.state}
      stateOptions={resolveFilterOptions(STATE_TABS, resolve)}
      onState={(state) => updateListScope({ state })}
      involvement={search.involvement}
      involvementOptions={resolveFilterOptions(INVOLVEMENT_TABS, resolve)}
      onInvolvement={(involvement) => updateListScope({ involvement })}
      filters={pullRequestMenuFilters(typedParsed.filters, menuFilters)}
      onFilters={(value) => {
        const { query, filters: next } = applyPullRequestFilterChange(
          typedQuery,
          menuFilters,
          value,
        );
        updateListScope({
          ...(query === typedQuery ? {} : { q: query || undefined }),
          draft: next.draft,
          review: next.review,
          checks: next.checks,
          author: next.author,
          labels: next.labels?.flatMap((group) => group),
        });
      }}
      authorOptions={facets.authors}
      labelOptions={facets.labels}
      optionScope={filterOptionScope}
      host={search.host}
      hostOptions={hostMenuOptions}
      onHost={(host) => updateListScope({ host })}
      server={scopedEnvironmentId ?? undefined}
      serverOptions={serverMenuOptions}
      onServer={(server) => updateListScope({ environmentId: server, projectId: undefined })}
      projects={scopedProjects}
      projectId={scopedProjectId}
      projectEnvironmentId={scopedProject?.environmentId}
      unavailable={unavailableProjects}
      onProject={(projectId, environmentId) =>
        updateListScope(environmentId === undefined ? { projectId } : { projectId, environmentId })
      }
    />
  );
  const columnProps = {
    refreshing,
    onRefresh: () => void refreshFromHost(),
    searchValue: search.q ?? "",
    involvement: search.involvement,
    state: search.state,
    host: search.host,
    hostMenuOptions,
    onInvolvement: (involvement: PullRequestInvolvement) => updateListScope({ involvement }),
    onState: (state: PullRequestListState) => updateListScope({ state }),
    onHost: (host: string | undefined) => updateListScope({ host }),
    searchInput,
    sortMenu,
    filtersMenu,
    savedViewsMenu: (
      <SavedViewsMenu
        kind={PULL_REQUEST_SAVED_VIEWS}
        preferences={search}
        onApply={(preferences) => updateListScope(pullRequestSavedViewPatch(preferences))}
      />
    ),
    rightPanelControl: !pullRequestsSupported ? null : (
      <span
        aria-hidden
        className={cn(
          "shrink-0",
          panelOpen ? "-ml-3 w-0" : "w-7 sm:w-5",
          panelAnimationsActive && "transition-[width,margin] ease-out",
        )}
        style={
          panelAnimationsActive
            ? { transitionDuration: `${panelAnimationDurationMs}ms` }
            : undefined
        }
      />
    ),
    titlebarControls:
      // While the panel is closed the strip lives inside the header: a no-drag
      // descendant beats the header's desktop drag-region, where a floating
      // sibling loses (app-region hit-testing ignores z-index).
      pullRequestsSupported ? (
        rightPanelPresent ? (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-full w-7 [-webkit-app-region:no-drag]"
          />
        ) : (
          openPanelControls
        )
      ) : null,
    tabsControls: isMobile || rightPanelPresent ? null : panelToggleControls,
    rightPanelOpen: panelOpen,
    maximizedAway: coversList,
    listBody,
    scrollRef,
    selectionInList,
    positionRef: listPositionRef,
    openKey,
  };

  const copyPullRequestFromShortcut = useEffectEvent((event: KeyboardEvent) => {
    const target = readActiveCopyTarget();
    if (target === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) void copyActiveReference(target, { notifySuccess: true });
  });
  const toggleRightPanelFromShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (inSidebar && panelOpen) {
      if (!detailsColumnAvailable) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) setDetailsHidden((hidden) => !hidden);
      return;
    }
    if (!rightPanelAvailable) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) toggleRightPanel();
  });
  const toggleRightPanelMaximizedFromShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!rightPanelAvailable) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) toggleRightPanelMaximized();
  });
  const closePanelFromEscape = useEffectEvent((event: KeyboardEvent) => {
    if (!panelOpen || isEditableFocused(event.target)) return;
    if (document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null) return;
    event.preventDefault();
    toggleRightPanel();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- document keydown listener for the right panel and copy-reference shortcuts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isCommandPaletteOpen()) return;
      if (
        event.key === "Escape" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        !event.isComposing &&
        !event.repeat
      ) {
        closePanelFromEscape(event);
        return;
      }
      const command = resolveShortcutCommand(event, keybindings, {
        context: getShortcutContext(),
      });
      if (isRightPanelShortcutBlockedByContextMenu(command)) return;
      if (
        command === "rightPanel.toggle" &&
        document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) === null
      )
        toggleRightPanelFromShortcut(event);
      if (command === "rightPanel.toggleMaximized") toggleRightPanelMaximizedFromShortcut(event);
      if (command === "thread.copyReference") copyPullRequestFromShortcut(event);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [keybindings]);

  const panelId = useId();
  const panelTitle = `#${renderedPullRequestSurface?.number}`;
  const panelListEntry =
    renderedPullRequestSurface === null
      ? null
      : (listedPullRequestsBySurface.get(pullRequestListEntryId(renderedPullRequestSurface)) ??
        null);
  const backButton =
    coversList || inSidebar ? (
      <PanelBackButton
        label={gt`Back to pull requests`}
        onBack={inSidebar ? toggleRightPanel : backToList}
      />
    ) : null;
  // room for the buttons floating over the panel's corner, which a desktop drag region would cover
  const controlsSpacer = (
    <span
      aria-hidden
      className={cn(
        "shrink-0 self-stretch [-webkit-app-region:no-drag]",
        fitsBeside ? "w-18" : "w-11",
      )}
    />
  );

  return (
    <SidebarInset split className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div ref={setPanelRow} className="relative flex min-h-0 flex-1">
        {!inSidebar && pullRequestsSupported && rightPanelPresent ? openPanelControls : null}
        {queueOpen ? (
          <SidebarPageSlot
            label={gt`Pull requests`}
            fallback={<PullRequestsColumn {...columnProps} />}
          >
            <PullRequestsColumn
              {...columnProps}
              sidebarRef={setSidebarList}
              maximizedAway={false}
            />
          </SidebarPageSlot>
        ) : (
          <PullRequestsColumn {...columnProps} />
        )}
        {inSidebar && urlNamesPullRequest && !rightPanelPresent ? (
          <div
            {...workspaceAreaProps("pull-requests", 1)}
            className={cn(WORKBENCH_PANEL_CLASS, "flex min-w-0 flex-1 flex-col bg-background")}
          >
            <MiddleTabsHeader className="pr-3">{panelToggleControls}</MiddleTabsHeader>
            {!capabilityKnown || (pullRequestsSupported && !projectsKnown) ? (
              <PullRequestDetailGhost number={search.number!} />
            ) : (
              <PullRequestsUnavailableState
                error={
                  pullRequestsSupported
                    ? gt`Add a project, and the pull requests from its repository appear here.`
                    : gt`Update your ${{ app: APP_BASE_NAME }} servers to browse pull requests.`
                }
              />
            )}
          </div>
        ) : null}

        {rightPanelPresent && renderedPullRequestSurface && panelEnvironmentId !== null ? (
          <PreviewPanelShell
            mode="inline"
            workspaceArea
            workspaceFocusKey={`panel:${panelEnvironmentId}:${renderedPullRequestSurface.id}`}
            workspaceLabel={gt`Workspace panel: ${{ title: panelTitle }}`}
            open={panelOpen}
            maximized={inSidebar || coversList}
            widthStorageKey="t3code:pull-request-panel-width"
            defaultWidth={typeof window === "undefined" ? 640 : Math.floor(window.innerWidth / 2)}
            onMouseDown={preventThumbButtonFocus}
            onMouseUp={(event) => takeThumbButtonNavigation(event, undefined)}
          >
            {isMobile ? (
              <WorkspacePageHeader electron={isElectron} className="relative bg-background">
                {backButton}
                <h1 className="min-w-0 flex-1 truncate text-sm">{panelTitle}</h1>
                {controlsSpacer}
              </WorkspacePageHeader>
            ) : (
              <MiddleTabsHeader
                panelId={panelId}
                // beside the list, the sidebar's buttons are over the list's header
                className={inSidebar ? "pr-3" : coversList ? undefined : "pl-0!"}
              >
                {backButton}
                {inSidebar ? (detailsColumnAvailable ? panelToggleControls : null) : controlsSpacer}
              </MiddleTabsHeader>
            )}
            <div
              {...(isMobile ? {} : { id: panelId, role: "tabpanel", "aria-label": panelTitle })}
              className="relative flex min-h-0 flex-1 flex-col"
              data-right-panel-surface-content
            >
              <PullRequestDetailPanel
                layout={inSidebar ? "page" : "panel"}
                detailsHidden={inSidebar ? detailsHidden : false}
                onDetailsColumnChange={setDetailsColumnAvailable}
                getShortcutContext={getShortcutContext}
                shortcutsEnabled={activePullRequestSurface?.id === renderedPullRequestSurface.id}
                key={renderedPullRequestSurface.id}
                revealUrl={renderedPullRequestSurface.revealUrl}
                onRevealSettled={(revealUrl) => {
                  if (rightPanelRef === null) return;
                  useRightPanelStore
                    .getState()
                    .settlePullRequestReveal(
                      rightPanelRef,
                      renderedPullRequestSurface.id,
                      revealUrl,
                    );
                }}
                environmentId={panelEnvironmentId}
                onGuideShown={maximizeWhereItFits}
                onSelectPullRequest={(reference) => {
                  if (rightPanelRef === null) return;
                  useRightPanelStore.getState().openPullRequest(rightPanelRef, {
                    projectId: reference.projectId,
                    repository: reference.repository,
                    number: reference.number,
                    ...(reference.host ? { host: reference.host } : {}),
                    environmentId: panelEnvironmentId,
                  });
                  updateSearch(
                    {
                      repository: reference.repository,
                      number: reference.number,
                      selectedHost: reference.host,
                      selectedProjectId: reference.projectId,
                      selectedEnvironmentId: panelEnvironmentId,
                    },
                    { replace: false },
                  );
                }}
                reference={pullRequestPanelReference({
                  ...renderedPullRequestSurface,
                  projectId: renderedPullRequestSurface.projectId as ProjectId,
                })}
                listEntry={panelListEntry}
                refreshToken={detailRefreshToken}
                tabOnPage
                onActed={(action, phase = "done", reply) => {
                  // From every row held, not the ones on screen: a pull request closed from an open
                  // list has left the screen, and reopening it has to find it anyway.
                  const acted = heldPullRequestsBySurface.get(
                    pullRequestListEntryId(renderedPullRequestSurface),
                  );
                  if (reply !== undefined) {
                    if (acted !== undefined) {
                      if (action !== undefined) overrideEntry(acted, action, reply);
                      detailOverrideTokens.current.delete(pullRequestEntryKey(acted));
                    }
                    return;
                  }
                  const stateOnly =
                    action !== undefined &&
                    acted !== undefined &&
                    pullRequestOverrideAfterAction(acted, action, new Date(), 0) !== null;
                  if (stateOnly) {
                    const key = pullRequestEntryKey(acted);
                    if (phase === "sent" && action !== "merge") {
                      detailOverrideTokens.current.set(key, overrideEntry(acted, action));
                    }
                    if (phase === "failed" && action !== "merge") {
                      revertOverride(key, detailOverrideTokens.current.get(key) ?? null);
                    }
                    if (phase !== "sent") detailOverrideTokens.current.delete(key);
                    if (phase === "done" && action === "merge") {
                      overrideEntry(acted, action);
                      refreshListAndStats(undefined, panelEnvironmentId);
                    }
                    return;
                  }
                  if (phase === "done") refreshListAndStats(undefined, panelEnvironmentId);
                }}
              />
            </div>
            <PullRequestTabLook
              target={{
                kind: "pull-request",
                environmentId: panelEnvironmentId,
                projectId: renderedPullRequestSurface.projectId as ProjectId,
                host: renderedPullRequestSurface.host,
                repository: renderedPullRequestSurface.repository,
                number: renderedPullRequestSurface.number,
              }}
              shown={panelSummary ?? panelListEntry}
            />
          </PreviewPanelShell>
        ) : null}
      </div>
    </SidebarInset>
  );
}

/** Keeps the open pull request's name & state on its tab. */
function PullRequestTabLook({
  target,
  shown,
}: {
  target: PullRequestTabTarget;
  shown: Pick<PullRequestSummary, "title" | "state" | "isDraft"> | null;
}) {
  // the tab can be added after the pull request is here
  const tabKey = useMiddleTabsStore((state) => findMiddleTab(state.tabs, target)?.key ?? null);
  const title = shown?.title;
  const pullRequestState: MiddleTabPullRequestState | undefined =
    shown?.state === "open" && shown.isDraft ? "draft" : shown?.state;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves the loaded title & state in the window's tabs, which read nothing themselves
  useEffect(() => {
    if (tabKey !== null && title !== undefined) {
      describePageTab(target, { title, pullRequestState });
    }
  }, [target, tabKey, title, pullRequestState]);
  return null;
}

function PullRequestFiltersMenuInSidebarOrder(
  props: ComponentProps<typeof PullRequestFiltersMenu>,
) {
  const sidebarProjectGroups = useSidebarProjectGroups();
  const projects = sortProjectsByGroupOrder(props.projects, sidebarProjectGroups);
  return <PullRequestFiltersMenu {...props} projects={projects} />;
}

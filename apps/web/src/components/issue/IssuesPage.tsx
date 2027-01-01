// apps/web/src/components/issue/IssuesPage.tsx
// browse issues and keep the same filtered list beside the selected issue
import { RegistryContext, useAtom, useAtomValue } from "@effect/atom-react";
import {
  applyIssueContinuations,
  groupIssues,
  holdIssuePages,
  issueCursorsForHost,
  issueMoreFailureForHost,
  issueOrder,
  issueFilterScopes,
  issueHostRank,
  issueTrackerKey,
  createIssuePageRereader,
  type EnvironmentIssueEntry,
  type HeldIssuePage,
} from "@456code/client-runtime/issue-list";
import { issueTrackerDetailText } from "@456code/client-runtime/state/issue-trackers";
import { leftOutEnvironmentIds } from "@456code/client-runtime/state/workspace";
import { graphemePrefix } from "@456code/shared/graphemes";
import { AuthSourceControlWriteScope } from "@456code/contracts/auth";
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type {
  IssueDetail,
  IssueInvolvement,
  IssueListCursors,
  IssueListInput,
  IssueListSort,
  IssueListState,
  IssueRef,
  IssueTrackerKind,
  IssueTrackerSummary,
} from "@456code/contracts/issue";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowDownUpIcon,
  AtSignIcon,
  CalendarArrowDownIcon,
  CircleCheckIcon,
  ClockIcon,
  LayersIcon,
  PenLineIcon,
  Plug2Icon,
  UserCheckIcon,
  UsersIcon,
} from "lucide-react";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages, Var, plural, part } from "gt-react";
import {
  Fragment,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import { useShallow } from "zustand/react/shallow";

import { RefreshIcon } from "~/components/ui/refresh-icon";
import { IssueDetailPanel } from "~/components/issue/IssueDetailPanel";
import { IssueRow, type IssueRowTarget } from "~/components/issue/IssueRow";
import {
  issuePanelReference,
  useIssueIntentPrefetch,
} from "~/components/issue/useIssueIntentPrefetch";
import {
  issueListPreferences,
  writeIssueListPreferences,
  type IssueListPreferences,
} from "~/components/issue/issueListPreferences";
import { IssueGlyph, issueTrackerPresentation } from "~/components/issue/issuePresentation";
import { PullRequestMarkdownPanelContext } from "~/components/pullRequest/PullRequestMarkdown";
import { PullRequestListGhost } from "~/components/pullRequest/PullRequestGhosts";
import { readPullRequestListPreferences } from "~/components/pullRequest/pullRequestListPreferences";
import {
  PullRequestFilterOptionIcon,
  pullRequestProjectKey,
  PullRequestSearchInput,
  type PullRequestFilterOption,
} from "~/components/pullRequest/PullRequestListFilters";
import { type MessageResolver, type Unresolved } from "~/i18n/messages";
import { resolveFilterOptions } from "../pullRequest/pullRequestListOptions";
import { IssueFiltersMenu } from "./IssueListFilterPickers";
import { issueFilterProjects, issueListTargets, issueProjectKeys } from "./issuesSearch.logic";
import { useIssueListScroll } from "./issue-list-scroll";
import { ISSUE_SAVED_VIEWS } from "./issueSavedViews";
import { SavedViewsMenu } from "~/components/SavedViewsMenu";
import { PullRequestCompactFilterMenu } from "../pullRequest/PullRequestCompactFilterMenu";
import type { PullRequestsSearch } from "~/components/pullRequest/usePullRequestListView";
import { PullRequestsUnavailableState } from "~/components/pullRequest/PullRequestsUnavailableState";
import { PreviewPanelShell } from "~/components/preview/PreviewPanelShell";
import {
  preventThumbButtonFocus,
  takeThumbButtonNavigation,
} from "~/components/preview/thumbButtons";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { PanelLayoutControls } from "~/components/chat/PanelLayoutControls";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "~/components/ui/menu";
import { SidebarInset } from "~/components/ui/sidebar";
import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { isElectron } from "~/env";
import { findMiddleTab, type MiddleTabTarget, useMiddleTabsStore } from "~/fincke/middle-tabs";
import { MiddleTabsHeader } from "~/fincke/MiddleTabs";
import { PanelBackButton } from "~/fincke/PanelBackButton";
import { SidebarPageSlot } from "~/fincke/SidebarPageSlot";
import { SidebarSection, SidebarSectionCount } from "~/fincke/SidebarSection";
import { describePageTab } from "~/fincke/use-middle-tabs";
import { attachSidebarTree } from "~/lib/sidebarTree";
import { useEnvironmentsWithScope } from "~/state/session";
import { WORKBENCH_PANEL_CLASS } from "~/fincke/workbenchFrame";
import { useActiveCopyReferenceReader } from "~/hooks/useActiveCopyReferenceTarget";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useIsMobile } from "~/hooks/useMediaQuery";
import { SIBLING_COLUMN_MIN_WIDTH } from "~/hooks/usePreviewPanelInlineSize";
import { useRightPanelLayout } from "~/hooks/useRightPanelSheetLayout";
import { isEditableFocused } from "~/lib/editableFocus";
import { cn } from "~/lib/utils";
import { copyActiveReference } from "~/lib/copyThreadReference";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { isRightPanelShortcutBlockedByContextMenu } from "~/shortcuts/rightPanelShortcuts";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { usePanelAnimationSettings, usePanelPresence } from "~/panelAnimations";
import {
  ISSUES_PANEL_REF,
  isRightPanelOpen,
  selectActiveRightPanelSurface,
  selectSelectedRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
  type IssueSurfaceTarget,
} from "~/rightPanelStore";
import { useAtomCommand } from "~/state/use-atom-command";
import { squashAtomCommandFailure } from "@456code/client-runtime/state/runtime";
import { APP_BASE_NAME } from "~/branding";
import { useProjects } from "~/state/entities";
import { useEnvironments, useIssuesSupported } from "~/state/environments";
import { issueEnvironment, useIssueList } from "~/state/issues";
import { readPagePanelRef } from "~/state/pagePanel";
import { environmentSummaries } from "~/state/presentation";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "~/components/chat/composerFocusRedirect";

export interface IssuesSearch extends IssueListPreferences {
  readonly selectedEnvironmentId?: EnvironmentId | undefined;
  readonly selectedProjectId?: ProjectId | undefined;
  /** Part of the panel tab's identity, so a link reopens the tab a row press opened. */
  readonly selectedHost?: string | undefined;
  readonly tracker?: string | undefined;
  readonly scope?: string | undefined;
  readonly key?: string | undefined;
}

const STATE_TABS = [
  { value: "open", label: msg({ context: "issue state" })`Open`, Icon: IssueGlyph.issue },
  { value: "closed", label: msg({ context: "issue state" })`Closed`, Icon: CircleCheckIcon },
  { value: "all", label: msg({ context: "issue filter" })`All`, Icon: LayersIcon },
] as const satisfies ReadonlyArray<Unresolved<PullRequestFilterOption<IssueListState>>>;

const INVOLVEMENT_TABS = [
  { value: "all", label: msg({ context: "issue filter" })`Everyone`, Icon: UsersIcon },
  { value: "assigned", label: msg("Assigned to me"), Icon: UserCheckIcon },
  { value: "authored", label: msg("Opened by me"), Icon: PenLineIcon },
  { value: "mentioned", label: msg("Mentioning me"), Icon: AtSignIcon },
] as const satisfies ReadonlyArray<Unresolved<PullRequestFilterOption<IssueInvolvement>>>;

const SORT_OPTIONS = [
  { value: "updated", label: msg("Recently updated"), Icon: ClockIcon },
  {
    value: "created",
    label: msg({ context: "sort order" })`Newest`,
    Icon: CalendarArrowDownIcon,
  },
] as const satisfies ReadonlyArray<Unresolved<PullRequestFilterOption<IssueListSort>>>;

const PAGE_SIZE = 50;
const collapsedTrackersSchema = Schema.Array(Schema.String);
const shortQuery = (query: string) =>
  query.length <= 48 ? query : `${graphemePrefix(query, 48).trimEnd()}…`;

const issueLabel = (key: string) => (/^\d+$/.test(key) ? `#${key}` : key);

type IssueTabTarget = Extract<MiddleTabTarget, { kind: "issue" }>;

const issueSurfaceTarget = ({ environmentId, host, ...issue }: IssueTabTarget) => ({
  projectId: issue.projectId,
  tracker: issue.tracker,
  scope: issue.scope,
  key: issue.key,
  ...(environmentId === undefined ? {} : { environmentId }),
  ...(host === undefined ? {} : { host }),
});

function mirrorLinkedIssue(panelRef: ScopedThreadRef, issue: IssueTabTarget | null) {
  const store = useRightPanelStore.getState();
  if (issue !== null) store.openIssue(panelRef, issueSurfaceTarget(issue));
  else if (isRightPanelOpen(panelRef)) store.close(panelRef);
}

function getShortcutContext() {
  return {
    terminalFocus: isTerminalFocused(),
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    rightPanelOpen: isRightPanelOpen(readPagePanelRef("/issues")),
    modelPickerOpen: false,
    isWeb: !isElectron,
    isDesktop: isElectron,
  };
}

function hostOptionsFor(
  trackers: ReadonlyArray<IssueTrackerSummary>,
  chosen: string | undefined,
  resolve: MessageResolver,
) {
  const hosts = new Map<string, IssueTrackerSummary>();
  const ordered = [...trackers].sort((a, b) =>
    issueTrackerKey(a).localeCompare(issueTrackerKey(b)),
  );
  for (const tracker of ordered) {
    const existing = hosts.get(tracker.host);
    if (existing === undefined || (!existing.configured && tracker.configured))
      hosts.set(tracker.host, tracker);
  }
  return [
    { value: "", label: resolve(msg({ context: "issue filter" })`All`), Icon: Plug2Icon },
    // A remembered host no project is on any more stays listed, so the filter can be taken off.
    ...(chosen !== undefined && !hosts.has(chosen)
      ? [{ value: chosen, label: chosen, Icon: Plug2Icon }]
      : []),
    ...[...hosts.values()].map((tracker) => ({
      value: tracker.host,
      label:
        hosts.size > 1 && issueTrackerPresentation(tracker.tracker).providerName === tracker.host
          ? tracker.host
          : `${issueTrackerPresentation(tracker.tracker).providerName} (${tracker.host})`,
      Icon: issueTrackerPresentation(tracker.tracker).Icon,
      ...(tracker.configured
        ? {}
        : {
            unavailable:
              tracker.detail === null
                ? resolve(msg("Unavailable"))
                : issueTrackerDetailText(tracker.detail, resolve),
          }),
    })),
  ];
}

export function IssuesPage() {
  const gt = useGT();
  const resolve = useMessages();
  const navigate = useNavigate({ from: "/issues" });
  const search = useSearch({ from: "/_chat/issues" });
  const isMobile = useIsMobile();
  const { environments } = useEnvironments();
  const projects = useProjects();
  const issuesSupported = useIssuesSupported();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);

  const capableEnvironments = environments.filter(
    (environment) => environment.serverConfig?.environment.capabilities.issues === true,
  );
  const environmentLabels = new Map(environments.map((e) => [e.environmentId, e.label] as const));
  const filterProjects = issueFilterProjects(
    projects.filter((project) =>
      capableEnvironments.some((e) => e.environmentId === project.environmentId),
    ),
    environmentLabels,
  );
  const hiddenProjects = issueProjectKeys(search.hideProjects);

  const debouncedQuery = useDebouncedValue(search.q ?? "", 300);
  const listInput: IssueListInput = {
    state: search.status,
    involvement: search.who,
    limit: PAGE_SIZE,
    ...(search.host ? { host: search.host } : {}),
    ...(debouncedQuery ? { query: debouncedQuery } : {}),
    ...(search.label?.length ? { labels: search.label } : {}),
    ...(search.assignee ? { assignee: search.assignee } : {}),
    ...(search.order ? { sort: search.order } : {}),
  };
  const everyProjectHidden =
    filterProjects.length > 0 &&
    filterProjects.every((project) => hiddenProjects.has(pullRequestProjectKey(project)));
  const eligibleTargets = everyProjectHidden
    ? []
    : issueListTargets(
        capableEnvironments.map((e) => e.environmentId),
        filterProjects,
        search.hideProjects,
        listInput,
      );
  const connections = useAtomValue(environmentSummaries.environmentsAtom);
  const targetIds = new Set(eligibleTargets.map((target) => target.environmentId));
  const leftOut = leftOutEnvironmentIds(
    connections.filter((connection) => targetIds.has(connection.environmentId)),
  );
  const targets = eligibleTargets.filter((target) => !leftOut.has(target.environmentId));
  const read = useIssueList(targets);
  // A saved list settles while its machine connects. It counts as loading then, as without one, but
  // not once connecting has failed before the first answer: a machine that is down holds up no other.
  const list = {
    ...read,
    isPending:
      read.isPending ||
      read.answers.some(([environmentId, answer]) =>
        connections.some(
          (each) =>
            each.environmentId === environmentId &&
            (each.connectionState === "connecting" || each.connectionState === "reconnecting") &&
            (each.connectionError === null || !("saved" in answer)),
        ),
      ),
  };
  // Refreshing a list still loading would cancel it and start over, losing the scopes already read.
  useLiveRefresh(
    () => {
      if (!list.isPending) list.reload();
    },
    { key: JSON.stringify(targets) },
  );

  const [pagesAtom] = useState(() =>
    Atom.make<ReadonlyMap<EnvironmentId, HeldIssuePage>>(new Map()),
  );
  const [pages, setPages] = useAtom(pagesAtom);
  // A peer joining or leaving does not change the pages loaded for this machine.
  const keys = new Map(
    targets.map(({ environmentId, input }) => [environmentId, JSON.stringify(input)] as const),
  );
  const held = holdIssuePages(list.answers, pages, keys);
  const activeList = useRef<{ keys: typeof keys; readAnswers: typeof list.readAnswers } | null>(
    null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the mounted targets and their latest answers when a continuation settles.
  useLayoutEffect(() => {
    activeList.current = { keys, readAnswers: list.readAnswers };
    return () => {
      activeList.current = null;
    };
  });
  const loadPage = useAtomCommand(issueEnvironment.listPage, { reportFailure: false });
  const readPage = async (environmentId: EnvironmentId, cursors: IssueListCursors) => {
    const input = targets.find((target) => target.environmentId === environmentId)?.input;
    if (!input) return { failure: resolve(msg("The next page failed.")) };
    const result = await loadPage({ environmentId, input: { ...input, cursors } });
    if (result._tag !== "Failure") return result.value;
    const failure = squashAtomCommandFailure(result);
    return {
      failure: failure instanceof Error ? failure.message : resolve(msg("The next page failed.")),
    };
  };
  const [rereadPages] = useState(createIssuePageRereader);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A refreshed first page reads the pages "Load more" had reached again from the server, so they show what changed.
  useEffect(() => {
    rereadPages(held, readPage, (environmentId, next) =>
      setPages((current) => new Map(current).set(environmentId, next)),
    );
  });
  const [loadingMore, setLoadingMore] = useState<string | null>(null);
  // One tracker group's button carries on that tracker's scopes only.
  const loadMore = async (environmentId: EnvironmentId, host: string) => {
    const page = held.get(environmentId);
    const cursors = page ? issueCursorsForHost(page.nextCursors, host) : {};
    if (!page || page.rereading || Object.keys(cursors).length === 0 || loadingMore !== null)
      return;
    setLoadingMore(`${environmentId} ${host}`);
    const result = await readPage(environmentId, cursors);
    setLoadingMore(null);
    const active = activeList.current;
    if (active?.keys.get(environmentId) !== page.list) return;
    setPages((current) =>
      applyIssueContinuations(current, active.readAnswers(), active.keys, [
        { environmentId, page, result, cursors },
      ]),
    );
  };

  // Rows grouped per tracker account, so a tracker that cannot be read says so where its rows
  // would be, and each tracker's rows carry on from their own cursors.
  // The server names every tracker so the menu can switch hosts, but reads only the chosen one.
  const chosenHost = search.host?.toLowerCase();
  // A server older than `excludeProjectIds` still answers for hidden projects.
  const shown =
    chosenHost || hiddenProjects.size > 0
      ? new Map(
          [...held].map(([environmentId, page]) => [
            environmentId,
            {
              ...page,
              entries: page.entries.filter(
                (entry) =>
                  !hiddenProjects.has(
                    pullRequestProjectKey({ environmentId, id: entry.projectId }),
                  ),
              ),
              errors: page.errors.filter(
                (error) =>
                  !hiddenProjects.has(
                    pullRequestProjectKey({ environmentId, id: error.projectId }),
                  ),
              ),
              answer: {
                ...page.answer,
                scopes: page.answer.scopes?.filter(
                  (scope) =>
                    !hiddenProjects.has(
                      pullRequestProjectKey({ environmentId, id: scope.projectId }),
                    ),
                ),
                trackers: chosenHost
                  ? page.answer.trackers.filter(
                      (tracker) => tracker.host.toLowerCase() === chosenHost,
                    )
                  : page.answer.trackers,
              },
            },
          ]),
        )
      : held;
  const listings = groupIssues(shown, debouncedQuery, projects, search.order ?? "updated");
  const writable = useEnvironmentsWithScope(capableEnvironments, AuthSourceControlWriteScope);
  const filterScopes = issueFilterScopes(
    shown,
    projects.filter((project) => !hiddenProjects.has(pullRequestProjectKey(project))),
  );

  const hostOptions = hostOptionsFor(
    [...held.values()].flatMap((page) => page.answer.trackers),
    search.host,
    resolve,
  );

  const updateSearch = (
    patch: { [Key in keyof IssuesSearch]?: IssuesSearch[Key] | undefined },
    options?: { readonly replace: boolean },
  ) => {
    const merged = { ...search, ...patch };
    const next: IssuesSearch = {
      who: merged.who ?? search.who,
      status: merged.status ?? search.status,
      ...(merged.hideProjects?.length ? { hideProjects: merged.hideProjects } : {}),
      ...(merged.host ? { host: merged.host } : {}),
      q: merged.q || undefined,
      ...(merged.label?.length ? { label: merged.label } : {}),
      ...(merged.assignee ? { assignee: merged.assignee } : {}),
      ...(merged.order ? { order: merged.order } : {}),
      ...(merged.selectedEnvironmentId
        ? { selectedEnvironmentId: merged.selectedEnvironmentId }
        : {}),
      ...(merged.selectedProjectId ? { selectedProjectId: merged.selectedProjectId } : {}),
      ...(merged.selectedHost ? { selectedHost: merged.selectedHost } : {}),
      ...(merged.tracker ? { tracker: merged.tracker } : {}),
      ...(merged.scope ? { scope: merged.scope } : {}),
      ...(merged.key ? { key: merged.key } : {}),
    };
    writeIssueListPreferences(issueListPreferences(next));
    void navigate({ search: next, ...options });
  };
  // Typing must not add a history entry per character.
  const updateQuery = (q: string) => updateSearch({ q: q || undefined }, { replace: true });
  const clearedSelection = {
    selectedEnvironmentId: undefined,
    selectedProjectId: undefined,
    selectedHost: undefined,
    tracker: undefined,
    scope: undefined,
    key: undefined,
  } as const;

  // One shared panel for the page, with a fixed sentinel ref, as the pull-request page does.
  const rightPanelRef = capableEnvironments.length === 0 ? null : ISSUES_PANEL_REF;
  const rightPanelState = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, rightPanelRef),
  );
  const selectedSurface = useRightPanelStore((state) =>
    selectSelectedRightPanelSurface(state.byThreadKey, rightPanelRef),
  );
  // the URL alone says which issue is open, as its tab does; the store follows it
  const linkedIssue: IssueTabTarget | null =
    search.selectedProjectId && search.tracker && search.scope && search.key
      ? {
          kind: "issue",
          environmentId: search.selectedEnvironmentId,
          projectId: search.selectedProjectId,
          host: search.selectedHost,
          tracker: search.tracker,
          scope: search.scope,
          key: search.key,
        }
      : null;
  const panelOpen = rightPanelRef !== null && linkedIssue !== null;
  const { active: panelAnimationsActive, durationMs } = usePanelAnimationSettings();
  const presence = usePanelPresence(
    panelOpen,
    linkedIssue,
    panelAnimationsActive,
    rightPanelRef?.threadId ?? null,
    durationMs,
  );
  const renderedIssue = presence.value;
  const panelEnvironmentId =
    renderedIssue?.environmentId ?? capableEnvironments[0]?.environmentId ?? null;
  const issueTabs = useMiddleTabsStore(
    useShallow((state) =>
      state.tabs.flatMap((tab) => (tab.target.kind === "issue" ? [tab.target] : [])),
    ),
  );

  const [panelRow, setPanelRow] = useState<HTMLDivElement | null>(null);
  const [sidebarList, setSidebarList] = useState<HTMLDivElement | null>(null);
  const inSidebar = panelOpen && sidebarList !== null;
  const listId = useId();
  const panelId = useId();
  const [listVisit, setListVisit] = useState(0);
  const fitsBeside = useRightPanelLayout(panelRow, SIBLING_COLUMN_MIN_WIDTH) === "beside";
  // Without a panel to draw, a covered list would leave the page blank.
  const coversList =
    !inSidebar && panelOpen && renderedIssue !== null && panelEnvironmentId !== null && !fitsBeside;

  const showsIssue = (target: IssueTabTarget | null, row: EnvironmentIssueEntry) =>
    target !== null &&
    row.environmentId === (target.environmentId ?? capableEnvironments[0]?.environmentId) &&
    row.projectId === target.projectId &&
    row.tracker === target.tracker &&
    row.key === target.key &&
    row.scope.toLowerCase() === target.scope.toLowerCase() &&
    (target.host === undefined || row.host.toLowerCase() === target.host.toLowerCase());
  const matchesPanel = (row: EnvironmentIssueEntry) => showsIssue(renderedIssue, row);
  const hasTab = (row: EnvironmentIssueEntry) =>
    issueTabs.some((target) => showsIssue(target, row));
  const connected = new Set(
    connections.flatMap((each) =>
      each.connectionState === "connected" ? [each.environmentId] : [],
    ),
  );
  // a saved list from a machine that is down ranks below every machine that can answer
  const hostRank = (row: EnvironmentIssueEntry, detail: IssueDetail | null = null) =>
    connected.has(row.environmentId)
      ? issueHostRank(
          row,
          held.get(row.environmentId)?.answer,
          writable.has(row.environmentId),
          detail,
        )
      : -1;
  // keep each tab on its host, including its drafts, when a writable peer joins
  const groups = listings.map((group) => {
    const rows = group.rows.map((row) => {
      const sources = group.sourcesByUrl.get(row.url);
      if (!sources || sources.length === 1) return row;
      return (
        sources.find(matchesPanel) ??
        sources.find(hasTab) ??
        sources.reduce((best, source) => (hostRank(source) > hostRank(best) ? source : best))
      );
    });
    if (!rows.some((entry, index) => entry !== group.rows[index])) return group;
    return { ...group, rows: rows.sort(issueOrder(search.order ?? "updated")) };
  });
  const panelReference =
    renderedIssue === null
      ? null
      : issuePanelReference({
          ...renderedIssue,
          tracker: renderedIssue.tracker as IssueTrackerKind,
        });
  const panelTitle = renderedIssue === null ? "" : issueLabel(renderedIssue.key);
  const panelUrl =
    selectedSurface?.kind === "issue" &&
    selectedSurface.key === renderedIssue?.key &&
    selectedSurface.environmentId === renderedIssue.environmentId &&
    selectedSurface.projectId === renderedIssue.projectId &&
    selectedSurface.tracker === renderedIssue.tracker &&
    selectedSurface.host === renderedIssue.host?.toLowerCase() &&
    selectedSurface.scope === renderedIssue.scope
      ? selectedSurface.url
      : undefined;
  const panelListEntry =
    renderedIssue === null
      ? null
      : (groups.flatMap((group) => group.rows).find(matchesPanel) ?? null);

  const attachList = useIssueListScroll(
    JSON.stringify(issueListPreferences(search)),
    inSidebar ? "queue" : panelOpen ? "panel" : "full",
    panelListEntry?.url ?? null,
  );
  const prefetchEntry = useIssueIntentPrefetch((target) =>
    groups.some((group) =>
      group.rows.some(
        (row) =>
          row.url === target.url &&
          row.environmentId === target.environmentId &&
          row.projectId === target.projectId &&
          // The issue of a saved row can be closed since, so the row loads nothing ahead.
          !("saved" in (held.get(target.environmentId)?.answer ?? {})),
      ),
    ),
  );
  const selectEntry = (entry: IssueSurfaceTarget) => {
    if (rightPanelRef === null) return;
    useRightPanelStore.getState().openIssue(rightPanelRef, entry);
    updateSearch({
      selectedEnvironmentId: entry.environmentId as EnvironmentId | undefined,
      selectedProjectId: entry.projectId as ProjectId,
      selectedHost: entry.host,
      tracker: entry.tracker,
      scope: entry.scope,
      key: entry.key,
    });
  };

  const registry = useContext(RegistryContext);
  // details held by now can say another host is the one that may edit; reading none for it
  const selectRow = (target: IssueRowTarget) => {
    const sources =
      groups.find((group) => group.sourcesByUrl.has(target.url))?.sourcesByUrl.get(target.url) ??
      [];
    if (sources.length < 2 || sources.some(hasTab)) return selectEntry(target);
    const ranked = sources.map((source) => ({
      source,
      rank: hostRank(
        source,
        issueEnvironment.heldDetail(registry, {
          environmentId: source.environmentId,
          input: issuePanelReference(source),
        }),
      ),
    }));
    selectEntry(ranked.reduce((best, next) => (next.rank > best.rank ? next : best)).source);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the URL's issue into the right panel store, which shortcuts & link copying read, before paint so a switched tab never shows an empty page
  useLayoutEffect(() => {
    if (rightPanelRef !== null) mirrorLinkedIssue(rightPanelRef, linkedIssue);
  }, [rightPanelRef, linkedIssue]);

  const openPullRequestPage = (
    selection: Pick<
      PullRequestsSearch,
      "selectedEnvironmentId" | "selectedProjectId" | "selectedHost" | "repository" | "number"
    > & { readonly selectedUrl?: string | undefined },
  ) =>
    void navigate({
      to: "/pull-requests",
      search: { ...readPullRequestListPreferences(), ...selection },
    });
  // a pull request link in an issue's text lands in this page's panel without navigating
  const linkedPullRequestId =
    rightPanelState.isOpen && selectedSurface?.kind === "pull-request" ? selectedSurface.id : null;
  const followPullRequestLink = useEffectEvent(() => {
    const surface = selectActiveRightPanelSurface(
      useRightPanelStore.getState().byThreadKey,
      rightPanelRef,
    );
    if (rightPanelRef === null || surface?.kind !== "pull-request") return;
    // the issue goes back first, so coming back here doesn't follow the link again
    mirrorLinkedIssue(rightPanelRef, linkedIssue);
    openPullRequestPage({
      selectedEnvironmentId: surface.environmentId as EnvironmentId | undefined,
      selectedProjectId: surface.projectId as ProjectId,
      selectedHost: surface.host,
      repository: surface.repository,
      number: surface.number,
      selectedUrl: surface.revealUrl,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a link opener writes the pull request to the store, & only the router can show it in a tab
  useEffect(() => {
    if (linkedPullRequestId !== null) followPullRequestLink();
  }, [linkedPullRequestId]);

  const canTogglePanel = panelOpen || issueTabs.length > 0;
  const toggleRightPanel = () => {
    if (rightPanelRef === null) return;
    if (panelOpen) {
      useRightPanelStore.getState().close(rightPanelRef);
      updateSearch(clearedSelection);
      return;
    }
    const latest = useMiddleTabsStore
      .getState()
      .tabs.filter((tab) => tab.target.kind === "issue")
      .toSorted((left, right) => right.used - left.used)[0]?.target;
    if (latest?.kind !== "issue") return;
    selectEntry(issueSurfaceTarget(latest));
  };

  const readActiveCopyTarget = useActiveCopyReferenceReader({
    panelRef: rightPanelRef,
    fallbackEnvironmentId: panelEnvironmentId,
    fallbackIssueUrl: panelListEntry?.url ?? null,
    thread: null,
  });

  const [detailsHidden, setDetailsHidden] = useLocalStorage(
    "t3.detailPanel.detailsHidden",
    false,
    Schema.Boolean,
  );
  const [detailsColumnAvailable, setDetailsColumnAvailable] = useState(false);

  const onRightPanelKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || isCommandPaletteOpen()) return;
    if (
      event.key === "Escape" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey &&
      !event.isComposing &&
      !event.repeat &&
      panelOpen &&
      !isEditableFocused(event.target) &&
      document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) === null
    ) {
      event.preventDefault();
      toggleRightPanel();
      return;
    }
    if (!canTogglePanel) return;
    const command = resolveShortcutCommand(event, keybindings, {
      context: getShortcutContext(),
    });
    if (command === "thread.copyReference") {
      const target = readActiveCopyTarget();
      if (target === null) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) void copyActiveReference(target, { notifySuccess: true });
      return;
    }
    if (command !== "rightPanel.toggle" || isRightPanelShortcutBlockedByContextMenu(command))
      return;
    if (document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null) return;
    if (inSidebar && panelOpen) {
      if (!detailsColumnAvailable) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) setDetailsHidden((hidden) => !hidden);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) toggleRightPanel();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the document right panel shortcut
  useEffect(() => {
    document.addEventListener("keydown", onRightPanelKeyDown);
    return () => document.removeEventListener("keydown", onRightPanelKeyDown);
  }, []);

  const [collapsedTrackers, setCollapsedTrackers] = useLocalStorage(
    "t3.issues.folded",
    [],
    collapsedTrackersSchema,
  );
  const noneAnswered = list.answers.length === 0;

  const unavailable = issuesSupported ? null : (
    <PullRequestsUnavailableState
      icon={<IssueGlyph.issue />}
      title={gt`Issues unavailable`}
      error={gt`Update this environment's ${{ app: APP_BASE_NAME }} server to browse issues.`}
    />
  );
  const listBody: ReactNode = unavailable ? (
    unavailable
  ) : noneAnswered && list.awaitingFirstAnswer ? (
    <PullRequestListGhost ariaLabel={gt`Loading issues`} />
  ) : noneAnswered && list.error ? (
    <PullRequestsUnavailableState
      icon={<IssueGlyph.issue />}
      title={gt`Could not load issues`}
      error={list.error}
      onRetry={list.retry}
      refreshing={list.isPending}
    />
  ) : everyProjectHidden ? (
    <Empty>
      <EmptyMedia variant="icon">
        <IssueGlyph.issue />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>
          <T>Every project is hidden</T>
        </EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" onClick={() => updateSearch({ hideProjects: undefined })}>
          <T>Show all projects</T>
        </Button>
      </EmptyContent>
    </Empty>
  ) : groups.length === 0 ? (
    <Empty>
      <EmptyMedia variant="icon">
        <IssueGlyph.issue />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>
          <T>No trackers to read</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>Add a project whose remote is on a supported tracker.</T>
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  ) : (
    <div ref={attachSidebarTree} className="flex min-w-0 flex-col">
      {list.error ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs">
          <span>
            <T>
              <Var>{list.error}</Var> Showing the issues that loaded.
            </T>
          </span>
          <Button size="xs" variant="outline" onClick={list.retry}>
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
      {groups.map((group) => {
        const presentation = issueTrackerPresentation(group.tracker.tracker);
        const trackerKey = issueTrackerKey(group.tracker);
        const label =
          presentation.providerName.toLowerCase() === group.tracker.host
            ? presentation.providerName
            : `${presentation.providerName} · ${group.tracker.host}`;
        return (
          <SidebarSection
            key={trackerKey}
            rowKey={trackerKey}
            label={label}
            expanded={!collapsedTrackers.includes(trackerKey)}
            onToggle={() =>
              setCollapsedTrackers((current) =>
                current.includes(trackerKey)
                  ? current.filter((key) => key !== trackerKey)
                  : [...current, trackerKey],
              )
            }
            trailing={
              <SidebarSectionCount>
                {gt`${plural(
                  { count: group.tracker.projectCount },
                  {
                    one: part`${{ count: group.tracker.projectCount }} project`,
                    other: part`${{ count: group.tracker.projectCount }} projects`,
                  },
                )}`}
              </SidebarSectionCount>
            }
          >
            {!group.tracker.configured ? (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                {group.tracker.detail === null
                  ? gt`This tracker cannot be read right now.`
                  : issueTrackerDetailText(group.tracker.detail, resolve)}
              </p>
            ) : null}
            {group.errors.map((error) => (
              <p
                key={`${error.environmentId}:${error.projectTitle}`}
                className="px-3 text-xs text-destructive"
              >
                {error.projectTitle}: {error.message}
              </p>
            ))}
            {group.tracker.configured && group.rows.length === 0 && group.errors.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm text-muted-foreground">
                <p>
                  {debouncedQuery ? (
                    <T>
                      Nothing matches “<Var>{shortQuery(debouncedQuery)}</Var>”.
                    </T>
                  ) : (
                    <T>No issues under these filters.</T>
                  )}
                </p>
                {debouncedQuery ? (
                  <Button size="xs" variant="outline" onClick={() => updateQuery("")}>
                    <T>Clear search</T>
                  </Button>
                ) : null}
              </div>
            ) : null}
            {group.rows.map((entry) => (
              <IssueRow
                key={entry.url}
                entry={entry}
                selected={panelOpen && entry === panelListEntry}
                parentRowKey={trackerKey}
                environmentLabel={
                  capableEnvironments.length > 1
                    ? environmentLabels.get(entry.environmentId)
                    : undefined
                }
                onSelect={selectRow}
                onIntent={prefetchEntry}
              />
            ))}
            {group.more.map((environmentId) => {
              const page = held.get(environmentId);
              const moreFailure = page ? issueMoreFailureForHost(page, group.tracker.host) : null;
              return (
                <Fragment key={environmentId}>
                  {moreFailure === null ? null : (
                    <p className="px-3 text-xs text-destructive">{moreFailure}</p>
                  )}
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    className="self-start"
                    disabled={loadingMore !== null}
                    onClick={() => void loadMore(environmentId, group.tracker.host)}
                  >
                    {loadingMore === `${environmentId} ${group.tracker.host}` ? (
                      <T>Loading…</T>
                    ) : moreFailure === null ? (
                      <T>Load more</T>
                    ) : (
                      <T>Retry</T>
                    )}
                  </Button>
                </Fragment>
              );
            })}
          </SidebarSection>
        );
      })}
    </div>
  );

  // a key per visit leaves F6 no older row to go back to, so it lands on the selected one
  const listFocusProps = {
    "data-workspace-focus-key":
      panelListEntry === null ? "issues:" : `issues:${listId}:${listVisit}`,
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (panelListEntry !== null && !event.currentTarget.contains(event.relatedTarget))
        setListVisit((visit) => visit + 1);
    },
  };

  const detailsToggleMode = inSidebar && panelOpen;
  const layoutControls = (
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
      rightPanelAvailable={detailsToggleMode ? detailsColumnAvailable : canTogglePanel}
      rightPanelOpen={detailsToggleMode ? !detailsHidden : panelOpen}
      rightPanelShortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggle")}
      rightPanelUnavailableLabel={gt`Select an issue first`}
      onToggleTerminal={() => undefined}
      onToggleRightPanel={
        detailsToggleMode ? () => setDetailsHidden((hidden) => !hidden) : toggleRightPanel
      }
    />
  );
  const carriesTabs = !isMobile && !panelOpen;
  const listTitle = (
    <h1 className="truncate">
      <T context="page title, list of issues">Issues</T>
    </h1>
  );
  const pageHeader = carriesTabs ? (
    <MiddleTabsHeader className="pr-3" activeTitle={listTitle}>
      {layoutControls}
    </MiddleTabsHeader>
  ) : (
    <WorkspacePageHeader
      electron={isElectron}
      reserveNativeControls={!panelOpen}
      className="relative bg-background"
    >
      <WorkspaceBreadcrumb ariaLabel={gt`Issues breadcrumb`}>
        <WorkspaceBreadcrumbItem current>{listTitle}</WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      <div className="min-w-0 flex-1" />
      <div
        className="flex items-center gap-1 [-webkit-app-region:no-drag]"
        data-workspace-titlebar-controls
      >
        {layoutControls}
      </div>
    </WorkspacePageHeader>
  );
  const refreshButton = (
    <Button
      size="icon"
      variant="outline"
      aria-label={gt`Refresh issues`}
      onClick={list.refresh}
      disabled={list.isPending}
    >
      <RefreshIcon size="md" refreshing={list.isPending} />
    </Button>
  );
  const toolbar = (
    <div className={cn("flex flex-wrap items-center", inSidebar ? "gap-1 p-2" : "gap-2")}>
      <div
        className={
          inSidebar
            ? "min-w-0 flex-[1_0_7rem]"
            : "min-w-0 basis-full @lg/issue-list:min-w-48 @lg/issue-list:basis-0 @lg/issue-list:flex-1"
        }
      >
        <PullRequestSearchInput
          value={search.q ?? ""}
          label={gt`Search issues`}
          placeholder={gt`Search issues`}
          busy={
            (search.q ?? "") !== debouncedQuery || (debouncedQuery.length > 0 && list.isPending)
          }
          onChange={updateQuery}
          onSubmit={updateQuery}
        />
      </div>
      <PullRequestCompactFilterMenu
        label={gt`Sort issues`}
        triggerIcon={<ArrowDownUpIcon aria-hidden className="size-4" />}
        triggerLabel={gt({ context: "verb, button that sorts a list" })`Sort`}
        iconOnly={inSidebar}
        outlined
        value={search.order ?? "updated"}
        options={resolveFilterOptions(SORT_OPTIONS, resolve)}
        onChange={(order) => updateSearch({ order: order === "created" ? "created" : undefined })}
      />
      {inSidebar ? refreshButton : null}
      <IssueFiltersMenu
        state={search.status}
        stateOptions={resolveFilterOptions(STATE_TABS, resolve)}
        onState={(status) => updateSearch({ status })}
        involvement={search.who}
        involvementOptions={resolveFilterOptions(INVOLVEMENT_TABS, resolve)}
        onInvolvement={(who) => updateSearch({ who })}
        scopes={filterScopes}
        labels={search.label ?? []}
        onLabels={(label) => updateSearch({ label })}
        assignee={search.assignee}
        onAssignee={(assignee) => updateSearch({ assignee })}
        projects={filterProjects}
        hiddenProjects={hiddenProjects}
        onHiddenProjects={(hideProjects) => updateSearch({ hideProjects })}
      />
      <SavedViewsMenu
        kind={ISSUE_SAVED_VIEWS}
        preferences={search}
        onApply={(view) =>
          // Explicit clears replace the old list scope; the selected issue stays open.
          updateSearch({
            who: view.who,
            status: view.status,
            hideProjects: view.hideProjects,
            host: view.host,
            q: view.q,
            label: view.label,
            assignee: view.assignee,
            order: view.order,
          })
        }
      />
      {hostOptions.length > 1 ? (
        <FilterMenu
          iconOnly={inSidebar}
          label={gt`Filter by tracker`}
          value={search.host ?? ""}
          options={hostOptions}
          onChange={(host) => updateSearch({ host: host || undefined })}
        />
      ) : null}
      {inSidebar ? null : refreshButton}
    </div>
  );

  const backButton = (
    <div className="[-webkit-app-region:no-drag]">
      <PanelBackButton label={gt`Back to issues`} onBack={toggleRightPanel} />
    </div>
  );
  const fullList = (
    <div
      {...workspaceAreaProps("issues", 1)}
      {...listFocusProps}
      inert={coversList}
      className={cn(
        "@container/issue-list flex min-h-0 min-w-0 flex-col overflow-x-hidden bg-background",
        coversList ? "w-0 flex-none" : ["flex-1", WORKBENCH_PANEL_CLASS],
      )}
    >
      {pageHeader}
      <div
        ref={attachList}
        className={cn(
          "scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto",
          carriesTabs ? "scroll-pt-16" : "topbar-scroll-fade",
        )}
      >
        <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
          <div
            className={cn(
              "flex flex-col gap-3",
              carriesTabs && "sticky top-0 z-10 -my-2 bg-background py-2",
            )}
          >
            {toolbar}
          </div>
          {listBody}
        </WorkspacePageContainer>
      </div>
    </div>
  );

  return (
    <SidebarInset split className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div ref={setPanelRow} className="relative flex min-h-0 flex-1">
        {panelOpen ? (
          <SidebarPageSlot label={gt`Issues`} fallback={fullList}>
            <div
              ref={setSidebarList}
              {...workspaceAreaProps("sidebar", 0, gt`Issues`)}
              {...listFocusProps}
              className="@container/issue-list flex min-h-0 min-w-0 flex-1 flex-col"
            >
              {toolbar}
              <div ref={attachList} data-issue-queue="" className="min-h-0 flex-1 overflow-y-auto">
                {listBody}
              </div>
            </div>
          </SidebarPageSlot>
        ) : (
          fullList
        )}
        {presence.present &&
        renderedIssue !== null &&
        panelReference !== null &&
        panelEnvironmentId !== null &&
        rightPanelRef !== null ? (
          <PreviewPanelShell
            mode="inline"
            workspaceArea
            workspaceFocusKey={`panel:${panelEnvironmentId}:${JSON.stringify(panelReference)}`}
            workspaceLabel={gt`Workspace panel: ${{ title: panelTitle }}`}
            open={panelOpen}
            maximized={inSidebar || coversList}
            widthStorageKey="t3code:issue-panel-width"
            defaultWidth={typeof window === "undefined" ? 640 : Math.floor(window.innerWidth / 2)}
            onMouseDown={preventThumbButtonFocus}
            onMouseUp={(event) => takeThumbButtonNavigation(event, undefined)}
          >
            {isMobile ? (
              <WorkspacePageHeader electron={isElectron} className="relative bg-background">
                {backButton}
                <h1 className="min-w-0 truncate text-sm">{panelTitle}</h1>
              </WorkspacePageHeader>
            ) : (
              <MiddleTabsHeader
                panelId={panelId}
                // beside the list, the sidebar's buttons are over the list's header
                className={inSidebar || coversList ? "pr-3" : "pl-0!"}
              >
                {backButton}
                {inSidebar && detailsColumnAvailable ? layoutControls : null}
              </MiddleTabsHeader>
            )}
            <div
              {...(isMobile ? {} : { id: panelId, role: "tabpanel", "aria-label": panelTitle })}
              className="relative flex min-h-0 flex-1 flex-col"
              data-right-panel-surface-content
            >
              <PullRequestMarkdownPanelContext value={rightPanelRef}>
                <IssueDetailPanel
                  key={`${panelEnvironmentId}:${JSON.stringify(panelReference)}`}
                  environmentId={panelEnvironmentId}
                  layout={inSidebar ? "page" : "panel"}
                  detailsHidden={inSidebar ? detailsHidden : false}
                  onDetailsColumnChange={setDetailsColumnAvailable}
                  listEntry={panelListEntry}
                  reference={panelReference}
                  url={panelUrl}
                  onSelectPullRequest={(reference) =>
                    openPullRequestPage({
                      selectedEnvironmentId: panelEnvironmentId,
                      selectedProjectId: reference.projectId,
                      selectedHost: reference.host,
                      repository: reference.repository,
                      number: reference.number,
                    })
                  }
                  onSelectIssue={({ host, ...reference }) =>
                    selectEntry({
                      ...reference,
                      ...(host === undefined ? {} : { host }),
                      environmentId: panelEnvironmentId,
                    })
                  }
                />
              </PullRequestMarkdownPanelContext>
            </div>
            <IssueTabLook
              target={renderedIssue}
              environmentId={panelEnvironmentId}
              reference={panelReference}
            />
          </PreviewPanelShell>
        ) : null}
      </div>
    </SidebarInset>
  );
}

function FilterMenu<Value extends string>({
  iconOnly,
  label,
  value,
  options,
  onChange,
}: {
  iconOnly: boolean;
  label: string;
  value: Value;
  options: ReadonlyArray<PullRequestFilterOption<Value>>;
  onChange: (value: Value) => void;
}) {
  const current = options.find((option) => option.value === value) ?? options[0];
  if (!current) return null;
  return (
    <Menu>
      <MenuTrigger
        aria-label={`${label}: ${current.label}`}
        title={current.label}
        render={<Button variant="outline" size={iconOnly ? "icon" : "default"} />}
      >
        <PullRequestFilterOptionIcon option={current} />
        {iconOnly ? null : <span className="truncate">{current.label}</span>}
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuRadioGroup value={value} onValueChange={(next) => onChange(next as Value)}>
          {options.map((option) => (
            <MenuRadioItem
              key={option.value}
              value={option.value}
              disabled={option.unavailable !== undefined}
            >
              <span className="flex min-w-0 items-center gap-2">
                <PullRequestFilterOptionIcon option={option} />
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** Names the open issue's tab from the detail its panel reads, so the page doesn't wait on it. */
function IssueTabLook({
  target,
  environmentId,
  reference,
}: {
  target: IssueTabTarget;
  environmentId: EnvironmentId;
  reference: IssueRef;
}) {
  const detail = useEnvironmentQuery(
    issueEnvironment.detail({ environmentId, input: reference }),
  ).data;
  // the tab can be added after the detail is here
  const tabKey = useMiddleTabsStore((state) => findMiddleTab(state.tabs, target)?.key ?? null);
  const title = detail?.title;
  const issueState = detail?.state;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves the loaded title & state in the window's tabs, which read nothing themselves
  useEffect(() => {
    if (tabKey !== null && title !== undefined) describePageTab(target, { title, issueState });
  }, [target, tabKey, title, issueState]);
  return null;
}

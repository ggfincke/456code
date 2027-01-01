// apps/web/src/fincke/use-middle-tabs.ts
// keeps the middle tabs in step with the route & the loaded thread lists, & acts on them
import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@456code/client-runtime/environment";
import { enabledEnvironmentIds } from "@456code/client-runtime/state/connections";
import { arrayElementsEqual, threadKey } from "@456code/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@456code/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { type HistoryState, useRouter, useRouterState } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useLayoutEffect } from "react";
import { useShallow } from "zustand/react/shallow";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { moveDiffOutOfPanel, moveFileOutOfPanel, type RightPanelSurface } from "../rightPanelStore";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { getAppModalReturnState, middleHistory } from "../components/sidebar/mainAppLocation";
import { toastManager } from "../components/ui/toast";
import { resolveThreadLastVisitedAt, resolveThreadStatusPill } from "../components/Sidebar.logic";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "../components/chat/composerFocusRedirect";
import type { IssuesSearch } from "../components/issue/IssuesPage";
import { readIssueListPreferences } from "../components/issue/issueListPreferences";
import { readPullRequestListPreferences } from "../components/pullRequest/pullRequestListPreferences";
import type { PullRequestsSearch } from "../components/pullRequest/usePullRequestListView";
import { environmentCatalog } from "../connection/catalog";
import { useIsMobile } from "../hooks/useMediaQuery";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { linkedThreadRouteParams } from "../linkedThreadSurface";
import { providerInstanceEntriesFor } from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { isInsideKeybindingCapture, registerCommands } from "../shortcuts/dispatcher";
import { isRightPanelShortcutBlockedByContextMenu } from "../shortcuts/rightPanelShortcuts";
import { serverEnvironment } from "../state/server";
import { environmentShell } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import {
  buildDraftThreadRouteParams,
  buildThreadRouteParams,
  resolveThreadRouteTarget,
  type ThreadRouteTarget,
} from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import { middleResourceThreadRef } from "./middle-resource-owner";
import {
  describeMiddleTab,
  findMiddleTab,
  forgetMiddleTabs,
  keepMiddleResource,
  middleOwnerOf,
  middleResourceOf,
  type MiddleResource,
  type MiddleResourceOwner,
  type MiddleToolTarget,
  type MiddleTab,
  middleTabAfterClosing,
  middleTabKey,
  middleTabsFull,
  type MiddleTabLook,
  type MiddleTabProvider,
  type MiddleTabStatus,
  type MiddleTabsState,
  type MiddleTabTarget,
  openMiddleTab,
  promoteMiddleTab,
  threadTabTarget,
  useMiddleTabsStore,
} from "./middle-tabs";
import { sidebarStatusKindForPill } from "./SidebarStatusIcon";

function withResource(
  target: MiddleTabTarget | null,
  state: HistoryState,
  draft: { environmentId: EnvironmentId; projectId: ProjectId } | null,
): MiddleTabTarget | null {
  if (target?.kind !== "thread" && target?.kind !== "draft") return target;
  const { middleTool, middleDiff } = middleHistory(state);
  if (middleTool && middleTabKey(middleOwnerOf(middleTool)) !== middleTabKey(target)) return target;
  const resource = middleTool?.resource ?? (middleDiff ? { kind: "diff" as const } : null);
  if (!resource) return target;
  if (target.kind === "thread") return { ...target, resource };
  if (
    !draft ||
    (middleTool &&
      (middleTool.kind !== "draft" ||
        draft.environmentId !== middleTool.environmentId ||
        draft.projectId !== middleTool.projectId))
  )
    return target;
  return {
    kind: "draft",
    draftId: target.draftId,
    environmentId: draft.environmentId,
    projectId: draft.projectId,
    resource,
  };
}

/** Carry only the draft's own selection through its server redirect. */
export function middleHistoryForPromotion(
  state: HistoryState,
  draftId: DraftId,
  ref: ScopedThreadRef,
): HistoryState {
  const selection = middleHistory(state);
  const tool = selection.middleTool;
  if (!tool) return selection;
  if (tool.kind !== "draft" || tool.draftId !== draftId || tool.environmentId !== ref.environmentId)
    return {};
  return { ...selection, middleTool: { ...threadTabTarget(ref), resource: tool.resource } };
}

export function useMiddleDiff(input: {
  thread: ScopedThreadRef | null;
  requested: boolean;
  file?: Extract<RightPanelSurface, { kind: "file" }> | null;
  beside: boolean;
}) {
  const { thread, requested, beside, file } = input;
  const mobile = useIsMobile();
  const { target, modalOpen, draftThreadId } = useRouteTarget();
  const enabled = thread !== null && !mobile;
  const tool =
    enabled &&
    target &&
    "resource" in target &&
    target.environmentId === thread.environmentId &&
    (target.kind === "draft" ? draftThreadId : target.threadId) === thread.threadId
      ? target
      : null;
  const active = tool?.resource.kind === "diff";
  const { closeActive, openResource } = useMiddleTabActions();
  const openFile = useEffectEvent((ref: ScopedThreadRef, surface: NonNullable<typeof file>) => {
    const { relativePath, revealLine, revealRequestId } = surface;
    void openResource(
      ref,
      { kind: "file", relativePath, revealLine: revealLine ?? null, revealRequestId },
      surface.tabMode === "preview" ? "preview" : "keep",
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consume pending panel links from search, markdown and restored sessions before paint
  useLayoutEffect(() => {
    if (
      !thread ||
      !file ||
      file.attachment ||
      file.folderTrail !== undefined ||
      mobile ||
      modalOpen
    )
      return;
    if (moveFileOutOfPanel(thread, file, beside)) openFile(thread, file);
  }, [thread, file, beside, mobile, modalOpen]);
  const open = useEffectEvent((ref: ScopedThreadRef) => void openResource(ref, { kind: "diff" }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- route panel requests from shortcuts, tool links & restored tabs into the window's history before paint
  useLayoutEffect(() => {
    if (!thread || !requested || mobile || modalOpen || !moveDiffOutOfPanel(thread, beside)) return;
    if (!active) open(thread);
  }, [thread, requested, mobile, modalOpen, beside, active]);
  return {
    enabled,
    active,
    resource: tool?.resource ?? null,
    key: tool ? middleTabKey(tool) : null,
    close: closeActive,
    openResource,
  };
}

type RouteMatches = ReadonlyArray<{
  readonly pathname: string;
  readonly params: unknown;
  readonly search: unknown;
}>;

const tabTargetOfThread = (target: ThreadRouteTarget): MiddleTabTarget =>
  target.kind === "server" ? threadTabTarget(target.threadRef) : target;

/** Linked threads have their own route params. The PR and issue lists themselves have no tab. */
function pageTabTarget(matches: RouteMatches): MiddleTabTarget | null {
  const page = matches.at(-1);
  if (page === undefined) return null;
  const pathname = page.pathname.replace(/\/$/, "");
  if (pathname.startsWith("/linked/")) {
    const { viaEnvironmentId, linkedEnvironmentId, linkedThreadId } = page.params as Partial<
      ReturnType<typeof linkedThreadRouteParams>
    >;
    if (!viaEnvironmentId || !linkedEnvironmentId || !linkedThreadId) return null;
    return {
      kind: "thread",
      environmentId: linkedEnvironmentId,
      threadId: linkedThreadId,
      viaEnvironmentId,
      ...((page.search as { connect?: true }).connect === true ? { connect: true } : {}),
    };
  }
  if (pathname === "/pull-requests") {
    const search = page.search as PullRequestsSearch;
    if (!search.repository || !search.number) return null;
    return {
      kind: "pull-request",
      environmentId: search.selectedEnvironmentId,
      projectId: search.selectedProjectId,
      host: search.selectedHost,
      repository: search.repository,
      number: search.number,
    };
  }
  if (pathname === "/issues") {
    const search = page.search as IssuesSearch;
    if (!search.selectedProjectId || !search.tracker || !search.scope || !search.key) return null;
    return {
      kind: "issue",
      environmentId: search.selectedEnvironmentId,
      projectId: search.selectedProjectId,
      host: search.selectedHost,
      tracker: search.tracker,
      scope: search.scope,
      key: search.key,
    };
  }
  return null;
}

function readRouteTarget(matches: RouteMatches, state: HistoryState): MiddleTabTarget | null {
  const thread = resolveThreadRouteTarget(
    (matches.at(-1)?.params ?? {}) as Parameters<typeof resolveThreadRouteTarget>[0],
  );
  if (thread?.kind !== "draft")
    return withResource(
      thread === null ? pageTabTarget(matches) : tabTargetOfThread(thread),
      state,
      null,
    );
  const store = useComposerDraftStore.getState();
  const ref = store.getPromotedDraftRedirect(thread.draftId);
  return ref
    ? withResource(
        threadTabTarget(ref),
        middleHistoryForPromotion(state, thread.draftId, ref),
        null,
      )
    : withResource(thread, state, store.getDraftSession(thread.draftId));
}

/** What the window shows. Settings & Usage over a thread leave the thread's tab the active one. */
function useRouteTarget() {
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  const locationState = useRouterState({ select: (state) => state.location.state });
  const state = modalOpen ? getAppModalReturnState() : locationState;
  // as text, so a route update that changes nothing here doesn't render
  const page = useRouterState({ select: ({ matches }) => JSON.stringify(pageTabTarget(matches)) });
  const redirect = useComposerDraftStore((store) =>
    shownTarget?.kind === "draft" ? store.getPromotedDraftRedirect(shownTarget.draftId) : null,
  );
  const draft = useComposerDraftStore((store) =>
    shownTarget?.kind === "draft" ? store.getDraftSession(shownTarget.draftId) : null,
  );
  const target =
    shownTarget?.kind === "draft" && redirect
      ? withResource(
          threadTabTarget(redirect),
          middleHistoryForPromotion(state, shownTarget.draftId, redirect),
          null,
        )
      : shownTarget
        ? withResource(tabTargetOfThread(shownTarget), state, draft)
        : modalOpen
          ? null
          : (JSON.parse(page) as MiddleTabTarget | null);
  return {
    target,
    modalOpen,
    draftThreadId: draft?.threadId,
    preview: state.middlePreview === true,
  };
}

interface ThreadFacts {
  /** Null when the loaded lists don't have the thread, which doesn't mean it is gone. */
  readonly shell: EnvironmentThreadShell | null;
  readonly lastVisitedAt: string | null | undefined;
  readonly provider: MiddleTabProvider | null;
  /** The server said it was archived or deleted. */
  readonly gone: boolean;
}

function providerMark(
  get: Atom.AtomContext,
  environmentId: EnvironmentId,
  projectId: ProjectId | null,
  instanceId: string,
): MiddleTabProvider | null {
  const config = get(serverEnvironment.configValueAtom(environmentId));
  if (config === null) return null;
  const entry = providerInstanceEntriesFor(config.providers, config.settings, projectId).find(
    (candidate) => candidate.instanceId === instanceId,
  );
  if (entry === undefined) return null;
  const { driverKind, displayName, accentColor, acpRegistryAgentId, acpRegistryIconUrl } = entry;
  return { driverKind, displayName, accentColor, acpRegistryAgentId, acpRegistryIconUrl };
}

const NO_FACTS: ThreadFacts = {
  shell: null,
  lastVisitedAt: undefined,
  provider: null,
  gone: false,
};

/** Reads only what the thread lists already hold, so a tab never opens a stream of its own. */
const threadFactsAtom = Atom.family((key: string) => {
  const ref = parseScopedThreadKey(key);
  let previous = NO_FACTS;
  return Atom.make((get) => {
    if (ref === null) return NO_FACTS;
    const catalog = get(environmentCatalog.catalogValueAtom);
    if (![...enabledEnvironmentIds(catalog)].includes(ref.environmentId)) return NO_FACTS;
    const shell = get(environmentThreadShells.quietThreadShellAtom(ref));
    const next: ThreadFacts = {
      shell,
      // the quiet row holds back visits, & one on another device clears the unread mark
      lastVisitedAt: get(environmentThreadShells.threadShellAtom(ref))?.lastVisitedAt,
      provider:
        shell === null
          ? null
          : providerMark(get, ref.environmentId, shell.projectId, shell.modelSelection.instanceId),
      gone:
        shell === null &&
        get(environmentShell.stateValueAtom(ref.environmentId)).removedAt.has(ref.threadId),
    };
    const same =
      next.shell === previous.shell &&
      next.lastVisitedAt === previous.lastVisitedAt &&
      next.gone === previous.gone &&
      JSON.stringify(next.provider) === JSON.stringify(previous.provider);
    if (!same) previous = next;
    return previous;
  }).pipe(Atom.withLabel(`middle-tab-thread:${key}`));
});

const threadFactsListAtom = Atom.family((keys: string) => {
  const threadKeys = JSON.parse(keys) as ReadonlyArray<string>;
  let previous: ReadonlyArray<ThreadFacts> = [];
  return Atom.make((get) => {
    const next = threadKeys.map((key) => get(threadFactsAtom(key)));
    if (!arrayElementsEqual(previous, next)) previous = next;
    return previous;
  }).pipe(Atom.withLabel("middle-tab-threads"));
});

const draftProviderAtom = Atom.family((key: string) => {
  const [environmentId, projectId, instanceId] = JSON.parse(key) as [
    EnvironmentId,
    ProjectId,
    string,
  ];
  let previous: MiddleTabProvider | null = null;
  return Atom.make((get) => {
    const next = providerMark(get, environmentId, projectId, instanceId);
    if (JSON.stringify(next) !== JSON.stringify(previous)) previous = next;
    return previous;
  }).pipe(Atom.withLabel(`middle-tab-draft-provider:${key}`));
});

const draftProvidersAtom = Atom.family((keys: string) => {
  const draftKeys = JSON.parse(keys) as ReadonlyArray<string | null>;
  let previous: ReadonlyArray<MiddleTabProvider | null> = [];
  return Atom.make((get) => {
    const next = draftKeys.map((key) => (key === null ? null : get(draftProviderAtom(key))));
    if (!arrayElementsEqual(previous, next)) previous = next;
    return previous;
  }).pipe(Atom.withLabel("middle-tab-draft-providers"));
});

const NO_KEYS: ReadonlySet<string> = new Set();

/** Threads the tag filter hides, & while it hides anything those it can't judge. */
const concealedThreadsAtom = Atom.family((keys: string) => {
  const threadKeys = JSON.parse(keys) as ReadonlyArray<string>;
  let previous = NO_KEYS;
  return Atom.make((get) => {
    if (!get(environmentThreadShells.anyEnvironmentHidingAtom)) return (previous = NO_KEYS);
    const hidden = get(environmentThreadShells.hiddenThreadKeysAtom);
    const next = threadKeys.filter((key) => {
      const ref = parseScopedThreadKey(key);
      return ref === null || hidden.has(threadKey(ref)) || get(threadFactsAtom(key)).shell === null;
    });
    if (next.length !== previous.size || next.some((key) => !previous.has(key))) {
      previous = new Set(next);
    }
    return previous;
  }).pipe(Atom.withLabel("middle-tab-concealed"));
});

function resourceOwner(target: MiddleTabTarget): MiddleResourceOwner | null {
  if (target.kind === "thread") return middleOwnerOf(target) as MiddleResourceOwner;
  if (target.kind !== "draft") return null;
  const draft = useComposerDraftStore.getState().getDraftSession(target.draftId);
  if (!draft) return null;
  return {
    kind: "draft",
    draftId: target.draftId,
    environmentId: draft.environmentId,
    projectId: draft.projectId,
  };
}

/** An unsent draft is on no list, so only its hidden twin (mid-send) conceals it. */
function isConcealed(
  tab: MiddleTab,
  concealed: ReadonlySet<string>,
  hidden: ReadonlySet<string>,
): boolean {
  const ref = middleResourceThreadRef(tab.target);
  if (ref === null) return false;
  if (tab.target.kind === "thread") return concealed.has(scopedThreadKey(ref));
  return hidden.has(threadKey(ref));
}

/** The same as the bar's own filter, read once for a handler. */
function withoutConcealed<T>(items: ReadonlyArray<T>, tabOf: (item: T) => MiddleTab) {
  const keys = sortedJson(threadKeysOf(items.map(tabOf)));
  const concealed = appAtomRegistry.get(concealedThreadsAtom(keys));
  const hidden = appAtomRegistry.get(environmentThreadShells.hiddenThreadKeysAtom);
  return items.filter((item) => !isConcealed(tabOf(item), concealed, hidden));
}

const threadKeysOf = (tabs: ReadonlyArray<MiddleTab>) => [
  ...new Set(
    tabs.flatMap((tab) => (tab.target.kind === "thread" ? [scopedThreadKey(tab.target)] : [])),
  ),
];

const sortedJson = (keys: ReadonlyArray<string>) => JSON.stringify(keys.toSorted());

function threadStatus(
  thread: EnvironmentThreadShell,
  lastVisitedAt: string | undefined,
): MiddleTabStatus | null {
  const summary = { ...thread, lastVisitedAt };
  const pill = resolveThreadStatusPill({ thread: summary });
  return pill === null
    ? null
    : {
        kind: sidebarStatusKindForPill(pill.label),
        label: pill.label,
        colorClass: pill.colorClass,
      };
}

/** Saves what the lists say about each thread tab, which is what it shows once they stop. */
function useThreadLooks(tabs: ReadonlyArray<MiddleTab>) {
  const keys = threadKeysOf(tabs).toSorted();
  const facts = useAtomValue(threadFactsListAtom(JSON.stringify(keys)));
  const localVisits = useUiStateStore(
    useShallow((state) => keys.map((key) => state.threadLastVisitedAtById[key])),
  );
  return tabs.flatMap((tab) => {
    if (tab.target.kind !== "thread") return [];
    const index = keys.indexOf(scopedThreadKey(tab.target));
    const { shell, lastVisitedAt, provider } = facts[index] ?? NO_FACTS;
    if (shell === null) return [];
    const visitedAt = resolveThreadLastVisitedAt(lastVisitedAt, localVisits[index]);
    const look: MiddleTabLook = {
      title: shell.title,
      environmentId: shell.environmentId,
      projectId: shell.projectId,
      checkout: shell.worktreePath ?? shell.branch,
      status: threadStatus(shell, visitedAt),
      ...(provider === null ? {} : { provider }),
    };
    return [{ key: tab.key, look }];
  });
}

function useDraftLooks(tabs: ReadonlyArray<MiddleTab>) {
  const draftTabs = tabs.flatMap(({ key, target }) =>
    target.kind === "draft" ? [{ key, draftId: target.draftId }] : [],
  );
  const sessions = useComposerDraftStore(
    useShallow((store) => draftTabs.map(({ draftId }) => store.getDraftSession(draftId))),
  );
  const providerKeys = useComposerDraftStore(
    useShallow((store) =>
      draftTabs.map(({ draftId }) => {
        const draft = store.getDraftSession(draftId);
        const instanceId = store.getComposerDraft(draftId)?.activeProvider;
        return draft === null || !instanceId
          ? null
          : JSON.stringify([draft.environmentId, draft.projectId, instanceId]);
      }),
    ),
  );
  const providers = useAtomValue(draftProvidersAtom(JSON.stringify(providerKeys)));
  return draftTabs.flatMap(({ key }, index) => {
    const draft = sessions[index];
    if (!draft) return [];
    const provider = providers[index];
    const look: MiddleTabLook = {
      environmentId: draft.environmentId,
      projectId: draft.projectId,
      checkout: draft.worktreePath ?? draft.branch,
      provider: provider ?? undefined,
    };
    return [{ key, look }];
  });
}

/** Mount once per window: follows the route & the lists. Navigates nowhere. */
export function useMiddleTabsSync(): void {
  const { target, preview } = useRouteTarget();
  const tabs = useMiddleTabsStore((state) => state.tabs);
  const closed = useMiddleTabsStore((state) => state.closed);
  const looks = [...useThreadLooks(tabs), ...useDraftLooks(tabs)];
  const known = [...tabs, ...closed.map((entry) => entry.tab)];
  const knownThreadKeys = threadKeysOf(known).toSorted();
  const knownFacts = useAtomValue(threadFactsListAtom(JSON.stringify(knownThreadKeys)));
  const goneThreadKeys = knownThreadKeys.flatMap((key, index) =>
    knownFacts[index]?.gone === true ? [key] : [],
  );
  const draftIds = [
    ...new Set(known.flatMap((tab) => (tab.target.kind === "draft" ? [tab.target.draftId] : []))),
  ];
  const threadTarget = target?.kind === "thread" ? target : null;
  // as text, since typing in any composer updates this store
  const drafts = useComposerDraftStore((store) =>
    JSON.stringify({
      sent: draftIds.flatMap((id) => {
        const threadRef = store.getPromotedDraftRedirect(id);
        return threadRef === null ? [] : [[id, threadRef]];
      }),
      gone: known.flatMap(({ target, key }) => {
        if (target.kind !== "draft" || store.getPromotedDraftRedirect(target.draftId)) return [];
        const draft = store.getDraftSession(target.draftId);
        return !draft ||
          ("resource" in target &&
            (draft.environmentId !== target.environmentId || draft.projectId !== target.projectId))
          ? [key]
          : [];
      }),
      // reached from the sidebar mid-send, the thread still has its draft
      behindThread: threadTarget === null ? null : store.getDraftIdByRef(threadTarget),
    }),
  );
  const input = JSON.stringify({ target, goneThreadKeys, looks });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- copies the router's place & the loaded lists into the window's saved tabs, before paint so the active tab never flashes in late
  useLayoutEffect(() => {
    const store = useMiddleTabsStore.getState();
    const { sent, gone, behindThread } = JSON.parse(drafts) as {
      sent: ReadonlyArray<[DraftId, ScopedThreadRef]>;
      gone: ReadonlyArray<string>;
      behindThread: DraftId | null;
    };
    const { target, goneThreadKeys, looks } = JSON.parse(input) as {
      target: MiddleTabTarget | null;
      goneThreadKeys: ReadonlyArray<string>;
      looks: ReadonlyArray<{ readonly key: string; readonly look: MiddleTabLook }>;
    };
    let next: MiddleTabsState = store;
    for (const [draftId, threadRef] of sent) next = promoteMiddleTab(next, draftId, threadRef);
    if (target?.kind === "thread" && behindThread !== null) {
      next = promoteMiddleTab(next, behindThread, target);
    }
    if (target !== null) next = openMiddleTab(next, target, preview ? "preview" : "keep");
    const goneKeys = [...gone, ...knownKeysForThread(next, new Set(goneThreadKeys))];
    // the open one stays until the route leaves it, which its own page decides
    const activeKey = target === null ? null : middleTabKey(target);
    if (goneKeys.length > 0) {
      next = forgetMiddleTabs(next, new Set(goneKeys.filter((key) => key !== activeKey)));
    }
    for (const { key, look } of looks) next = describeMiddleTab(next, key, look);
    if (next !== store) useMiddleTabsStore.setState(next);
  }, [drafts, input, preview]);
}

function knownKeysForThread(state: MiddleTabsState, refs: ReadonlySet<string>) {
  if (!refs.size) return [];
  return [...state.tabs, ...state.closed.map(({ tab }) => tab)].flatMap(({ key, target }) =>
    target.kind === "thread" && refs.has(scopedThreadKey(target)) ? [key] : [],
  );
}

/** Goes to what a tab shows, or to the start page for null. */
export function openTabTarget(
  router: ReturnType<typeof useRouter>,
  target: MiddleTabTarget | null,
  options: { readonly replace: boolean; readonly state?: HistoryState },
): Promise<void> {
  const onPage = (pathname: string) => router.state.location.pathname === pathname;
  const state =
    target && "resource" in target
      ? { ...options.state, middleTool: target }
      : target && "diff" in target && target.diff
        ? { ...options.state, middleDiff: true as const }
        : (options.state ?? {});
  switch (target?.kind) {
    case undefined:
      return router.navigate({ to: "/", ...options });
    case "thread":
      if (target.viaEnvironmentId !== undefined) {
        return router.navigate({
          to: "/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
          params: linkedThreadRouteParams({
            ...target,
            viaEnvironmentId: target.viaEnvironmentId,
          }),
          search: target.connect ? { connect: true } : {},
          ...options,
          state,
        });
      }
      return router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(target),
        ...options,
        state,
      });
    case "draft":
      return router.navigate({
        to: "/draft/$draftId",
        params: buildDraftThreadRouteParams(target.draftId),
        ...options,
        state,
      });
    case "pull-request": {
      const selection = {
        selectedUrl: undefined,
        // an unrelated list filter would become the host of a hostless selection
        ...(target.host === undefined ? { host: undefined } : {}),
        repository: target.repository,
        number: target.number,
        selectedProjectId: target.projectId,
        selectedHost: target.host,
        selectedEnvironmentId: target.environmentId,
      };
      // on the page already, its filters stay as they are
      return router.navigate({
        to: "/pull-requests",
        search: (current) => ({
          ...(onPage("/pull-requests")
            ? (current as PullRequestsSearch)
            : readPullRequestListPreferences()),
          ...selection,
        }),
        ...options,
      });
    }
    case "issue": {
      const { environmentId, projectId, host, tracker, scope, key } = target;
      return router.navigate({
        to: "/issues",
        search: (current) => ({
          ...(onPage("/issues") ? (current as IssuesSearch) : readIssueListPreferences()),
          selectedEnvironmentId: environmentId,
          selectedProjectId: projectId,
          selectedHost: host,
          tracker,
          scope,
          key,
        }),
        ...options,
      });
    }
  }
}

/**
 * Where deleting the open thread leaves the user: the neighbor closing its tab gives, without the
 * thread's own tools & the threads in `alsoDeleted`. Read it before the delete, which drops the tab.
 */
export function tabAfterDeletingThread(
  ref: ScopedThreadRef,
  alsoDeleted: ReadonlySet<string>,
): MiddleTab | null {
  const deletedKey = scopedThreadKey(ref);
  const tabKey = middleTabKey(threadTabTarget(ref));
  const { tabs } = useMiddleTabsStore.getState();
  const closing = tabs.find((tab) => tab.key === tabKey);
  if (closing === undefined) return null;
  const shown = withoutConcealed(tabs, (tab) => tab);
  const left = tabs.filter((tab) => {
    if (tab === closing) return true;
    if (!shown.includes(tab)) return false;
    if (tab.target.kind !== "thread") return true;
    const key = scopedThreadKey(tab.target);
    return key !== deletedKey && !alsoDeleted.has(key);
  });
  return middleTabAfterClosing(left, tabKey);
}

/** Closes, reopens & switches tabs without reading any thread, for shortcuts & the palette. */
export function useMiddleTabActions() {
  const router = useRouter();
  const gt = useGT();
  const readActive = () =>
    findMiddleTab(
      useMiddleTabsStore.getState().tabs,
      readRouteTarget(router.state.matches, router.state.location.state),
    );

  const go = (
    target: MiddleTabTarget | null,
    options: { readonly replace: boolean; readonly state?: HistoryState },
  ) => openTabTarget(router, target, options);

  const readShownTabs = () => withoutConcealed(useMiddleTabsStore.getState().tabs, (tab) => tab);

  /** Leaves the active tab first, so a page that refuses to be left keeps its tab. */
  const closeTabs = async (keys: ReadonlySet<string>, stayOn?: string): Promise<void> => {
    if (useMiddleTabsStore.getState().tabs.some((tab) => keys.has(tab.key) && tab.dirty)) {
      toastManager.add({
        type: "warning",
        title: gt`Finish your edits or comments before closing their tabs`,
      });
    }
    const active = readActive();
    if (active !== null && keys.has(active.key) && !active.dirty) {
      const shown = readShownTabs();
      const next =
        stayOn === undefined
          ? middleTabAfterClosing(shown, active.key)
          : (shown.find((tab) => tab.key === stayOn) ?? null);
      const owner =
        stayOn === undefined && middleResourceOf(active.target)
          ? middleOwnerOf(active.target)
          : null;
      await go(owner ?? next?.target ?? null, {
        replace: true,
        state: next?.preview ? { middlePreview: true } : {},
      });
      if (readActive()?.key === active.key) return;
    }
    useMiddleTabsStore.getState().close(keys);
  };

  return {
    select: (tab: MiddleTab) =>
      void go(tab.target, { replace: false, state: tab.preview ? { middlePreview: true } : {} }),
    openResource: async (
      ref: ScopedThreadRef,
      resource: MiddleResource,
      mode?: "preview" | "keep",
    ) => {
      const current = readRouteTarget(router.state.matches, router.state.location.state);
      if (!current) return;
      const actual = middleResourceThreadRef(current);
      if (!actual || actual.environmentId !== ref.environmentId || actual.threadId !== ref.threadId)
        return;
      const owner = resourceOwner(current);
      if (!owner) return;
      const target: MiddleToolTarget = { ...owner, resource };
      const { tabs } = useMiddleTabsStore.getState();
      const existing = findMiddleTab(tabs, target);
      if (!existing && middleTabsFull(tabs)) {
        toastManager.add({
          type: "warning",
          title: gt`Finish an edit or comment to make room for another tab`,
        });
        return;
      }
      const preview =
        resource.kind === "file" && mode !== "keep" && (!existing || existing.preview);
      const active = readActive();
      if (!preview && existing?.preview) keepMiddleResource(existing.key);
      await router.navigate({
        to: ".",
        search: true,
        replace: !!active?.preview && (!!preview || active.key === existing?.key),
        state: { middleTool: target, ...(preview ? { middlePreview: true } : {}) },
      });
    },
    keep: keepMiddleResource,
    close: (key: string) => closeTabs(new Set([key])),
    /** Does nothing where the page has no tab, such as Settings. */
    closeActive: async (): Promise<void> => {
      const active = readActive();
      if (active !== null) await closeTabs(new Set([active.key]));
    },
    closeOthers: (key: string) =>
      closeTabs(new Set(readShownTabs().flatMap((tab) => (tab.key === key ? [] : [tab.key]))), key),
    closeToRight: (key: string) => {
      const shown = readShownTabs();
      const from = shown.findIndex((tab) => tab.key === key);
      return from < 0
        ? Promise.resolve()
        : closeTabs(new Set(shown.slice(from + 1).map((tab) => tab.key)), key);
    },
    /** Null when no closed tab can come back. Its time says if another closed view is newer. */
    readNewestClosed: () =>
      withoutConcealed(useMiddleTabsStore.getState().closed, (entry) => entry.tab)[0] ?? null,
    reopen: (tab: MiddleTab, state: HistoryState): Promise<void> =>
      go(tab.target, { replace: false, state }),
  };
}

/**
 * The close key's last stop. A focused terminal has its own, & the right side takes the key
 * before it bubbles here. The key always ends here, so it never closes the window.
 */
export function useMiddleTabCloseKey(): void {
  const { closeActive } = useMiddleTabActions();
  const isMobile = useIsMobile();
  const closeFromKey = useEffectEvent((event: KeyboardEvent) => {
    event.preventDefault();
    if (
      event.repeat ||
      // without a bar the user wouldn't see what closed
      isMobile ||
      isCommandPaletteOpen() ||
      isRightPanelShortcutBlockedByContextMenu("rightPanel.close") ||
      document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null
    )
      return;
    void closeActive();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the close key with the window's shortcut dispatcher
  useEffect(
    () =>
      registerCommands(
        { "rightPanel.close": (event) => closeFromKey(event) },
        { when: (event) => !isInsideKeybindingCapture(event.target) },
      ),
    [],
  );
}

/** The tabs the bar draws, in order. */
export function useMiddleTabs(): {
  readonly tabs: ReadonlyArray<MiddleTab>;
  readonly closed: ReadonlyArray<MiddleTab>;
  readonly activeKey: string | null;
} {
  const { target } = useRouteTarget();
  const tabs = useMiddleTabsStore((state) => state.tabs);
  const closed = useMiddleTabsStore((state) => state.closed).map(({ tab }) => tab);
  const concealed = useAtomValue(
    concealedThreadsAtom(sortedJson(threadKeysOf([...tabs, ...closed]))),
  );
  const hidden = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const activeKey = findMiddleTab(tabs, target)?.key ?? null;
  return {
    tabs: tabs.filter((tab) => tab.key === activeKey || !isConcealed(tab, concealed, hidden)),
    closed: closed.filter((tab) => !isConcealed(tab, concealed, hidden)),
    activeKey,
  };
}

/** For a page that finds its own thread missing, once it has left it. */
export const forgetThreadTab = (ref: ScopedThreadRef): void => {
  const state = useMiddleTabsStore.getState();
  state.forget(new Set(knownKeysForThread(state, new Set([scopedThreadKey(ref)]))));
};

/** For the pull request & issue pages, whose tabs read nothing themselves. */
export const describePageTab = (target: MiddleTabTarget, look: MiddleTabLook): void => {
  const store = useMiddleTabsStore.getState();
  const tab = findMiddleTab(store.tabs, target);
  if (tab !== null) store.describe(tab.key, look);
};

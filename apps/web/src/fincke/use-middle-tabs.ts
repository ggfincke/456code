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
import { useEffect, useEffectEvent, useLayoutEffect } from "react";
import { useShallow } from "zustand/react/shallow";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { moveDiffOutOfPanel } from "../rightPanelStore";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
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
import {
  describeMiddleTab,
  findMiddleTab,
  forgetMiddleTabs,
  type MiddleTab,
  middleTabAfterClosing,
  middleTabKey,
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

declare module "@tanstack/react-router" {
  interface HistoryState {
    middleDiff?: true;
  }
}

function withDiff(target: MiddleTabTarget | null, diff: boolean): MiddleTabTarget | null {
  return diff && (target?.kind === "thread" || target?.kind === "draft")
    ? { ...target, diff: true }
    : target;
}

export function useMiddleDiff(input: {
  thread: ScopedThreadRef | null;
  requested: boolean;
  beside: boolean;
}) {
  const { thread, requested, beside } = input;
  const router = useRouter();
  const mobile = useIsMobile();
  const active = useRouterState({ select: (state) => state.location.state.middleDiff === true });
  const { closeActive } = useMiddleTabActions();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- route panel requests from shortcuts, tool links & restored tabs into the window's history before paint
  useLayoutEffect(() => {
    if (!thread || !requested || mobile || !moveDiffOutOfPanel(thread, beside)) return;
    if (!active) void router.navigate({ to: ".", search: true, state: { middleDiff: true } });
  }, [thread, requested, mobile, beside, active, router]);
  const enabled = thread !== null && !mobile;
  return { enabled, active: enabled && active, close: closeActive };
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

/** A sent draft's address leads to its thread until the router follows. */
function followPromotion(target: MiddleTabTarget | null): MiddleTabTarget | null {
  if (target?.kind !== "draft") return target;
  const promoted = useComposerDraftStore.getState().getPromotedDraftRedirect(target.draftId);
  return promoted === null ? target : threadTabTarget(promoted);
}

function readRouteTarget(matches: RouteMatches): MiddleTabTarget | null {
  const thread = resolveThreadRouteTarget(
    (matches.at(-1)?.params ?? {}) as Parameters<typeof resolveThreadRouteTarget>[0],
  );
  return followPromotion(thread === null ? pageTabTarget(matches) : tabTargetOfThread(thread));
}

/** What the window shows. Settings & Usage over a thread leave the thread's tab the active one. */
function useRouteTarget(): MiddleTabTarget | null {
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  const diff = useRouterState({ select: (state) => state.location.state.middleDiff === true });
  // as text, so a route update that changes nothing here doesn't render
  const page = useRouterState({ select: ({ matches }) => JSON.stringify(pageTabTarget(matches)) });
  const redirect = useComposerDraftStore((store) =>
    shownTarget?.kind === "draft" ? store.getPromotedDraftRedirect(shownTarget.draftId) : null,
  );
  if (shownTarget !== null) {
    return withDiff(
      redirect === null ? tabTargetOfThread(shownTarget) : threadTabTarget(redirect),
      diff,
    );
  }
  return modalOpen ? null : withDiff(JSON.parse(page) as MiddleTabTarget | null, diff);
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

/** The thread a tab would show, which a draft has too. */
function threadRefOf(target: MiddleTabTarget): ScopedThreadRef | null {
  if (target.kind === "thread") return target;
  if (target.kind !== "draft") return null;
  const draft = useComposerDraftStore.getState().getDraftSession(target.draftId);
  return draft === null ? null : { environmentId: draft.environmentId, threadId: draft.threadId };
}

/** An unsent draft is on no list, so only its hidden twin (mid-send) conceals it. */
function isConcealed(
  tab: MiddleTab,
  concealed: ReadonlySet<string>,
  hidden: ReadonlySet<string>,
): boolean {
  const ref = threadRefOf(tab.target);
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
  return facts.flatMap(({ shell, lastVisitedAt, provider }, index) => {
    if (shell === null) return [];
    const visitedAt = resolveThreadLastVisitedAt(lastVisitedAt, localVisits[index]);
    const look: MiddleTabLook = {
      title: shell.title,
      status: threadStatus(shell, visitedAt),
      ...(provider === null ? {} : { provider }),
    };
    return [
      { key: `thread:${keys[index]}`, look },
      { key: `diff:thread:${keys[index]}`, look: { title: shell.title } },
    ];
  });
}

function useDraftLooks(tabs: ReadonlyArray<MiddleTab>) {
  const draftIds = tabs.flatMap((tab) => (tab.target.kind === "draft" ? [tab.target.draftId] : []));
  const providerKeys = useComposerDraftStore(
    useShallow((store) =>
      draftIds.map((draftId) => {
        const draft = store.getDraftSession(draftId);
        const instanceId = store.getComposerDraft(draftId)?.activeProvider;
        return draft === null || !instanceId
          ? null
          : JSON.stringify([draft.environmentId, draft.projectId, instanceId]);
      }),
    ),
  );
  const providers = useAtomValue(draftProvidersAtom(JSON.stringify(providerKeys)));
  return draftIds.flatMap((draftId, index) => {
    const provider = providers[index];
    return provider ? [{ key: middleTabKey({ kind: "draft", draftId }), look: { provider } }] : [];
  });
}

/** Mount once per window: follows the route & the lists. Navigates nowhere. */
export function useMiddleTabsSync(): void {
  const target = useRouteTarget();
  const tabs = useMiddleTabsStore((state) => state.tabs);
  const closed = useMiddleTabsStore((state) => state.closed);
  const looks = [...useThreadLooks(tabs), ...useDraftLooks(tabs)];
  const known = [...tabs, ...closed.map((entry) => entry.tab)];
  const knownThreadKeys = threadKeysOf(known).toSorted();
  const knownFacts = useAtomValue(threadFactsListAtom(JSON.stringify(knownThreadKeys)));
  const goneThreadKeys = knownThreadKeys.flatMap((key, index) =>
    knownFacts[index]?.gone === true ? [`thread:${key}`, `diff:thread:${key}`] : [],
  );
  const draftIds = known.flatMap((tab) =>
    tab.target.kind === "draft" ? [tab.target.draftId] : [],
  );
  const threadTarget = target?.kind === "thread" ? target : null;
  // as text, since typing in any composer updates this store
  const drafts = useComposerDraftStore((store) =>
    JSON.stringify({
      sent: draftIds.flatMap((id) => {
        const threadRef = store.getPromotedDraftRedirect(id);
        return threadRef === null ? [] : [[id, threadRef]];
      }),
      gone: draftIds.filter(
        (id) => store.getPromotedDraftRedirect(id) === null && store.getDraftSession(id) === null,
      ),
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
      gone: ReadonlyArray<DraftId>;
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
    if (target !== null) next = openMiddleTab(next, target);
    const goneKeys = [
      ...goneThreadKeys,
      ...gone.flatMap((draftId) => [
        middleTabKey({ kind: "draft", draftId }),
        middleTabKey({ kind: "draft", draftId, diff: true }),
      ]),
    ];
    // the open one stays until the route leaves it, which its own page decides
    const activeKey = target === null ? null : middleTabKey(target);
    if (goneKeys.length > 0) {
      next = forgetMiddleTabs(next, new Set(goneKeys.filter((key) => key !== activeKey)));
    }
    for (const { key, look } of looks) next = describeMiddleTab(next, key, look);
    if (next !== store) useMiddleTabsStore.setState(next);
  }, [drafts, input]);
}

/** Closes, reopens & switches tabs without reading any thread, for shortcuts & the palette. */
export function useMiddleTabActions() {
  const router = useRouter();
  const readActive = () =>
    findMiddleTab(
      useMiddleTabsStore.getState().tabs,
      withDiff(
        readRouteTarget(router.state.matches),
        router.state.location.state.middleDiff === true,
      ),
    );

  const go = (
    target: MiddleTabTarget | null,
    options: { readonly replace: boolean; readonly state?: HistoryState },
  ): Promise<void> => {
    const onPage = (pathname: string) => router.state.location.pathname === pathname;
    const state =
      target && "diff" in target && target.diff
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
  };

  const readShownTabs = () => withoutConcealed(useMiddleTabsStore.getState().tabs, (tab) => tab);

  /** Leaves the active tab first, so a page that refuses to be left keeps its tab. */
  const closeTabs = async (keys: ReadonlySet<string>, stayOn?: string): Promise<void> => {
    const active = readActive();
    if (active !== null && keys.has(active.key)) {
      const shown = readShownTabs();
      const next =
        stayOn === undefined
          ? middleTabAfterClosing(shown, active.key)
          : (shown.find((tab) => tab.key === stayOn) ?? null);
      await go(next?.target ?? null, { replace: true });
      if (readActive()?.key === active.key) return;
    }
    useMiddleTabsStore.getState().close(keys);
  };

  return {
    select: (tab: MiddleTab) => void go(tab.target, { replace: false }),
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
    reopen: (tab: MiddleTab, state: HistoryState): Promise<void> => {
      useMiddleTabsStore.getState().restore(tab.key);
      return go(tab.target, { replace: false, state });
    },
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
  readonly activeKey: string | null;
} {
  const target = useRouteTarget();
  const tabs = useMiddleTabsStore((state) => state.tabs);
  const concealed = useAtomValue(concealedThreadsAtom(sortedJson(threadKeysOf(tabs))));
  const hidden = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const activeKey = findMiddleTab(tabs, target)?.key ?? null;
  return {
    tabs: tabs.filter((tab) => tab.key === activeKey || !isConcealed(tab, concealed, hidden)),
    activeKey,
  };
}

/** For a page that finds its own thread missing, once it has left it. */
export const forgetThreadTab = (ref: ScopedThreadRef): void => {
  const key = middleTabKey(threadTabTarget(ref));
  useMiddleTabsStore.getState().forget(new Set([key, `diff:${key}`]));
};

/** For the pull request & issue pages, whose tabs read nothing themselves. */
export const describePageTab = (target: MiddleTabTarget, look: MiddleTabLook): void => {
  const store = useMiddleTabsStore.getState();
  const tab = findMiddleTab(store.tabs, target);
  if (tab !== null) store.describe(tab.key, look);
};

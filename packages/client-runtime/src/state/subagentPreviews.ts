import { type EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { OrchestrationV2ThreadShell } from "@456code/contracts/orchestrationV2";
import type {
  PreviewEvent,
  PreviewListResult,
  PreviewSessionSnapshot,
} from "@456code/contracts/preview";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { arrayElementsEqual, parseThreadKey, threadKey } from "./entities.ts";
import { sameData } from "./sameData.ts";

export interface SubagentPreviewGroup {
  readonly threadRef: ScopedThreadRef;
  /** Null until the subagent's shell is known. */
  readonly title: string | null;
  readonly needsHuman: boolean;
  readonly tabs: ReadonlyArray<PreviewSessionSnapshot>;
}

export interface SubagentPreviews {
  readonly loaded: boolean;
  /** Groups and tabs that wait for the user come first; otherwise both keep their order. */
  readonly groups: ReadonlyArray<SubagentPreviewGroup>;
}

export interface SubagentPreviewSummary {
  readonly count: number;
  readonly needsHumanCount: number;
}

type SubagentShell = Pick<OrchestrationV2ThreadShell, "id" | "title">;
type Tabs = Map<string, PreviewSessionSnapshot>;

const EMPTY_PREVIEWS: SubagentPreviews = { loaded: false, groups: [] };
// Covers switching threads back and forth. Longer, and every thread left behind reads its list
// again for each new thread that opens a tab.
const IDLE_TTL_MS = 30_000;
const MAX_REPLAY_EVENTS = 200;
const MAX_UNRELATED_THREADS = 500;

const tabKey = (tab: { readonly threadId: string; readonly tabId: string }) =>
  `${tab.threadId}\u0000${tab.tabId}`;

// Tab ids count up in base 36, so a longer one was opened later.
const byTabId = (left: PreviewSessionSnapshot, right: PreviewSessionSnapshot) =>
  left.tabId.length - right.tabId.length || (left.tabId < right.tabId ? -1 : 1);

const waitingFirst = <A>(items: ReadonlyArray<A>, waits: (item: A) => boolean) => [
  ...items.filter(waits),
  ...items.filter((item) => !waits(item)),
];

function applyEvent(tabs: Tabs, event: PreviewEvent): void {
  const key = tabKey(event);
  if (event.type === "closed") {
    tabs.delete(key);
  } else if (event.type === "failed") {
    const existing = tabs.get(key);
    if (existing === undefined) return;
    tabs.set(key, {
      ...existing,
      navStatus: {
        _tag: "LoadFailed",
        url: event.url,
        title: event.title,
        code: event.code,
        description: event.description,
        ...(event.download === undefined ? {} : { download: event.download }),
      },
      canGoBack: event.canGoBack ?? existing.canGoBack,
      canGoForward: event.canGoForward ?? existing.canGoForward,
      updatedAt: event.createdAt,
    });
  } else {
    tabs.set(key, event.snapshot);
  }
}

/** Keeps the held order, and the held snapshot of every tab that did not change. */
function reuseTabs(held: Tabs, next: Tabs): Tabs {
  const merged: Tabs = new Map();
  for (const [key, tab] of held) {
    const incoming = next.get(key);
    if (incoming !== undefined) merged.set(key, sameData(tab, incoming) ? tab : incoming);
  }
  for (const [key, tab] of next) if (!merged.has(key)) merged.set(key, tab);
  return merged;
}

function groupTabs(
  environmentId: EnvironmentId,
  previous: ReadonlyArray<SubagentPreviewGroup>,
  children: ReadonlyMap<string, string | null>,
  tabs: Tabs,
): ReadonlyArray<SubagentPreviewGroup> {
  const tabsByThread = new Map<string, PreviewSessionSnapshot[]>();
  for (const tab of tabs.values()) {
    const threadTabs = tabsByThread.get(tab.threadId);
    if (threadTabs === undefined) tabsByThread.set(tab.threadId, [tab]);
    else threadTabs.push(tab);
  }
  const groups: SubagentPreviewGroup[] = [];
  for (const [threadId, title] of children) {
    const threadTabs = tabsByThread.get(threadId);
    if (threadTabs === undefined) continue;
    const ordered = waitingFirst(threadTabs, (tab) => tab.needsHuman !== undefined);
    const held = previous.find((group) => group.threadRef.threadId === threadId);
    groups.push(
      held !== undefined && held.title === title && arrayElementsEqual(held.tabs, ordered)
        ? held
        : {
            threadRef: held?.threadRef ?? { environmentId, threadId: ThreadId.make(threadId) },
            title,
            needsHuman: ordered[0]?.needsHuman !== undefined,
            tabs: ordered,
          },
    );
  }
  const ordered = waitingFirst(groups, (group) => group.needsHuman);
  return arrayElementsEqual(previous, ordered) ? previous : ordered;
}

/**
 * Merges the list, the environment's events and the direct subagents' shells for one parent.
 * `applyShells` and `applyEvent` return true when the list must be read again.
 */
function makeSubagentPreviewTracker(parent: ScopedThreadRef) {
  let previews = EMPTY_PREVIEWS;
  let tabs: Tabs = new Map();
  // Direct subagents by thread id, with their last known title: finished ones leave the shells.
  const children = new Map<string, string | null>();
  // Threads whose first tab the list read in flight will place.
  const undecided = new Set<string>();
  // Threads whose first tab a failed read never placed; their shell asks for another read.
  const unplaced = new Set<string>();
  const unrelated = new Set<string>();
  let list: PreviewListResult | null = null;
  // Lists can land after events they predate; replay newer events on each list.
  let events: ReadonlyArray<PreviewEvent> = [];
  let serverEpoch: string | null = null;
  let revision = 0;

  const markUnrelated = (threadId: string) => {
    unrelated.add(threadId);
    const oldest = unrelated.values().next().value;
    if (unrelated.size > MAX_UNRELATED_THREADS && oldest !== undefined) unrelated.delete(oldest);
  };

  return {
    read: (): SubagentPreviews => {
      const loaded = list !== null;
      const groups = groupTabs(parent.environmentId, previews.groups, children, tabs);
      if (previews.loaded !== loaded || previews.groups !== groups) previews = { loaded, groups };
      return previews;
    },
    applyShells: (shells: ReadonlyArray<SubagentShell>): boolean => {
      let missedTabs = false;
      for (const shell of shells) {
        children.set(shell.id, shell.title);
        if (unrelated.delete(shell.id)) missedTabs = true;
        if (unplaced.delete(shell.id)) missedTabs = true;
      }
      return missedTabs;
    },
    applyList: (result: PreviewListResult): void => {
      if (result === list) return;
      if (list?.serverEpoch === result.serverEpoch && result.revision < list.revision) return;
      if (serverEpoch !== result.serverEpoch) {
        undecided.clear();
        unrelated.clear();
      }
      list = result;
      serverEpoch = result.serverEpoch;
      const listed = result.sessions
        .filter((session) => session.threadId !== parent.threadId)
        .sort(byTabId);
      for (const { threadId } of listed) {
        if (!children.has(threadId)) children.set(threadId, null);
      }
      for (const threadId of undecided) if (!children.has(threadId)) markUnrelated(threadId);
      undecided.clear();
      unplaced.clear();
      events = events.filter(
        (event) => event.serverEpoch === result.serverEpoch && event.revision > result.revision,
      );
      revision = events.at(-1)?.revision ?? result.revision;
      const next: Tabs = new Map(listed.map((session) => [tabKey(session), session]));
      for (const event of events) if (children.has(event.threadId)) applyEvent(next, event);
      tabs = reuseTabs(tabs, next);
    },
    listFailed: () => {
      for (const threadId of undecided) unplaced.add(threadId);
      undecided.clear();
    },
    applyEvent: (event: PreviewEvent): boolean => {
      const { threadId } = event;
      if (threadId === parent.threadId) return false;
      // A restarted server resets revisions; only a fresh list is authoritative.
      const restarted = serverEpoch !== null && event.serverEpoch !== serverEpoch;
      if (restarted) {
        undecided.clear();
        unrelated.clear();
        events = [];
      } else if (event.revision <= revision) {
        // The list missed this thread because its tab had already closed, which proves nothing.
        if (event.type === "closed") unrelated.delete(threadId);
        return false;
      }
      serverEpoch = event.serverEpoch;
      revision = event.revision;
      if (unrelated.has(threadId)) return false;
      events = [...events.slice(1 - MAX_REPLAY_EVENTS), event];
      if (children.has(threadId)) {
        tabs = new Map(tabs);
        applyEvent(tabs, event);
        return restarted;
      }
      if (event.type === "closed") undecided.delete(threadId);
      if (event.type !== "opened" || undecided.has(threadId)) return restarted;
      undecided.add(threadId);
      return true;
    },
  };
}

/** Browser tabs of a thread's direct subagents, from one list read and the shared event stream. */
export function createSubagentPreviewAtoms<EList, EEvents>(deps: {
  readonly preview: {
    readonly list: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: { readonly threadId: ThreadId; readonly includeSubagents: true };
    }) => Atom.Atom<AsyncResult.AsyncResult<PreviewListResult, EList>>;
    readonly events: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: Record<string, never>;
    }) => Atom.Atom<AsyncResult.AsyncResult<PreviewEvent, EEvents>>;
  };
  readonly directSubagentsAtom: (ref: ScopedThreadRef) => Atom.Atom<ReadonlyArray<SubagentShell>>;
  /** `mountAtom` of `createThreadFamilyAtoms`: loads the shells of finished subagents. */
  readonly mountFamilyAtom: (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    scope: string,
  ) => Atom.Atom<unknown>;
}) {
  const previewsAtom = Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    const { environmentId, threadId } = ref;
    const listAtom = deps.preview.list({
      environmentId,
      input: { threadId, includeSubagents: true },
    });
    const eventsAtom = deps.preview.events({ environmentId, input: {} });
    const shellsAtom = deps.directSubagentsAtom(ref);
    return Atom.make((get) => {
      const { registry } = get;
      const tracker = makeSubagentPreviewTracker(ref);
      let disposed = false;
      let sawLiveList = false;
      let releaseFamily: (() => void) | null = null;
      // Mounting writes an atom, so it waits out the build, which can run while React renders.
      const syncFamilyMount = () =>
        queueMicrotask(() => {
          if (disposed) return;
          const untitled = tracker.read().groups.some((group) => group.title === null);
          if (untitled && releaseFamily === null) {
            releaseFamily = registry.mount(
              deps.mountFamilyAtom(environmentId, threadId, "subagent-previews"),
            );
          } else if (!untitled) {
            releaseFamily?.();
            releaseFamily = null;
          }
        });
      const publish = () => {
        get.setSelf(tracker.read());
        syncFamilyMount();
      };
      get.addFinalizer(() => {
        disposed = true;
        releaseFamily?.();
      });
      get.subscribe(listAtom, (result) => {
        if (AsyncResult.isSuccess(result)) {
          sawLiveList = true;
          tracker.applyList(result.value);
          publish();
        } else if (!result.waiting) tracker.listFailed();
      });
      get.subscribe(eventsAtom, (result) => {
        if (!AsyncResult.isSuccess(result)) return;
        // Refreshing restarts a read in flight, so its answer is never older than this event.
        if (tracker.applyEvent(result.value)) get.refresh(listAtom);
        publish();
      });
      get.subscribe(shellsAtom, (shells) => {
        if (tracker.applyShells(shells)) get.refresh(listAtom);
        publish();
      });
      get.mount(listAtom);
      get.mount(eventsAtom);
      tracker.applyShells(get.once(shellsAtom));
      const cached = get.once(listAtom);
      if (AsyncResult.isSuccess(cached)) tracker.applyList(cached.value);
      if (!sawLiveList && !AsyncResult.isInitial(cached) && !cached.waiting) {
        queueMicrotask(() => {
          if (disposed || sawLiveList) return;
          const current = get.once(listAtom);
          if (!AsyncResult.isInitial(current) && !current.waiting) get.refresh(listAtom);
        });
      }
      syncFamilyMount();
      return tracker.read();
    }).pipe(Atom.setIdleTTL(IDLE_TTL_MS), Atom.withLabel(`subagent-previews:${key}`));
  });

  const summaryAtom = Atom.family((key: string) =>
    Atom.make((get): SubagentPreviewSummary => {
      const tabs = get(previewsAtom(key)).groups.flatMap((group) => group.tabs);
      return {
        count: tabs.length,
        needsHumanCount: tabs.filter((tab) => tab.needsHuman !== undefined).length,
      };
    }).pipe(
      Atom.withEquality<SubagentPreviewSummary>(
        (left, right) =>
          left.count === right.count && left.needsHumanCount === right.needsHumanCount,
      ),
      Atom.withLabel(`subagent-preview-summary:${key}`),
    ),
  );

  return {
    subagentPreviewsAtom: (ref: ScopedThreadRef) => previewsAtom(threadKey(ref)),
    /** How many tabs the subagents have open and how many wait for the user. */
    subagentPreviewSummaryAtom: (ref: ScopedThreadRef) => summaryAtom(threadKey(ref)),
  };
}

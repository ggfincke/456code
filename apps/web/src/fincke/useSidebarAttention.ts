// apps/web/src/fincke/useSidebarAttention.ts
// which threads both sidebar views lift into Needs you & Working, & the number on Needs you
import { toServerClock } from "@456code/client-runtime/clock";
import type { EnvironmentThreadShell } from "@456code/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@456code/client-runtime/environment";
import { effectiveSnoozed, threadWokeAt } from "@456code/client-runtime/state/thread-settled";
import {
  asLaunchingThread,
  createInboxReturnTracker,
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@456code/client-runtime/state/thread-inbox";
import { resolveThreadListSection } from "@456code/client-runtime/state/thread-list";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useEffectEvent, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { create } from "zustand";

import {
  resolveSidebarNeedsYouTier,
  resolveThreadLastVisitedAt,
  type SidebarNeedsYouTier,
  splitSidebarNeedsYouThreads,
  useSnoozeWakeClock,
} from "../components/Sidebar.logic";
import { usePromotingDraftThreadKeys } from "../composerDraftStore";
import { useClientSettings, useLegacySidebarEnabled } from "../hooks/useSettings";
import { useUiStateStore } from "../uiStateStore";
import { sidebarListedThreadsAtom } from "./sidebar-listed-threads";

/** One tracker for both sidebar views, so switching views keeps each thread's place. */
export const inboxReturns = createInboxReturnTracker();

export interface SidebarAttention {
  readonly needsYouThreads: readonly EnvironmentThreadShell[];
  readonly workingThreads: readonly EnvironmentThreadShell[];
  readonly snoozedThreads: readonly EnvironmentThreadShell[];
  readonly needsYouTierByKey: ReadonlyMap<string, SidebarNeedsYouTier>;
  /** Keys of every thread in the three groups. The same object while its contents don't change. */
  readonly liftedKeys: ReadonlySet<string>;
}

/**
 * The open thread keeps the tier it was opened with until the route moves on, since opening it
 * records the visit that would otherwise drop it out of Needs you.
 */
export interface NeedsYouHold {
  readonly routeKey: string | null;
  readonly tier: SidebarNeedsYouTier | null;
}

/** Where a row was when its rename began. Moving a focused title field would end the rename. */
export interface RenameHold {
  readonly key: string;
  readonly tier: SidebarNeedsYouTier | null;
  readonly working: boolean;
}

interface TierInput {
  readonly now: string;
  readonly localLastVisitedAtByKey: Readonly<Record<string, string>>;
}

const keyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

/** Returns `hold` itself while it still applies, so a caller can compare before setting state. */
export function nextNeedsYouHold(
  hold: NeedsYouHold | null,
  routeKey: string | null,
  tierByKey: ReadonlyMap<string, SidebarNeedsYouTier>,
): NeedsYouHold {
  const tier = routeKey === null ? null : (tierByKey.get(routeKey) ?? null);
  return hold?.routeKey === routeKey && (hold.tier === null || hold.tier === tier)
    ? hold
    : { routeKey, tier };
}

export function nextRenameHold(
  hold: RenameHold | null,
  key: string | null,
  tierByKey: ReadonlyMap<string, SidebarNeedsYouTier>,
  isWorking: boolean,
): RenameHold | null {
  if (key === null) return null;
  return hold?.key === key ? hold : { key, tier: tierByKey.get(key) ?? null, working: isWorking };
}

// only while a view is mounted, so a hold never outlives a closed sidebar
let mountedNeedsYouHold: NeedsYouHold | null = null;

/** The hold for this view, starting from the other view's when the user switches between them. */
export function useNeedsYouHold() {
  const [hold, setHold] = useState(() => mountedNeedsYouHold);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the hold to the other sidebar view, which mounts in the commit that unmounts this one
  useLayoutEffect(() => {
    mountedNeedsYouHold = hold;
    return () => {
      mountedNeedsYouHold = null;
    };
  }, [hold]);
  return [hold, setHold] as const;
}

function needsYouTier(thread: EnvironmentThreadShell, key: string, input: TierInput) {
  const lastVisitedAt = resolveThreadLastVisitedAt(
    thread.lastVisitedAt,
    input.localLastVisitedAtByKey[key],
  );
  return resolveSidebarNeedsYouTier(
    { ...thread, lastVisitedAt },
    threadWokeAt(thread, { now: input.now }),
  );
}

/**
 * Activity's split. Active threads that need the user leave Active, & a thread listed in Pinned
 * leaves it only while an approval or question waits. Both lists arrive in their own order.
 */
export function liftActivityThreads(
  input: TierInput & {
    readonly pinnedThreads: readonly EnvironmentThreadShell[];
    readonly activeThreads: readonly EnvironmentThreadShell[];
    readonly needsYouHold: NeedsYouHold | null;
    readonly renameHold: RenameHold | null;
  },
) {
  const { pinnedThreads, activeThreads, needsYouHold, renameHold } = input;
  const needsYouTierByKey = new Map<string, SidebarNeedsYouTier>();
  // opening a thread never clears a request, so a pin needs no hold & goes back once answered
  const pins = splitSidebarNeedsYouThreads(pinnedThreads, (thread) => {
    const key = keyOf(thread);
    const tier = renameHold?.key === key ? renameHold.tier : needsYouTier(thread, key, input);
    if (tier !== "request") return null;
    needsYouTierByKey.set(key, tier);
    return tier;
  });
  const liftedPinKeys = new Set(needsYouTierByKey.keys());
  const { needsYou, rest } = splitSidebarNeedsYouThreads(
    [...pins.needsYou, ...activeThreads],
    (thread) => {
      const key = keyOf(thread);
      if (liftedPinKeys.has(key)) return "request";
      const tier =
        renameHold?.key === key
          ? renameHold.tier
          : (needsYouTier(thread, key, input) ??
            (needsYouHold?.routeKey === key ? needsYouHold.tier : null));
      if (tier !== null) needsYouTierByKey.set(key, tier);
      return tier;
    },
  );
  return {
    pinnedThreads: pins.rest,
    needsYouThreads: needsYou,
    activeThreads: rest,
    needsYouTierByKey,
    liftedPinKeys,
  };
}

/**
 * A drop orders only the pins on screen. This puts each lifted pin back below the pin it
 * followed, so the drop can't take its place. `moved` are the rows the drag carries.
 */
export function restoreLiftedPins(
  dropped: readonly string[],
  pinnedKeys: readonly string[],
  liftedPinKeys: ReadonlySet<string>,
  moved: ReadonlySet<string>,
): readonly string[] {
  if (liftedPinKeys.size === 0) return dropped;
  const drawn = pinnedKeys.filter((key) => !liftedPinKeys.has(key));
  if (drawn.length === dropped.length && drawn.every((key, index) => key === dropped[index])) {
    return pinnedKeys;
  }
  const order = [...dropped];
  let above: string | null = null;
  for (const key of pinnedKeys) {
    if (liftedPinKeys.has(key)) {
      order.splice(above === null ? 0 : order.indexOf(above) + 1, 0, key);
      above = key;
    } else if (!moved.has(key) && order.includes(key)) above = key;
  }
  return order;
}

/**
 * The pin that holds a drawn row's place. A group sits where its first pinned member does, which
 * can be one that is lifted. `moved` are the rows the drag carries.
 */
export function resolvePinnedPlace(
  key: string | null,
  pinnedKeys: readonly string[],
  moved: ReadonlySet<string>,
  groupOf: (key: string) => string | undefined,
): string | null {
  const group = key === null ? undefined : groupOf(key);
  if (group === undefined) return key;
  return pinnedKeys.find((pin) => !moved.has(pin) && groupOf(pin) === group) ?? key;
}

/** What Projects lifts. Tiers come first, so only the lifted threads are sorted. */
function deriveSidebarAttention(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly workingEnabled: boolean;
  readonly localLastVisitedAtByKey: Readonly<Record<string, string>>;
  readonly needsYouHold: NeedsYouHold | null;
  readonly renameHold: RenameHold | null;
  /** The wake clock & tracker version: this reads both, so a new key derives it again. */
  readonly clockKey: string;
}) {
  const { threads, workingEnabled, needsYouHold, renameHold } = input;
  const now = new Date().toISOString();
  const tierInput = { now, localLastVisitedAtByKey: input.localLastVisitedAtByKey };
  // the tracker gives pinned threads no grace, but Projects lists them in Working like any other
  const observation = inboxReturns.observe(
    workingEnabled
      ? threads.map((thread) => (thread.pinnedAt == null ? thread : { ...thread, pinnedAt: null }))
      : null,
  );
  const needsYouTierByKey = new Map<string, SidebarNeedsYouTier>();
  const needsYou: EnvironmentThreadShell[] = [];
  const working: EnvironmentThreadShell[] = [];
  const snoozed: EnvironmentThreadShell[] = [];
  for (const thread of threads) {
    const key = keyOf(thread);
    const isSnoozed = effectiveSnoozed(thread, { now });
    let tier: SidebarNeedsYouTier | null = null;
    let isWorking = false;
    if (renameHold?.key === key) ({ tier, working: isWorking } = renameHold);
    else {
      const section = resolveThreadListSection({
        snoozed: isSnoozed,
        settled: thread.settledOverride === "settled",
        pinned: false,
        working: observation.isWorking(thread),
      });
      isWorking = section === "working";
      if (section === "active") {
        tier =
          needsYouTier(thread, key, tierInput) ??
          (needsYouHold?.routeKey === key ? needsYouHold.tier : null);
      }
    }
    if (tier !== null) {
      needsYouTierByKey.set(key, tier);
      needsYou.push(thread);
    } else if (isWorking && workingEnabled) working.push(thread);
    else if (isSnoozed) snoozed.push(thread);
  }
  // a group sorts as one block in Activity; here each member stands alone & sorts by its own return
  const ungrouped = new Map(
    needsYou.map((thread) => [thread.group ? { ...thread, group: null } : thread, thread] as const),
  );
  const { needsYou: needsYouThreads } = splitSidebarNeedsYouThreads(
    sortInboxThreadsByReturn([...ungrouped.keys()], observation.returnedAt).map((thread) =>
      ungrouped.get(thread)!,
    ),
    (thread) => needsYouTierByKey.get(keyOf(thread)) ?? null,
  );
  return {
    needsYouThreads,
    workingThreads: sortWorkingThreadsBySend(working),
    // soonest wake first, like Activity's shelf
    snoozedThreads: snoozed.toSorted(
      (left, right) => Date.parse(left.snoozedUntil ?? "") - Date.parse(right.snoozedUntil ?? ""),
    ),
    needsYouTierByKey,
  };
}

const sameKeys = (left: ReadonlySet<string>, right: ReadonlySet<string>) =>
  left.size === right.size && [...left].every((key) => right.has(key));

/** What the Projects view lists outside its folders. */
export function useSidebarAttention(input: {
  /** Listed, unarchived, unsettled. */
  readonly threads: readonly EnvironmentThreadShell[];
  readonly routeThreadKey: string | null;
  /** A row being renamed keeps its place until the rename ends. */
  readonly renamingThreadKey: string | null;
}): SidebarAttention {
  const { routeThreadKey, renamingThreadKey } = input;
  const workingEnabled = useClientSettings((settings) => settings.sidebarWorkingShelfEnabled);
  const localLastVisitedAtByKey = useUiStateStore((state) => state.threadLastVisitedAtById);
  const promotingKeys = usePromotingDraftThreadKeys();
  const threads =
    promotingKeys.length === 0
      ? input.threads
      : input.threads.map((thread) =>
          promotingKeys.includes(keyOf(thread)) ? asLaunchingThread(thread) : thread,
        );
  const returnsVersion = useSyncExternalStore(inboxReturns.subscribe, inboxReturns.getSnapshot);
  const wakeClock = useSnoozeWakeClock(threads);
  const [needsYouHold, setNeedsYouHold] = useNeedsYouHold();
  const [renameHold, setRenameHold] = useState<RenameHold | null>(null);
  const attention = deriveSidebarAttention({
    threads,
    workingEnabled,
    localLastVisitedAtByKey,
    needsYouHold,
    renameHold,
    clockKey: `${wakeClock}:${returnsVersion}`,
  });
  const { needsYouThreads, workingThreads, snoozedThreads, needsYouTierByKey } = attention;
  const nextRoute = nextNeedsYouHold(needsYouHold, routeThreadKey, needsYouTierByKey);
  if (nextRoute !== needsYouHold) setNeedsYouHold(nextRoute);
  const nextRename = nextRenameHold(
    renameHold,
    renamingThreadKey,
    needsYouTierByKey,
    workingThreads.some((thread) => keyOf(thread) === renamingThreadKey),
  );
  if (nextRename !== renameHold) setRenameHold(nextRename);

  const freshKeys = new Set([...needsYouThreads, ...workingThreads, ...snoozedThreads].map(keyOf));
  const [heldKeys, setHeldKeys] = useState<ReadonlySet<string>>(freshKeys);
  const liftedKeys = sameKeys(heldKeys, freshKeys) ? heldKeys : freshKeys;
  if (liftedKeys !== heldKeys) setHeldKeys(liftedKeys);

  usePublishNeedsYou(needsYouThreads);
  return { needsYouThreads, workingThreads, snoozedThreads, needsYouTierByKey, liftedKeys };
}

// null while no sidebar view is mounted
const useShownNeedsYouStore = create<{
  readonly threads: readonly EnvironmentThreadShell[] | null;
}>()(() => ({ threads: null }));

/** The sidebar view on screen publishes its section, so the strip's number equals its header's. */
export function usePublishNeedsYou(threads: readonly EnvironmentThreadShell[]) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes this view's Needs you rows to the module store the icon strip & the narrow badge read
  useLayoutEffect(() => {
    useShownNeedsYouStore.setState({ threads });
    return () => useShownNeedsYouStore.setState({ threads: null });
  }, [threads]);
}

const useNeedsYouRevealStore = create<{ readonly pending: boolean }>()(() => ({ pending: false }));

/** Asks the sidebar view on screen, or the next one to mount, to bring Needs you into view. */
export function requestNeedsYouReveal() {
  useNeedsYouRevealStore.setState({ pending: true });
}

/** Each sidebar view answers the request once, by expanding & scrolling to its Needs you. */
export function useNeedsYouReveal(reveal: () => void) {
  const pending = useNeedsYouRevealStore((state) => state.pending);
  const onReveal = useEffectEvent(reveal);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the list for a request that can arrive before this view mounts, as when a phone's sheet opens
  useEffect(() => {
    if (!pending) return;
    useNeedsYouRevealStore.setState({ pending: false });
    onReveal();
  }, [pending]);
}

const NO_THREADS: readonly EnvironmentThreadShell[] = [];
const NO_VISITS: Readonly<Record<string, string>> = {};
const noThreadsAtom = Atom.make(NO_THREADS);

function deriveUnshownNeedsYou(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly localLastVisitedAtByKey: Readonly<Record<string, string>>;
  readonly pinsWaitOnlyForRequests: boolean;
  /** The wake clock: this reads the time, so a wake derives it again. */
  readonly clockKey: number;
}): readonly EnvironmentThreadShell[] {
  const now = new Date().toISOString();
  return splitSidebarNeedsYouThreads(input.threads, (thread) => {
    if (effectiveSnoozed(thread, { now })) return null;
    const tier = needsYouTier(thread, keyOf(thread), {
      now,
      localLastVisitedAtByKey: input.localLastVisitedAtByKey,
    });
    return input.pinsWaitOnlyForRequests && thread.pinnedAt != null && tier !== "request"
      ? null
      : tier;
  }).needsYou;
}

// a narrow window mounts no sidebar until its sheet first opens, & Settings replaces it
function useUnshownNeedsYou(enabled: boolean): readonly EnvironmentThreadShell[] {
  const threads = useAtomValue(enabled ? sidebarListedThreadsAtom : noThreadsAtom);
  const localLastVisitedAtByKey = useUiStateStore((state) =>
    enabled ? state.threadLastVisitedAtById : NO_VISITS,
  );
  const projectsView = useLegacySidebarEnabled();
  const clockKey = useSnoozeWakeClock(threads);
  return deriveUnshownNeedsYou({
    threads,
    localLastVisitedAtByKey,
    pinsWaitOnlyForRequests: !projectsView,
    clockKey,
  });
}

/** The threads in Needs you, whether or not a sidebar is mounted. */
export function useNeedsYouThreads(): readonly EnvironmentThreadShell[] {
  const shown = useShownNeedsYouStore((state) => state.threads);
  const unshown = useUnshownNeedsYou(shown === null);
  return shown ?? unshown;
}

// a thread that began to wait this recently is news; anything older came w/ a load or a reconnect
const ARRIVAL_WINDOW_MS = 15_000;
const NO_KEYS: ReadonlySet<string> = new Set();

const justChanged = (thread: EnvironmentThreadShell) =>
  toServerClock(thread.environmentId, Date.now()) - Date.parse(thread.updatedAt) <
  ARRIVAL_WINDOW_MS;

/** Goes up each time another thread starts to need the user while the count is on screen. */
export function useNeedsYouArrivals(): number {
  const threads = useNeedsYouThreads();
  const [seen, setSeen] = useState({ keys: NO_KEYS, arrivals: 0 });
  const keys = new Set(threads.map(keyOf));
  if (sameKeys(seen.keys, keys)) return seen.arrivals;
  const arrived = threads.some((thread) => !seen.keys.has(keyOf(thread)) && justChanged(thread));
  const next = { keys, arrivals: seen.arrivals + (arrived ? 1 : 0) };
  setSeen(next);
  return next.arrivals;
}

/** The number on Needs you, for the icon strip. Renders only when the number changes. */
export function useNeedsYouCount(): number {
  const shown = useShownNeedsYouStore((state) => state.threads?.length ?? null);
  const unshown = useUnshownNeedsYou(shown === null);
  return shown ?? unshown.length;
}

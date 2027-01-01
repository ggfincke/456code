// packages/client-runtime/src/state/threadVisits.ts
// tracks visible thread visits and retains the watermark from before each open

import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type {
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadProjection,
} from "@456code/contracts/orchestrationV2";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import * as EnvironmentRegistry from "../connection/registry.ts";
import { visitThread, type VisitThreadInput } from "../operations/commands.ts";
import type { ThreadVisitWindow } from "../sinceYouLeft.ts";
import { parseThreadKey, threadKey } from "./entities.ts";
import * as EnvironmentSessions from "./environmentSessions.ts";
import * as EnvironmentShells from "./environmentShells.ts";
import { type AtomCommand, runAtomCommand } from "./runtime.ts";
import type { createEnvironmentThreadDetailAtoms } from "./threadDetail.ts";
import { selectThreadShell } from "./threadShell.ts";
import { type ThreadOpenLedger, ThreadOpens } from "./threadSearch.ts";

// During an active turn the thread's updatedAt advances several times per
// second, and every server-side visit is a full command dispatch plus a
// broadcast to all shell subscribers. Unseen completions and wakes still send at once.
export const VISIT_DISPATCH_THROTTLE_MS = 60_000;
export const VISIT_RETRY_THROTTLE_MS = 10_000;

const IDLE_TRACKER: Atom.Atom<ThreadVisitWindow | null> = Atom.make(null).pipe(
  Atom.withLabel("thread-visit-tracker:idle"),
);

interface VisitedShell {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly updatedAt: string;
  readonly lastVisitedAt?: string | null | undefined;
  readonly opens?:
    | {
        readonly openedAt: number;
        readonly scoredAt?: number | undefined;
        readonly score?: number;
      }
    | null
    | undefined;
  readonly latestRun: { readonly completedAt: string | null } | null;
  /**
   * When a wake the user is looking at took effect. Any wake newer than
   * `lastVisitedAt` bypasses the streaming throttle (and advances the watermark
   * when later than `updatedAt`) so leaving clears Woke cleanly.
   */
  readonly wokeAt?: string | null | undefined;
}

export interface ThreadVisitTrackerOptions {
  readonly threadOpens: ThreadOpenLedger;
  readonly threadShellAtom: (ref: ScopedThreadRef) => Atom.Atom<VisitedShell | null>;
  readonly sessionGenerationAtom: (environmentId: EnvironmentId) => Atom.Atom<number>;
  readonly visit: AtomCommand<
    { readonly environmentId: EnvironmentId; readonly input: VisitThreadInput },
    unknown,
    unknown
  >;
  /**
   * Servers without visit tracking leave `lastVisitedAt` undefined; a client
   * that keeps its own watermark for them records the visit here instead.
   */
  readonly markLocalVisit?: (ref: ScopedThreadRef, visitedAt: string) => void;
  /**
   * Whether the user can see the thread right now. While false, nothing is
   * recorded; the open and the watermark catch up when it turns true.
   */
  readonly viewingAtom?: Atom.Atom<boolean> | ((ref: ScopedThreadRef) => Atom.Atom<boolean>);
  /** Only a reader of the timeline needs to capture the previous visit. */
  readonly threadDetails?: Pick<
    ReturnType<typeof createEnvironmentThreadDetailAtoms>,
    "statusAtom" | "stateAtom"
  >;
}

type VisitTarget = { readonly environmentId: EnvironmentId; readonly input: VisitThreadInput };

interface BeforeVisit {
  seenAtMs: number | null;
  /** Visit times this client asked for, and whether only opens asked for each. */
  readonly requested: Map<number, boolean>;
  opensSent: number;
  firstOpenSentAt: number;
}

function beforeVisit(): BeforeVisit {
  return { seenAtMs: null, requested: new Map(), opensSent: 0, firstOpenSentAt: Infinity };
}

function noteRequest(before: BeforeVisit, input: VisitThreadInput, now: number) {
  const visitedAtMs = Date.parse(input.visitedAt);
  const opened = input.opened === true;
  before.requested.set(visitedAtMs, opened && before.requested.get(visitedAtMs) !== false);
  if (!opened) return;
  before.opensSent += 1;
  before.firstOpenSentAt = Math.min(before.firstOpenSentAt, now);
}

/**
 * Every device asks for the thread's `updatedAt`, so a time only our opens asked for is somebody
 * else's if the last recorded open predates ours. The first visit counts only if somebody else's
 * open is certain, since the first dispatch seeds `lastVisitedAt` and our own open can keep that.
 * Each span stays on one clock, so skew between them doesn't matter.
 */
function noteVisit(
  before: BeforeVisit,
  visitedAtMs: number | null,
  opens: VisitedShell["opens"],
  updatedAtMs: number,
  now: number,
) {
  if (visitedAtMs === null) return;
  const sinceFirstOpen = now - before.firstOpenSentAt;
  const noneLanded = opens ? updatedAtMs - opens.openedAt > sinceFirstOpen : false;
  const onlyOpens = before.requested.get(visitedAtMs);
  if (onlyOpens !== undefined && !(onlyOpens && noneLanded)) return;
  if (before.seenAtMs === null) {
    if (!opens) return;
    const recorded = Math.max(opens.score ?? 1, opens.scoredAt === undefined ? 1 : 2);
    const openedFor = updatedAtMs - (opens.scoredAt ?? opens.openedAt);
    if (recorded <= before.opensSent && !(openedFor > sinceFirstOpen)) return;
  }
  before.seenAtMs = Math.max(before.seenAtMs ?? 0, visitedAtMs);
}

function noteShell(before: BeforeVisit, shell: VisitedShell, now: number) {
  const visitedAtMs = shell.lastVisitedAt ? Date.parse(shell.lastVisitedAt) : null;
  noteVisit(before, visitedAtMs, shell.opens, Date.parse(shell.updatedAt), now);
}

interface PaletteOpen {
  readonly key: string;
  readonly shell: VisitedShell;
  readonly input: VisitThreadInput;
  readonly sentAt: number;
}

const paletteOpens = new WeakMap<AtomRegistry.AtomRegistry, PaletteOpen>();

/** Both palettes send their search pick through this command before mounting a tracker. */
export function withThreadVisitCapture<A, E>(
  command: AtomCommand<VisitTarget, A, E>,
  snapshotAtom: (environmentId: EnvironmentId) => Atom.Atom<OrchestrationV2ShellSnapshot | null>,
): AtomCommand<VisitTarget, A, E> {
  return {
    label: command.label,
    run(registry, target) {
      const { environmentId, input } = target;
      if (input.opened && input.searchQuery !== undefined) {
        const ref = { environmentId, threadId: input.threadId };
        const shell = selectThreadShell(registry.get(snapshotAtom(environmentId)), ref);
        if (shell) {
          // oxlint-disable-next-line effecttsgo/global-date -- atom commands run outside an effect runtime
          const sentAt = Date.now();
          paletteOpens.set(registry, { key: threadKey(ref), shell, input, sentAt });
        }
      }
      return command.run(registry, target);
    },
  };
}

interface PreviousView {
  readonly leftAt: number;
  readonly seenThrough: number;
  readonly window: ThreadVisitWindow | null;
}

interface PendingView {
  readonly leftAt: number;
  readonly before: BeforeVisit;
  readonly previous: PreviousView | undefined;
}

function liveWindow(
  before: BeforeVisit,
  projection: OrchestrationV2ThreadProjection,
  previous: PreviousView | undefined,
  now: number,
): ThreadVisitWindow | null {
  const { lastVisitedAt, opens } = projection.thread;
  const shownAtMs = DateTime.toEpochMillis(projection.updatedAt);
  const liveVisit = lastVisitedAt && DateTime.toEpochMillis(lastVisitedAt);
  noteVisit(before, liveVisit, opens, shownAtMs, now);
  if (before.seenAtMs === null) return null;
  const seenAtMs = Math.max(previous?.seenThrough ?? 0, before.seenAtMs);
  if (!(seenAtMs < shownAtMs)) return null;
  const streamingMessageIds = new Set<string>();
  for (const { item } of projection.visibleTurnItems) {
    if (
      item.type === "assistant_message" &&
      item.streaming &&
      DateTime.toEpochMillis(item.updatedAt) > seenAtMs
    ) {
      streamingMessageIds.add(item.messageId);
    }
  }
  return {
    seenAtMs,
    shownAtMs,
    elapsedMs: Math.max(0, now - (previous?.leftAt ?? seenAtMs)),
    streamingMessageIds,
  };
}

function trackWindow(
  get: Atom.AtomContext,
  ref: ScopedThreadRef,
  details: NonNullable<ThreadVisitTrackerOptions["threadDetails"]>,
  previousViews: Map<string, PreviousView | PendingView>,
  now: () => number,
) {
  const { registry } = get;
  const key = threadKey(ref);
  const status = details.statusAtom(ref);
  const state = details.stateAtom(ref);
  let previous: PreviousView | undefined;
  let current: ThreadVisitWindow | null = null;
  let before: BeforeVisit | undefined;
  let visible = false;
  let frozen = false;
  let reuse = false;
  let seenThrough: string | undefined;
  let initialized = false;
  const publish = (value: ThreadVisitWindow | null) => {
    if (current === value) return;
    current = value;
    if (initialized) get.setSelf(value);
  };
  const freeze = () => {
    if (frozen || !visible || !before || registry.get(status) !== "live") return;
    const projection = Option.getOrNull(registry.get(state).data);
    if (!projection) return;
    const shellUpdatedAtMs = seenThrough ? Date.parse(seenThrough) : NaN;
    const baseline = Math.max(previous?.seenThrough ?? 0, before.seenAtMs ?? 0);
    if (
      !reuse &&
      baseline > 0 &&
      !Number.isNaN(shellUpdatedAtMs) &&
      shellUpdatedAtMs > baseline &&
      DateTime.toEpochMillis(projection.updatedAt) <= baseline
    ) {
      return;
    }
    frozen = true;
    publish(reuse && previous ? previous.window : liveWindow(before, projection, previous, now()));
  };
  const leave = () => {
    if (!visible) return;
    visible = false;
    if (frozen) {
      previousViews.set(key, {
        leftAt: now(),
        seenThrough: seenThrough ? Date.parse(seenThrough) : 0,
        window: current,
      });
    } else if (reuse && previous) {
      previousViews.set(key, { ...previous, leftAt: now() });
    } else if (before) {
      // a visit can echo before detail sync finishes, even across an unmount
      previousViews.set(key, { leftAt: now(), before, previous });
    }
    frozen = false;
  };
  get.subscribe(status, freeze);
  get.subscribe(state, freeze);
  get.addFinalizer(leave);
  return {
    update(viewing: boolean, shell: VisitedShell | null) {
      if (!viewing) return leave();
      if (!visible) {
        visible = true;
        const pick = paletteOpens.get(registry);
        const saved = previousViews.get(key);
        previous = saved && "before" in saved ? saved.previous : saved;
        const recent =
          saved && now() - saved.leftAt < VISIT_DISPATCH_THROTTLE_MS ? saved : undefined;
        reuse = recent !== undefined && "window" in recent;
        before = saved && "before" in saved ? saved.before : undefined;
        // an open we left before it went live is still ours, not proof of another reader
        if (!recent && (previous || before?.seenAtMs !== null)) before = undefined;
        if (pick?.key === key) {
          paletteOpens.delete(registry);
          before ??= beforeVisit();
          noteShell(before, pick.shell, pick.sentAt);
          noteRequest(before, pick.input, pick.sentAt);
        }
        if (!reuse || registry.get(status) !== "live") publish(null);
      }
      if (!shell) return;
      seenThrough = shell.updatedAt;
      if (frozen) return;
      // A view that showed no line says nothing about activity since it closed.
      if (reuse && previous?.window === null && Date.parse(shell.updatedAt) > previous.seenThrough)
        reuse = false;
      before ??= beforeVisit();
      noteShell(before, shell, now());
      freeze();
    },
    sent(input: VisitThreadInput) {
      if (!frozen && before) noteRequest(before, input, now());
    },
    initial() {
      initialized = true;
      return current;
    },
  };
}

interface ThreadVisitTrackerHooks {
  readonly ref: ScopedThreadRef;
  readonly threadOpens: ThreadOpenLedger;
  readonly now: () => number;
  /** Runs `run` after `delayMs`; the returned function cancels it. */
  readonly schedule: (delayMs: number, run: () => void) => () => void;
  readonly shell: () => VisitedShell | null;
  readonly sessionGeneration: () => number;
  readonly viewing: () => boolean;
  readonly capture?: ((viewing: boolean, shell: VisitedShell | null) => void) | undefined;
  /** Sends the visit; `done` hears whether the server accepted it. */
  readonly send: (
    target: { readonly environmentId: EnvironmentId; readonly input: VisitThreadInput },
    done: (accepted: boolean) => void,
    onInvoked?: (generation: number) => void,
    onCancelled?: () => void,
  ) => void;
  readonly markLocalVisit?: ((ref: ScopedThreadRef, visitedAt: string) => void) | undefined;
}

/**
 * The tracker both forms share. Starting it records the open; `update` runs whenever the shell,
 * the session generation or the viewing flag changes, and `stop` ends it.
 */
function startThreadVisitTracker(hooks: ThreadVisitTrackerHooks) {
  const { ref } = hooks;
  // Showing the thread is the open, whether or not its shell has arrived;
  // the shell only decides when the server hears about it.
  // Recorded even when the server cannot take opens, so recents follow
  // it. A palette pick already sent the open with its query.
  let openPending = hooks.threadOpens.claim(ref.environmentId, ref.threadId, hooks.now());
  // Dedupe per watermark: the shell updates again before the command's echo
  // lands. It also keeps a mark-unread on the open thread sticky, since the
  // rewind leaves updatedAt untouched.
  let lastDispatchedUpdatedAt: string | null = null;
  let lastAcceptedUpdatedAt: string | null = null;
  let retryPending = false;
  let pendingOpenConfirmation: {
    readonly openedAtBefore: number | null;
    readonly alreadySeenBefore: boolean;
  } | null = null;
  let lastDispatchGeneration = hooks.sessionGeneration();
  let active = true;
  let lastDispatchAt = 0;
  let cancelTimer: (() => void) | undefined;
  const clearTimer = () => {
    if (cancelTimer === undefined) return;
    cancelTimer();
    cancelTimer = undefined;
  };

  const accept = (visitedAt: string) => {
    const visitedAtMs = Date.parse(visitedAt);
    if (Number.isNaN(visitedAtMs)) return;
    if (lastAcceptedUpdatedAt === null || visitedAtMs > Date.parse(lastAcceptedUpdatedAt))
      lastAcceptedUpdatedAt = visitedAt;
  };

  const openAdvanced = (currentShell: VisitedShell | null, openedAtBefore: number | null) => {
    const currentOpenedAt = currentShell?.opens?.openedAt ?? null;
    return (
      currentOpenedAt !== null && (openedAtBefore === null || currentOpenedAt > openedAtBefore)
    );
  };

  // A lost-ack open followed by a mark-unread looks like another device's open of an
  // older shell; only the server's rewind to 1ms before the latest completion tells them apart.
  const markedUnread = (currentShell: VisitedShell | null) => {
    const completedAt = currentShell?.latestRun?.completedAt;
    const lastVisitedAt = currentShell?.lastVisitedAt;
    return (
      completedAt != null &&
      lastVisitedAt != null &&
      Date.parse(lastVisitedAt) === Date.parse(completedAt) - 1
    );
  };

  const openConfirmedByShell = (
    currentShell: VisitedShell | null,
    baseline: { readonly openedAtBefore: number | null; readonly alreadySeenBefore: boolean },
    targetVisitedAtMs: number,
  ) =>
    openAdvanced(currentShell, baseline.openedAtBefore) ||
    (!baseline.alreadySeenBefore &&
      lastAcceptedUpdatedAt !== null &&
      Date.parse(lastAcceptedUpdatedAt) >= targetVisitedAtMs);

  const dispatch = (
    shell: VisitedShell,
    visitedAt: string,
    opened: boolean,
    requestVisitedAt = visitedAt,
  ) => {
    clearTimer();
    retryPending = false;
    if (opened) pendingOpenConfirmation = null;
    const visitedAtMs = Date.parse(visitedAt);
    const alreadySeenBefore =
      !Number.isNaN(visitedAtMs) &&
      ((lastAcceptedUpdatedAt !== null && Date.parse(lastAcceptedUpdatedAt) >= visitedAtMs) ||
        (shell.lastVisitedAt != null && Date.parse(shell.lastVisitedAt) >= visitedAtMs));
    const openedAtBefore = shell.opens?.openedAt ?? null;
    lastDispatchedUpdatedAt = visitedAt;
    lastDispatchAt = hooks.now();
    lastDispatchGeneration = hooks.sessionGeneration();
    hooks.send(
      {
        environmentId: shell.environmentId,
        input: {
          threadId: shell.id,
          visitedAt: requestVisitedAt,
          ...(opened ? { opened: true } : {}),
        },
      },
      (accepted) => {
        if (!active) return;
        if (accepted) {
          accept(requestVisitedAt);
          return;
        }
        const currentShell = hooks.shell();
        const baseline = { openedAtBefore, alreadySeenBefore };
        const openConfirmed = !opened || openConfirmedByShell(currentShell, baseline, visitedAtMs);
        const watermarkConfirmed =
          lastAcceptedUpdatedAt !== null && Date.parse(lastAcceptedUpdatedAt) >= visitedAtMs;
        // Keep acceptance across a subsequent mark-unread, even if the ack was lost.
        if (openConfirmed && watermarkConfirmed) return;
        if (opened && openAdvanced(currentShell, openedAtBefore) && markedUnread(currentShell))
          return;
        if (lastDispatchedUpdatedAt !== visitedAt) return;
        if (opened && !openConfirmed) {
          openPending = true;
          pendingOpenConfirmation = baseline;
        }
        retryPending = true;
        onShell(currentShell);
      },
      (generation) => {
        if (!active) return;
        lastDispatchAt = hooks.now();
        lastDispatchGeneration = generation;
      },
      () => {
        if (!active) return;
        if (lastDispatchedUpdatedAt !== visitedAt) return;
        lastDispatchedUpdatedAt = null;
        if (opened) {
          openPending = true;
          pendingOpenConfirmation = { openedAtBefore, alreadySeenBefore };
        }
      },
    );
  };

  const onShell = (shell: VisitedShell | null) => {
    clearTimer();
    const viewing = hooks.viewing();
    hooks.capture?.(viewing, shell);
    if (!shell || !viewing) return;

    const shellUpdatedAtMs = Date.parse(shell.updatedAt);
    if (Number.isNaN(shellUpdatedAtMs)) return;
    const wokeAtMs = shell.wokeAt ? Date.parse(shell.wokeAt) : NaN;
    const wakeIsLatest = wokeAtMs > shellUpdatedAtMs;
    const visitedAt = wakeIsLatest && shell.wokeAt ? shell.wokeAt : shell.updatedAt;
    const updatedAtMs = wakeIsLatest ? wokeAtMs : shellUpdatedAtMs;
    if (shell.lastVisitedAt === undefined) {
      hooks.markLocalVisit?.(ref, visitedAt);
      return;
    }
    if (shell.lastVisitedAt) accept(shell.lastVisitedAt);
    if (
      openPending &&
      pendingOpenConfirmation !== null &&
      openAdvanced(shell, pendingOpenConfirmation.openedAtBefore)
    ) {
      openPending = false;
      pendingOpenConfirmation = null;
      if (markedUnread(shell)) retryPending = false;
    }
    if (
      retryPending &&
      lastAcceptedUpdatedAt !== null &&
      lastDispatchedUpdatedAt !== null &&
      Date.parse(lastAcceptedUpdatedAt) >= Date.parse(lastDispatchedUpdatedAt)
    ) {
      const dispatchedAtMs = Date.parse(lastDispatchedUpdatedAt);
      if (
        !openPending ||
        (pendingOpenConfirmation !== null &&
          openConfirmedByShell(shell, pendingOpenConfirmation, dispatchedAtMs))
      ) {
        openPending = false;
        pendingOpenConfirmation = null;
        retryPending = false;
      }
    }
    // A rejected visit waits for a new session, even if streaming changes the shell.
    if (retryPending && hooks.sessionGeneration() === lastDispatchGeneration) return;
    const elapsed = hooks.now() - lastDispatchAt;
    if (retryPending && elapsed < VISIT_RETRY_THROTTLE_MS) {
      cancelTimer = hooks.schedule(VISIT_RETRY_THROTTLE_MS - elapsed, () => onShell(hooks.shell()));
      return;
    }
    // The open rides on the first visit the server hears, however late
    // the shell arrives, so it still counts toward search ranking.
    if (openPending) {
      openPending = false;
      pendingOpenConfirmation = null;
      const acceptedWatermark =
        lastAcceptedUpdatedAt !== null && Date.parse(lastAcceptedUpdatedAt) >= updatedAtMs
          ? lastAcceptedUpdatedAt
          : null;
      // Retry an open without replaying an accepted watermark over a subsequent mark-unread.
      dispatch(
        shell,
        acceptedWatermark ?? visitedAt,
        true,
        acceptedWatermark !== null && shell.lastVisitedAt != null ? shell.lastVisitedAt : visitedAt,
      );
      return;
    }
    const lastVisitedAtMs = shell.lastVisitedAt ? Date.parse(shell.lastVisitedAt) : NaN;
    if (!Number.isNaN(lastVisitedAtMs) && lastVisitedAtMs >= updatedAtMs) {
      // Already seen, so a later mark-unread stays sticky even when no open was sent.
      if (lastDispatchedUpdatedAt === null || Date.parse(lastDispatchedUpdatedAt) < updatedAtMs)
        lastDispatchedUpdatedAt = visitedAt;
      return;
    }
    if (
      !retryPending &&
      lastDispatchedUpdatedAt !== null &&
      Date.parse(lastDispatchedUpdatedAt) >= updatedAtMs
    )
      return;

    const completedAtMs = shell.latestRun?.completedAt
      ? Date.parse(shell.latestRun.completedAt)
      : NaN;
    const hasUnseenCompletion =
      !Number.isNaN(completedAtMs) &&
      (Number.isNaN(lastVisitedAtMs) || completedAtMs > lastVisitedAtMs);
    // A sent or accepted wake visit covers the wake before its echo lands,
    // so streaming in that window stays throttled.
    const wakeSeenAtMs = Math.max(
      Number.isNaN(lastVisitedAtMs) ? -Infinity : lastVisitedAtMs,
      lastAcceptedUpdatedAt === null ? -Infinity : Date.parse(lastAcceptedUpdatedAt),
      lastDispatchedUpdatedAt === null ? -Infinity : Date.parse(lastDispatchedUpdatedAt),
    );
    const hasUnseenWake = !Number.isNaN(wokeAtMs) && wokeAtMs > wakeSeenAtMs;
    if (
      retryPending ||
      hasUnseenCompletion ||
      hasUnseenWake ||
      elapsed >= VISIT_DISPATCH_THROTTLE_MS
    ) {
      dispatch(shell, visitedAt, false);
      return;
    }
    cancelTimer = hooks.schedule(VISIT_DISPATCH_THROTTLE_MS - elapsed, () =>
      dispatch(shell, visitedAt, false),
    );
  };

  return {
    update: () => onShell(hooks.shell()),
    stop: () => {
      active = false;
      clearTimer();
      hooks.threadOpens.release(ref.environmentId, ref.threadId);
    },
  };
}

/**
 * While mounted and `viewingAtom` holds, a tracker counts as the user viewing the thread: mounting it
 * records one open (which also feeds search ranking), and every shell update
 * after that advances the visit watermark, throttled while a run streams.
 */
export function createThreadVisitTracker(options: ThreadVisitTrackerOptions) {
  const viewsByRegistry = new WeakMap<
    AtomRegistry.AtomRegistry,
    Map<string, PreviousView | PendingView>
  >();
  const family = Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    return Atom.make((get) => {
      const registry = get.registry;
      const shellAtom = options.threadShellAtom(ref);
      const sessionGenerationAtom = options.sessionGenerationAtom(ref.environmentId);
      const viewingAtom =
        typeof options.viewingAtom === "function" ? options.viewingAtom(ref) : options.viewingAtom;
      const viewing = () => viewingAtom === undefined || registry.get(viewingAtom);
      // oxlint-disable-next-line effecttsgo/global-date -- atom subscriptions run outside an effect runtime
      const now = () => Date.now();
      const previousViews =
        viewsByRegistry.get(registry) ?? new Map<string, PreviousView | PendingView>();
      viewsByRegistry.set(registry, previousViews);
      const capture = options.threadDetails
        ? trackWindow(get, ref, options.threadDetails, previousViews, now)
        : undefined;
      const tracker = startThreadVisitTracker({
        ref,
        threadOpens: options.threadOpens,
        now,
        schedule: (delayMs, run) => {
          // oxlint-disable-next-line effecttsgo/global-timers -- Atom subscriptions run outside an Effect runtime
          const timer = setTimeout(run, delayMs);
          return () => clearTimeout(timer);
        },
        shell: () => registry.get(shellAtom),
        sessionGeneration: () => registry.get(sessionGenerationAtom),
        viewing,
        capture: capture?.update,
        send: (target, done) => {
          capture?.sent(target.input);
          void runAtomCommand(registry, options.visit, target, { reportFailure: false }).then(
            (result) => done(!AsyncResult.isFailure(result)),
          );
        },
        markLocalVisit: options.markLocalVisit,
      });
      get.addFinalizer(tracker.stop);
      // `subscribe`, not `get`: a rebuild would reset the open and throttle
      // state on every streaming tick.
      get.subscribe(shellAtom, tracker.update, { immediate: true });
      get.subscribe(sessionGenerationAtom, tracker.update);
      if (viewingAtom) get.subscribe(viewingAtom, tracker.update);
      return capture?.initial() ?? null;
    }).pipe(Atom.withLabel(`thread-visit-tracker:${key}`));
  });
  return (ref: ScopedThreadRef | null) => (ref === null ? IDLE_TRACKER : family(threadKey(ref)));
}

/**
 * Whether the user can see the app right now, such as a visible, focused document. Without it
 * the open thread always counts as seen.
 */
export class ThreadViewing extends Context.Service<
  ThreadViewing,
  {
    /** The current value, then each change. */
    readonly changes: Stream.Stream<boolean>;
  }
>()("@456code/client-runtime/state/threadVisits/ThreadViewing") {}

/** The visit tracker as a service, for clients that read client-runtime without atoms. */
export class ThreadVisits extends Context.Service<
  ThreadVisits,
  {
    /**
     * While this runs, the user is viewing the thread: it records one open, then advances the
     * visit watermark with each shell update, throttled while a run streams, and only while
     * `ThreadViewing` holds.
     */
    readonly track: (ref: ScopedThreadRef) => Effect.Effect<never>;
  }
>()("@456code/client-runtime/state/threadVisits") {}

const sameValue = <A>(left: A, right: A) => left === right;

const make = Effect.gen(function* () {
  const shells = yield* EnvironmentShells.EnvironmentShells;
  const sessions = yield* EnvironmentSessions.EnvironmentSessions;
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const threadOpens = yield* ThreadOpens;
  const viewing = yield* Effect.serviceOption(ThreadViewing);
  // Visits already sent belong to the service, not the thread: leaving it does not cancel one.
  const runSent = yield* FiberSet.makeRuntime<SecureRandom.SecureRandom>();
  return ThreadVisits.of({
    track: Effect.fn("ThreadVisits.track")(function* (ref) {
      const clock = yield* Clock.Clock;
      // Timers and visits waiting for the socket end with the tracking.
      const runTracked = yield* FiberSet.makeRuntime();
      const latest = {
        shell: null as VisitedShell | null,
        generation: 0,
        viewing: Option.isNone(viewing),
      };
      const tracker = startThreadVisitTracker({
        ref,
        threadOpens,
        shell: () => latest.shell,
        sessionGeneration: () => latest.generation,
        viewing: () => latest.viewing,
        now: () => clock.currentTimeMillisUnsafe(),
        schedule: (delayMs, run) => {
          const timer = runTracked(
            Effect.sleep(Duration.millis(delayMs)).pipe(Effect.andThen(Effect.sync(run))),
          );
          return () => {
            timer.interruptUnsafe();
          };
        },
        // A cached shell can arrive before the socket does. Sending then would fail and park the
        // open until the throttle passes, so the visit waits for the environment's session.
        send: (target, done, onInvoked, onCancelled) => {
          runTracked(
            sessions.transportSession(target.environmentId).pipe(
              Stream.filter(Option.isSome),
              Stream.runHead,
              Effect.andThen(
                sessions
                  .sessionGeneration(target.environmentId)
                  .pipe(Stream.runHead, Effect.map(Option.getOrElse(() => latest.generation))),
              ),
              Effect.andThen((generation) =>
                Effect.sync(() => {
                  if (!latest.viewing) {
                    onCancelled?.();
                    return;
                  }
                  latest.generation = Math.max(latest.generation, generation);
                  onInvoked?.(latest.generation);
                  runSent(
                    registry.run(target.environmentId, visitThread(target.input)).pipe(
                      Effect.exit,
                      Effect.map((exit) => done(Exit.isSuccess(exit))),
                    ),
                  );
                }),
              ),
            ),
          );
        },
      });
      const follow = <A>(stream: Stream.Stream<A>, set: (value: A) => void) =>
        stream.pipe(
          Stream.changesWith(sameValue),
          Stream.runForEach((value) =>
            Effect.sync(() => {
              set(value);
              tracker.update();
            }),
          ),
        );
      return yield* Effect.all(
        [
          follow(
            shells
              .changes(ref.environmentId)
              .pipe(
                Stream.map((state) => selectThreadShell(Option.getOrNull(state.snapshot), ref)),
              ),
            (shell) => {
              latest.shell = shell;
            },
          ),
          follow(sessions.sessionGeneration(ref.environmentId), (generation) => {
            latest.generation = generation;
          }),
          Option.match(viewing, {
            onNone: () => Effect.void,
            onSome: (service) =>
              follow(service.changes, (value) => {
                latest.viewing = value;
              }),
          }),
        ],
        { concurrency: "unbounded", discard: true },
      ).pipe(Effect.andThen(Effect.never), Effect.ensuring(Effect.sync(tracker.stop)));
    }, Effect.scoped),
  });
});

export const layer = Layer.effect(ThreadVisits, make);

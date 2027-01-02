import {
  type PreviewCloseInput,
  type PreviewDismissNeedsHumanInput,
  type PreviewEvent,
  type PreviewError,
  type PreviewListInput,
  type PreviewListResult,
  type PreviewOpenInput,
  type PreviewReportStatusInput,
  type PreviewResizeInput,
  type PreviewAdjustInput,
  type PreviewSessionSnapshot,
  PreviewInvalidUrlError,
  FILL_PREVIEW_VIEWPORT,
  PreviewSessionLookupError,
  PreviewControlRequiredError,
} from "@456code/contracts/preview";
import {
  isPreviewUrlNormalizationError,
  newPreviewTabId,
  normalizePreviewUrl,
} from "@456code/shared/preview";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SynchronizedRef from "effect/SynchronizedRef";

export class PreviewManager extends Context.Service<
  PreviewManager,
  {
    readonly open: (
      input: PreviewOpenInput & {
        readonly automationOwner?: string;
        readonly openerTabId?: string;
        /** Runs before the `opened` event publishes, so subscribers find state keyed by the tab. */
        readonly beforePublish?: (snapshot: PreviewSessionSnapshot) => void;
      },
    ) => Effect.Effect<PreviewSessionSnapshot, PreviewError>;
    readonly reportStatus: (
      input: PreviewReportStatusInput & { readonly serverControlled?: boolean },
    ) => Effect.Effect<void, PreviewError>;
    /** Records that a server tab runs headless. It stays headless until it closes. */
    readonly markHeadless: (
      input: PreviewCloseInput & { readonly tabId: string },
    ) => Effect.Effect<void, PreviewError>;
    /** Publishes the tab's unchanged snapshot again, for clients that dropped the tab. */
    readonly announce: (
      input: PreviewCloseInput & { readonly tabId: string },
    ) => Effect.Effect<void, PreviewError>;
    readonly requestReveal: (
      input: PreviewCloseInput & { readonly tabId: string; readonly force: boolean },
    ) => Effect.Effect<void, PreviewError>;
    readonly resize: (
      input: PreviewResizeInput,
    ) => Effect.Effect<PreviewSessionSnapshot, PreviewError>;
    readonly adjust: (
      input: PreviewAdjustInput,
    ) => Effect.Effect<PreviewSessionSnapshot, PreviewError>;
    /**
     * Marks the tab as waiting for the user. A `null` reason clears the mark, or only the one from
     * `markedAt` when given.
     */
    readonly setNeedsHuman: (
      input: Omit<PreviewDismissNeedsHumanInput, "markedAt"> & {
        readonly reason: string | null;
        readonly markedAt?: string;
      },
    ) => Effect.Effect<PreviewSessionSnapshot, PreviewError>;
    /** `keepAttended` spares tabs that wait for the user, or that the user sees or controls. */
    readonly close: (
      input: PreviewCloseInput & { readonly keepAttended?: boolean },
    ) => Effect.Effect<void, PreviewError>;
    /** Lets the browser host say that the user sees or controls a tab. */
    readonly registerAttended: (
      isAttended: (snapshot: PreviewSessionSnapshot) => boolean,
    ) => Effect.Effect<void, never, Scope.Scope>;
    /** Runs before closed events publish, while clients still own their page surfaces. */
    readonly registerBeforeClose: (
      handler: (snapshots: ReadonlyArray<PreviewSessionSnapshot>) => Effect.Effect<void>,
    ) => Effect.Effect<void, never, Scope.Scope>;
    /** Lists this thread's own tabs. `PreviewListService` handles `includeSubagents`. */
    readonly list: (input: PreviewListInput) => Effect.Effect<PreviewListResult>;
    /** One snapshot of several threads' tabs, under a single revision. */
    readonly listThreads: (threadIds: ReadonlySet<string>) => Effect.Effect<PreviewListResult>;
    readonly threadIdsWithTabs: Effect.Effect<ReadonlySet<string>>;
    readonly events: Stream.Stream<PreviewEvent>;
    readonly subscribeEvents: Effect.Effect<PubSub.Subscription<PreviewEvent>, never, Scope.Scope>;
  }
>()("t3/preview/Manager/PreviewManager") {}

interface ManagerState {
  readonly sessions: ReadonlyMap<string, PreviewSessionSnapshot>;
  readonly revision: number;
}

const initialState: ManagerState = { sessions: new Map(), revision: 0 };

type PreviewEventDraft = PreviewEvent extends infer Event
  ? Event extends { readonly revision: number }
    ? Omit<Event, "revision" | "serverEpoch">
    : never
  : never;

const compositeKey = (threadId: string, tabId: string): string => `${threadId}\u0000${tabId}`;

const sessionsForThreads = (
  state: ManagerState,
  threadIds: ReadonlySet<string>,
): ReadonlyArray<PreviewSessionSnapshot> =>
  [...state.sessions.values()].filter((session) => threadIds.has(session.threadId));

const normalizeUrl = (rawUrl: string): Effect.Effect<string, PreviewInvalidUrlError> =>
  Effect.try({
    try: () => normalizePreviewUrl(rawUrl),
    catch: (cause) => {
      if (isPreviewUrlNormalizationError(cause)) {
        return new PreviewInvalidUrlError({
          inputLength: cause.inputLength,
          reason: cause.reason,
          protocol: cause.protocol,
          cause,
        });
      }

      return new PreviewInvalidUrlError({
        inputLength: rawUrl.length,
        reason: "unexpected",
        cause,
      });
    },
  });

const currentIsoTimestamp = DateTime.now.pipe(Effect.map(DateTime.formatIso));

/** @public */
export const make = Effect.gen(function* PreviewManagerMake() {
  const random = yield* SecureRandom.SecureRandom;
  const serverEpoch = yield* random.uuidV4();
  const stateRef = yield* SynchronizedRef.make<ManagerState>(initialState);
  const eventsPubSub = yield* PubSub.unbounded<PreviewEvent>();
  const events: Stream.Stream<PreviewEvent> = Stream.fromPubSub(eventsPubSub);
  const beforeClose = new Set<
    (snapshots: ReadonlyArray<PreviewSessionSnapshot>) => Effect.Effect<void>
  >();
  const registerBeforeClose: PreviewManager["Service"]["registerBeforeClose"] = (handler) =>
    Effect.acquireRelease(
      Effect.sync(() => beforeClose.add(handler)),
      () => Effect.sync(() => beforeClose.delete(handler)),
    ).pipe(Effect.asVoid);

  const attended = new Set<(snapshot: PreviewSessionSnapshot) => boolean>();
  const registerAttended: PreviewManager["Service"]["registerAttended"] = (isAttended) =>
    Effect.acquireRelease(
      Effect.sync(() => attended.add(isAttended)),
      () => Effect.sync(() => attended.delete(isAttended)),
    ).pipe(Effect.asVoid);

  /** Publish inside the lock to preserve state-transition order. */
  const mutateExistingSession = <R, E>(
    threadId: string,
    tabId: string,
    mutator: (
      session: PreviewSessionSnapshot,
    ) => Effect.Effect<
      { next: PreviewSessionSnapshot; emit: PreviewEventDraft | null; result: R },
      E
    >,
  ): Effect.Effect<R, E | PreviewSessionLookupError> =>
    SynchronizedRef.modifyEffect(stateRef, (state) => {
      const session = state.sessions.get(compositeKey(threadId, tabId));
      if (!session) {
        return Effect.fail<E | PreviewSessionLookupError>(
          new PreviewSessionLookupError({ threadId, tabId }),
        );
      }
      return mutator(session).pipe(
        Effect.flatMap(
          Effect.fn("PreviewManager.commitMutation")(function* ({ next, emit, result }) {
            const revision = emit ? state.revision + 1 : state.revision;
            if (emit) {
              yield* PubSub.publish(eventsPubSub, {
                ...emit,
                revision,
                serverEpoch,
              } as PreviewEvent);
            }
            const sessions = new Map(state.sessions);
            sessions.set(compositeKey(threadId, tabId), next);
            return [result, { sessions, revision }] as const;
          }),
        ),
      );
    });

  const open: PreviewManager["Service"]["open"] = Effect.fn("PreviewManager.open")(
    function* (input) {
      const runtime = input.runtime;
      // Persisted client surfaces must not bind to a different tab after a server restart.
      const tabId = `${newPreviewTabId()}${runtime === "server" ? `_${serverEpoch}` : ""}`;
      const updatedAt = yield* currentIsoTimestamp;
      const snapshot: PreviewSessionSnapshot = {
        threadId: input.threadId,
        tabId,
        navStatus: input.url
          ? { _tag: "Loading", url: yield* normalizeUrl(input.url), title: "" }
          : { _tag: "Idle" },
        canGoBack: false,
        canGoForward: false,
        viewport: input.viewport ?? FILL_PREVIEW_VIEWPORT,
        ...(input.profileId === undefined ? {} : { profileId: input.profileId }),
        ...(runtime === undefined ? {} : { runtime }),
        ...(input.colorScheme === undefined ? {} : { colorScheme: input.colorScheme }),
        ...(input.zoomFactor === undefined ? {} : { zoomFactor: input.zoomFactor }),
        ...(runtime === "server" && input.automationOwner !== undefined
          ? { automationOwner: input.automationOwner }
          : {}),
        ...(input.reveal === undefined ? {} : { reveal: input.reveal }),
        ...(input.openerTabId === undefined ? {} : { openerTabId: input.openerTabId }),
        updatedAt,
      };
      yield* SynchronizedRef.modifyEffect(stateRef, (state) =>
        Effect.gen(function* () {
          const revision = state.revision + 1;
          const sessions = new Map(state.sessions);
          sessions.set(compositeKey(input.threadId, tabId), snapshot);
          input.beforePublish?.(snapshot);
          yield* PubSub.publish(eventsPubSub, {
            type: "opened",
            threadId: input.threadId,
            tabId,
            createdAt: snapshot.updatedAt,
            serverEpoch,
            revision,
            snapshot,
          });
          return [snapshot, { sessions, revision }] as const;
        }),
      );
      return snapshot;
    },
  );

  const reportStatus: PreviewManager["Service"]["reportStatus"] = Effect.fn(
    "PreviewManager.reportStatus",
  )(function* (input) {
    yield* mutateExistingSession(
      input.threadId,
      input.tabId,
      Effect.fn("PreviewManager.reportSessionStatus")(function* (session) {
        if (session.runtime === "server" && !input.serverControlled)
          return yield* new PreviewControlRequiredError({ tabId: input.tabId });
        const updatedAt = yield* currentIsoTimestamp;
        const snapshot: PreviewSessionSnapshot = {
          ...session,
          navStatus: input.navStatus,
          canGoBack: input.canGoBack,
          canGoForward: input.canGoForward,
          viewport: session.viewport ?? FILL_PREVIEW_VIEWPORT,
          updatedAt,
        };
        const emit: PreviewEventDraft =
          input.navStatus._tag === "LoadFailed"
            ? {
                type: "failed",
                threadId: session.threadId,
                tabId: session.tabId,
                createdAt: snapshot.updatedAt,
                url: input.navStatus.url,
                title: input.navStatus.title,
                code: input.navStatus.code,
                description: input.navStatus.description,
                ...(input.navStatus.download === undefined
                  ? {}
                  : { download: input.navStatus.download }),
                canGoBack: input.canGoBack,
                canGoForward: input.canGoForward,
              }
            : {
                type: "navigated",
                threadId: session.threadId,
                tabId: session.tabId,
                createdAt: snapshot.updatedAt,
                snapshot,
              };
        return {
          next: snapshot,
          emit,
          result: undefined as void,
        };
      }),
    );
  });

  const markHeadless: PreviewManager["Service"]["markHeadless"] = Effect.fn(
    "PreviewManager.markHeadless",
  )(function* (input) {
    return yield* mutateExistingSession(
      input.threadId,
      input.tabId,
      Effect.fn("PreviewManager.markSessionHeadless")(function* (session) {
        if (session.headless) return { next: session, emit: null, result: undefined };
        const snapshot: PreviewSessionSnapshot = {
          ...session,
          headless: true,
          updatedAt: yield* currentIsoTimestamp,
        };
        return {
          next: snapshot,
          emit: {
            type: "resized",
            threadId: session.threadId,
            tabId: session.tabId,
            createdAt: snapshot.updatedAt,
            snapshot,
          },
          result: undefined,
        };
      }),
    );
  });

  const announce: PreviewManager["Service"]["announce"] = Effect.fn("PreviewManager.announce")(
    function* (input) {
      return yield* mutateExistingSession(
        input.threadId,
        input.tabId,
        Effect.fn("PreviewManager.announceSession")(function* (session) {
          return {
            next: session,
            emit: {
              type: "resized",
              threadId: session.threadId,
              tabId: session.tabId,
              createdAt: yield* currentIsoTimestamp,
              snapshot: session,
            },
            result: undefined,
          };
        }),
      );
    },
  );

  const resize: PreviewManager["Service"]["resize"] = Effect.fn("PreviewManager.resize")(
    function* (input) {
      return yield* mutateExistingSession(
        input.threadId,
        input.tabId,
        Effect.fn("PreviewManager.resizeSession")(function* (session) {
          const updatedAt = yield* currentIsoTimestamp;
          const snapshot: PreviewSessionSnapshot = {
            ...session,
            viewport: input.viewport,
            updatedAt,
          };
          return {
            next: snapshot,
            emit: {
              type: "resized",
              threadId: session.threadId,
              tabId: session.tabId,
              createdAt: snapshot.updatedAt,
              snapshot,
            },
            result: snapshot,
          };
        }),
      );
    },
  );

  const adjust: PreviewManager["Service"]["adjust"] = Effect.fn("PreviewManager.adjust")(
    function* (input) {
      return yield* mutateExistingSession(
        input.threadId,
        input.tabId,
        Effect.fn("PreviewManager.adjustSession")(function* (session) {
          const updatedAt = yield* currentIsoTimestamp;
          const snapshot: PreviewSessionSnapshot = {
            ...session,
            ...(input.colorScheme === undefined ? {} : { colorScheme: input.colorScheme }),
            ...(input.zoomFactor === undefined ? {} : { zoomFactor: input.zoomFactor }),
            updatedAt,
          };
          const request =
            input.hardReload || input.clear
              ? {
                  request: {
                    ...(input.hardReload ? { hardReload: true } : {}),
                    ...(input.clear ? { clear: input.clear } : {}),
                  },
                }
              : {};
          return {
            next: snapshot,
            emit: {
              ...request,
              type: "resized",
              threadId: session.threadId,
              tabId: session.tabId,
              createdAt: snapshot.updatedAt,
              snapshot,
            },
            result: snapshot,
          };
        }),
      );
    },
  );

  const setNeedsHuman: PreviewManager["Service"]["setNeedsHuman"] = Effect.fn(
    "PreviewManager.setNeedsHuman",
  )(function* (input) {
    return yield* mutateExistingSession(
      input.threadId,
      input.tabId,
      Effect.fn("PreviewManager.setSessionNeedsHuman")(function* (session) {
        if (
          input.reason === (session.needsHuman?.reason ?? null) ||
          (input.markedAt !== undefined && input.markedAt !== session.needsHuman?.markedAt)
        )
          return { next: session, emit: null, result: session };
        const updatedAt = yield* currentIsoTimestamp;
        const { needsHuman: _needsHuman, ...unmarked } = session;
        const snapshot: PreviewSessionSnapshot = {
          ...unmarked,
          ...(input.reason === null
            ? {}
            : // A tab opened in the background has to show up for the user to act on it.
              { needsHuman: { reason: input.reason, markedAt: updatedAt }, reveal: true }),
          updatedAt,
        };
        return {
          next: snapshot,
          // `resized` would make the browser host apply the tab's settings again.
          emit: {
            type: "navigated",
            threadId: session.threadId,
            tabId: session.tabId,
            createdAt: updatedAt,
            snapshot,
          },
          result: snapshot,
        };
      }),
    );
  });

  const close: PreviewManager["Service"]["close"] = Effect.fn("PreviewManager.close")(
    function* (input) {
      // Unload runs outside the state lock; tabs opened meanwhile belong to a later close.
      const current = yield* SynchronizedRef.get(stateRef);
      const requested = input.tabId
        ? [current.sessions.get(compositeKey(input.threadId, input.tabId))].filter(
            (entry): entry is PreviewSessionSnapshot => entry !== undefined,
          )
        : sessionsForThreads(current, new Set([input.threadId]));
      const targets = input.keepAttended
        ? requested.filter(
            (session) =>
              // Nothing reports whether the user sees a tab that a desktop app runs by itself.
              session.runtime === "server" &&
              session.needsHuman === undefined &&
              ![...attended].some((isAttended) => isAttended(session)),
          )
        : requested;
      yield* Effect.forEach([...beforeClose], (handler) => handler(targets), { discard: true });
      const createdAt = yield* currentIsoTimestamp;
      yield* SynchronizedRef.modifyEffect(stateRef, (state) => {
        const eventsToEmit: PreviewEvent[] = [];
        const sessions = new Map(state.sessions);
        let revision = state.revision;
        for (const target of targets) {
          if (!sessions.delete(compositeKey(target.threadId, target.tabId))) continue;
          revision += 1;
          eventsToEmit.push({
            type: "closed",
            threadId: target.threadId,
            tabId: target.tabId,
            createdAt,
            serverEpoch,
            revision,
          });
        }
        if (eventsToEmit.length === 0) {
          return Effect.succeed([undefined, state] as const);
        }
        return Effect.as(
          Effect.forEach(eventsToEmit, (event) => PubSub.publish(eventsPubSub, event), {
            discard: true,
          }),
          [undefined, { sessions, revision }] as const,
        );
      });
    },
  );

  const listThreads: PreviewManager["Service"]["listThreads"] = Effect.fn(
    "PreviewManager.listThreads",
  )(function* (threadIds) {
    const state = yield* SynchronizedRef.get(stateRef);
    return {
      sessions: sessionsForThreads(state, threadIds).toSorted((a, b) =>
        a.updatedAt.localeCompare(b.updatedAt),
      ),
      serverEpoch,
      revision: state.revision,
    };
  });

  const list: PreviewManager["Service"]["list"] = (input) => listThreads(new Set([input.threadId]));

  const threadIdsWithTabs: PreviewManager["Service"]["threadIdsWithTabs"] = SynchronizedRef.get(
    stateRef,
  ).pipe(Effect.map((state) => new Set([...state.sessions.values()].map((tab) => tab.threadId))));

  const requestReveal: PreviewManager["Service"]["requestReveal"] = Effect.fn(
    "PreviewManager.requestReveal",
  )(function* (input) {
    yield* mutateExistingSession(
      input.threadId,
      input.tabId,
      Effect.fn("PreviewManager.revealSession")(function* (session) {
        const snapshot = {
          ...session,
          reveal: true,
          revealRequest: {
            id: yield* random.uuidV4(),
            force: input.force,
          },
          updatedAt: yield* currentIsoTimestamp,
        };
        return {
          next: snapshot,
          emit: {
            type: "navigated" as const,
            threadId: session.threadId,
            tabId: session.tabId,
            createdAt: snapshot.updatedAt,
            snapshot,
          },
          result: undefined,
        };
      }),
    );
  });

  return PreviewManager.of({
    open,
    requestReveal,
    reportStatus,
    markHeadless,
    announce,
    resize,
    adjust,
    setNeedsHuman,
    close,
    registerBeforeClose,
    registerAttended,
    list,
    listThreads,
    threadIdsWithTabs,
    events,
    subscribeEvents: PubSub.subscribe(eventsPubSub),
  });
}).pipe(Effect.withSpan("PreviewManager.make"));

export const layer = Layer.effect(PreviewManager, make);

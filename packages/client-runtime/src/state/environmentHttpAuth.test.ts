import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
  ProjectId,
  ThreadId,
  type AuthSessionState,
  type OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadDetailSnapshot,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadTranscript,
  type OrchestrationV2ThreadHistoryPage,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import type { HttpClient } from "effect/http";

import {
  AVAILABLE_CONNECTION_STATE,
  BearerConnectionTarget,
  ConnectionBlockedError,
  ConnectionTransientError,
  type DpopHttpAuthorization,
  type PreparedConnection,
  type PreparedHttpAuthorization,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type * as RpcSession from "../rpc/session.ts";
import {
  executeAuthenticatedEnvironmentHttpRequest,
  executeConnectedEnvironmentHttpRequest,
} from "./environmentHttpAuth.ts";
import { type RemoteEnvironmentRequestError } from "../rpc/http.ts";
import * as RpcHttp from "../rpc/http.ts";
import { resolveDeviceHubAccess } from "./deviceHubAccess.ts";
import * as PullRequestDiffLoader from "./pullRequestDiffHttp.ts";
import { fetchEnvironmentSessionState } from "./session.ts";
import { fetchEnvironmentShellSnapshot } from "./shellSnapshotHttp.ts";
import { fetchEnvironmentThreadTranscript } from "./threadTranscriptHttp.ts";
import { fetchEnvironmentBoundedThreadSnapshot } from "./boundedThreadSnapshotHttp.ts";
import { fetchEnvironmentThreadHistoryPage } from "./threadHistoryHttp.ts";
import { v2Projection } from "./orchestrationV2TestFixtures.ts";

const encodeBoundedSnapshot = Schema.encodeSync(OrchestrationV2ThreadBoundedSnapshot);
const encodeThreadTranscript = Schema.encodeSync(OrchestrationV2ThreadTranscript);

const CURRENT_ORIGIN = "https://current.example.test";
const TARGET = new BearerConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Remote environment",
  connectionId: "remote",
});
const PREPARED: PreparedConnection = {
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  httpBaseUrl: CURRENT_ORIGIN,
  socketUrl: "wss://current.example.test/ws",
  httpAuthorization: { _tag: "Bearer", token: "bearer-token" },
  target: TARGET,
};
const DIFF = {
  projectId: ProjectId.make("project-1"),
  repository: "owner/repository",
  number: 42,
};
const DIFF_RESULT = { patch: "diff --git a/file.ts b/file.ts", truncated: false, nextCursor: null };
const AUTH = {
  policy: "remote-reachable",
  bootstrapMethods: ["one-time-token"],
  sessionMethods: ["bearer-access-token"],
  sessionCookieName: "t3_session",
} satisfies AuthSessionState["auth"];
const SESSION = {
  authenticated: true,
  auth: AUTH,
  scopes: ["orchestration:read", "orchestration:operate"],
  sessionMethod: "bearer-access-token",
} satisfies AuthSessionState;
const UNAUTHENTICATED_SESSION = { authenticated: false, auth: AUTH } satisfies AuthSessionState;
const SHELL = {
  schemaVersion: 1,
  snapshotSequence: 1,
  projects: [],
  threads: [],
  archivedThreads: [],
} satisfies OrchestrationV2ShellSnapshot;
const THREAD = {
  snapshotSequence: 2,
  projection: v2Projection,
} satisfies OrchestrationV2ThreadDetailSnapshot;
const TRANSCRIPT = {
  threadId: v2Projection.thread.id,
  title: v2Projection.thread.title,
  updatedAt: v2Projection.updatedAt,
  items: v2Projection.visibleTurnItems,
} satisfies OrchestrationV2ThreadTranscript;
const BOUNDED_THREAD = {
  ...THREAD,
  historyCursor: "older-page",
  hasMoreHistory: true,
  latestLocalTurnOrdinal: 3,
} satisfies OrchestrationV2ThreadBoundedSnapshot;
const THREAD_HISTORY = {
  snapshotSequence: 2,
  items: [],
  nextCursor: null,
  hasMoreHistory: false,
} satisfies OrchestrationV2ThreadHistoryPage;

function credentialRejectedResponse(reason = "invalid_credential") {
  return Response.json(
    {
      _tag: "EnvironmentAuthInvalidError",
      code: "auth_invalid",
      reason,
      traceId: "trace-rejected",
    },
    { status: 401 },
  );
}

function makeHarness(reply: (requestNumber: number) => Response | Promise<Response>) {
  const calls: Array<{ readonly url: string; readonly init: RequestInit }> = [];
  const fetchFn: typeof fetch = async (request, init) => {
    calls.push({ url: String(request), init: init ?? {} });
    return reply(calls.length);
  };
  return {
    calls,
    input: { prepared: PREPARED },
    httpLayer: RpcHttp.layerRemoteHttpClient(fetchFn),
  };
}

// Resolves "settled" instead of hanging when the load finishes without sending another request.
function nextRequestOrSettled(requests: Queue.Queue<number>, load: Fiber.Fiber<unknown, unknown>) {
  return Effect.raceFirst(
    Queue.take(requests).pipe(Effect.as("sent" as const)),
    Fiber.await(load).pipe(Effect.as("settled" as const)),
  );
}

type HttpInput = ReturnType<typeof makeHarness>["input"];
const LOADERS: ReadonlyArray<{
  readonly name: string;
  readonly method: string;
  readonly path: string;
  readonly response: unknown;
  readonly expected: unknown;
  readonly load: (
    input: HttpInput,
  ) => Effect.Effect<
    unknown,
    RemoteEnvironmentRequestError | PullRequestDiffLoader.PullRequestDiffCredentialRejectedError,
    HttpClient.HttpClient
  >;
}> = [
  {
    name: "PR diff",
    method: "POST",
    path: "/api/pull-requests/diff",
    response: DIFF_RESULT,
    expected: DIFF_RESULT,
    load: (input: HttpInput) =>
      PullRequestDiffLoader.fetchEnvironmentPullRequestDiff({ ...input, diff: DIFF }),
  },
  {
    name: "session permissions",
    method: "GET",
    path: "/api/auth/session",
    response: SESSION,
    expected: SESSION,
    load: fetchEnvironmentSessionState,
  },
  {
    name: "shell snapshot",
    method: "GET",
    path: "/api/orchestration/shell",
    response: SHELL,
    expected: SHELL,
    load: fetchEnvironmentShellSnapshot,
  },
  {
    name: "thread transcript",
    method: "GET",
    path: `/api/orchestration/threads/${TRANSCRIPT.threadId}/transcript`,
    response: encodeThreadTranscript(TRANSCRIPT),
    expected: TRANSCRIPT,
    load: (input: HttpInput) =>
      fetchEnvironmentThreadTranscript({ ...input, threadId: TRANSCRIPT.threadId }),
  },
  {
    name: "bounded thread snapshot",
    method: "GET",
    path: `/api/orchestration/threads/${THREAD.projection.thread.id}/bounded`,
    response: encodeBoundedSnapshot(BOUNDED_THREAD),
    expected: BOUNDED_THREAD,
    load: (input: HttpInput) =>
      fetchEnvironmentBoundedThreadSnapshot({ ...input, threadId: THREAD.projection.thread.id }),
  },
  {
    name: "older thread history",
    method: "GET",
    path: `/api/orchestration/threads/${THREAD.projection.thread.id}/history`,
    response: THREAD_HISTORY,
    expected: THREAD_HISTORY,
    load: (input: HttpInput) =>
      fetchEnvironmentThreadHistoryPage({
        ...input,
        threadId: THREAD.projection.thread.id,
        cursor: "older-page",
      }),
  },
];

describe("authenticated environment HTTP requests", () => {
  it.effect.each(LOADERS)("sends the bearer token to the prepared endpoint for $name", (loader) =>
    Effect.gen(function* () {
      const harness = makeHarness(() => Response.json(loader.response));
      const result = yield* loader.load(harness.input).pipe(Effect.provide(harness.httpLayer));

      expect(result).toEqual(loader.expected);
      expect(harness.calls).toHaveLength(1);
      const call = harness.calls[0]!;
      const url = new URL(call.url);
      expect(url.origin).toBe(CURRENT_ORIGIN);
      expect(url.pathname).toBe(loader.path);
      expect(call.init.method).toBe(loader.method);
      expect(new Headers(call.init.headers).get("authorization")).toBe("Bearer bearer-token");
      expect(call.init.credentials).toBeUndefined();
      if (loader.path.startsWith("/api/orchestration/")) {
        expect(new Headers(call.init.headers).get(ORCHESTRATION_PROTOCOL_HEADER)).toBe(
          ORCHESTRATION_PROTOCOL_VERSION_TEXT,
        );
      }
      if (loader.name === "older thread history") {
        expect(url.searchParams.get("cursor")).toBe("older-page");
      }
    }),
  );

  // MCP-created thread ids contain ":", which the request path percent-encodes.
  // The DPoP proof must sign the URL that is actually sent, or the environment
  // rejects it as a URL mismatch.
  const MCP_THREAD_ID = ThreadId.make("mcp:3534bc83-1c17-4a1e-9118-601c2766d355");
  const MCP_THREAD_LOADERS: ReadonlyArray<
    Pick<(typeof LOADERS)[number], "name" | "response" | "load">
  > = [
    {
      name: "bounded thread snapshot",
      response: encodeBoundedSnapshot(BOUNDED_THREAD),
      load: (input: HttpInput) =>
        fetchEnvironmentBoundedThreadSnapshot({ ...input, threadId: MCP_THREAD_ID }),
    },
  ];
  it.effect.each(MCP_THREAD_LOADERS)(
    "encodes a thread id that needs it in the $name URL",
    (loader) =>
      Effect.gen(function* () {
        const harness = makeHarness(() => Response.json(loader.response));
        yield* loader.load(harness.input).pipe(Effect.provide(harness.httpLayer));

        const sent = harness.calls[0]!.url;
        expect(new URL(sent).pathname).toContain("/mcp%3A3534bc83-");
      }),
  );

  it.effect.each([
    {
      name: "insufficient scope",
      reply: () =>
        Response.json(
          {
            _tag: "EnvironmentScopeRequiredError",
            code: "insufficient_scope",
            requiredScope: "orchestration:read",
            traceId: "trace-scope",
          },
          { status: 403 },
        ),
      errorTag: "EnvironmentScopeRequiredError",
    },
    {
      name: "missing credential",
      reply: () => credentialRejectedResponse("missing_credential"),
      errorTag: "EnvironmentAuthInvalidError",
    },
  ])("does not retry on $name", ({ reply, errorTag }) =>
    Effect.gen(function* () {
      const harness = makeHarness(reply);
      const error = yield* PullRequestDiffLoader.fetchEnvironmentPullRequestDiff({
        ...harness.input,
        diff: DIFF,
      }).pipe(Effect.provide(harness.httpLayer), Effect.flip);

      expect(error._tag).toBe(errorTag);
      expect(harness.calls).toHaveLength(1);
    }),
  );

  it.effect.each([
    { failure: { credentialFailureReason: "session_revoked" }, retry: false },
    { failure: { dpopFailureReason: "key_mismatch" }, retry: false },
    { failure: { reason: "missing_credential" }, retry: false },
    { failure: { credentialFailureReason: "session_expired" }, retry: true },
  ] as const)(
    "preserves HTTP auth diagnosis or renews once: failure=$failure",
    ({ failure, retry }) =>
      Effect.gen(function* () {
        const rejection = {
          _tag: "EnvironmentAuthInvalidError",
          code: "auth_invalid",
          reason: "invalid_credential",
          traceId: "trace-rejected",
          ...failure,
        };
        const harness = makeHarness((requestNumber) =>
          requestNumber === 1 ? Response.json(rejection, { status: 401 }) : Response.json(SHELL),
        );
        const directAuthorizations: Array<string | undefined> = [];
        const authorization: DpopHttpAuthorization = {
          _tag: "Dpop",
          accessToken: "expired-direct-token",
          expiresAtEpochMs: 0,
          directConnection: { connectionId: "dpop:direct-1", httpBaseUrl: PREPARED.httpBaseUrl },
          current: (rejectedAccessToken) =>
            Effect.sync(() => {
              directAuthorizations.push(rejectedAccessToken);
              return {
                ...authorization,
                accessToken: rejectedAccessToken === undefined ? "current-token" : "renewed-token",
                expiresAtEpochMs: 3_600_000,
              };
            }),
          createProof: () => Effect.succeed("proof"),
          renewBeforeExpiry: Effect.void,
        };
        const result = yield* fetchEnvironmentShellSnapshot({
          prepared: { ...PREPARED, httpAuthorization: authorization },
        }).pipe(Effect.provide(harness.httpLayer), Effect.result);

        expect(result).toMatchObject(
          retry ? { _tag: "Success", success: SHELL } : { _tag: "Failure", failure: rejection },
        );
        expect(harness.calls).toHaveLength(retry ? 2 : 1);
        expect(directAuthorizations).toEqual(retry ? [undefined, "current-token"] : [undefined]);
        if (retry) {
          expect(new Headers(harness.calls[1]!.init.headers).get("authorization")).toBe(
            "DPoP renewed-token",
          );
        }
      }),
  );

  it.effect(
    "waits longer for session permissions after the environment is too slow to answer",
    () =>
      Effect.gen(function* () {
        const requests = yield* Queue.unbounded<number>();
        let answer: () => void = () => {};
        const answered = new Promise<void>((resolve) => {
          answer = resolve;
        });
        const harness = makeHarness((requestNumber) => {
          Queue.offerUnsafe(requests, requestNumber);
          return requestNumber === 1
            ? new Promise<Response>(() => {})
            : answered.then(() => Response.json(SESSION));
        });
        const load = yield* fetchEnvironmentSessionState({
          prepared: PREPARED,
          timeoutMs: 1_000,
        }).pipe(Effect.provide(harness.httpLayer), Effect.forkChild({ startImmediately: true }));

        yield* Queue.take(requests);
        yield* TestClock.adjust("1 second");
        expect(yield* nextRequestOrSettled(requests, load)).toBe("sent");
        yield* TestClock.adjust("1500 millis");
        answer();

        expect(yield* Fiber.await(load)).toStrictEqual(Exit.succeed(SESSION));
        expect(harness.calls).toHaveLength(2);
      }),
  );

  it.effect.each([
    { name: "cookie", authorization: null },
    { name: "bearer", authorization: { _tag: "Bearer", token: "bearer-token" } },
  ] satisfies ReadonlyArray<{ name: string; authorization: PreparedHttpAuthorization | null }>)(
    "leaves $name sessions unchanged",
    ({ authorization }) =>
      Effect.gen(function* () {
        const harness = makeHarness(() => Response.json(UNAUTHENTICATED_SESSION));
        const result = yield* fetchEnvironmentSessionState({
          prepared: { ...PREPARED, httpAuthorization: authorization },
        }).pipe(Effect.provide(harness.httpLayer));

        expect(result).toEqual(UNAUTHENTICATED_SESSION);
        expect(harness.calls).toHaveLength(1);
        expect(new Headers(harness.calls[0]!.init.headers).get("authorization")).toBe(
          authorization === null ? null : "Bearer bearer-token",
        );
        expect(harness.calls[0]!.init.credentials).toBe(
          authorization === null ? "include" : undefined,
        );
      }),
  );

  it.effect("falls back to the bare ticket path for media on an older host", () =>
    Effect.gen(function* () {
      const harness = makeHarness((requestNumber) =>
        requestNumber === 1
          ? Response.json({ message: "Not Found" }, { status: 404 })
          : Response.json({ ticket: "bare-ticket", expiresAt: "2026-05-01T12:05:00.000Z" }),
      );
      const access = yield* resolveDeviceHubAccess({
        prepared: PREPARED,
        hubBasePath: "/api/preview-stream",
      }).pipe(Effect.provide(harness.httpLayer));

      expect(access.query).toEqual({ wsTicket: "bare-ticket" });
      expect(harness.calls.map((call) => call.url)).toEqual([
        `${CURRENT_ORIGIN}/api/auth/websocket-ticket/media`,
        `${CURRENT_ORIGIN}/api/auth/websocket-ticket`,
      ]);
    }),
  );

  it.effect(
    "checks the HTTP origin when a request cannot reach it, not on HTTP status responses or failed credential renewal",
    () =>
      Effect.gen(function* () {
        const checks = yield* Ref.make(0);
        const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
          target: PREPARED.target,
          state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
          session: yield* SubscriptionRef.make<Option.Option<RpcSession.RpcSession>>(Option.none()),
          prepared: yield* SubscriptionRef.make(Option.some(PREPARED)),
          connect: Effect.void,
          disconnect: Effect.void,
          retryNow: Effect.void,
          checkHttpOrigin: Ref.update(checks, (count) => count + 1),
        });
        const runSession = (respond: () => Response | Promise<Response>) =>
          fetchEnvironmentSessionState({ prepared: PREPARED, timeoutMs: 1_000 }).pipe(
            Effect.provide(RpcHttp.layerRemoteHttpClient(async () => respond())),
            Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
            Effect.flip,
          );

        // An HTTP 500 proves the origin answered: do not trigger failover.
        yield* runSession(() => Response.json({ message: "boom" }, { status: 500 }));
        expect(yield* Ref.get(checks)).toBe(0);

        // A network/DNS transport failure on a direct caller triggers an HTTP origin check.
        yield* runSession(() => Promise.reject(new TypeError("Failed to fetch")));
        expect(yield* Ref.get(checks)).toBe(1);

        // A failed credential renewal belongs to the HTTP operation and must never replace the socket.
        const renewalHarness = makeHarness(() => Response.json(SESSION));
        const runDirectRenewal = (current: DpopHttpAuthorization["current"]) =>
          Effect.gen(function* () {
            const dpopPrepared: PreparedConnection = {
              ...PREPARED,
              httpAuthorization: {
                _tag: "Dpop",
                accessToken: "expired-direct-token",
                expiresAtEpochMs: 0,
                directConnection: {
                  connectionId: "dpop:direct-1",
                  httpBaseUrl: PREPARED.httpBaseUrl,
                },
                current,
                createProof: () => Effect.succeed("proof"),
                renewBeforeExpiry: Effect.void,
              },
            };
            const dpopSupervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
              ...supervisor,
              prepared: yield* SubscriptionRef.make(Option.some(dpopPrepared)),
            });
            return yield* executeConnectedEnvironmentHttpRequest({
              method: "GET",
              url: (urls) => urls.session(),
              timeoutMs: 1_000,
              group: "auth",
              request: ({ client, headers }) => client.session({ headers }),
            }).pipe(
              Effect.provide(renewalHarness.httpLayer),
              Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, dpopSupervisor),
              Effect.flip,
            );
          });

        yield* runDirectRenewal(() =>
          Effect.fail(
            new ConnectionBlockedError({
              reason: "authentication",
              detail: "The environment credential is invalid.",
              hop: "server",
              via: "direct",
            }),
          ),
        );
        expect(yield* Ref.get(checks)).toBe(1);

        yield* runDirectRenewal(() =>
          Effect.fail(
            new ConnectionTransientError({
              reason: "network",
              detail: "Could not resolve host.",
              hop: "server",
              via: "direct",
            }),
          ),
        );
        expect(yield* Ref.get(checks)).toBe(1);

        // A stalled renewal hitting the outer timeout never reached the environment origin.
        const directTimeoutFiber = yield* runDirectRenewal(() => Effect.never).pipe(
          Effect.forkChild,
        );
        yield* TestClock.adjust("1 second");
        const directTimeout = yield* Fiber.join(directTimeoutFiber);
        expect(directTimeout._tag).toBe("RemoteEnvironmentAuthTimeoutError");
        expect(renewalHarness.calls).toEqual([]);
        expect(yield* Ref.get(checks)).toBe(1);

        // A blocked registry lease lock must not delay the caller's timeout, and the detached lookup is bounded.
        const lookupStarted = yield* Deferred.make<void>();
        const lookupInterrupted = yield* Deferred.make<void>();
        const blockedRegistry = EnvironmentRegistry.EnvironmentRegistry.of({
          run: () =>
            Deferred.succeed(lookupStarted, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => Deferred.succeed(lookupInterrupted, undefined)),
            ),
        } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
        const blockedTimeoutFiber = yield* executeAuthenticatedEnvironmentHttpRequest({
          prepared: PREPARED,
          method: "GET",
          url: (urls) => urls.session(),
          timeoutMs: 1_000,
          group: "auth",
          request: ({ client, headers }) => client.session({ headers }),
        }).pipe(
          Effect.provide(RpcHttp.layerRemoteHttpClient(() => new Promise<Response>(() => {}))),
          Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, blockedRegistry),
          Effect.flip,
          Effect.forkChild,
        );
        yield* TestClock.adjust("1 second");
        const blockedTimeout = yield* Fiber.join(blockedTimeoutFiber);
        expect(blockedTimeout._tag).toBe("RemoteEnvironmentAuthTimeoutError");
        yield* Deferred.await(lookupStarted);
        yield* TestClock.adjust("5 seconds");
        yield* Deferred.await(lookupInterrupted);
      }).pipe(Effect.provide(TestClock.layer())),
  );
});

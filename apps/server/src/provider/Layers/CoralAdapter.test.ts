import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Layer from "effect/Layer";
// apps/server/src/provider/Layers/CoralAdapter.test.ts
// verifies supervised coral sessions at the v2 adapter boundary
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  CoralSettings,
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
  type ModelSelection,
  type OrchestrationV2ProviderThread,
} from "@t3tools/contracts";
import { resolveSelfInvocation } from "@t3tools/shared/nodeRuntime";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as TestProviderHost from "@t3tools/provider-testing/TestProviderHost";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import type {
  ProviderAdapterV2Event,
  ProviderAdapterV2RuntimePolicy,
  ProviderAdapterV2TurnInput,
} from "@t3tools/provider-core/server/ProviderAdapter";
import { makeCoralAdapter } from "./CoralAdapter.ts";

const decodeSettings = Schema.decodeSync(CoralSettings);
const instanceId = ProviderInstanceId.make("coral-fixture");
const testLayer = Layer.mergeAll(
  Layer.mergeAll(NodeServices.layer, NodeCrypto.layer),
  IdAllocator.layer,
  McpProviderSessions.layer,
  TestProviderHost.layer().pipe(
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  ),
);
const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
const fixture = Effect.fn("coral.test.fixture")(function* (
  environment: Record<string, string> = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-coral-" });
  const agentPath = yield* path.fromFileUrl(
    new URL("../../../scripts/acp-mock-agent.ts", import.meta.url),
  );
  const binaryPath = path.join(cwd, "coral");
  const logPath = path.join(cwd, "requests.jsonl");
  yield* fs.writeFileString(logPath, "");
  yield* fs.writeFileString(
    binaryPath,
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 'coral 1.2.3'; exit 0; fi\nexec ${shellQuote(process.execPath)} ${shellQuote(agentPath)} "$@"\n`,
  );
  yield* fs.chmod(binaryPath, 0o755);
  const settings = decodeSettings({ enabled: true, binaryPath });
  const adapter = yield* makeCoralAdapter(settings, {
    instanceId,
    selfInvocation: yield* resolveSelfInvocation(),
    environment: {
      ...process.env,
      T3_ACP_CORAL_MODES: "1",
      T3_ACP_REQUEST_LOG_PATH: logPath,
      ...environment,
    },
  });
  const runtimePolicy: ProviderAdapterV2RuntimePolicy = {
    runtimeMode: "approval-required",
    interactionMode: "default",
    cwd,
  };
  const open = Effect.fn("coral.test.open")(function* (
    threadId: ThreadId,
    existingProviderThread?: OrchestrationV2ProviderThread,
  ) {
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
    const modelSelection = { instanceId, model: "default" } as const;
    const session = yield* adapter
      .openSession({
        threadId,
        providerSessionId: ProviderSessionId.make(`session:${threadId}`),
        modelSelection,
        runtimePolicy,
        ...(existingProviderThread?.nativeThreadRef?.nativeId
          ? { initialNativeThreadId: existingProviderThread.nativeThreadRef.nativeId }
          : {}),
      })
      .pipe(Effect.provideService(Scope.Scope, scope));
    const events = yield* Queue.unbounded<ProviderAdapterV2Event>();
    yield* Stream.runForEach(session.events, (event) => Queue.offer(events, event)).pipe(
      Effect.forkIn(scope, { startImmediately: true }),
    );
    const providerThread = yield* session.ensureThread({
      threadId,
      modelSelection,
      runtimePolicy,
      ...(existingProviderThread ? { existingProviderThread } : {}),
    });
    const waitFor = Effect.fn("coral.test.waitFor")(function* (
      predicate: (event: ProviderAdapterV2Event) => boolean,
    ) {
      while (true) {
        const event = yield* Queue.take(events);
        if (predicate(event)) return event;
      }
    });
    const turn = Effect.fn("coral.test.turn")(function* (
      ordinal: number,
      text: string,
      model: string = "default",
    ) {
      return makeTurnInput({
        threadId,
        providerThread,
        runtimePolicy,
        now: yield* DateTime.now,
        ordinal,
        modelSelection: { instanceId, model },
        text,
      });
    });
    return { session, providerThread, waitFor, turn, close: Scope.close(scope, Exit.void) };
  });
  return { adapter, open, log: fs.readFileString(logPath) };
});

function makeTurnInput(input: {
  readonly threadId: ThreadId;
  readonly providerThread: OrchestrationV2ProviderThread;
  readonly runtimePolicy: ProviderAdapterV2RuntimePolicy;
  readonly now: DateTime.Utc;
  readonly ordinal: number;
  readonly modelSelection: ModelSelection;
  readonly text: string;
}): ProviderAdapterV2TurnInput {
  const suffix = `${input.threadId}:${input.ordinal}`;
  return {
    appThread: {
      createdBy: "user",
      creationSource: "web",
      id: input.threadId,
      projectId: ProjectId.make(`project:${input.threadId}`),
      title: "Coral adapter test",
      providerInstanceId: instanceId,
      modelSelection: input.modelSelection,
      runtimeMode: "approval-required",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: input.providerThread.id,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: input.threadId },
      forkedFrom: null,
      createdAt: input.now,
      updatedAt: input.now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
    threadId: input.threadId,
    runId: RunId.make(`run:${suffix}`),
    runOrdinal: input.ordinal,
    providerTurnOrdinal: input.ordinal,
    attemptId: RunAttemptId.make(`attempt:${suffix}`),
    rootNodeId: NodeId.make(`node:${suffix}`),
    providerThread: input.providerThread,
    message: {
      createdBy: "user",
      creationSource: "web",
      messageId: MessageId.make(`message:${suffix}`),
      text: input.text,
      attachments: [],
    },
    modelSelection: input.modelSelection,
    runtimePolicy: input.runtimePolicy,
  };
}

const terminal = (event: ProviderAdapterV2Event) => event.type === "turn.terminal";

it.effect("uses multi-turn ACP, model selection, native resume, and isolated sessions", () =>
  Effect.gen(function* () {
    const f = yield* fixture();
    const threadId = ThreadId.make("coral-turns");
    const active = yield* f.open(threadId);
    // the last switch goes back to the model the session started on
    const models = ["default", "coral-alt", "default"];
    for (const [index, model] of models.entries()) {
      yield* active.session.startTurn(yield* active.turn(index + 1, "Hello", model));
      expect(yield* active.waitFor(terminal)).toMatchObject({ status: "completed" });
    }
    const switches = [...(yield* f.log).matchAll(/"configId":"model","value":"([^"]*)"/g)].map(
      (match) => match[1],
    );
    expect(switches).toEqual(["coral-alt", "default"]);
    yield* active.close;
    const resumed = yield* f.open(threadId, active.providerThread);
    yield* resumed.session.startTurn(yield* resumed.turn(3, "Continue"));
    expect(yield* resumed.waitFor(terminal)).toMatchObject({ status: "completed" });
    const log = yield* f.log;
    expect(log).toContain('"method":"session/resume"');
    expect(log).not.toContain('"method":"authenticate"');
    expect(log).not.toContain('"method":"auth/login"');
    expect(log.match(/"method":"session\/new"/g)).toHaveLength(1);
    expect(log).not.toContain('"method":"session/load"');
  }).pipe(Effect.scoped, Effect.provide(testLayer), TestClock.withLive),
);

it.effect("opens and resumes without client MCP servers, which Coral rejects", () =>
  Effect.gen(function* () {
    const f = yield* fixture();
    const threadId = ThreadId.make("coral-mcp");
    const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
    yield* mcpSessions.set({
      environmentId: EnvironmentId.make("coral-environment"),
      threadId,
      providerSessionId: `session:${threadId}`,
      providerInstanceId: instanceId,
      endpoint: "http://127.0.0.1:1/mcp",
      authorizationHeader: "Bearer coral-test",
      browserToolsAvailable: false,
    });
    const active = yield* f.open(threadId);
    yield* active.close;
    yield* f.open(threadId, active.providerThread);
    const sessionRequests = (yield* f.log)
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line))
      .filter((request) => request.method === "session/new" || request.method === "session/resume");
    expect(sessionRequests.map((request) => request.method)).toEqual([
      "session/new",
      "session/resume",
    ]);
    for (const request of sessionRequests) expect(request.params.mcpServers).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(testLayer), TestClock.withLive),
);

it.effect(
  "delivers compact Coral instructions once and restores the full profile on hosted turns",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      const threadId = ThreadId.make("coral-prompt");
      const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
      yield* mcpSessions.set({
        environmentId: EnvironmentId.make("coral-environment"),
        threadId,
        providerSessionId: `session:${threadId}`,
        providerInstanceId: instanceId,
        endpoint: "http://127.0.0.1:1/mcp",
        authorizationHeader: "Bearer coral-test",
        browserToolsAvailable: true,
        capabilities: new Set(["device"]),
      });
      const active = yield* f.open(threadId);
      const local = "vendor/local:latest";
      const models = [local, local, "openai/hosted", local];
      for (const [index, model] of models.entries()) {
        yield* active.session.startTurn(yield* active.turn(index + 1, "Hello", model));
        expect(yield* active.waitFor(terminal)).toMatchObject({ status: "completed" });
      }
      const prompts = (yield* f.log)
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .filter((request) => request.method === "session/prompt")
        .map((request) =>
          request.params.prompt.map((part: { text: string }) => part.text).join("\n\n"),
        );
      expect(prompts).toHaveLength(4);
      const [first, repeated, hosted, restored] = prompts;
      expect(repeated).toBe("Hello");
      expect(restored).toBe(first);
      expect(hosted).toContain("## 456code orchestration");
      expect(Buffer.byteLength(first)).toBeLessThanOrEqual(Buffer.byteLength(hosted) * 0.65);
      for (const marker of [
        "<user_request>\nHello\n</user_request>",
        "device_open",
        "preview_status",
        "delegate_task",
        "acp-mcp-call",
        "request_secret",
        "watch_pull_request",
      ]) {
        expect(first).toContain(marker);
      }
    }).pipe(Effect.scoped, Effect.provide(testLayer), TestClock.withLive),
);

it.effect("round-trips an opaque permission option through ACP", () =>
  Effect.gen(function* () {
    const f = yield* fixture({
      T3_ACP_EMIT_TOOL_CALLS: "1",
      T3_ACP_ALLOW_ONCE_OPTION_ID: "opaque-permission-choice",
    });
    const active = yield* f.open(ThreadId.make("coral-approval"));
    yield* active.session.startTurn(yield* active.turn(1, "Run the tool"));
    const request = yield* active.waitFor(
      (event) =>
        event.type === "runtime_request.updated" && event.runtimeRequest.status === "pending",
    );
    if (request.type !== "runtime_request.updated") return yield* Effect.die("Expected approval");
    yield* active.session.respondToRuntimeRequest({
      requestId: request.runtimeRequest.id,
      decision: "accept",
    });
    expect(yield* active.waitFor(terminal)).toMatchObject({ status: "completed" });
    expect(yield* f.log).toContain("opaque-permission-choice");
  }).pipe(Effect.scoped, Effect.provide(testLayer), TestClock.withLive),
);

it.effect("cancels a dispatched native prompt and accepts the next turn", () =>
  Effect.gen(function* () {
    const f = yield* fixture({ T3_ACP_COMPLETE_FIRST_PROMPT_ON_CANCEL: "1" });
    const active = yield* f.open(ThreadId.make("coral-cancel"));
    yield* active.session.startTurn(yield* active.turn(1, "Run until cancelled"));
    const dispatched = yield* active.waitFor(
      (event) => event.type === "turn_item.updated" && event.turnItem.status === "running",
    );
    if (dispatched.type !== "turn_item.updated" || dispatched.turnItem.providerTurnId === null)
      return yield* Effect.die("Expected dispatched prompt");
    yield* active.session.interruptTurn({
      providerThread: active.providerThread,
      providerTurnId: dispatched.turnItem.providerTurnId,
    });
    expect(yield* active.waitFor(terminal)).toMatchObject({ status: "interrupted" });
    yield* active.session.startTurn(yield* active.turn(2, "Next turn"));
    expect(yield* active.waitFor(terminal)).toMatchObject({ status: "completed" });
    expect(yield* f.log).toContain('"method":"session/cancel"');
  }).pipe(Effect.scoped, Effect.provide(testLayer), TestClock.withLive),
);

it.effect("reports why Coral failed a prompt", () =>
  Effect.gen(function* () {
    const f = yield* fixture({ T3_ACP_FAIL_PROMPT: "1" });
    const active = yield* f.open(ThreadId.make("coral-prompt-failure"));
    yield* active.session.startTurn(yield* active.turn(1, "Hello"));
    expect(yield* active.waitFor(terminal)).toMatchObject({
      status: "failed",
      failure: { class: "provider_error", code: "-32603", message: "Mock prompt failure" },
    });
  }).pipe(Effect.scoped, Effect.provide(testLayer), TestClock.withLive),
);

it.effect("fails required authentication before creating a session", () =>
  Effect.gen(function* () {
    const f = yield* fixture({ T3_ACP_CORAL_REQUIRE_AUTH: "1" });
    const error = yield* f.open(ThreadId.make("coral-auth")).pipe(Effect.flip);
    if (error._tag !== "ProviderAdapterOpenSessionError")
      return yield* Effect.die("Expected session initialization error");
    expect(String(error.cause)).toContain("requires authentication");
    expect(yield* f.log).not.toContain('"method":"session/new"');
  }).pipe(Effect.scoped, Effect.provide(testLayer), TestClock.withLive),
);

it.effect("rejects attachments before sending and keeps provider instances independent", () =>
  Effect.gen(function* () {
    const first = yield* fixture();
    const second = yield* fixture();
    const threadId = ThreadId.make("coral-isolation");
    const firstActive = yield* first.open(threadId);
    const secondActive = yield* second.open(threadId);
    const capabilities = yield* first.adapter.getCapabilities();
    expect(capabilities.turns).toMatchObject({
      supportsQueuedMessages: true,
      supportsActiveSteering: false,
      supportsSteeringByInterruptRestart: false,
      supportsInterrupt: true,
    });
    const turn = yield* firstActive.turn(1, "An image");
    const error = yield* firstActive.session
      .startTurn({
        ...turn,
        message: {
          ...turn.message,
          attachments: [
            {
              type: "image",
              id: "coral-image",
              name: "image.png",
              mimeType: "image/png",
              sizeBytes: 1,
            },
          ],
        },
      })
      .pipe(Effect.flip);
    expect(error.message).toContain("attachments");
    expect(yield* first.log).not.toContain('"method":"session/prompt"');
    yield* firstActive.close;
    yield* secondActive.session.startTurn(
      yield* secondActive.turn(1, "Still running independently"),
    );
    expect(yield* secondActive.waitFor(terminal)).toMatchObject({ status: "completed" });
  }).pipe(Effect.scoped, Effect.provide(testLayer), TestClock.withLive),
);

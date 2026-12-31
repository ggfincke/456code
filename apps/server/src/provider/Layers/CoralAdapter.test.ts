import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Layer from "effect/Layer";
// apps/server/src/provider/Layers/CoralAdapter.test.ts
// verifies supervised coral sessions at the v2 adapter boundary
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@456code/contracts/baseSchemas";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { OrchestrationV2ProviderThread } from "@456code/contracts/orchestrationV2";
import { ProviderInstanceId } from "@456code/contracts/providerInstance";
import { CoralSettings } from "@456code/contracts/settings";
import { resolveSelfInvocation } from "@456code/shared/nodeRuntime";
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
import * as TestProviderHost from "@456code/provider-testing/TestProviderHost";
import * as McpProviderSessions from "@456code/provider-core/server/McpProviderSessions";
import * as IdAllocator from "@456code/provider-core/server/IdAllocator";
import type {
  ProviderAdapterEvent,
  ProviderAdapterRuntimePolicy,
  ProviderAdapterTurnInput,
} from "@456code/provider-core/server/ProviderAdapter";
import { makeCoralAdapter } from "./CoralAdapter.ts";

const decodeSettings = Schema.decodeSync(CoralSettings);
const instanceId = ProviderInstanceId.make("coral-fixture");
const testLayer = Layer.mergeAll(
  IdAllocator.layer,
  McpProviderSessions.layer,
  TestProviderHost.layer(),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));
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
  const runtimePolicy: ProviderAdapterRuntimePolicy = {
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
    const events = yield* Queue.unbounded<ProviderAdapterEvent>();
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
      predicate: (event: ProviderAdapterEvent) => boolean,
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
  readonly runtimePolicy: ProviderAdapterRuntimePolicy;
  readonly now: DateTime.Utc;
  readonly ordinal: number;
  readonly modelSelection: ModelSelection;
  readonly text: string;
  readonly userGoalSpan?: { start: number; end: number };
}): ProviderAdapterTurnInput {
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
      ...(input.userGoalSpan ? { userGoalSpan: input.userGoalSpan } : {}),
      attachments: [],
    },
    modelSelection: input.modelSelection,
    runtimePolicy: input.runtimePolicy,
  };
}

const terminal = (event: ProviderAdapterEvent) => event.type === "turn.terminal";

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
        capabilities: new Set(["preview", "device"]),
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

it.effect(
  "accepts Plan mode, forces supervised Coral runtime mode, denies edits under Plan, and restores Full access on exit",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-coral-plan-" });
      const logPath = path.join(cwd, "events.jsonl");
      const agentPath = path.join(cwd, "coral-plan-agent.cjs");
      const binaryPath = path.join(cwd, "coral");
      yield* fs.writeFileString(logPath, "");
      yield* fs.writeFileString(
        agentPath,
        `
const fs = require("node:fs");
const readline = require("node:readline");
const logPath = ${JSON.stringify(logPath)};
let runtimeMode = "full-access";
let thinking = "auto";
let nextRequestId = 1;
const pending = new Map();
const log = (entry) => fs.appendFileSync(logPath, JSON.stringify(entry) + "\\n");
const send = (payload) => process.stdout.write(JSON.stringify(payload) + "\\n");
const configOptions = () => [
  {id:"coral.thinking",name:"Thinking",type:"select",currentValue:thinking,options:[{value:"auto",name:"Auto"},{value:"xhigh",name:"Extra High"}]},
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: "default",
    options: [{ value: "default", name: "Default" }],
  },
  {
    id: "coral.runtime-mode",
    name: "Permissions",
    type: "select",
    currentValue: runtimeMode,
    options: [
      { value: "approval-required", name: "Supervised" },
      { value: "auto-accept-edits", name: "Auto-accept edits" },
      { value: "full-access", name: "Full access" },
    ],
  },
];
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  if (message.method === undefined) {
    const resolve = pending.get(message.id);
    if (resolve) {
      pending.delete(message.id);
      resolve(message.result);
    }
    return;
  }
  if (message.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "coral", version: "fixture" },
        agentCapabilities: { sessionCapabilities: { resume: {} }, _meta: message.params.clientCapabilities._meta },
        authMethods: [],
      },
    });
    return;
  }
  if (message.method === "session/new") {
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: { sessionId: "coral-plan-session", configOptions: configOptions() },
    });
    return;
  }
  if (message.method === "session/set_config_option") {
    if (message.params.configId === "model") thinking = message.params._meta["coral.dev/settings"].thinking;
    if (message.params.configId === "coral.runtime-mode") {
      runtimeMode = message.params.value;
      log({ type: "runtime-mode", value: runtimeMode });
    }
    send({ jsonrpc: "2.0", id: message.id, result: { configOptions: configOptions() } });
    return;
  }
  if (message.method === "session/prompt") {
    const promptText = message.params.prompt.map((part) => part.text).join("\\n");
    const span = message.params._meta?.["coral.dev/userGoal"];
    const goal = span && message.params.prompt[span.block].text.slice(span.start,span.end);
    log({ type: "prompt", text: promptText, runtimeMode, goal, thinking });
    const permissionId = "perm-" + nextRequestId++;
    pending.set(permissionId, (result) => {
      log({ type: "permission", result });
      send({ jsonrpc: "2.0", id: message.id, result: { stopReason: "end_turn" } });
    });
    send({
      jsonrpc: "2.0",
      id: permissionId,
      method: "session/request_permission",
      params: {
        sessionId: message.params.sessionId,
        toolCall: {
          toolCallId: "edit-" + permissionId,
          title: "Edit file",
          kind: "edit",
          locations: [{ path: "src/app.ts" }],
        },
        options: [
          { optionId: "allow-once", name: "Allow", kind: "allow_once" },
          { optionId: "reject-once", name: "Reject", kind: "reject_once" },
        ],
      },
    });
  }
});
`,
      );
      yield* fs.writeFileString(
        binaryPath,
        `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 'coral 1.2.3'; exit 0; fi\nexec ${shellQuote(process.execPath)} ${shellQuote(agentPath)} "$@"\n`,
      );
      yield* fs.chmod(binaryPath, 0o755);
      const adapter = yield* makeCoralAdapter(decodeSettings({ enabled: true, binaryPath }), {
        instanceId,
        selfInvocation: yield* resolveSelfInvocation(),
        environment: { ...process.env },
      });
      const threadId = ThreadId.make("coral-plan");
      const modelSelection = { instanceId, model: "default" } as const;
      const planPolicy: ProviderAdapterRuntimePolicy = {
        runtimeMode: "full-access",
        interactionMode: "plan",
        cwd,
      };
      const defaultPolicy: ProviderAdapterRuntimePolicy = {
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd,
      };
      const session = yield* adapter.openSession({
        threadId,
        providerSessionId: ProviderSessionId.make("session:coral-plan"),
        modelSelection,
        runtimePolicy: planPolicy,
      });
      const events = yield* Queue.unbounded<ProviderAdapterEvent>();
      const pendingApprovals: Array<ProviderAdapterEvent> = [];
      yield* Stream.runForEach(session.events, (event) => {
        if (event.type === "runtime_request.updated" && event.runtimeRequest.status === "pending") {
          pendingApprovals.push(event);
        }
        return Queue.offer(events, event);
      }).pipe(Effect.forkScoped);
      const waitForTerminal = Effect.gen(function* () {
        while (true) {
          const event = yield* Queue.take(events);
          if (event.type === "turn.terminal") return event;
        }
      });
      const providerThread = yield* session.ensureThread({
        threadId,
        modelSelection,
        runtimePolicy: planPolicy,
      });

      yield* session.startTurn(
        makeTurnInput({
          threadId,
          providerThread,
          runtimePolicy: planPolicy,
          now: yield* DateTime.now,
          ordinal: 1,
          modelSelection: {
            ...modelSelection,
            options: [{ id: "coral.thinking", value: "xhigh" }],
          },
          text: "history 🌊\nPlan a refactor\n<context/>",
          userGoalSpan: { start: 11, end: 26 },
        }),
      );
      expect(yield* waitForTerminal).toMatchObject({ status: "completed" });
      expect(pendingApprovals).toHaveLength(0);

      yield* session.startTurn(
        makeTurnInput({
          threadId,
          providerThread,
          runtimePolicy: defaultPolicy,
          now: yield* DateTime.now,
          ordinal: 2,
          modelSelection,
          text: "Apply the refactor",
        }),
      );
      expect(yield* waitForTerminal).toMatchObject({ status: "completed" });

      const entries = (yield* fs.readFileString(logPath))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const modeChanges = entries
        .filter((entry) => entry.type === "runtime-mode")
        .map((entry) => entry.value);
      expect(modeChanges).toEqual(["approval-required", "full-access"]);
      const prompts = entries.filter((entry) => entry.type === "prompt");
      expect(prompts[0]).toMatchObject({
        runtimeMode: "approval-required",
        goal: "Plan a refactor",
        thinking: "xhigh",
      });
      expect(prompts[0].text).toContain("456code interaction mode: Plan");
      expect(prompts[1]).toMatchObject({ runtimeMode: "full-access", thinking: "auto" });
      expect(prompts[1].goal).toBeUndefined();
      const permissions = entries
        .filter((entry) => entry.type === "permission")
        .map((entry) => entry.result);
      expect(permissions).toEqual([
        { outcome: { outcome: "selected", optionId: "reject-once" } },
        { outcome: { outcome: "selected", optionId: "allow-once" } },
      ]);
    }).pipe(Effect.scoped, Effect.provide(testLayer), TestClock.withLive),
);

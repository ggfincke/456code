import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@456code/contracts/orchestrationV2";
import { ProviderInstanceId } from "@456code/contracts/providerInstance";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../../config.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Preview from "../../../preview/Manager.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";
import * as PreviewControlsHandlers from "./handlers.ts";
import { PreviewControlsToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("preview-controls-environment");
const threadId = ThreadId.make("preview-controls-thread");

const makeScope = (
  capabilities: ReadonlyArray<McpInvocationContext.McpCapability>,
): McpInvocationContext.McpInvocationScope => ({
  environmentId,
  requestNamespace: "preview-controls-provider-session",
  thread: {
    threadId,
    providerSessionId: "preview-controls-provider-session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(capabilities),
  issuedAt: 0,
});

const setup = Effect.fn("setupPreviewControls")(function* (
  threads: typeof McpToolAccessTestkit.liveThreadsLayer,
) {
  const manager = yield* Preview.make.pipe(
    Effect.provide(
      Layer.merge(
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-preview-controls-" }).pipe(
          Layer.provide(NodeServices.layer),
        ),
        NodeCrypto.layer,
      ),
    ),
  );
  const broker = yield* PreviewAutomationBroker.make.pipe(
    Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  const layerBase = Layer.mergeAll(
    Layer.succeed(PreviewAutomationBroker.PreviewAutomationBroker, broker),
    Layer.succeed(Preview.PreviewManager, manager),
    threads,
  );
  const toolkit = yield* PreviewControlsToolkit.pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(PreviewControlsHandlers.layer).pipe(
        Layer.provide(layerBase),
      ),
    ),
  );
  const call = <Name extends keyof typeof PreviewControlsToolkit.tools>(
    name: Name,
    params: Parameters<typeof toolkit.handle<Name>>[1],
    capabilities: ReadonlyArray<McpInvocationContext.McpCapability>,
  ) =>
    toolkit.handle(name, params).pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.map((parts) => parts.at(-1)?.result),
      Effect.provideService(McpInvocationContext.McpInvocationContext, makeScope(capabilities)),
      Effect.provide(layerBase),
    );
  return { manager, broker, call };
});

it.effect("list and close require the preview capability before closing a tab", () =>
  Effect.gen(function* () {
    const { manager, call } = yield* setup(McpToolAccessTestkit.liveThreadsLayer);
    const tab = yield* manager.open({ threadId, url: "http://localhost:3000" });

    for (const result of [
      yield* call("t3_preview_list", {}, []),
      yield* call("t3_preview_close", { tabId: tab.tabId }, []),
    ]) {
      expect(result).toMatchObject({
        _tag: "PreviewAutomationUnavailableError",
        capability: "preview",
        threadId,
      });
    }
    expect((yield* manager.list({ threadId })).sessions).toEqual([tab]);

    expect(yield* call("t3_preview_list", {}, ["preview"])).toMatchObject({
      sessions: [tab],
      nextCursor: null,
    });
    // No runtime means the user's desktop app runs it, so it is not the agent's to close.
    expect(yield* call("t3_preview_close", { tabId: tab.tabId }, ["preview"])).toMatchObject({
      code: "invalid_request",
    });
    expect((yield* manager.list({ threadId })).sessions).toEqual([tab]);
  }),
);

const layerThreads = (shells: ReadonlyArray<OrchestrationV2ThreadShell>) =>
  Layer.effect(
    ThreadManagement.ThreadManagementService,
    Effect.map(ThreadManagement.ThreadManagementService, (live) =>
      ThreadManagement.ThreadManagementService.of({
        ...live,
        getThreadShell: (id) => Effect.succeed(shells.find((shell) => shell.id === id) ?? null),
      }),
    ),
  ).pipe(Layer.provide(McpToolAccessTestkit.liveThreadsLayer));

it.effect("a parent closes only the unmarked tabs of its own finished subagents", () =>
  Effect.gen(function* () {
    const finished = ThreadId.make("finished-subagent");
    const running = ThreadId.make("running-subagent");
    const stranger = ThreadId.make("stranger");
    const idleShell = (id: ThreadId): OrchestrationV2ThreadShell => ({
      ...McpToolAccessTestkit.liveThreadShell(id, { activeRunId: null }),
      status: "completed",
    });
    const lineage = {
      rootThreadId: threadId,
      parentThreadId: threadId,
      relationshipToParent: "subagent",
    } as const;
    const { manager, broker, call } = yield* setup(
      layerThreads([
        McpToolAccessTestkit.liveThreadShell(threadId),
        { ...idleShell(finished), lineage },
        { ...McpToolAccessTestkit.liveThreadShell(running), lineage },
        idleShell(stranger),
      ]),
    );
    const closedBy: Array<string | undefined> = [];
    const connected = yield* Deferred.make<void>();
    const events = yield* broker.connect({
      clientId: "client-1",
      environmentId,
      supportedOperations: ["close"],
    });
    yield* Stream.runForEach(events, (event) => {
      if (event.type === "connected") return Deferred.succeed(connected, undefined);
      const { requestId, agentSessionId, ...request } = event.request;
      closedBy.push(agentSessionId);
      return manager.close({ threadId: request.threadId, tabId: request.tabId! }).pipe(
        Effect.orDie,
        Effect.andThen(
          broker.respond({
            clientId: "client-1",
            connectionId: event.connectionId,
            requestId,
            ok: true,
            result: {},
          }),
        ),
      );
    }).pipe(Effect.forkScoped);
    yield* Deferred.await(connected);

    const openTab = (owner: ThreadId) =>
      manager.open({
        threadId: owner,
        runtime: "server",
        automationOwner: `${environmentId}\u0000${owner}`,
      });
    const closeTab = (owner: ThreadId, tabId: string) =>
      call("t3_preview_close", { threadId: owner, tabId }, ["preview"]);
    const leftover = yield* openTab(finished);
    const marked = yield* openTab(finished);
    yield* manager.setNeedsHuman({ threadId: finished, tabId: marked.tabId, reason: "Sign in" });
    const busy = yield* openTab(running);
    const foreign = yield* openTab(stranger);

    expect(yield* closeTab(finished, marked.tabId)).toMatchObject({ code: "invalid_request" });
    expect(yield* closeTab(running, busy.tabId)).toMatchObject({ code: "invalid_request" });
    for (const owner of [stranger, ThreadId.make("missing-thread")]) {
      expect(yield* closeTab(owner, foreign.tabId)).toMatchObject({
        code: "thread_not_found",
        message: "Subagent thread was not found.",
      });
    }
    expect(closedBy).toEqual([]);

    expect(yield* closeTab(finished, leftover.tabId)).toEqual({});
    expect(closedBy).toEqual([leftover.automationOwner]);
    const { sessions } = yield* manager.listThreads(new Set([finished, running, stranger]));
    expect(new Set(sessions.map((tab) => tab.tabId))).toEqual(
      new Set([marked.tabId, busy.tabId, foreign.tabId]),
    );
  }),
);

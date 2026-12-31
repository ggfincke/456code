// tests/apps/server/provider/acp/AntigravityAutoReconnect.test.ts
// replays a reboot that resumes antigravity offline, then sends on an auto thread

import { expect, it } from "@effect/vitest";
import { ProjectId } from "@456code/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@456code/contracts/orchestrationProject";
import type { OrchestrationV2AppThread } from "@456code/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@456code/contracts/providerInstance";
import { AntigravitySettings } from "@456code/contracts/settings";
import type { ProviderInstance } from "@456code/provider-core/server/driver";
import * as AdapterHarness from "@456code/provider-testing/adapterHarness";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as BackgroundPolicy from "../../../../../apps/server/src/background/BackgroundPolicy.ts";
import * as HostPowerMonitor from "../../../../../apps/server/src/background/HostPowerMonitor.ts";
import { makeAntigravityAdapter } from "../../../../../apps/server/src/orchestration-v2/Adapters/AntigravityAdapter.ts";
import * as ProjectStore from "../../../../../apps/server/src/orchestration-v2/ProjectStore.ts";
import * as RuntimePolicy from "../../../../../apps/server/src/orchestration-v2/RuntimePolicy.ts";
import { antigravitySessionMode } from "../../../../../apps/server/src/provider/acp/AntigravityConfig.ts";
import { makeAntigravityProvider } from "../../../../../apps/server/src/provider/AntigravityProvider.ts";
import * as ProviderInstanceRegistry from "../../../../../apps/server/src/provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../../../../../apps/server/src/serverSettings.ts";
import * as WorkspaceFolders from "../../../../../apps/server/src/workspace/WorkspaceFolders.ts";
import {
  defaultAcpInitializeResult,
  makeFakeAcpRuntime,
  type FakeAcpRuntimeOptions,
} from "../../../../../packages/provider-acp/src/testing.ts";

const instanceId = ProviderInstanceId.make("antigravity");
const modelSelection = { instanceId, model: "gemini-test" };
const decodeSettings = Schema.decodeSync(AntigravitySettings);
const nativeSessionId = "agy-session";
const permissionOptions = [
  { optionId: "allow", name: "Allow", kind: "allow_once" as const },
  { optionId: "deny", name: "Deny", kind: "reject_once" as const },
];
const select = (id: string, values: ReadonlyArray<string>) => ({
  id,
  name: id,
  category: id,
  type: "select" as const,
  currentValue: values[0]!,
  options: values.map((value) => ({ value, name: value })),
});

const layerTest = Layer.mergeAll(
  AdapterHarness.testLayer(),
  BackgroundPolicy.layer.pipe(
    Layer.provide(ServerSettings.layerTest()),
    Layer.provide(Layer.effect(HostPowerMonitor.HostPowerMonitor, HostPowerMonitor.make())),
  ),
);

const layerPolicy = (instance: ProviderInstance) =>
  RuntimePolicy.layerFromProjectStore.pipe(
    Layer.provide(
      Layer.mergeAll(
        ServerSettings.layerTest(),
        Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
          getInstance: () => Effect.succeed(instance),
          listInstances: Effect.succeed([instance]),
          listUnavailable: Effect.succeed([]),
          streamChanges: Stream.empty,
          subscribeChanges: Effect.never,
        }),
        Layer.succeed(WorkspaceFolders.WorkspaceFolders, {
          forThread: () => Effect.succeed({ folders: [], extraRoots: [] }),
        } as unknown as WorkspaceFolders.WorkspaceFolders["Service"]),
        Layer.succeed(ProjectStore.ProjectStoreV2, {
          get: () => Effect.succeedSome({ workspaceRoot: "/repo" } as OrchestrationProjectShell),
        } as unknown as ProjectStore.ProjectStoreV2["Service"]),
      ),
    ),
  );

it.effect("keeps an Auto thread in Auto after a session resumes without its setup", () =>
  Effect.gen(function* () {
    const provider = yield* makeAntigravityProvider(decodeSettings({ enabled: true }), {
      stampIdentity: (draft) =>
        Effect.succeed({ ...draft, instanceId, driver: ProviderDriverKind.make("antigravity") }),
      probe: Effect.never,
      supportsTextGeneration: Effect.succeed(false),
      rememberedRuntimeModes: ["approval-required", "auto-accept-edits", "auto", "full-access"],
    });
    const policyForTurn = RuntimePolicy.RuntimePolicyV2.pipe(
      Effect.flatMap((policy) =>
        policy.resolve({
          thread: {
            projectId: ProjectId.make("project"),
            runtimeMode: "auto",
            interactionMode: "default",
            worktreePath: null,
          } as OrchestrationV2AppThread,
          modelSelection,
        }),
      ),
      Effect.provide(
        layerPolicy({
          snapshot: provider.snapshot,
          resolvesAutoPerSession: true,
        } as unknown as ProviderInstance),
      ),
    );
    const openSession = Effect.fn("openSession")(function* (peer: FakeAcpRuntimeOptions) {
      const adapter = yield* makeAntigravityAdapter({
        instanceId,
        selfInvocation: { command: "unused", entrypoint: undefined },
        withProcess: (_stop, task) => task,
        defaultModel: Effect.undefined,
        onSessionStarted: provider.onSessionStarted,
        makeRuntime: Effect.fnUntraced(function* (input) {
          const fake = yield* makeFakeAcpRuntime({
            sessionId: nativeSessionId,
            initializeResult: defaultAcpInitializeResult({
              agentInfo: { name: "Antigravity ACP Server", version: "1.6.3" },
              agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
            }),
            ...peer,
          });
          const runtime = fake.attach(input);
          return {
            ...runtime,
            setMode: (modeId: string) =>
              Effect.flatMap(runtime.getModeState, (modes) =>
                runtime.setMode(antigravitySessionMode(modeId, modes)),
              ),
          };
        }),
      });
      const harness = yield* AdapterHarness.open(adapter, {
        modelSelection,
        runtimePolicy: yield* policyForTurn,
        initialNativeThreadId: nativeSessionId,
      });
      return yield* harness.ensureThread();
    });

    // before DNS is up, agy answers the resume with no modes & no models, so the turn fails
    const offline = yield* Effect.flip(Effect.scoped(openSession({})));
    expect(offline._tag).toBe("ProviderAdapterOpenSessionError");

    let modesAtPrompt: ReadonlyArray<unknown> = [];
    const thread = yield* openSession({
      configOptions: [
        select("model", [modelSelection.model]),
        select("mode", ["default", "auto", "plan"]),
      ],
      onPrompt: (_payload, _options, peer) => {
        modesAtPrompt = peer
          .configWrites()
          .flatMap((write) => (write.configId === "mode" ? [write.value] : []));
        const commandLine = "git status";
        return peer
          .requestPermission({
            sessionId: nativeSessionId,
            toolCall: {
              toolCallId: "call-1",
              title: commandLine,
              kind: "execute",
              rawInput: { CommandLine: commandLine },
            },
            options: permissionOptions,
          })
          .pipe(Effect.as({ stopReason: "end_turn" as const }));
      },
    });
    const turn = yield* thread.startTurn("check the repo");
    const outcome = yield* Effect.raceFirst(
      turn.awaitRequest().pipe(Effect.as("asked for approval")),
      turn.awaitTerminal().pipe(Effect.map((terminal) => terminal.status)),
    );

    expect({ modesAtPrompt, outcome }).toEqual({ modesAtPrompt: ["auto"], outcome: "completed" });
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

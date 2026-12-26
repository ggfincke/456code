// tests/apps/server/mcp/FanOutMixedModels.test.ts
// keeps units dealt fairly, model choices carried over & older fan-outs readable

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { FanOutLineup, type FanOutModels as FanOutModelsState } from "@t3tools/contracts/fanOut";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import { dealFanOutWorker, workingFanOutModels } from "@t3tools/shared/fanOut";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as FanOutModels from "../../../../apps/server/src/mcp/FanOutModels.ts";
import { ClaudeProviderCapabilities } from "../../../../apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as Orchestrator from "../../../../apps/server/src/orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../../../../apps/server/src/orchestration-v2/ProviderAdapterRegistry.ts";
import * as FanOutModelSets from "../../../../apps/server/src/persistence/FanOutModelSets.ts";
import * as FanOutRuns from "../../../../apps/server/src/persistence/FanOutRuns.ts";
import * as Sqlite from "../../../../apps/server/src/persistence/Sqlite.ts";
import * as ServerSettings from "../../../../apps/server/src/serverSettings.ts";
import {
  makeMcpTestBaseLayer,
  makeScriptedProviderAdapter,
} from "../../../../apps/server/testkit/McpToolkitSupport.ts";
import { fanOutMessage } from "../../../../packages/client-runtime/src/fanOut.ts";

const pick = (instanceId: string, model: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const NEON = pick("antigravity", "neon");
const OPUS = pick("claudeAgent", "opus");
const ASTRA = pick("codex", "astra");
const lineup = (
  workers: readonly ModelSelection[],
  sharing?: FanOutLineup["sharing"],
): FanOutLineup => ({
  aggression: "normal",
  workers,
  ...(sharing === undefined ? {} : { sharing }),
  crossCheck: { enabled: true, models: [ASTRA] },
  finalReview: { enabled: false, models: [] },
  reviewSplit: false,
});

const deal = (from: FanOutLineup, units: number, out: readonly ModelSelection[] = []) => {
  const dealt: ModelSelection[] = [];
  for (let unit = 0; unit < units; unit += 1) {
    const next = dealFanOutWorker(from, dealt, (selection) => !out.includes(selection));
    if (next !== null) dealt.push(next);
  }
  return dealt.map(({ model }) => model).join(" ");
};

const decodeLineup = Schema.decodeUnknownEffect(FanOutLineup);

const lead = ThreadId.make("thread:lead");
const instanceId = OPUS.instanceId;
const driver = ProviderDriverKind.make("claudeAgent");

const chip = (id: string, chosen: FanOutLineup) => ({
  threadId: lead,
  ...fanOutMessage({ note: "audit the app", lineup: chosen, requestId: id }),
});
const send = (id: string, chosen: FanOutLineup) => ({
  type: "message.dispatch" as const,
  commandId: CommandId.make(`send:${id}`),
  messageId: MessageId.make(`message:${id}`),
  ...chip(id, chosen),
  attachments: [],
  dispatchMode: { type: "queue_after_active" as const },
  createdBy: "user" as const,
  creationSource: "web" as const,
});

// the effect worker stays off, so everything after the first message waits in the queue
const layerCarryOver = Layer.unwrap(
  Effect.gen(function* () {
    const adapter = makeScriptedProviderAdapter({
      instanceId,
      driver,
      model: OPUS.model,
      cwd: yield* checkpointWorkspace("fan-out-models"),
      capabilities: ClaudeProviderCapabilities,
      turns: [],
    });
    return FanOutModels.layer.pipe(
      Layer.provide(FanOutModelSets.layer),
      Layer.provideMerge(
        makeMcpTestBaseLayer({
          name: "fan-out-models",
          adapterRegistry: ProviderAdapterRegistry.layerFromAdapters([adapter]),
          settings: { fanOutLineup: { ...lineup([NEON]), aggression: "max" } },
        }),
      ),
    );
  }),
).pipe(Layer.provide(NodeServices.layer));

const models = (state: FanOutModelsState) => ({
  last: state.last?.workers.map(({ model }) => model).join("+") ?? null,
  recent: state.recent.map(({ workers }) => workers.map(({ model }) => model).join("+")),
});

// a run saved before units could be shared, so w/o `sharing`, `laneOf` or `askedModel`
const oldLineup = {
  aggression: "aggressive",
  workers: [OPUS, ASTRA],
  crossCheck: { enabled: true, models: [ASTRA] },
  finalReview: { enabled: false, models: [] },
  reviewSplit: false,
};
const oldRun = {
  requestId: "old",
  messageId: "message:old",
  status: "running",
  hold: null,
  lineup: oldLineup,
  launchedUnits: 1,
  units: [
    {
      id: "a",
      kind: "work",
      title: "Audit A",
      status: "running",
      selection: OPUS,
      handoffs: [],
      covers: [],
      sameModel: false,
      taskId: "node:a",
      childThreadId: "thread:a",
      waitingOn: null,
      error: null,
      outcome: null,
      pinned: false,
      awaitsOk: false,
      task: "audit a",
      isolation: "shared",
      risky: false,
      attempt: 1,
      started: true,
      worked: [],
      rejections: 0,
      childStop: "none",
      checkPlanned: false,
      link: null,
      executedModel: null,
      worktreePath: null,
      report: null,
      reported: false,
    },
  ],
  createdAt: "2026-12-20T12:00:00.000Z",
  updatedAt: "2026-12-20T12:00:00.000Z",
  parentThreadId: "thread:lead",
  exhausted: [],
  branchesApproved: false,
  decisions: [],
  wakeMessageId: null,
};

describe("mixed fan-out models", () => {
  it("deals units by the split and only reaches backups when no working model can run", () => {
    const even = lineup([NEON, OPUS, ASTRA], { count: 2, split: "even" });
    const mostly = lineup([NEON, OPUS, ASTRA], { count: 3, split: "mostly_first" });

    expect(deal(even, 4)).toBe("neon opus neon opus");
    expect(deal(mostly, 8).split(" ").sort().join(" ")).toBe(
      "astra astra neon neon neon neon opus opus",
    );
    expect(deal(even, 3, [NEON])).toBe("opus opus opus");
    expect(deal(even, 2, [NEON, OPUS])).toBe("astra astra");
    expect(deal(lineup([NEON, OPUS]), 3)).toBe("neon neon neon");
  });

  it.effect("reuses the last sent models until Settings picks others", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const remembered = yield* FanOutModels.FanOutModels;
      const settings = yield* ServerSettings.ServerSettingsService;
      const until = (last: string | null) =>
        remembered.subscribe.pipe(
          Stream.map(models),
          Stream.filter((state) => state.last === last),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );
      const sendNext = (id: string, chosen: FanOutLineup) =>
        TestClock.adjust("1 second").pipe(Effect.andThen(orchestrator.dispatch(send(id, chosen))));
      const mixed = lineup([OPUS, ASTRA], { count: 2, split: "even" });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create"),
        threadId: lead,
        projectId: ProjectId.make("project:fan-out"),
        title: "Lead",
        modelSelection: OPUS,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });

      yield* sendNext("one", mixed);
      yield* sendNext("two", mixed);
      yield* sendNext("three", lineup([ASTRA], { count: 1, split: "even" }));
      const { runs } = yield* orchestrator.getThreadProjection(lead);
      yield* orchestrator.dispatch({
        type: "queued-run.edit",
        commandId: CommandId.make("edit:two"),
        runId: runs.find((run) => run.userMessageId === "message:two")!.id,
        ...chip("two", lineup([NEON, OPUS], { count: 2, split: "even" })),
      });
      yield* sendNext("four", mixed);

      expect((yield* until("opus+astra")).recent).toEqual(["opus+astra", "astra", "neon+opus"]);
      const next = yield* remembered.lineup;
      expect(workingFanOutModels(next)).toEqual([OPUS, ASTRA]);
      expect(next.aggression).toBe("max");

      yield* settings.updateSettings({ fanOutLineup: lineup([OPUS]) });
      expect((yield* until(null)).recent).toEqual(["opus+astra", "astra", "neon+opus"]);
      expect((yield* remembered.lineup).workers).toEqual([OPUS]);
    }).pipe(Effect.provide(layerCarryOver)),
  );

  it.effect("reads lineups and runs saved before models could share the units", () =>
    Effect.gen(function* () {
      const saved = yield* decodeLineup(oldLineup);
      expect(workingFanOutModels(saved)).toEqual([OPUS]);

      const sql = yield* SqlClient.SqlClient;
      const runs = yield* FanOutRuns.FanOutRunRepository;
      const state = JSON.stringify(oldRun);
      yield* sql`
        INSERT INTO fan_out_runs (thread_id, request_id, created_at, updated_at, state_json)
        VALUES (${oldRun.parentThreadId}, ${oldRun.requestId}, ${oldRun.createdAt},
          ${oldRun.updatedAt}, ${state})
      `;
      const [run] = yield* runs.list(ThreadId.make(oldRun.parentThreadId));
      yield* runs.put(run!);
      const [row] = yield* sql<{ state: string }>`
        SELECT state_json AS "state" FROM fan_out_runs
      `;
      expect(JSON.parse(row!.state)).toEqual(oldRun);
    }).pipe(Effect.provide(FanOutRuns.layer.pipe(Layer.provideMerge(Sqlite.layerMemory)))),
  );
});

import { type ThreadTokenUsageSnapshot } from "@t3tools/contracts/providerRuntime";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  EventId,
  NodeId,
  PlanId,
  ProjectId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
  MessageId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2PlanArtifact,
  OrchestrationV2DomainEventJson,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";

import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";

const threadId = ThreadId.make("thread:ingest-plan");
const instanceId = ProviderInstanceId.make("acp");
const originRunId = RunId.make("run:ingest-plan:origin");
const laterRunId = RunId.make("run:ingest-plan:later");

const plan: OrchestrationV2PlanArtifact = {
  id: PlanId.make("plan:ingest-plan"),
  threadId,
  runId: originRunId,
  nodeId: NodeId.make("node:ingest-plan"),
  status: "active",
  kind: "todo_list",
  steps: [{ id: "1", text: "Count to three", status: "running" }],
};

const layer = (() => {
  const database = SqlitePersistence.layerMemory;
  const stores = Layer.merge(
    EventStore.layer,
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
  ).pipe(Layer.provide(database));
  const git = GitVcsDriver.layer.pipe(
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "ingest-plan-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  return ProviderEventIngestor.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        database,
        stores,
        EventSink.layer.pipe(Layer.provide(Layer.mergeAll(stores, database))),
        IdAllocator.layer,
        ThreadCommandExecutor.layer,
        ProviderInstanceRegistry.layerEmpty,
      ).pipe(Layer.provideMerge(git)),
    ),
  );
})();

const reportedBy = (runId: RunId) =>
  Effect.gen(function* () {
    const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
    const [event] = yield* ingestor.normalize({
      providerSessionId: ProviderSessionId.make("provider-session:ingest-plan"),
      providerInstanceId: instanceId,
      threadId,
      runId,
      event: { type: "plan.updated", driver: ProviderDriverKind.make("acp"), plan },
    });
    assert(event?.type === "plan.updated" && event.payload.kind === "todo_list");
    assert.equal(event.payload.runId, originRunId);
    return event.payload.reportedByRunId;
  });

const createThread = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  yield* eventSink.write({
    events: [
      {
        id: yield* idAllocator.allocate.event({ threadId }),
        type: "thread.created",
        threadId,
        occurredAt: now,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: threadId,
          projectId: ProjectId.make("project:ingest-plan"),
          title: "Plan",
          providerInstanceId: instanceId,
          modelSelection: { instanceId, model: "test" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          branchPullRequest: null,
          activeOrderKey: null,
          activeProviderThreadId: null,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
      },
    ],
  });
});

describe("ProviderEventIngestor plan updates", () => {
  it.effect("records the run that reported each todo list update", () =>
    Effect.gen(function* () {
      yield* createThread;
      assert.equal(yield* reportedBy(laterRunId), laterRunId);
      assert.equal(yield* reportedBy(originRunId), originRunId);
    }).pipe(Effect.provide(layer)),
  );
});

describe("ProviderEventIngestor Coral runtime guards", () => {
  const coralDriver = ProviderDriverKind.make("coral");
  const coralInstanceId = ProviderInstanceId.make("coral");
  const coralModelSelection = { instanceId: coralInstanceId, model: "gemma4:31b-mlx" };
  const makeCoralContextUsage = (
    generation: string,
    revision: number,
    usedTokens: number,
  ): ThreadTokenUsageSnapshot => ({
    usedTokens,
    coral: { version: 1, generation, revision, model: coralModelSelection.model },
  });

  const seedCoralThread = (input: {
    readonly threadId: ThreadId;
    readonly providerThreadId: ProviderThreadId;
    readonly providerSessionId: ProviderSessionId;
    readonly nativeId: string;
    readonly now: DateTime.Utc;
    readonly contextUsage: ThreadTokenUsageSnapshot;
    readonly coralTotals?: OrchestrationV2ProviderThread["coralTotals"];
  }) =>
    Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const appThread = {
        createdBy: "user" as const,
        creationSource: "web" as const,
        id: input.threadId,
        projectId: ProjectId.make(`project:${input.threadId}`),
        title: "Coral",
        providerInstanceId: coralInstanceId,
        modelSelection: coralModelSelection,
        runtimeMode: "full-access" as const,
        interactionMode: "default" as const,
        branch: null,
        worktreePath: null,
        branchPullRequest: null,
        activeOrderKey: null,
        activeProviderThreadId: input.providerThreadId,
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: input.threadId,
        },
        forkedFrom: null,
        createdAt: input.now,
        updatedAt: input.now,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
        deletedAt: null,
      };
      const providerThread: OrchestrationV2ProviderThread = {
        id: input.providerThreadId,
        driver: coralDriver,
        providerInstanceId: coralInstanceId,
        providerSessionId: input.providerSessionId,
        appThreadId: input.threadId,
        ownerNodeId: null,
        nativeThreadRef: { driver: coralDriver, nativeId: input.nativeId, strength: "strong" },
        nativeConversationHeadRef: null,
        status: "idle",
        firstRunOrdinal: 1,
        lastRunOrdinal: 1,
        handoffIds: [],
        forkedFrom: null,
        contextUsage: input.contextUsage,
        ...(input.coralTotals === undefined ? {} : { coralTotals: input.coralTotals }),
        createdAt: input.now,
        updatedAt: input.now,
      };
      yield* eventSink.write({
        events: [
          {
            id: EventId.make(`event:${input.threadId}:created`),
            type: "thread.created",
            threadId: input.threadId,
            occurredAt: input.now,
            payload: appThread,
          },
          {
            id: EventId.make(`event:${input.threadId}:pt-created`),
            type: "provider-thread.updated",
            threadId: input.threadId,
            driver: coralDriver,
            providerInstanceId: coralInstanceId,
            occurredAt: input.now,
            payload: providerThread,
          },
        ],
      });
      return { appThread, providerThread };
    });

  it.effect(
    "drops late or stale session-scoped Coral idle runtime events while preserving coralTotals on valid updates",
    () =>
      Effect.gen(function* () {
        const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const now = yield* DateTime.now;
        const at = (ms: number) => DateTime.add(now, { milliseconds: ms });
        const coralThreadId = ThreadId.make("thread:ingest-coral-idle");
        const mainPtId = ProviderThreadId.make("provider-thread:ingest-coral-main");
        const replacementPtId = ProviderThreadId.make("provider-thread:ingest-coral-next");
        const sessionId = ProviderSessionId.make("provider-session:ingest-coral-1");
        const otherSessionId = ProviderSessionId.make("provider-session:ingest-coral-2");
        const initialTotals = {
          inputTokens: 800,
          outputTokens: 200,
          cachedInputTokens: 400,
          partial: false,
          cachePartial: false,
        };
        const { providerThread } = yield* seedCoralThread({
          threadId: coralThreadId,
          providerThreadId: mainPtId,
          providerSessionId: sessionId,
          nativeId: "coral-native-idle",
          now,
          contextUsage: makeCoralContextUsage("gen-1", 3, 1_200),
          coralTotals: initialTotals,
        });

        const ingestIdle = (incoming: OrchestrationV2ProviderThread, inputSessionId = sessionId) =>
          ingestor.ingestNormalized({
            providerSessionId: inputSessionId,
            providerInstanceId: coralInstanceId,
            threadId: coralThreadId,
            event: {
              type: "provider_thread.updated",
              driver: coralDriver,
              sessionScoped: true,
              providerThread: incoming,
            },
          });

        // Stale revision in the same generation is ignored.
        assert.deepEqual(
          yield* ingestIdle({
            ...providerThread,
            coralTotals: undefined,
            contextUsage: makeCoralContextUsage("gen-1", 2, 900),
            updatedAt: at(10),
          }),
          [],
        );

        // Wrong session or wrong native thread ref is ignored.
        assert.deepEqual(
          yield* ingestIdle(
            {
              ...providerThread,
              providerSessionId: otherSessionId,
              coralTotals: undefined,
              contextUsage: makeCoralContextUsage("gen-1", 4, 1_500),
              updatedAt: at(20),
            },
            sessionId,
          ),
          [],
        );
        assert.deepEqual(
          yield* ingestIdle({
            ...providerThread,
            nativeThreadRef: {
              driver: coralDriver,
              nativeId: "coral-native-other",
              strength: "strong",
            },
            coralTotals: undefined,
            contextUsage: makeCoralContextUsage("gen-1", 4, 1_500),
            updatedAt: at(25),
          }),
          [],
        );

        // Valid newer idle report commits and preserves stored coralTotals.
        const valid = yield* ingestIdle({
          ...providerThread,
          coralTotals: undefined,
          contextUsage: makeCoralContextUsage("gen-1", 4, 1_600),
          updatedAt: at(30),
        });
        assert.equal(valid.length, 1);
        const afterValid = (yield* projections.getThreadProjection(coralThreadId))
          .providerThreads[0];
        assert.equal(afterValid?.contextUsage?.coral?.revision, 4);
        assert.deepEqual(afterValid?.coralTotals, initialTotals);

        // Closed Coral provider thread rejects a late idle runtime event.
        yield* eventSink.write({
          events: [
            {
              id: EventId.make("event:ingest-coral:close"),
              type: "provider-thread.updated",
              threadId: coralThreadId,
              driver: coralDriver,
              providerInstanceId: coralInstanceId,
              occurredAt: at(40),
              payload: { ...afterValid!, status: "closed", updatedAt: at(40) },
            },
          ],
        });
        assert.deepEqual(
          yield* ingestIdle({
            ...providerThread,
            status: "idle",
            coralTotals: undefined,
            contextUsage: makeCoralContextUsage("gen-1", 5, 1_700),
            updatedAt: at(50),
          }),
          [],
        );

        // Retired Coral provider thread cannot hijack or mutate once activeProviderThreadId advances.
        const replacementProviderThread: OrchestrationV2ProviderThread = {
          ...providerThread,
          id: replacementPtId,
          nativeThreadRef: {
            driver: coralDriver,
            nativeId: "coral-native-replacement",
            strength: "strong",
          },
          status: "idle",
          firstRunOrdinal: 2,
          lastRunOrdinal: 2,
          coralTotals: undefined,
          updatedAt: at(60),
        };
        yield* eventSink.write({
          events: [
            {
              id: EventId.make("event:ingest-coral:reopen"),
              type: "provider-thread.updated",
              threadId: coralThreadId,
              driver: coralDriver,
              providerInstanceId: coralInstanceId,
              occurredAt: at(60),
              payload: { ...afterValid!, status: "idle", updatedAt: at(60) },
            },
            {
              id: EventId.make("event:ingest-coral:rotate"),
              type: "provider-thread.updated",
              threadId: coralThreadId,
              driver: coralDriver,
              providerInstanceId: coralInstanceId,
              occurredAt: at(60),
              payload: replacementProviderThread,
            },
          ],
        });
        assert.deepEqual(
          yield* ingestIdle({
            ...providerThread,
            status: "idle",
            coralTotals: undefined,
            contextUsage: makeCoralContextUsage("gen-1", 6, 1_900),
            updatedAt: at(70),
          }),
          [],
        );

        const finalProjection = yield* projections.getThreadProjection(coralThreadId);
        assert.equal(finalProjection.thread.activeProviderThreadId, replacementPtId);
        assert.equal(finalProjection.providerThreads[0]?.contextUsage?.coral?.revision, 4);
        assert.deepEqual(finalProjection.providerThreads[0]?.coralTotals, initialTotals);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "suppresses duplicate ended Coral provider_turn.updated omitting turnTokenUsage without losing coralTotals",
    () =>
      Effect.gen(function* () {
        const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const now = yield* DateTime.now;
        const at = (ms: number) => DateTime.add(now, { milliseconds: ms });
        const coralThreadId = ThreadId.make("thread:ingest-coral-turn");
        const mainPtId = ProviderThreadId.make("provider-thread:ingest-coral-turn");
        const sessionId = ProviderSessionId.make("provider-session:ingest-coral-turn");
        const runId = RunId.make("run:ingest-coral-turn:1");
        yield* seedCoralThread({
          threadId: coralThreadId,
          providerThreadId: mainPtId,
          providerSessionId: sessionId,
          nativeId: "coral-native-turn",
          now,
          contextUsage: makeCoralContextUsage("gen-1", 1, 800),
        });

        const measuredTurn: OrchestrationV2ProviderTurn = {
          id: ProviderTurnId.make("turn:ingest-coral-turn:1"),
          providerThreadId: mainPtId,
          nodeId: NodeId.make("node:ingest-coral-turn:1"),
          runAttemptId: RunAttemptId.make("attempt:ingest-coral-turn:1"),
          nativeTurnRef: { driver: coralDriver, nativeId: "native-turn:1", strength: "strong" },
          ordinal: 1,
          status: "completed",
          startedAt: at(10),
          completedAt: at(10),
          tokenUsage: { usedTokens: 1_200, updatedAt: DateTime.formatIso(at(10)) },
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            hasSubagents: false,
            inputTokens: 420,
            outputTokens: 90,
            cachedInputTokens: 210,
          },
        };
        const first = yield* ingestor.ingestNormalized({
          providerSessionId: sessionId,
          providerInstanceId: coralInstanceId,
          threadId: coralThreadId,
          runId,
          event: {
            type: "provider_turn.updated",
            driver: coralDriver,
            providerTurn: measuredTurn,
          },
        });
        assert.isAbove(first.length, 0);

        // Repeated ended root turn omitting turnTokenUsage is recognized as a duplicate and suppressed.
        const duplicate = yield* ingestor.ingestNormalized({
          providerSessionId: sessionId,
          providerInstanceId: coralInstanceId,
          threadId: coralThreadId,
          runId,
          event: {
            type: "provider_turn.updated",
            driver: coralDriver,
            providerTurn: {
              ...measuredTurn,
              turnTokenUsage: undefined,
              completedAt: at(20),
            },
          },
        });
        assert.deepEqual(duplicate, []);

        const projection = yield* projections.getThreadProjection(coralThreadId);
        assert.deepEqual(projection.providerTurns[0]?.turnTokenUsage, measuredTurn.turnTokenUsage);
        assert.deepEqual(projection.providerThreads[0]?.coralTotals, {
          inputTokens: 420,
          outputTokens: 90,
          cachedInputTokens: 210,
          partial: false,
          cachePartial: false,
        });
      }).pipe(Effect.provide(layer)),
  );
});

describe("ProviderEventIngestor progress writes", () => {
  it.effect(
    "stores tool nodes, command items and messages exactly as the JSON event codec encodes them",
    () =>
      Effect.gen(function* () {
        yield* createThread;
        const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
        const eventStore = yield* EventStore.EventStoreV2;
        const sql = yield* SqlClient.SqlClient;
        const driver = ProviderDriverKind.make("acp");
        const startedAt = DateTime.makeUnsafe("2026-03-01T10:00:00.123Z");
        const nativeItemRef = { driver, nativeId: "  call-1  ", strength: "strong" as const };
        const node: OrchestrationV2ExecutionNode = {
          id: NodeId.make("node:ingest-tool"),
          threadId,
          runId: null,
          parentNodeId: null,
          rootNodeId: NodeId.make("node:ingest-root"),
          kind: "tool_call",
          status: "running",
          countsForRun: true,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef,
          runtimeRequestId: null,
          checkpointScopeId: null,
          startedAt,
          completedAt: null,
        };
        const item: OrchestrationV2TurnItem = {
          type: "command_execution",
          id: TurnItemId.make("item:ingest-tool"),
          threadId,
          runId: null,
          nodeId: node.id,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef,
          parentItemId: null,
          ordinal: 4,
          status: "completed",
          title: null,
          toolSource: { key: " shell ", name: "Shell", kind: "integration" },
          input: "ls",
          output: "a\nb",
          exitCode: 0,
          startedAt,
          completedAt: DateTime.makeUnsafe("2026-03-01T10:00:01Z"),
          updatedAt: startedAt,
        };
        const message: OrchestrationV2ConversationMessage = {
          createdBy: "agent",
          creationSource: "provider",
          id: MessageId.make("message:ingest-tool"),
          threadId,
          runId: null,
          nodeId: node.id,
          role: "assistant",
          text: "  partial  ",
          attachments: [],
          streaming: true,
          createdAt: startedAt,
          updatedAt: startedAt,
        };
        // Its notification source encodes to a legacy shape, so it cannot be stringified as decoded.
        const notice: OrchestrationV2ConversationMessage = {
          ...message,
          id: MessageId.make("message:ingest-notice"),
          notification: { source: { kind: "subagent" }, outcome: "completed", summary: "Done" },
        };
        const extraNode = { ...node, extra: "dropped" };
        const ingest = (event: ProviderEventIngestor.ProviderEventIngestInput["event"]) =>
          ingestor.ingestNormalized({
            providerSessionId: ProviderSessionId.make("provider-session:ingest-tool"),
            providerInstanceId: instanceId,
            threadId,
            event,
          });
        const stored = [
          ...(yield* ingest({ type: "node.updated", driver, node: extraNode })),
          ...(yield* ingest({ type: "turn_item.updated", driver, turnItem: item })),
          ...(yield* ingest({ type: "message.updated", driver, message })),
          ...(yield* ingest({ type: "message.updated", driver, message: notice })),
        ];
        assert.deepEqual(yield* ingest({ type: "node.updated", driver, node: extraNode }), []);
        assert.equal(stored.length, 4);
        const encode = Schema.encodeEffect(OrchestrationV2DomainEventJson);
        for (const { event, sequence } of stored) {
          const [row] = yield* sql<{
            readonly event_type: string;
            readonly occurred_at: string;
            readonly payload_json: string;
          }>`SELECT event_type, occurred_at, payload_json FROM orchestration_events WHERE sequence = ${sequence}`;
          const encoded = yield* encode(event);
          assert.deepEqual(row, {
            event_type: encoded.type,
            occurred_at: encoded.occurredAt,
            payload_json: JSON.stringify(encoded.payload),
          });
        }
        const replayed = yield* eventStore
          .read({ threadId, afterSequence: stored[0]!.sequence - 1 })
          .pipe(Stream.runCollect);
        assert.deepEqual(replayed, stored);
      }).pipe(Effect.provide(layer)),
  );
});

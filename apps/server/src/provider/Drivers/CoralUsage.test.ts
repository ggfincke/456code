import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { CoralSettings, ServerSettings as ServerSettingsSchema } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { coralUsageReader, type CoralUsageRecord } from "./CoralUsage.ts";

const encodeUnknownJsonString = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeCoralSettings = Schema.decodeSync(CoralSettings);
const decodeServerSettings = Schema.decodeSync(ServerSettingsSchema);

const testLayer = Sqlite.layerMemory.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "coral-usage-test-" })),
  Layer.provideMerge(NodeServices.layer),
);

const DEFAULT_SETTINGS = decodeServerSettings({});
const WINDOW_START_MS = Date.parse("2026-08-01T00:00:00.000Z");

const seedProviderThread = (input: {
  readonly providerThreadId: string;
  readonly threadId?: string;
  readonly instanceId?: string;
  readonly driver?: string | null;
  readonly provider?: string;
  readonly ownerNodeId?: string | null;
  readonly nativeThreadId?: string | null;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const instanceId = input.instanceId ?? "coral";
    const driver = input.driver === undefined ? "coral" : input.driver;
    const provider = input.provider ?? instanceId;
    yield* sql`INSERT INTO orchestration_v2_projection_provider_threads ${sql.insert({
      provider_thread_id: input.providerThreadId,
      thread_id: input.threadId ?? `thread-${input.providerThreadId}`,
      owner_node_id: input.ownerNodeId ?? null,
      provider,
      driver,
      provider_instance_id: instanceId,
      provider_session_id: `session-${input.providerThreadId}`,
      status: "ready",
      first_run_ordinal: 1,
      last_run_ordinal: 1,
      updated_at: "2026-08-01T12:00:00.000Z",
      payload_json: encodeUnknownJsonString({
        id: input.providerThreadId,
        driver: driver ?? provider,
        ...(input.nativeThreadId === undefined || input.nativeThreadId === null
          ? {}
          : { nativeThreadRef: { driver: "coral", nativeId: input.nativeThreadId } }),
      }),
    })}`;
  });

const seedProviderTurn = (input: {
  readonly providerTurnId: string;
  readonly providerThreadId: string;
  readonly threadId?: string;
  readonly runAttemptId?: string | null;
  readonly ordinal: number;
  readonly status?: string;
  readonly completedAt?: string | null;
  readonly payload: unknown;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO orchestration_v2_projection_provider_turns ${sql.insert({
      provider_turn_id: input.providerTurnId,
      thread_id: input.threadId ?? `thread-${input.providerThreadId}`,
      provider_thread_id: input.providerThreadId,
      node_id: `node-${input.providerTurnId}`,
      run_attempt_id: input.runAttemptId ?? null,
      ordinal: input.ordinal,
      status: input.status ?? "completed",
      started_at: "2026-08-01T09:59:00.000Z",
      completed_at:
        input.completedAt === undefined ? "2026-08-01T10:00:00.000Z" : input.completedAt,
      payload_json:
        typeof input.payload === "string" ? input.payload : encodeUnknownJsonString(input.payload),
    })}`;
  });

const scanCoral = (input?: {
  readonly instanceIds?: ReadonlyArray<string>;
  readonly windowStartMs?: number;
  readonly retentionCutoffMs?: number;
  readonly inWindow?: (timestampMs: number) => boolean;
}) =>
  Effect.gen(function* () {
    if (coralUsageReader.kind !== "scan") {
      return yield* Effect.die("expected coralUsageReader to be a scan reader");
    }
    const config = yield* ServerConfig.ServerConfig;
    const instanceIds = input?.instanceIds ?? ["coral"];
    return yield* coralUsageReader.scan({
      instances: instanceIds.map((id) => ({
        instanceId: ProviderInstanceId.make(id),
        config: decodeCoralSettings({}),
        environment: {},
        configured: true,
      })),
      settings: DEFAULT_SETTINGS,
      windowStartMs: input?.windowStartMs ?? WINDOW_START_MS,
      retentionCutoffMs: input?.retentionCutoffMs ?? 0,
      ...(input?.inWindow === undefined ? {} : { inWindow: input.inWindow }),
      awaitRefresh: false,
      stateDir: config.stateDir,
    });
  });

describe("coralUsageReader", () => {
  it.effect(
    "scans recorded local and exact hosted Coral turns while excluding non-main and out-of-scope rows",
    () =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        yield* fs.writeFileString(config.environmentIdPath, "env-coral-1\n");

        yield* seedProviderThread({
          providerThreadId: "pt-main",
          instanceId: "coral",
          nativeThreadId: "native-thread-1",
        });
        yield* seedProviderThread({
          providerThreadId: "pt-other-driver",
          instanceId: "coral",
          driver: "claudeAgent",
          provider: "claudeAgent",
        });
        yield* seedProviderThread({
          providerThreadId: "pt-child",
          instanceId: "coral",
          ownerNodeId: "node-subagent",
        });
        yield* seedProviderThread({
          providerThreadId: "pt-other-instance",
          instanceId: "coral-other",
          nativeThreadId: "native-thread-other",
        });

        yield* seedProviderTurn({
          providerTurnId: "turn-local",
          providerThreadId: "pt-main",
          ordinal: 1,
          completedAt: "2026-08-01T10:00:00.000Z",
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 1000,
              cachedInputTokens: 600,
              cacheCreationTokens: 100,
              outputTokens: 200,
              reasoningTokens: 50,
              coralCostUsd: 0.42,
              coralReply: {
                inputTokens: 1000,
                outputTokens: 200,
                cachedInputTokens: 600,
                evalMs: 1200,
                promptEvalMs: 400,
              },
            },
          },
        });

        // Local tag resembling a paid model must drop reported cost.
        yield* seedProviderTurn({
          providerTurnId: "turn-local-alias",
          providerThreadId: "pt-main",
          ordinal: 2,
          completedAt: "2026-08-01T10:01:00.000Z",
          payload: {
            model: "claude-opus-4-6",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 400,
              cachedInputTokens: 100,
              outputTokens: 80,
              coralCostUsd: 0.99,
            },
          },
        });

        // Exact hosted Anthropic ref falls back to turnTokenUsage.models and keeps coralCostUsd.
        yield* seedProviderTurn({
          providerTurnId: "turn-hosted-anthropic",
          providerThreadId: "pt-main",
          ordinal: 3,
          completedAt: "2026-08-01T10:02:00.000Z",
          payload: {
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              models: ["anthropic/claude-sonnet-4-6"],
              inputTokens: 500,
              cachedInputTokens: 200,
              outputTokens: 100,
              coralCostUsd: 0.125,
            },
          },
        });

        // Exact hosted OpenAI ref preserves an explicit zero cost.
        yield* seedProviderTurn({
          providerTurnId: "turn-hosted-openai-zero",
          providerThreadId: "pt-main",
          ordinal: 4,
          completedAt: "2026-08-01T10:03:00.000Z",
          payload: {
            model: "openai/gpt-5",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 300,
              cachedInputTokens: 0,
              outputTokens: 50,
              coralCostUsd: 0,
            },
          },
        });

        // Excluded rows: local command, non-main scope, dropped prompt, synthetic, active, pre-window,
        // non-Coral driver, child-owned thread, and unrequested instance.
        yield* seedProviderTurn({
          providerTurnId: "turn-local-cmd",
          providerThreadId: "pt-main",
          ordinal: 5,
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: {
              localCommand: true,
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 100,
              outputTokens: 20,
            },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "turn-subagent-scope",
          providerThreadId: "pt-main",
          ordinal: 6,
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: {
              usageScope: "subagent",
              usageStatus: "complete",
              inputTokens: 100,
              outputTokens: 20,
            },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "turn-dropped",
          providerThreadId: "pt-main",
          ordinal: 7,
          payload: {
            model: "gemma4:31b-mlx",
            promptDropped: true,
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "turn-synthetic",
          providerThreadId: "pt-main",
          ordinal: 8,
          payload: {
            model: "<synthetic>",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 50,
              outputTokens: 10,
            },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "turn-running",
          providerThreadId: "pt-main",
          ordinal: 9,
          status: "running",
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 50,
              outputTokens: 10,
            },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "turn-before-window",
          providerThreadId: "pt-main",
          ordinal: 10,
          completedAt: "2026-07-31T23:59:59.000Z",
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 999,
              outputTokens: 99,
            },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "turn-other-driver",
          providerThreadId: "pt-other-driver",
          ordinal: 1,
          payload: {
            model: "claude-opus-4-6",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 100,
              outputTokens: 20,
            },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "turn-child-thread",
          providerThreadId: "pt-child",
          ordinal: 1,
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 100,
              outputTokens: 20,
            },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "turn-other-instance",
          providerThreadId: "pt-other-instance",
          ordinal: 1,
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 100,
              outputTokens: 20,
            },
          },
        });

        const [scan] = yield* scanCoral();
        assert.isDefined(scan);
        assert.strictEqual(scan.status, "ok");
        assert.strictEqual(scan.volumeId, "env:env-coral-1:coral");
        assert.strictEqual(scan.files?.length, 1);

        const records = scan.files?.[0]?.records as readonly CoralUsageRecord[];
        assert.strictEqual(records.length, 4);
        assert.deepStrictEqual(records[0], {
          provider: "coral",
          timestampMs: Date.parse("2026-08-01T10:00:00.000Z"),
          model: "gemma4:31b-mlx",
          sessionId: "native-thread-1",
          totals: {
            uncachedInputTokens: 300,
            cachedInputTokens: 600,
            cacheCreationTokens: 100,
            outputTokens: 200,
            reasoningTokens: 50,
          },
          reportedCostUsd: null,
          speed: "standard",
          dedupeKey: "coral:env-coral-1:coral:turn:turn-local",
          coralReply: {
            inputTokens: 1000,
            outputTokens: 200,
            cachedInputTokens: 600,
            evalMs: 1200,
            promptEvalMs: 400,
          },
        });
        assert.strictEqual(records[1]?.model, "claude-opus-4-6");
        assert.strictEqual(records[1]?.reportedCostUsd, null);
        assert.strictEqual(records[2]?.model, "anthropic/claude-sonnet-4-6");
        assert.strictEqual(records[2]?.reportedCostUsd, 0.125);
        assert.strictEqual(records[3]?.model, "openai/gpt-5");
        assert.strictEqual(records[3]?.reportedCostUsd, 0);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "deduplicates attempts and strong native turns by rank and reports unmeasured turns as partial",
    () =>
      Effect.gen(function* () {
        yield* seedProviderThread({
          providerThreadId: "pt-dedupe",
          instanceId: "coral",
          nativeThreadId: "native-dedupe",
        });

        // Same run_attempt_id: gap (rank 1), larger partial (rank 2), and complete (rank 3) -> complete wins.
        yield* seedProviderTurn({
          providerTurnId: "dup-gap",
          providerThreadId: "pt-dedupe",
          runAttemptId: "attempt-1",
          ordinal: 1,
          completedAt: "2026-08-01T10:00:00.000Z",
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: { usageScope: "main_agent", usageStatus: "unavailable" },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "dup-partial",
          providerThreadId: "pt-dedupe",
          runAttemptId: "attempt-1",
          ordinal: 2,
          completedAt: "2026-08-01T10:00:05.000Z",
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "partial",
              inputTokens: 900,
              cachedInputTokens: 0,
              outputTokens: 100,
            },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "dup-complete",
          providerThreadId: "pt-dedupe",
          runAttemptId: "attempt-1",
          ordinal: 3,
          completedAt: "2026-08-01T10:00:10.000Z",
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 300,
              cachedInputTokens: 100,
              outputTokens: 50,
            },
          },
        });

        // Transitive union across attempt id and strong native turn ref; tie breaks on reportedCostUsd.
        yield* seedProviderTurn({
          providerTurnId: "bridge-attempt-only",
          providerThreadId: "pt-dedupe",
          runAttemptId: "attempt-bridge",
          ordinal: 4,
          completedAt: "2026-08-01T10:01:00.000Z",
          payload: {
            model: "openai/gpt-5",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "partial",
              inputTokens: 100,
              cachedInputTokens: 0,
              outputTokens: 20,
            },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "bridge-native-only",
          providerThreadId: "pt-dedupe",
          runAttemptId: null,
          ordinal: 5,
          completedAt: "2026-08-01T10:01:05.000Z",
          payload: {
            model: "openai/gpt-5",
            nativeTurnRef: { driver: "coral", nativeId: "nt-bridge", strength: "strong" },
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 400,
              cachedInputTokens: 100,
              outputTokens: 100,
            },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "bridge-both",
          providerThreadId: "pt-dedupe",
          runAttemptId: "attempt-bridge",
          ordinal: 6,
          completedAt: "2026-08-01T10:01:10.000Z",
          payload: {
            model: "openai/gpt-5",
            nativeTurnRef: { driver: "coral", nativeId: "nt-bridge", strength: "strong" },
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 400,
              cachedInputTokens: 100,
              outputTokens: 100,
              coralCostUsd: 0.05,
            },
          },
        });

        // Complete attempt before window suppresses a later gap for the same attempt inside the window.
        yield* seedProviderTurn({
          providerTurnId: "pre-window-complete",
          providerThreadId: "pt-dedupe",
          runAttemptId: "attempt-before",
          ordinal: 7,
          completedAt: "2026-07-31T23:55:00.000Z",
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 200,
              cachedInputTokens: 0,
              outputTokens: 40,
            },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "in-window-duplicate-gap",
          providerThreadId: "pt-dedupe",
          runAttemptId: "attempt-before",
          ordinal: 8,
          completedAt: "2026-08-01T10:02:00.000Z",
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: { usageScope: "main_agent", usageStatus: "unavailable" },
          },
        });

        // Standalone unmeasured turn in window turns the scan status into partial; a later out-of-window gap does not.
        yield* seedProviderTurn({
          providerTurnId: "standalone-gap",
          providerThreadId: "pt-dedupe",
          ordinal: 9,
          completedAt: "2026-08-01T10:03:00.000Z",
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: { usageScope: "main_agent", usageStatus: "unavailable" },
          },
        });
        yield* seedProviderTurn({
          providerTurnId: "after-window-gap",
          providerThreadId: "pt-dedupe",
          ordinal: 10,
          completedAt: "2026-08-03T10:00:00.000Z",
          payload: {
            model: "gemma4:31b-mlx",
            turnTokenUsage: { usageScope: "main_agent", usageStatus: "unavailable" },
          },
        });

        const windowEndMs = Date.parse("2026-08-02T00:00:00.000Z");
        const [scan] = yield* scanCoral({
          inWindow: (timestampMs) => timestampMs >= WINDOW_START_MS && timestampMs < windowEndMs,
        });
        assert.isDefined(scan);
        assert.strictEqual(scan.status, "partial");
        assert.strictEqual(scan.message, "1 Coral turn lacked complete usage or model metadata.");
        const records = scan.files?.[0]?.records ?? [];
        assert.strictEqual(records.length, 2);
        assert.deepStrictEqual(records[0]?.totals, {
          uncachedInputTokens: 200,
          cachedInputTokens: 100,
          cacheCreationTokens: 0,
          outputTokens: 50,
          reasoningTokens: 0,
        });
        assert.strictEqual(records[1]?.model, "openai/gpt-5");
        assert.strictEqual(records[1]?.reportedCostUsd, 0.05);
        assert.isTrue(records[1]?.dedupeKey?.endsWith(":native:native-dedupe:nt-bridge"));
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("classifies complete, partial, and unknown cache splits on Coral turns", () =>
    Effect.gen(function* () {
      yield* seedProviderThread({
        providerThreadId: "pt-cache",
        instanceId: "coral",
        nativeThreadId: "native-cache",
      });
      yield* seedProviderTurn({
        providerTurnId: "cache-complete",
        providerThreadId: "pt-cache",
        ordinal: 1,
        completedAt: "2026-08-01T10:00:00.000Z",
        payload: {
          model: "gemma4:31b-mlx",
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 1000,
            cachedInputTokens: 250,
            outputTokens: 80,
          },
        },
      });
      yield* seedProviderTurn({
        providerTurnId: "cache-unknown",
        providerThreadId: "pt-cache",
        ordinal: 2,
        completedAt: "2026-08-01T10:01:00.000Z",
        payload: {
          model: "gemma4:31b-mlx",
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 1000,
            outputTokens: 80,
          },
        },
      });
      yield* seedProviderTurn({
        providerTurnId: "cache-partial-flag",
        providerThreadId: "pt-cache",
        ordinal: 3,
        completedAt: "2026-08-01T10:02:00.000Z",
        payload: {
          model: "gemma4:31b-mlx",
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 1000,
            cachedInputTokens: 400,
            cachePartial: true,
            outputTokens: 80,
          },
        },
      });
      yield* seedProviderTurn({
        providerTurnId: "cache-interrupted",
        providerThreadId: "pt-cache",
        ordinal: 4,
        status: "interrupted",
        completedAt: "2026-08-01T10:03:00.000Z",
        payload: {
          model: "gemma4:31b-mlx",
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 500,
            cachedInputTokens: 100,
            outputTokens: 40,
          },
        },
      });

      const [scan] = yield* scanCoral();
      const records = scan?.files?.[0]?.records ?? [];
      assert.strictEqual(scan?.status, "partial");
      assert.deepStrictEqual(
        records.map((record) => ({
          cacheSplit: record.cacheSplit,
          uncached: record.totals.uncachedInputTokens,
          cached: record.totals.cachedInputTokens,
        })),
        [
          { cacheSplit: undefined, uncached: 750, cached: 250 },
          { cacheSplit: "unknown", uncached: 1000, cached: 0 },
          { cacheSplit: "partial", uncached: 600, cached: 400 },
          { cacheSplit: "partial", uncached: 400, cached: 100 },
        ],
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("returns failed scan status when the database query fails", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DROP TABLE orchestration_v2_projection_provider_turns`;

      const [scan] = yield* scanCoral();
      assert.isDefined(scan);
      assert.strictEqual(scan.status, "failed");
      assert.deepStrictEqual(scan.files, []);
      assert.strictEqual(
        scan.message,
        "Coral usage history could not be read from the server database.",
      );
    }).pipe(Effect.provide(testLayer)),
  );
});

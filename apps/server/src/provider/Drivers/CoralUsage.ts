// apps/server/src/provider/Drivers/CoralUsage.ts
// scans 456code statev2 settled provider-turn projections for coral usage
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { TurnTokenUsage } from "@t3tools/contracts/providerRuntime";
import type { CoralSettings } from "@t3tools/contracts/settings";
import {
  isCoralHostedUsageModel,
  type UsageCacheSplit,
  type UsageTokenTotals,
} from "@t3tools/contracts/usage";
import {
  parseTimestampMs,
  totalTokens,
  type ProviderUsageReader,
  type ProviderUsageScan,
  type UsageRecord,
} from "@t3tools/provider-core/server/usage";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import { readDirectoryVolumeId } from "../../usage/usageTranscriptReader.ts";

export type CoralUsageReply = NonNullable<TurnTokenUsage["coralReply"]>;

export interface CoralUsageRecord extends UsageRecord {
  readonly provider: "coral";
  readonly coralReply?: CoralUsageReply;
}

export type CoralUsageReaderEnv =
  | SqlClient.SqlClient
  | ServerConfig.ServerConfig
  | FileSystem.FileSystem
  | Path.Path;

interface CoralTurnRow {
  readonly provider_thread_id: string;
  readonly provider_instance_id: string;
  readonly thread_native_id: string | null;
  readonly provider_turn_id: string;
  readonly run_attempt_id: string | null;
  readonly ordinal: number;
  readonly status: string;
  readonly completed_at: string;
  readonly turn_payload_json: string;
}

type CoralTurnCandidate =
  | {
      readonly kind: "record";
      readonly rank: 2 | 3;
      readonly completedAtMs: number;
      readonly runAttemptId: string | undefined;
      readonly strongNativeKey: string | undefined;
      readonly record: CoralUsageRecord;
    }
  | {
      readonly kind: "gap";
      readonly rank: 1;
      readonly completedAtMs: number;
      readonly runAttemptId: string | undefined;
      readonly strongNativeKey: string | undefined;
    };

const SYNTHETIC_MODELS = new Set(["<synthetic>", "synthetic"]);
const RETENTION_QUERY_SLACK_MS = 60_000;
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeInstanceIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asNonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : undefined;
}

function asNonNegativeFinite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function parseCoralReply(value: unknown): CoralUsageReply | undefined {
  const raw = asRecord(value);
  if (raw === undefined) return undefined;
  const inputTokens = asNonNegativeInt(raw["inputTokens"]);
  const outputTokens = asNonNegativeInt(raw["outputTokens"]);
  const cachedInputTokens = asNonNegativeInt(raw["cachedInputTokens"]);
  const evalMs = asNonNegativeFinite(raw["evalMs"]);
  const promptEvalMs = asNonNegativeFinite(raw["promptEvalMs"]);
  const loadMs = asNonNegativeFinite(raw["loadMs"]);
  const firstTokenMs = asNonNegativeFinite(raw["firstTokenMs"]);
  const firstThinkingMs = asNonNegativeFinite(raw["firstThinkingMs"]);
  const firstContentMs = asNonNegativeFinite(raw["firstContentMs"]);
  const elapsedMs = asNonNegativeFinite(raw["elapsedMs"]);
  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    cachedInputTokens === undefined &&
    evalMs === undefined &&
    promptEvalMs === undefined &&
    loadMs === undefined &&
    firstTokenMs === undefined &&
    firstThinkingMs === undefined &&
    firstContentMs === undefined &&
    elapsedMs === undefined
  ) {
    return undefined;
  }
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(cachedInputTokens === undefined ? {} : { cachedInputTokens }),
    ...(evalMs === undefined ? {} : { evalMs }),
    ...(promptEvalMs === undefined ? {} : { promptEvalMs }),
    ...(loadMs === undefined ? {} : { loadMs }),
    ...(firstTokenMs === undefined ? {} : { firstTokenMs }),
    ...(firstThinkingMs === undefined ? {} : { firstThinkingMs }),
    ...(firstContentMs === undefined ? {} : { firstContentMs }),
    ...(elapsedMs === undefined ? {} : { elapsedMs }),
  };
}

function resolveExecutedModel(
  payload: Record<string, unknown>,
  usage: Record<string, unknown> | undefined,
): string | undefined {
  const turnModel = asTrimmedString(payload["model"]);
  if (turnModel !== undefined) return turnModel;
  const models = usage?.["models"];
  if (!Array.isArray(models)) return undefined;
  for (const candidate of models) {
    const model = asTrimmedString(candidate);
    if (model !== undefined) return model;
  }
  return undefined;
}

function parseCoralTurnRow(
  row: CoralTurnRow,
  environmentScope: string,
  retentionCutoffMs: number,
): CoralTurnCandidate | null {
  const completedAtMs = parseTimestampMs(row.completed_at);
  if (completedAtMs === null) return null;
  if (retentionCutoffMs > 0 && completedAtMs < retentionCutoffMs) return null;

  const runAttemptId = asTrimmedString(row.run_attempt_id);
  const decoded = decodeJson(row.turn_payload_json);
  const payload = Option.isSome(decoded) ? asRecord(decoded.value) : undefined;
  if (payload === undefined) {
    return {
      kind: "gap",
      rank: 1,
      completedAtMs,
      runAttemptId,
      strongNativeKey: undefined,
    };
  }

  const usage = asRecord(payload["turnTokenUsage"]);
  if (usage?.["localCommand"] === true) return null;
  const usageScope = usage?.["usageScope"];
  if (usageScope !== undefined && usageScope !== "main_agent") return null;

  const hasAnyUsageCount =
    usage !== undefined &&
    (asNonNegativeInt(usage["inputTokens"]) !== undefined ||
      asNonNegativeInt(usage["outputTokens"]) !== undefined ||
      asNonNegativeInt(usage["cachedInputTokens"]) !== undefined ||
      asNonNegativeInt(usage["cacheCreationTokens"]) !== undefined);
  if (payload["promptDropped"] === true && !hasAnyUsageCount) return null;

  const nativeThreadId =
    asTrimmedString(asRecord(payload["nativeThreadRef"])?.["nativeId"]) ??
    asTrimmedString(row.thread_native_id);
  const nativeTurnRef = asRecord(payload["nativeTurnRef"]);
  const strongNativeTurnId =
    nativeTurnRef?.["driver"] === "coral" && nativeTurnRef?.["strength"] === "strong"
      ? asTrimmedString(nativeTurnRef["nativeId"])
      : undefined;
  const strongNativeKey =
    nativeThreadId !== undefined && strongNativeTurnId !== undefined
      ? `${nativeThreadId}\0${strongNativeTurnId}`
      : undefined;

  const executedModel = resolveExecutedModel(payload, usage);
  if (executedModel !== undefined && SYNTHETIC_MODELS.has(executedModel.toLowerCase())) {
    return null;
  }
  if (
    usage === undefined ||
    usage["usageStatus"] === "unavailable" ||
    executedModel === undefined
  ) {
    return {
      kind: "gap",
      rank: 1,
      completedAtMs,
      runAttemptId,
      strongNativeKey,
    };
  }

  const rawInput = asNonNegativeInt(usage["inputTokens"]);
  const rawOutput = asNonNegativeInt(usage["outputTokens"]);
  const inputTokens = rawInput ?? 0;
  const outputTokens = rawOutput ?? 0;
  // TurnTokenUsage inputTokens includes cache reads and writes; subtract valid subsets once.
  const rawCachedRead =
    rawInput !== undefined ? asNonNegativeInt(usage["cachedInputTokens"]) : undefined;
  const cachedInputTokens = rawCachedRead === undefined ? 0 : Math.min(rawCachedRead, inputTokens);
  const rawCacheWrite =
    rawInput !== undefined ? asNonNegativeInt(usage["cacheCreationTokens"]) : undefined;
  const cacheCreationTokens =
    rawCacheWrite === undefined ? 0 : Math.min(rawCacheWrite, inputTokens - cachedInputTokens);
  const uncachedInputTokens = Math.max(0, inputTokens - cachedInputTokens - cacheCreationTokens);
  // Reasoning stays within outputTokens and must not be added again.
  const rawReasoning =
    rawOutput !== undefined ? asNonNegativeInt(usage["reasoningTokens"]) : undefined;
  const reasoningTokens = rawReasoning === undefined ? 0 : Math.min(rawReasoning, outputTokens);

  const totals: UsageTokenTotals = {
    uncachedInputTokens,
    cachedInputTokens,
    cacheCreationTokens,
    outputTokens,
    reasoningTokens,
  };
  const partial =
    usage["usageStatus"] !== "complete" ||
    rawInput === undefined ||
    rawOutput === undefined ||
    row.status !== "completed";
  const cacheSplit: UsageCacheSplit | undefined =
    rawCachedRead === undefined
      ? "unknown"
      : partial || usage["cachePartial"] === true
        ? "partial"
        : undefined;
  const reportedCostUsd = isCoralHostedUsageModel(executedModel)
    ? (asNonNegativeFinite(usage["coralCostUsd"]) ?? null)
    : null;

  if (totalTokens(totals) === 0 && reportedCostUsd === null) {
    return partial
      ? {
          kind: "gap",
          rank: 1,
          completedAtMs,
          runAttemptId,
          strongNativeKey,
        }
      : null;
  }

  const coralReply = parseCoralReply(usage["coralReply"]);
  const sessionId = nativeThreadId ?? row.provider_thread_id;
  const dedupeKey =
    strongNativeKey !== undefined
      ? `coral:${environmentScope}:${row.provider_instance_id}:native:${nativeThreadId}:${strongNativeTurnId}`
      : runAttemptId !== undefined
        ? `coral:${environmentScope}:${row.provider_instance_id}:attempt:${runAttemptId}`
        : `coral:${environmentScope}:${row.provider_instance_id}:turn:${row.provider_turn_id}`;

  const record: CoralUsageRecord = {
    provider: "coral",
    timestampMs: completedAtMs,
    model: executedModel,
    sessionId,
    totals,
    ...(cacheSplit === undefined ? {} : { cacheSplit }),
    reportedCostUsd,
    speed: "standard",
    dedupeKey,
    ...(coralReply === undefined ? {} : { coralReply }),
  };

  return {
    kind: "record",
    rank: partial ? 2 : 3,
    completedAtMs,
    runAttemptId,
    strongNativeKey,
    record,
  };
}

function cacheSplitScore(split: UsageCacheSplit | undefined): number {
  if (split === "unknown") return 0;
  if (split === "partial") return 1;
  return 2;
}

function prefersCandidate(incoming: CoralTurnCandidate, current: CoralTurnCandidate): boolean {
  if (incoming.rank !== current.rank) return incoming.rank > current.rank;
  if (incoming.kind !== "record" || current.kind !== "record") return false;
  const incomingTokens = totalTokens(incoming.record.totals);
  const currentTokens = totalTokens(current.record.totals);
  if (incomingTokens !== currentTokens) return incomingTokens > currentTokens;
  const incomingHasCost = incoming.record.reportedCostUsd !== null;
  const currentHasCost = current.record.reportedCostUsd !== null;
  if (incomingHasCost !== currentHasCost) return incomingHasCost;
  const incomingSplit = cacheSplitScore(incoming.record.cacheSplit);
  const currentSplit = cacheSplitScore(current.record.cacheSplit);
  return incomingSplit > currentSplit;
}

function deduplicateInstanceCandidates(
  candidates: ReadonlyArray<CoralTurnCandidate>,
): ReadonlyArray<CoralTurnCandidate> {
  const groups: Array<{ parent: number; best: CoralTurnCandidate }> = [];
  const byAttemptId = new Map<string, number>();
  const byStrongNativeKey = new Map<string, number>();

  const find = (index: number): number => {
    let root = index;
    while (groups[root]!.parent !== root) root = groups[root]!.parent;
    let cursor = index;
    while (cursor !== root) {
      const next = groups[cursor]!.parent;
      groups[cursor]!.parent = root;
      cursor = next;
    }
    return root;
  };

  const union = (left: number, right: number): number => {
    const a = find(left);
    const b = find(right);
    if (a === b) return a;
    // Keep the lower index as root so surviving entries stay in SQL completion order.
    const [target, source] = a < b ? [a, b] : [b, a];
    groups[source]!.parent = target;
    if (prefersCandidate(groups[source]!.best, groups[target]!.best)) {
      groups[target]!.best = groups[source]!.best;
    }
    return target;
  };

  for (const candidate of candidates) {
    const attemptGroup =
      candidate.runAttemptId === undefined ? undefined : byAttemptId.get(candidate.runAttemptId);
    const nativeGroup =
      candidate.strongNativeKey === undefined
        ? undefined
        : byStrongNativeKey.get(candidate.strongNativeKey);

    let root: number;
    if (attemptGroup !== undefined && nativeGroup !== undefined) {
      root = union(attemptGroup, nativeGroup);
      if (prefersCandidate(candidate, groups[root]!.best)) {
        groups[root]!.best = candidate;
      }
    } else if (attemptGroup !== undefined || nativeGroup !== undefined) {
      root = find(attemptGroup ?? nativeGroup!);
      if (prefersCandidate(candidate, groups[root]!.best)) {
        groups[root]!.best = candidate;
      }
    } else {
      root = groups.length;
      groups.push({ parent: root, best: candidate });
    }

    if (candidate.runAttemptId !== undefined) byAttemptId.set(candidate.runAttemptId, root);
    if (candidate.strongNativeKey !== undefined) {
      byStrongNativeKey.set(candidate.strongNativeKey, root);
    }
  }

  const resolved: CoralTurnCandidate[] = [];
  for (let index = 0; index < groups.length; index += 1) {
    if (groups[index]!.parent === index) resolved.push(groups[index]!.best);
  }
  return resolved;
}

const resolveCoralUsageIdentity = Effect.fn("CoralUsage.resolveIdentity")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const resolvedDbPath = yield* fileSystem
    .realPath(config.dbPath)
    .pipe(Effect.orElseSucceed(() => path.resolve(config.dbPath)));
  const environmentId = yield* fileSystem.readFileString(config.environmentIdPath).pipe(
    Effect.map((value) => {
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }),
    Effect.orElseSucceed(() => undefined),
  );
  const dbVolumeId =
    environmentId !== undefined
      ? undefined
      : yield* Effect.promise(async () => {
          const dbVol = await readDirectoryVolumeId(resolvedDbPath);
          const resolved = dbVol.length > 0 ? dbVol : await readDirectoryVolumeId(config.stateDir);
          return resolved.length > 0 ? resolved : undefined;
        });
  return {
    resolvedDbPath,
    environmentId,
    dbVolumeId,
    environmentScope: environmentId ?? dbVolumeId ?? resolvedDbPath,
  };
});

function sourcePathForInstance(resolvedDbPath: string, instanceId: ProviderInstanceId): string {
  return `${resolvedDbPath}#coral:${instanceId}`;
}

function volumeIdForInstance(input: {
  readonly environmentId: string | undefined;
  readonly dbVolumeId: string | undefined;
  readonly instanceId: ProviderInstanceId;
}): string {
  if (input.environmentId !== undefined) return `env:${input.environmentId}:${input.instanceId}`;
  if (input.dbVolumeId !== undefined) return `${input.dbVolumeId}:${input.instanceId}`;
  return `instance:${input.instanceId}`;
}

export const coralUsageReader: ProviderUsageReader<CoralSettings, CoralUsageReaderEnv> = {
  kind: "scan",
  provider: "coral",
  scan: Effect.fn("coralUsageReader.scan")(function* ({
    instances,
    windowStartMs,
    retentionCutoffMs,
    inWindow,
  }) {
    if (instances.length === 0) return [];
    const uniqueInstances = [
      ...new Map(instances.map((instance) => [instance.instanceId, instance])).values(),
    ];
    const identity = yield* resolveCoralUsageIdentity();
    const sql = yield* SqlClient.SqlClient;
    const instanceIdsJson = encodeInstanceIds(
      uniqueInstances.map((instance) => String(instance.instanceId)),
    );
    const retentionFloorIso =
      retentionCutoffMs > 0
        ? DateTime.formatIso(
            DateTime.makeUnsafe(Math.max(0, retentionCutoffMs - RETENTION_QUERY_SLACK_MS)),
          )
        : null;
    const retentionClause =
      retentionFloorIso === null ? sql`` : sql`AND turn.completed_at >= ${retentionFloorIso}`;

    const queryResult = yield* sql<CoralTurnRow>`
      SELECT
        provider_thread.provider_thread_id AS provider_thread_id,
        provider_thread.provider_instance_id AS provider_instance_id,
        json_extract(provider_thread.payload_json, '$.nativeThreadRef.nativeId') AS thread_native_id,
        turn.provider_turn_id AS provider_turn_id,
        turn.run_attempt_id AS run_attempt_id,
        turn.ordinal AS ordinal,
        turn.status AS status,
        turn.completed_at AS completed_at,
        turn.payload_json AS turn_payload_json
      FROM orchestration_v2_projection_provider_threads AS provider_thread
      INNER JOIN orchestration_v2_projection_provider_turns AS turn
        ON turn.provider_thread_id = provider_thread.provider_thread_id
      WHERE provider_thread.provider_instance_id IN (
        SELECT value FROM json_each(${instanceIdsJson})
      )
        AND COALESCE(
          provider_thread.driver,
          json_extract(provider_thread.payload_json, '$.driver'),
          provider_thread.provider
        ) = 'coral'
        AND provider_thread.owner_node_id IS NULL
        AND turn.status IN ('completed', 'interrupted', 'failed', 'cancelled')
        AND turn.completed_at IS NOT NULL
        ${retentionClause}
      ORDER BY turn.completed_at ASC, turn.ordinal ASC, turn.provider_turn_id ASC
    `.pipe(NodeSqliteClient.readOnly, Effect.result);

    if (queryResult._tag === "Failure") {
      return uniqueInstances.map(({ instanceId }): ProviderUsageScan => ({
        dir: sourcePathForInstance(identity.resolvedDbPath, instanceId),
        volumeId: volumeIdForInstance({
          environmentId: identity.environmentId,
          dbVolumeId: identity.dbVolumeId,
          instanceId,
        }),
        status: "failed",
        message: "Coral usage history could not be read from the server database.",
        files: [],
      }));
    }

    const candidatesByInstance = new Map<string, CoralTurnCandidate[]>();
    for (const row of queryResult.success) {
      const candidate = parseCoralTurnRow(row, identity.environmentScope, retentionCutoffMs);
      if (candidate === null) continue;
      let bucket = candidatesByInstance.get(row.provider_instance_id);
      if (bucket === undefined) {
        bucket = [];
        candidatesByInstance.set(row.provider_instance_id, bucket);
      }
      bucket.push(candidate);
    }

    const effectiveSinceMs = Math.max(windowStartMs, retentionCutoffMs);
    const matchesWindow = inWindow ?? ((timestampMs: number) => timestampMs >= effectiveSinceMs);
    const scans: ProviderUsageScan[] = [];
    for (const { instanceId } of uniqueInstances) {
      const dir = sourcePathForInstance(identity.resolvedDbPath, instanceId);
      const volumeId = volumeIdForInstance({
        environmentId: identity.environmentId,
        dbVolumeId: identity.dbVolumeId,
        instanceId,
      });
      const deduped = deduplicateInstanceCandidates(
        candidatesByInstance.get(String(instanceId)) ?? [],
      );
      const records: CoralUsageRecord[] = [];
      let gapTurns = 0;
      for (const entry of deduped) {
        if (!matchesWindow(entry.completedAtMs)) continue;
        if (entry.kind === "gap") {
          gapTurns += 1;
        } else {
          if (entry.rank === 2) gapTurns += 1;
          records.push(entry.record);
        }
      }
      scans.push({
        dir,
        volumeId,
        status: gapTurns > 0 ? "partial" : "ok",
        ...(gapTurns > 0
          ? {
              message: `${gapTurns} Coral ${gapTurns === 1 ? "turn" : "turns"} lacked complete usage or model metadata.`,
            }
          : {}),
        files: records.length > 0 ? [{ path: dir, records }] : [],
      });
    }
    return scans;
  }),
};

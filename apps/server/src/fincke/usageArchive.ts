// apps/server/src/fincke/usageArchive.ts
// compact imported usage history that live transcripts never count again
// oxlint-disable-next-line effecttsgo/node-builtin-import -- usage row ids hash synchronously.
import * as NodeCrypto from "node:crypto";

import type { UsageProviderKind } from "@456code/contracts/usage";
import type { UsageRecord, UsageSpeed } from "@456code/provider-core/server/usage";
import * as Schema from "effect/Schema";

import { mergeUsageCopies } from "../usage/usageAggregation.ts";

export const USAGE_ARCHIVE_FILE_NAME = "usage-archive.json";
// the client shows these when two environments hold the same archive
export const USAGE_ARCHIVE_HOST_ID = "usage-archive";
export const USAGE_ARCHIVE_PATH = "Imported history";

const HOUR_MS = 60 * 60 * 1000;
// * every context tier LiteLLM prices; requests only share a row within one tier
const CONTEXT_TIERS = [32_000, 100_000, 128_000, 200_000, 256_000, 272_000, 512_000];

const ImportedProvider = Schema.Literals(["claude", "codex", "opencode"]);
const isImportedProvider = Schema.is(ImportedProvider);

const ArchiveRow = Schema.Struct({
  provider: ImportedProvider,
  hour: Schema.Int,
  model: Schema.String,
  rateModel: Schema.optionalKey(Schema.String),
  session: Schema.String,
  speed: Schema.Literals(["standard", "fast", "ultrafast"]),
  /** Largest prompt among the summed requests. */
  promptTokens: Schema.Int,
  requests: Schema.Int,
  /** Uncached, cached, cache write, output, reasoning, 1-hour cache write. */
  tokens: Schema.Tuple([Schema.Int, Schema.Int, Schema.Int, Schema.Int, Schema.Int, Schema.Int]),
  reportedCostUsd: Schema.NullOr(Schema.Number),
});
type ArchiveRow = typeof ArchiveRow.Type;

const ArchiveFile = Schema.Struct({
  version: Schema.Literal(1),
  id: Schema.String,
  untilMs: Schema.Number,
  rows: Schema.Array(ArchiveRow),
  /** Base64 of the sorted 64-bit hashes of every imported request's key. */
  keys: Schema.String,
});
const ArchiveJson = Schema.fromJsonString(ArchiveFile);
export const decodeUsageArchiveFile = Schema.decodeUnknownEffect(ArchiveJson);
export const encodeUsageArchiveFile = Schema.encodeEffect(ArchiveJson);
export type UsageArchiveFile = typeof ArchiveFile.Type;

export interface UsageArchive {
  readonly id: string;
  /** Newest imported request, so later live records skip the key lookup. */
  readonly untilMs: number;
  readonly records: readonly UsageRecord[];
  /** Whether a live record was imported; call once per record, in file order. */
  readonly makeFileFilter: () => (record: UsageRecord) => boolean;
}

/** Keys records alike in every copy of a transcript; call once per record, in file order. */
function makeRecordKeys() {
  const occurrences = new Map<string, number>();
  return (record: UsageRecord): string => {
    if (record.provider !== "codex" && record.dedupeKey !== null) return record.dedupeKey;
    // moved Codex rollouts repeat whole events, while equal events in one file are separate
    const key = JSON.stringify([
      record.provider,
      record.sessionId,
      record.timestampMs,
      record.model,
      record.totals,
    ]);
    const occurrence = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, occurrence);
    return `${key}:${occurrence}`;
  };
}

const hashKey = (provider: UsageProviderKind, key: string): Buffer =>
  NodeCrypto.createHash("sha1").update(`${provider}\0${key}`).digest().subarray(0, 8);

const promptTokensOf = ({ totals }: UsageRecord) =>
  totals.uncachedInputTokens + totals.cachedInputTokens + totals.cacheCreationTokens;

type MutableRow = { -readonly [K in keyof ArchiveRow]: ArchiveRow[K] };

function rowOf(provider: ArchiveRow["provider"], record: UsageRecord, hour: number): MutableRow {
  const { totals } = record;
  return {
    provider,
    hour,
    model: record.model,
    ...(record.rateModel === undefined ? {} : { rateModel: record.rateModel }),
    session: record.sessionId,
    speed: record.speed satisfies UsageSpeed,
    promptTokens: promptTokensOf(record),
    requests: 1,
    tokens: [
      totals.uncachedInputTokens,
      totals.cachedInputTokens,
      totals.cacheCreationTokens,
      totals.outputTokens,
      totals.reasoningTokens,
      record.cacheCreation1hTokens ?? 0,
    ],
    reportedCostUsd: record.reportedCostUsd,
  };
}

function addRow(sum: MutableRow, row: MutableRow) {
  const [a0, a1, a2, a3, a4, a5] = sum.tokens;
  const [b0, b1, b2, b3, b4, b5] = row.tokens;
  sum.tokens = [a0 + b0, a1 + b1, a2 + b2, a3 + b3, a4 + b4, a5 + b5];
  sum.requests += row.requests;
  sum.promptTokens = Math.max(sum.promptTokens, row.promptTokens);
  if (sum.reportedCostUsd !== null && row.reportedCostUsd !== null) {
    sum.reportedCostUsd += row.reportedCostUsd;
  }
}

/** Collects transcripts file by file, keeping one copy of each request. */
export class UsageArchiveBuilder {
  readonly #records = new Map<string, UsageRecord>();

  addFile(records: readonly UsageRecord[]): void {
    const keyOf = makeRecordKeys();
    for (const record of records) {
      const key = `${record.provider}\0${keyOf(record)}`;
      const held = this.#records.get(key);
      this.#records.set(key, held === undefined ? record : mergeUsageCopies(held, record));
    }
  }

  build(): UsageArchiveFile {
    const rows = new Map<string, MutableRow>();
    const hashes: Buffer[] = [];
    let untilMs = 0;
    for (const [key, record] of this.#records) {
      const { provider } = record;
      if (!isImportedProvider(provider)) continue;
      hashes.push(hashKey(provider, key.slice(provider.length + 1)));
      untilMs = Math.max(untilMs, record.timestampMs);
      const row = rowOf(provider, record, Math.floor(record.timestampMs / HOUR_MS));
      const rowKey = JSON.stringify([
        provider,
        row.hour,
        row.model,
        row.rateModel ?? null,
        row.session,
        row.speed,
        CONTEXT_TIERS.filter((tier) => row.promptTokens > tier).length,
        row.reportedCostUsd !== null,
      ]);
      const sum = rows.get(rowKey);
      if (sum === undefined) rows.set(rowKey, row);
      else addRow(sum, row);
    }
    const keys = Buffer.concat(hashes.toSorted(Buffer.compare)).toString("base64");
    const sorted = [...rows].toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row);
    const id = NodeCrypto.createHash("sha256")
      .update(JSON.stringify(sorted))
      .update(keys)
      .digest("hex")
      .slice(0, 16);
    return { version: 1, id, untilMs, rows: sorted, keys };
  }
}

function hasHash(sorted: Buffer, hash: Buffer): boolean {
  let low = 0;
  let high = sorted.length / 8 - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const order = sorted.compare(hash, 0, 8, middle * 8, middle * 8 + 8);
    if (order === 0) return true;
    // Buffer.compare orders the source range against the target
    if (order < 0) low = middle + 1;
    else high = middle - 1;
  }
  return false;
}

export function openUsageArchive(file: UsageArchiveFile): UsageArchive {
  const keys = Buffer.from(file.keys, "base64");
  return {
    id: file.id,
    untilMs: file.untilMs,
    records: file.rows.map((row): UsageRecord => {
      const [uncached, cached, cacheCreation, output, reasoning, oneHour] = row.tokens;
      return {
        provider: row.provider,
        timestampMs: row.hour * HOUR_MS,
        model: row.model,
        ...(row.rateModel === undefined ? {} : { rateModel: row.rateModel }),
        sessionId: row.session,
        totals: {
          uncachedInputTokens: uncached,
          cachedInputTokens: cached,
          cacheCreationTokens: cacheCreation,
          outputTokens: output,
          reasoningTokens: reasoning,
        },
        ...(oneHour > 0 ? { cacheCreation1hTokens: oneHour } : {}),
        reportedCostUsd: row.reportedCostUsd,
        speed: row.speed,
        dedupeKey: null,
        summed: { requests: row.requests, promptTokens: row.promptTokens },
      };
    }),
    makeFileFilter: () => {
      const keyOf = makeRecordKeys();
      return (record) =>
        record.timestampMs <= file.untilMs &&
        isImportedProvider(record.provider) &&
        hasHash(keys, hashKey(record.provider, keyOf(record)));
    },
  };
}

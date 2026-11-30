// apps/server/src/fincke/usageArchive.test.ts
// verifies imported usage counts once & prices like the requests it sums
import type { UsageRecord } from "@t3tools/provider-core/server/usage";
import { describe, expect, it } from "@effect/vitest";

import { parseRateTable, priceUsage } from "../usage/usagePricing.ts";
import { openUsageArchive, UsageArchiveBuilder } from "./usageArchive.ts";

const codex = (overrides: Partial<UsageRecord> = {}): UsageRecord => ({
  provider: "codex",
  timestampMs: Date.UTC(2026, 5, 1, 12),
  model: "gpt-test",
  sessionId: "session",
  totals: {
    uncachedInputTokens: 1_000,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 100,
    reasoningTokens: 0,
  },
  reportedCostUsd: null,
  speed: "standard",
  dedupeKey: null,
  ...overrides,
});
const prompt = (uncachedInputTokens: number): UsageRecord =>
  codex({ totals: { ...codex().totals, uncachedInputTokens } });

const archiveOf = (...files: ReadonlyArray<ReadonlyArray<UsageRecord>>) => {
  const builder = new UsageArchiveBuilder();
  for (const file of files) builder.addFile(file);
  return openUsageArchive(builder.build());
};
const requests = (records: readonly UsageRecord[]) =>
  records.reduce((sum, record) => sum + (record.summed?.requests ?? 1), 0);

describe("usage archive", () => {
  it("counts a copied transcript once but keeps equal requests within one file", () => {
    const file = [codex(), codex(), prompt(2_000)];
    expect(requests(archiveOf(file, file).records)).toBe(3);
  });

  it("recognizes imported live records and leaves later ones", () => {
    const claude = codex({ provider: "claude", dedupeKey: "msg:req" });
    const isArchived = archiveOf([codex(), claude]).makeFileFilter();
    expect(
      [codex(), codex(), claude, { ...claude, dedupeKey: "new:req" }, prompt(3_000)].map(
        isArchived,
      ),
    ).toEqual([true, false, true, false, false]);
  });

  it("keeps the rate name and reported cost a request prices by", () => {
    const record = codex({
      provider: "opencode",
      rateModel: "opencode_go/gpt-test",
      reportedCostUsd: 0,
      dedupeKey: "opencode:message",
    });
    const { records, makeFileFilter } = archiveOf([record]);
    expect(records).toMatchObject([
      { provider: "opencode", rateModel: "opencode_go/gpt-test", reportedCostUsd: 0 },
    ]);
    expect(makeFileFilter()(record)).toBe(true);
  });

  it("prices summed requests at each request's own context tier", () => {
    const rates = parseRateTable({
      "gpt-test": {
        input_cost_per_token: 1,
        output_cost_per_token: 2,
        input_cost_per_token_above_272k_tokens: 10,
      },
    });
    const file = [prompt(200_001), prompt(200_002), prompt(272_000), prompt(272_001)];
    const cost = (records: readonly UsageRecord[]) =>
      records.reduce((sum, record) => sum + priceUsage(rates, record).costUsd, 0);
    const { records } = archiveOf(file);
    expect(records).toHaveLength(3);
    expect(cost(records)).toBe(cost(file));
  });
});

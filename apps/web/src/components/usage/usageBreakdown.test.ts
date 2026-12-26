import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  USAGE_CONTRACT_VERSION,
  type UsageBucket,
  type UsageDay,
  type UsageProviderKind,
  type UsageSummary,
} from "@t3tools/contracts/usage";
import { modelShare, sortModels } from "@t3tools/shared/usageBreakdown";
import {
  isCostUnknown,
  isModelCostUnknown,
  isPeriodCostUnknown,
  isProviderCostUnknown,
  isUsageCostUnknown,
  mergeUsage,
  type EnvironmentUsage,
} from "@t3tools/shared/usageMerge";
import { describe, expect, it } from "vite-plus/test";

import { buildPeriodColumns } from "./UsageProviderChart.tsx";
import { rankProvidersByMetric } from "./usageProviders.ts";

function makeBucket(overrides: Partial<UsageBucket> = {}): UsageBucket {
  return {
    day: "2026-08-03" as UsageDay,
    provider: "coral",
    model: "gemma4:31b-mlx",
    totals: {
      uncachedInputTokens: 1_000,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 200,
      reasoningTokens: 0,
    },
    costUsd: 0,
    cacheSavingsUsd: 0,
    costSource: "unpriced",
    records: 2,
    unpricedRecords: 2,
    unpricedTokens: 1_200,
    sessions: 1,
    ...overrides,
  };
}

function makeEnvironment(
  id: string,
  buckets: readonly UsageBucket[],
  providers: readonly UsageProviderKind[],
): EnvironmentUsage {
  const summary: UsageSummary = {
    contractVersion: USAGE_CONTRACT_VERSION,
    readAt: "2026-08-05T00:00:00.000Z",
    timeZone: "UTC",
    sinceDay: "2026-08-01" as UsageDay,
    untilDay: "2026-08-07" as UsageDay,
    buckets,
    sources: providers.map((provider) => ({
      fingerprint: {
        hostId: id,
        provider,
        resolvedHomePath: `/home/${id}/.${provider}`,
        volumeId: `vol-${id}`,
      },
      status: "ok",
      scannedFiles: 1,
      skippedFiles: 0,
      malformedRecords: 0,
      distinctSessions: 1,
      message: null,
    })),
    pricing: { status: "fresh", source: "litellm", fetchedAt: null, knownModels: 10 },
    scanDurationMs: 1,
  };
  return { environmentId: id as EnvironmentId, label: id, summary };
}

describe("unpriced usage totals and per-period pricing", () => {
  it("marks all-unpriced totals unknown while keeping zero-priced usage known", () => {
    const allUnpriced = mergeUsage(
      [makeEnvironment("local", [makeBucket()], ["coral"])],
      USAGE_CONTRACT_VERSION,
    );
    expect(isUsageCostUnknown(allUnpriced)).toBe(true);
    expect(allUnpriced.unpricedRecords).toBe(2);
    expect(isProviderCostUnknown(allUnpriced.providers[0]!)).toBe(true);
    expect(isModelCostUnknown(allUnpriced.models[0]!)).toBe(true);
    expect(isPeriodCostUnknown(allUnpriced.daily[0]!)).toBe(true);

    const pricedZero = mergeUsage(
      [
        makeEnvironment(
          "free",
          [
            makeBucket({
              provider: "codex",
              model: "free-model",
              costSource: "modelPriced",
              costUsd: 0,
              records: 1,
              unpricedRecords: 0,
              unpricedTokens: 0,
            }),
          ],
          ["codex"],
        ),
      ],
      USAGE_CONTRACT_VERSION,
    );
    expect(isUsageCostUnknown(pricedZero)).toBe(false);
    expect(isPeriodCostUnknown(pricedZero.daily[0]!)).toBe(false);
    expect(isCostUnknown(pricedZero.daily[0]!.byProvider.get("codex")!)).toBe(false);
  });

  it("keeps Monday local-only cells unpriced when Tuesday has a hosted turn across environments", () => {
    const monday = "2026-08-03" as UsageDay;
    const tuesday = "2026-08-04" as UsageDay;
    const wednesday = "2026-08-05" as UsageDay;
    const merged = mergeUsage(
      [
        makeEnvironment(
          "workstation",
          [
            makeBucket({ day: monday, provider: "coral", model: "gemma4:31b-mlx" }),
            makeBucket({
              day: wednesday,
              provider: "coral",
              model: "gemma4:31b-mlx",
            }),
          ],
          ["coral"],
        ),
        makeEnvironment(
          "remote",
          [
            makeBucket({
              day: tuesday,
              provider: "coral",
              model: "anthropic/claude-sonnet-4-6",
              costSource: "providerReported",
              costUsd: 0.42,
              records: 1,
              unpricedRecords: 0,
              unpricedTokens: 0,
            }),
            makeBucket({
              day: wednesday,
              provider: "claude",
              model: "claude-sonnet-4-6",
              costSource: "modelPriced",
              costUsd: 1.25,
              records: 1,
              unpricedRecords: 0,
              unpricedTokens: 0,
            }),
          ],
          ["coral", "claude"],
        ),
      ],
      USAGE_CONTRACT_VERSION,
    );

    expect(isUsageCostUnknown(merged)).toBe(false);
    const coralProvider = merged.providers.find((entry) => entry.provider === "coral")!;
    expect(isProviderCostUnknown(coralProvider)).toBe(false);

    const byDay = new Map(merged.daily.map((entry) => [entry.day, entry]));
    expect(isPeriodCostUnknown(byDay.get(monday)!)).toBe(true);
    expect(isCostUnknown(byDay.get(monday)!.byProvider.get("coral")!)).toBe(true);

    expect(isPeriodCostUnknown(byDay.get(tuesday)!)).toBe(false);
    expect(isCostUnknown(byDay.get(tuesday)!.byProvider.get("coral")!)).toBe(false);

    // Wednesday combines unpriced Coral and priced Claude: Coral stays unpriced while day total is priced.
    expect(isPeriodCostUnknown(byDay.get(wednesday)!)).toBe(false);
    expect(isCostUnknown(byDay.get(wednesday)!.byProvider.get("coral")!)).toBe(true);
    expect(isCostUnknown(byDay.get(wednesday)!.byProvider.get("claude")!)).toBe(false);

    // Model breakdown keeps local models unpriced and sorts them after priced models.
    const sorted = sortModels(merged.models, { column: "cost", descending: true }, "cost");
    expect(sorted.map((model) => model.model)).toEqual([
      "claude-sonnet-4-6",
      "anthropic/claude-sonnet-4-6",
      "gemma4:31b-mlx",
    ]);
    expect(modelShare(sorted[2]!, "cost")).toBeNull();

    // Chart columns mirror per-day/per-provider pricing and leave empty days known ($0).
    const columns = buildPeriodColumns([monday, tuesday, "2026-08-06"], byDay, "cost");
    expect(columns[0]?.totalCostUnknown).toBe(true);
    expect(columns[0]?.bands.find((band) => band.provider === "coral")?.costUnknown).toBe(true);
    expect(columns[1]?.totalCostUnknown).toBe(false);
    expect(columns[1]?.bands.find((band) => band.provider === "coral")?.costUnknown).toBe(false);
    expect(columns[2]?.totalCostUnknown).toBe(false);
  });

  it("tracks per-hour unpriced state independently and ranks priced providers ahead of unpriced ones", () => {
    const h1 = "2026-08-03T10:00:00.000Z";
    const h2 = "2026-08-03T11:00:00.000Z";
    const merged = mergeUsage(
      [
        makeEnvironment(
          "workstation",
          [
            makeBucket({ hourStart: h1, provider: "coral", model: "gemma4:31b-mlx" }),
            makeBucket({
              hourStart: h2,
              provider: "coral",
              model: "anthropic/claude-sonnet-4-6",
              costSource: "providerReported",
              costUsd: 0.2,
              records: 1,
              unpricedRecords: 0,
              unpricedTokens: 0,
            }),
          ],
          ["coral"],
        ),
      ],
      USAGE_CONTRACT_VERSION,
    );

    const byHour = new Map(merged.hourly.map((entry) => [entry.hourStart, entry]));
    expect(isPeriodCostUnknown(byHour.get(h1)!)).toBe(true);
    expect(isCostUnknown(byHour.get(h1)!.byProvider.get("coral")!)).toBe(true);
    expect(isPeriodCostUnknown(byHour.get(h2)!)).toBe(false);
    expect(isCostUnknown(byHour.get(h2)!.byProvider.get("coral")!)).toBe(false);

    expect(
      rankProvidersByMetric(
        ["coral", "codex"],
        [
          { provider: "coral", costUsd: 0, totalTokens: 50_000, records: 3, unpricedRecords: 3 },
          { provider: "codex", costUsd: 0, totalTokens: 1_000, records: 1, unpricedRecords: 0 },
        ],
        "cost",
      ),
    ).toEqual(["codex", "coral"]);
  });
});

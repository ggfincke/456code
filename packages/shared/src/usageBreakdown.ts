import type { UsageCacheCoverage } from "@t3tools/contracts/usage";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { formatCount, formatTokens } from "./usageFormat.ts";
import { isModelCostUnknown, type MergedUsage, type ModelTotals } from "./usageMerge.ts";

export type ModelSortColumn = "model" | "cost" | "share" | "tokens";

export interface ModelSort {
  readonly column: ModelSortColumn;
  readonly descending: boolean;
}

/** The active column flips direction; a new column starts largest first, or A to Z for names. */
export function nextModelSort(current: ModelSort, column: ModelSortColumn): ModelSort {
  if (current.column === column) return { column, descending: !current.descending };
  return { column, descending: column !== "model" };
}

function modelSortValue(
  model: ModelTotals,
  column: ModelSortColumn,
  metric: "cost" | "tokens",
): number | string | null {
  switch (column) {
    case "model":
      return model.model;
    case "cost":
      return isModelCostUnknown(model) ? null : model.costUsd;
    case "share":
      return modelShare(model, metric);
    case "tokens":
      return model.totalTokens;
  }
}

/** Unknown cost or share sorts last in either direction; ties fall back to tokens, then cost. */
export function sortModels(
  models: readonly ModelTotals[],
  sort: ModelSort,
  metric: "cost" | "tokens",
): readonly ModelTotals[] {
  const direction = sort.descending ? -1 : 1;
  return [...models].sort((left, right) => {
    const leftValue = modelSortValue(left, sort.column, metric);
    const rightValue = modelSortValue(right, sort.column, metric);
    if (leftValue === null || rightValue === null) {
      if (leftValue !== rightValue) return leftValue === null ? 1 : -1;
    } else {
      const order =
        typeof leftValue === "string"
          ? leftValue.localeCompare(String(rightValue))
          : leftValue - Number(rightValue);
      if (order !== 0) return order * direction;
    }
    return right.totalTokens - left.totalTokens || right.costUsd - left.costUsd;
  });
}

/** Unknown cost yields null cost share; unpriced models still have token shares. */
export function modelShare(model: ModelTotals, metric: "cost" | "tokens"): number | null {
  if (metric === "tokens") return model.tokenShare;
  return isModelCostUnknown(model) ? null : model.costShare;
}

export function hasIncompleteCacheCoverage(coverage: UsageCacheCoverage): boolean {
  return coverage.partialRecords > 0 || coverage.unknownRecords > 0;
}

/**
 * Derived strictly from complete cache-split samples; returns null when no complete input
 * samples exist so unknown or partial splits never read as an observed 0% cache miss.
 */
export function cacheHitRate(model: ModelTotals): number | null {
  const { completeRecords, completeInputTokens, completeCachedInputTokens } = model.cacheCoverage;
  return completeRecords <= 0 || completeInputTokens <= 0
    ? null
    : completeCachedInputTokens / completeInputTokens;
}

export interface CacheInputSummary {
  /** Null when no turn reported cached input and some left the split unknown. */
  readonly cachedInputTokens: number | null;
  /** Some turns reported only part of their cache reads, so the real count may be higher. */
  readonly cachedIsLowerBound: boolean;
  /** Null when all of the input has an unknown cache split. */
  readonly uncachedInputTokens: number | null;
  readonly unknownInputTokens: number;
}

/** The merged uncached total includes input whose cache split is unknown; this separates the two. */
export function summarizeCacheInput(
  usage: Pick<MergedUsage, "cachedInputTokens" | "uncachedInputTokens" | "cacheCoverage">,
): CacheInputSummary {
  const { cachedInputTokens, cacheCoverage } = usage;
  const { completeRecords, partialRecords, unknownRecords, unknownInputTokens } = cacheCoverage;
  const observedUncached = Math.max(0, usage.uncachedInputTokens - unknownInputTokens);
  const cachedUnknown =
    completeRecords === 0 && unknownRecords + partialRecords > 0 && cachedInputTokens === 0;
  const uncachedUnknown = unknownInputTokens > 0 && observedUncached === 0 && completeRecords === 0;
  return {
    cachedInputTokens: cachedUnknown ? null : cachedInputTokens,
    cachedIsLowerBound: partialRecords > 0 && cachedInputTokens > 0,
    uncachedInputTokens: uncachedUnknown ? null : observedUncached,
    unknownInputTokens,
  };
}

/** Says how much of the cached and uncached split is missing, or null when nothing is. */
export function cacheCoverageNote(
  usage: Pick<MergedUsage, "records" | "cacheCoverage">,
  resolve: M = mSource,
  locale?: string,
): string | null {
  const { completeRecords, partialRecords, unknownRecords, unknownInputTokens } =
    usage.cacheCoverage;
  if (usage.records === 0 || !hasIncompleteCacheCoverage(usage.cacheCoverage)) return null;
  const total = formatCount(usage.records, locale);
  if (unknownInputTokens > 0) {
    const tokens = formatTokens(unknownInputTokens, locale);
    const unknown = formatCount(unknownRecords, locale);
    return partialRecords > 0
      ? resolve(
          msg`Cache split unknown for ${{ tokens }} input tokens (${{ unknown }}/${{ total }} turns); ${{ partial: formatCount(partialRecords, locale) }} partial.`,
        )
      : resolve(
          msg`Cache split unknown for ${{ tokens }} input tokens (${{ unknown }}/${{ total }} turns).`,
        );
  }
  return partialRecords > 0
    ? resolve(
        msg`Cached input is a lower bound (${{ complete: formatCount(completeRecords, locale) }}/${{ total }} turns with complete cache data).`,
      )
    : null;
}

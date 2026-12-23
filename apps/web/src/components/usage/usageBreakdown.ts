import type { UsageCacheCoverage, UsageTokenTotals } from "@t3tools/contracts";
import {
  isModelCostUnknown,
  splitOutputTokens,
  type CategoryCost,
  type ModelTotals,
  type SpeedCost,
} from "@t3tools/shared/usageMerge";
import { formatDateTimeShort, formatHourShort } from "@t3tools/shared/usageFormat";

import { msg } from "gt-react";

import type { ShareSegment } from "./UsageShareBar";

// A 24-hour window across spring-forward opens and closes on the same wall hour; date those two rows.
export function breakdownHourLabel(
  hourStart: string,
  hours: readonly string[],
  timeZone: string,
  hour12: boolean,
  locale?: string,
) {
  const label = (hour: string) => formatHourShort(hour, timeZone, hour12, locale);
  const first = hours[0];
  const last = hours.at(-1);
  const endsCollide =
    first !== undefined && last !== undefined && first !== last && label(first) === label(last);
  return endsCollide && (hourStart === first || hourStart === last)
    ? formatDateTimeShort(hourStart, timeZone, hour12, locale)
    : label(hourStart);
}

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
  return models.toSorted((left, right) => {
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

/** Effective USD per million priced tokens, or `null` when none were priced. */
export function costPerMillionTokens(model: ModelTotals): number | null {
  const pricedTokens = model.totalTokens - model.unpricedTokens;
  return pricedTokens <= 0 || isModelCostUnknown(model)
    ? null
    : (model.costUsd / pricedTokens) * 1_000_000;
}

const ink = (percent: number) =>
  `color-mix(in oklab, var(--foreground) ${percent}%, var(--background))`;

const TYPE_COLORS = {
  input: ink(60),
  unknownCacheInput: ink(48),
  cacheRead: ink(30),
  cacheWrite: ink(72),
  output: ink(100),
  other: ink(44),
};

export function costTypeSegments(cost: CategoryCost): readonly ShareSegment[] {
  return [
    {
      label: msg({ context: "input tokens" })`Input`,
      value: cost.input,
      color: TYPE_COLORS.input,
    },
    { label: msg("Cache read"), value: cost.cacheRead, color: TYPE_COLORS.cacheRead },
    { label: msg("Cache write"), value: cost.cacheWrite, color: TYPE_COLORS.cacheWrite },
    { label: msg("Output"), value: cost.output, color: TYPE_COLORS.output },
    {
      label: msg("Other"),
      value: cost.unsplit >= 0.005 ? cost.unsplit : 0,
      color: TYPE_COLORS.other,
    },
  ];
}

export function tokenTypeSegments(
  tokens: UsageTokenTotals,
  cacheCoverage?: UsageCacheCoverage,
): readonly ShareSegment[] {
  const { thinking, otherOutput } = splitOutputTokens(tokens);
  const unknownCacheInput = Math.min(
    tokens.uncachedInputTokens,
    cacheCoverage?.unknownInputTokens ?? 0,
  );
  const observedUncachedInput = Math.max(0, tokens.uncachedInputTokens - unknownCacheInput);
  return [
    {
      label: msg({ context: "input tokens" })`Input`,
      value: observedUncachedInput,
      color: TYPE_COLORS.input,
    },
    {
      label: msg("Input (cache unknown)"),
      value: unknownCacheInput,
      color: TYPE_COLORS.unknownCacheInput,
    },
    { label: msg("Cache read"), value: tokens.cachedInputTokens, color: TYPE_COLORS.cacheRead },
    { label: msg("Cache write"), value: tokens.cacheCreationTokens, color: TYPE_COLORS.cacheWrite },
    { label: msg("Thinking"), value: thinking, color: TYPE_COLORS.other },
    {
      label: thinking > 0 ? msg("Other output") : msg("Output"),
      value: otherOutput,
      color: TYPE_COLORS.output,
    },
  ];
}

export function speedCostSegments(cost: SpeedCost): readonly ShareSegment[] {
  return [
    { label: msg("Standard"), value: cost.standard, color: ink(34) },
    { label: msg("Fast"), value: cost.fast, color: ink(66) },
    { label: msg("Ultrafast"), value: cost.ultrafast, color: ink(100) },
  ];
}

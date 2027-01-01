// apps/web/src/components/usage/usagePeriodAmounts.ts
// works out what a shorter period adds up to from a longer one that is already loaded
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import {
  USAGE_CONTRACT_VERSION,
  type UsageProviderKind,
  type UsageSummaryInput,
} from "@456code/contracts/usage";
import { withoutUsageProviders } from "@456code/client-runtime/state/usage";
import {
  mergeAnsweredUsage,
  type EnvironmentUsageStatus,
} from "@456code/client-runtime/state/usage-selection";
import { makeWindow } from "@456code/shared/usageFormat";
import { isCompatibleUsageContractVersion, type MergedUsage } from "@456code/shared/usageMerge";

import type { UsagePagePreferences } from "./usagePagePreferences";

type WindowDays = UsagePagePreferences["windowDays"];

export interface LoadedPeriod {
  readonly days: WindowDays;
  readonly window: UsageSummaryInput;
  readonly environments: readonly EnvironmentUsageStatus[];
}

// past 24h starts mid-day, so whole days can neither give it nor come from it
const CALENDAR_PERIODS: readonly WindowDays[] = [7, 30, 90, "all"];

function isWholeAnswer({ summary, isPending, error }: EnvironmentUsageStatus): boolean {
  return (
    summary !== null &&
    !isPending &&
    error === null &&
    isCompatibleUsageContractVersion(summary.contractVersion, USAGE_CONTRACT_VERSION) &&
    summary.sources.every(
      (source) => !source.refreshing && source.status !== "partial" && source.status !== "failed",
    )
  );
}

/**
 * Puts the period on screen first, so shorter ones come from its answer. Another period stays
 * as it was read until this one reads something new, which makes the older answer out of date.
 */
export function withLoadedPeriod(
  loaded: readonly LoadedPeriod[],
  current: LoadedPeriod,
): readonly LoadedPeriod[] {
  const previous = loaded.find((period) => period.window === current.window);
  const summaries = new Map(
    current.environments.map(({ environmentId, summary }) => [environmentId, summary]),
  );
  const readAgain = previous?.environments.some(
    (environment) =>
      isWholeAnswer(environment) &&
      summaries.get(environment.environmentId) !== environment.summary,
  );
  return [current, ...(readAgain ? [] : loaded.filter(({ days }) => days !== current.days))];
}

// the same prices can add up to a slightly different sum in another order
const COST_NOISE_USD = 0.005;

/**
 * Whether the shorter of two answers shows more than the longer one does over the same days. Usage
 * only grows, so the answer read first is then out of date.
 */
function contradicts(one: LoadedPeriod, other: LoadedPeriod): boolean {
  const [short, long] = one.window.sinceDay > other.window.sinceDay ? [one, other] : [other, one];
  const shown = mergeAnsweredUsage(short.environments);
  const known = mergeAnsweredUsage(
    long.environments,
    (bucket) => bucket.day >= short.window.sinceDay,
  );
  return (
    shown.records > known.records ||
    shown.totalTokens > known.totalTokens ||
    shown.costUsd > known.costUsd + COST_NOISE_USD
  );
}

/** Only totals that match what loading the period itself would show. Session counts are not. */
export function derivedPeriods(
  loaded: readonly LoadedPeriod[],
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null,
  hiddenProviders: ReadonlySet<UsageProviderKind>,
): ReadonlyMap<WindowDays, MergedUsage> {
  const selected = loaded.map((period) => {
    const environments = period.environments.filter(
      ({ environmentId }) =>
        selectedEnvironmentIds === null || selectedEnvironmentIds.has(environmentId),
    );
    return {
      ...period,
      isWhole: environments.length > 0 && environments.every(isWholeAnswer),
      environments: withoutUsageProviders(environments, hiddenProviders),
    };
  });
  // the latest answer comes first
  const whole = selected.filter(
    (period, index) =>
      period.isWhole &&
      CALENDAR_PERIODS.includes(period.days) &&
      !selected.slice(0, index).some((newer) => contradicts(newer, period)),
  );
  const amounts = new Map<WindowDays, MergedUsage>();
  for (const days of CALENDAR_PERIODS) {
    const { sinceDay, untilDay, timeZone } = makeWindow(days);
    const source = whole.find(
      ({ window }) =>
        window.untilDay === untilDay && window.timeZone === timeZone && window.sinceDay <= sinceDay,
    );
    if (source) {
      amounts.set(
        days,
        mergeAnsweredUsage(source.environments, (bucket) => bucket.day >= sinceDay),
      );
    }
  }
  return amounts;
}

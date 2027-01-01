// apps/mobile/src/features/usage/usageLimitReadings.ts
// words for when a limit was read, when it resets and when it runs out
import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshot,
} from "@456code/contracts/providerUsageLimits";
import {
  approximateTimeUntil,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  type LimitPoolWindow,
  type LimitPresentations,
  usageWindowReadAt,
  usageWindowReadFailed,
} from "@456code/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  formatDuration,
} from "@456code/shared/usageLimitsCopy";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export interface LimitReading {
  readonly text: string;
  /** The last refresh failed, so the amounts are older than they should be. */
  readonly failed: boolean;
}

/** How long ago a reading was taken, or null within its first minute. */
function readingAge(readAt: number, now: number, resolve: MessageResolver): string | null {
  const elapsed = now - Math.floor(readAt / 60_000) * 60_000;
  return elapsed > 0 ? formatDuration(elapsed, resolve) : null;
}

function currentReading(age: string | null, resolve: MessageResolver): LimitReading {
  return {
    text: age ? resolve(msg`Checked ${{ age }} ago`) : resolve(msg("Checked just now")),
    failed: false,
  };
}

function failedReading(age: string | null, resolve: MessageResolver): LimitReading {
  return {
    text: age
      ? resolve(msg`Could not refresh. Last read ${{ age }} ago`)
      : resolve(msg("Could not refresh")),
    failed: true,
  };
}

/** When one account's window was read. */
export function windowReading(
  window: ServerProviderUsageWindow,
  limits: ServerProviderUsageLimits,
  now: number,
  resolve: MessageResolver,
): LimitReading {
  const age = readingAge(usageWindowReadAt(window, limits), now, resolve);
  return usageWindowReadFailed(window, limits)
    ? failedReading(age, resolve)
    : currentReading(age, resolve);
}

/** When a provider's limits were read; with several accounts, the oldest reading. */
export function poolReading(
  windows: readonly LimitPoolWindow[],
  now: number,
  resolve: MessageResolver,
): LimitReading | null {
  const members = windows.flatMap((window) => window.members);
  if (members.length === 0) return null;
  const age = readingAge(
    Math.min(...members.map(({ window, account }) => usageWindowReadAt(window, account.limits))),
    now,
    resolve,
  );
  const failedCount = members.filter(({ window, account }) =>
    usageWindowReadFailed(window, account.limits),
  ).length;
  if (failedCount === 0) return currentReading(age, resolve);
  if (failedCount === members.length) return failedReading(age, resolve);
  const isOneAccount = new Set(members.map(({ account }) => account.key)).size === 1;
  if (isOneAccount) {
    return {
      text: age
        ? resolve(msg`Could not refresh every limit. Oldest reading ${{ age }} ago`)
        : resolve(msg("Could not refresh every limit")),
      failed: true,
    };
  }
  return {
    text: age
      ? resolve(msg`Could not refresh every account. Oldest reading ${{ age }} ago`)
      : resolve(msg("Could not refresh every account")),
    failed: true,
  };
}

/** When a quota source was last read; its error keeps the older amounts on screen. */
export function sourceReading(
  source: Pick<UsageLimitSourceSnapshot, "checkedAt" | "error">,
  now: number,
  resolve: MessageResolver,
): LimitReading {
  const age = readingAge(Date.parse(source.checkedAt), now, resolve);
  return source.error === undefined ? currentReading(age, resolve) : failedReading(age, resolve);
}

/** A reset as a time of day, with its date unless it is today. */
export function resetTime(at: number, now: number): string {
  const date = new Date(at);
  const isToday = date.toDateString() === new Date(now).toDateString();
  return date.toLocaleString(undefined, {
    ...(isToday ? {} : { month: "short" as const, day: "numeric" as const }),
    hour: "numeric",
    minute: "2-digit",
  });
}

/** When one account's window resets, as a time and as how long that is from now. */
export function windowResetLabel(
  window: Pick<ServerProviderUsageWindow, "resetsAt">,
  now: number,
  resolve: MessageResolver,
): string {
  const at = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  if (Number.isNaN(at)) return resolve(msg("No reset time reported"));
  if (at <= now) return resolve(msg("Reset since this reading. Refresh for the new amount."));
  return resolve(
    msg`Resets ${{ when: resetTime(at, now) }}, in ${{ duration: formatDuration(at - now, resolve) }}`,
  );
}

/** The forecast for a window that will not last until its reset, or null when it will. */
export function runsOutLabel(
  runsOutAt: number | null,
  resetsAt: string | undefined,
  now: number,
  resolve: MessageResolver,
): string | null {
  if (runsOutAt === null) return null;
  const until = approximateTimeUntil(runsOutAt, now);
  const time = `${until.count}${until.unit}`;
  if (!resetsAt) return resolve(msg`Runs out in about ${{ time }}`);
  const gap = approximateTimeUntil(Date.parse(resetsAt), runsOutAt);
  const early = `${gap.count}${gap.unit}`;
  return resolve(msg`Runs out in about ${{ time }}, ${{ early }} before it resets`);
}

/** Whether any provider or source on these environments has limits, a notice or a link to show. */
export function hasLimitsToShow(presentations: LimitPresentations, now: number): boolean {
  return (
    collectLimitPools(collectLimitAccounts(presentations), now).length > 0 ||
    collectHttpQuotaSources(presentations).length > 0 ||
    collectLimitNotices(presentations).length > 0 ||
    collectExternalUsageLinks(presentations).length > 0
  );
}

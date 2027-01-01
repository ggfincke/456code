// apps/web/src/fincke/providerLimits.ts
// reads one provider instance's limit windows & picks status colors by how much is left
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import type {
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@456code/contracts/providerUsageLimits";
import {
  instanceLimitReadings,
  limitSeverity,
  remainingPercent,
  type InstanceLimitReading,
  type LimitSeverity,
} from "@456code/shared/usageLimits";
import { formatDuration } from "@456code/shared/usageLimitsCopy";

import type { ProviderInstanceEntry } from "../providerInstances";
import { useEnvironment } from "../state/environments";

const EMPTY_SOURCES: UsageLimitSourceSnapshots = [];

type LimitTone = LimitSeverity | "ok";

const TONE_ACCENT: Record<LimitTone, string> = { ok: "green", warning: "yellow", critical: "red" };

const TONE_FALLBACK: Record<LimitTone, string> = {
  ok: "var(--success)",
  warning: "var(--warning)",
  critical: "var(--destructive)",
};

export function limitBarColor(severity: LimitSeverity | null): string {
  const tone = severity ?? "ok";
  return `var(--fincke-${TONE_ACCENT[tone]}, ${TONE_FALLBACK[tone]})`;
}

export function limitToneColor(remaining: number, runsOutAt: number | null = null): string {
  return limitBarColor(limitSeverity(remaining, runsOutAt));
}

export function compactResetsIn(window: ServerProviderUsageWindow, now: number): string | null {
  const at = window.resetsAt === undefined ? Number.NaN : Date.parse(window.resetsAt);
  return Number.isFinite(at) ? formatDuration(at - now) : null;
}

interface ProviderLimitsInput {
  readonly environmentId: EnvironmentId | null;
  readonly instanceId: ProviderInstanceId;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  /** decides which hub accounts & which per-model limits count */
  readonly model?: string | null | undefined;
  readonly now: number;
}

/**
 * The limits this instance spends, never another login's. They come from the snapshot
 * /usage-limits already reads, so the picker and composer never poll on their own.
 */
export function useProviderLimits(input: ProviderLimitsInput): ReadonlyArray<InstanceLimitReading> {
  const sources = useEnvironment(input.environmentId)?.serverConfig?.usageLimitSources;
  return instanceLimitReadings({
    instanceId: input.instanceId,
    model: input.model,
    providers: input.instanceEntries.map((entry) => entry.snapshot),
    sources: sources ?? EMPTY_SOURCES,
    now: input.now,
  });
}

export function tightestWindow(
  windows: ReadonlyArray<ServerProviderUsageWindow>,
): ServerProviderUsageWindow | null {
  let tightest: ServerProviderUsageWindow | null = null;
  for (const window of windows) {
    if (tightest === null || remainingPercent(window) < remainingPercent(tightest)) {
      tightest = window;
    }
  }
  return tightest;
}

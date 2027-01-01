import type {
  ProviderUsageLimitsUpdate,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@456code/contracts/providerUsageLimits";
import type { ServerProvider } from "@456code/contracts/server";
import {
  planUsageWindows,
  usageWindowReadAt,
  usageWindowReadFailed,
} from "@456code/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

const WINDOW_KIND_ORDER: Record<ServerProviderUsageWindow["kind"], number> = {
  session: 0,
  weekly: 1,
  monthly: 2,
  other: 3,
};

export function clampPercent(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
}

function sortWindows(
  windows: Iterable<ServerProviderUsageWindow>,
): ReadonlyArray<ServerProviderUsageWindow> {
  return [...windows].toSorted(
    (left, right) =>
      WINDOW_KIND_ORDER[left.kind] - WINDOW_KIND_ORDER[right.kind] ||
      left.id.localeCompare(right.id),
  );
}

export function makeUsageLimits(input: {
  readonly checkedAt: string;
  readonly windows: Iterable<ServerProviderUsageWindow>;
}): ServerProviderUsageLimits {
  return { checkedAt: input.checkedAt, windows: sortWindows(input.windows) };
}

export function makeUnavailableUsageLimits(input: {
  readonly checkedAt: string;
  readonly reason: "unsupported" | "probeFailed";
  readonly message?: string;
}): ServerProviderUsageLimits {
  return {
    checkedAt: input.checkedAt,
    windows: [],
    unavailable: {
      reason: input.reason,
      ...(input.message ? { message: input.message } : {}),
    },
  };
}

// A token tick advances the display timestamp for the whole snapshot. Keep
// the actual probe and window times server-side, including across metadata refreshes.
const probes = new WeakMap<
  ServerProviderUsageLimits["windows"],
  ServerProviderUsageLimits | null
>();
const updateTimes = new WeakMap<ServerProviderUsageWindow, string>();
// A usage or health check can omit the workspace id. Its windows are fresh, but
// the retained id still dates from the last probe that supplied it.
const retainedWorkspaceTime = new WeakMap<ServerProviderUsageLimits["windows"], string>();
// A fallback credential can report its own limits after a workspace confirmed no budgets.
export const workspaceUsage = new WeakMap<ServerProviderUsageLimits, ServerProviderUsageLimits>();

/**
 * Flags the last good reading after a failed read, unless every window was read since. Failing
 * again returns the same object, unless the reason changed or some window was read in between.
 */
export function markUsageReadFailed(
  limits: ServerProviderUsageLimits,
  failure: { readonly at: string; readonly message?: string | undefined },
): ServerProviderUsageLimits {
  // These already say why there is nothing to show.
  if (limits.unavailable || limits.needsUsageAccess) return limits;
  const readTimes = limits.windows.map((window) => usageWindowReadAt(window, limits));
  if (readTimes.length === 0) readTimes.push(Date.parse(limits.checkedAt));
  const failedAt = Date.parse(failure.at);
  if (readTimes.every((time) => time > failedAt)) return limits;
  const previous = limits.failedRead;
  const previousAt = previous ? Date.parse(previous.at) : Number.NaN;
  // A window read since the last failure would pass as current through this one.
  const readSince = failedAt > previousAt && readTimes.some((time) => time > previousAt);
  if (previous && !readSince && (!failure.message || previous.message === failure.message)) {
    return limits;
  }
  const failed = {
    ...limits,
    failedRead: {
      at: previous && !readSince ? previous.at : failure.at,
      ...(failure.message ? { message: failure.message } : {}),
    },
  };
  const workspace = workspaceUsage.get(limits);
  if (workspace) workspaceUsage.set(failed, workspace);
  return failed;
}

function withReadTime(
  window: ServerProviderUsageWindow,
  readAt: string | undefined,
): ServerProviderUsageWindow {
  if (window.readAt === readAt) return window;
  const { readAt: _previous, ...rest } = window;
  const next = readAt === undefined ? rest : { ...rest, readAt };
  const updatedAt = updateTimes.get(window);
  if (updatedAt !== undefined) updateTimes.set(next, updatedAt);
  return next;
}

export type UsageReport = ServerProvider & { readonly partial?: boolean };

// A probe can confirm a streamed refill without changing any displayed field.
export function usageProbeTime(provider: ServerProvider, field: "usage" | "workspace" = "usage") {
  const limits = provider.usageLimits;
  if (!limits) return;
  const original = probes.get(limits.windows);
  const probe = original === undefined ? limits : original;
  if (!probe) return;
  return field === "workspace"
    ? (retainedWorkspaceTime.get(probe.windows) ?? probe.checkedAt)
    : probe.checkedAt;
}

export function usageReports(provider: ServerProvider): UsageReport[] {
  const limits = provider.usageLimits;
  if (!limits) return [provider];
  const probe = probes.get(limits.windows);
  if (probe === undefined) return [provider];
  const reports: UsageReport[] = probe ? [{ ...provider, usageLimits: probe }] : [];
  for (const [checkedAt, windows] of Map.groupBy(
    planUsageWindows(provider.driver, limits.windows),
    (w) => updateTimes.get(w),
  )) {
    if (checkedAt && (!probe || checkedAt > probe.checkedAt))
      reports.push({ ...provider, partial: true, usageLimits: { checkedAt, windows } });
  }
  return reports;
}

export function applyUsageLimitsUpdate(input: {
  readonly previous: ServerProviderUsageLimits | undefined;
  readonly update: ProviderUsageLimitsUpdate;
  readonly checkedAt: string;
}): ServerProviderUsageLimits | undefined {
  const { previous, update } = input;
  if (update.windows.length === 0 || previous?.unavailable?.reason === "unsupported") {
    return previous;
  }
  const merged = new Map(previous?.windows.map((window) => [window.id, window] as const));
  // Codex repeats unchanged limits on token ticks; avoid allocating snapshots for no-ops.
  let changed = false;
  for (const window of update.windows) {
    const existing = merged.get(window.id);
    const next: ServerProviderUsageWindow = {
      ...window,
      usedPercent: clampPercent(window.usedPercent),
      ...(window.resetsAt === undefined && existing?.resetsAt !== undefined
        ? { resetsAt: existing.resetsAt }
        : {}),
      ...(window.windowDurationMins === undefined && existing?.windowDurationMins !== undefined
        ? { windowDurationMins: existing.windowDurationMins }
        : {}),
    };
    if (existing === undefined || !usageWindowEquals(existing, next)) {
      updateTimes.set(next, input.checkedAt);
      merged.set(window.id, next);
      changed = true;
    } else if (previous && usageWindowReadFailed(existing, previous)) {
      // The same numbers again still prove that this window can be read.
      changed = true;
    }
  }
  if (!changed && previous !== undefined) return previous;
  const updated = new Set(update.windows.map((window) => window.id));
  // The snapshot's time moves to this update, so windows it left out keep the time they were read.
  for (const [id, window] of merged) {
    merged.set(
      id,
      withReadTime(window, updated.has(id) ? undefined : (window.readAt ?? previous?.checkedAt)),
    );
  }
  const unavailable =
    previous === undefined ? { reason: "probeFailed" as const } : previous.unavailable;
  const limits = makeUsageLimits({ checkedAt: input.checkedAt, windows: merged.values() });
  const failedRead = limits.windows.some((window) =>
    usageWindowReadFailed(window, { ...limits, failedRead: previous?.failedRead }),
  )
    ? previous?.failedRead
    : undefined;
  const probe = previous && probes.get(previous.windows);
  probes.set(limits.windows, probe === undefined ? (previous ?? null) : probe);
  return {
    ...limits,
    ...(previous?.resetCredits !== undefined ? { resetCredits: previous.resetCredits } : {}),
    ...(previous?.zeroSpendCap ? { zeroSpendCap: true } : {}),
    ...(unavailable !== undefined ? { unavailable } : {}),
    ...(failedRead !== undefined ? { failedRead } : {}),
  };
}

function usageWindowEquals(a: ServerProviderUsageWindow, b: ServerProviderUsageWindow): boolean {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.label === b.label &&
    a.usedPercent === b.usedPercent &&
    a.overageAllowed === b.overageAllowed &&
    (a.modelIds === b.modelIds ||
      (a.modelIds !== undefined &&
        b.modelIds !== undefined &&
        a.modelIds.length === b.modelIds.length &&
        a.modelIds.every((id, index) => id === b.modelIds?.[index]))) &&
    (a.providerIds === b.providerIds ||
      (a.providerIds !== undefined &&
        b.providerIds !== undefined &&
        a.providerIds.length === b.providerIds.length &&
        a.providerIds.every((id, index) => id === b.providerIds?.[index]))) &&
    a.resetsAt === b.resetsAt &&
    a.windowDurationMins === b.windowDurationMins
  );
}

export function resolveUsageLimitsAfterProbe(input: {
  readonly published: ServerProviderUsageLimits | undefined;
  readonly probed: ServerProviderUsageLimits | undefined;
  readonly retainedWorkspace?: ServerProvider | undefined;
}): ServerProviderUsageLimits | undefined {
  const { published, probed, retainedWorkspace } = input;
  if (probed && retainedWorkspace?.auth.workspaceId) {
    retainedWorkspaceTime.set(
      probed.windows,
      usageProbeTime(retainedWorkspace, "workspace") ?? retainedWorkspace.checkedAt,
    );
  }
  if (!published) return probed;
  const previous = probes.get(published.windows);
  if (
    published.unavailable &&
    (published.unavailable.reason !== "probeFailed" || previous === undefined)
  )
    return probed;
  if (probed?.unavailable?.reason === "probeFailed") {
    return markUsageReadFailed(published, {
      at: probed.checkedAt,
      message: probed.unavailable.message,
    });
  }
  if (
    probed &&
    !probed.unavailable &&
    !probed.needsUsageAccess &&
    Date.parse(published.checkedAt) > Date.parse(probed.checkedAt)
  ) {
    // A tick during a probe only supersedes the windows it updated.
    if (
      previous !== undefined &&
      (!previous || previous.unavailable || previous.checkedAt < probed.checkedAt)
    ) {
      const merged = new Map(
        probed.windows.map((window) => [
          window.id,
          withReadTime(window, window.readAt ?? probed.checkedAt),
        ]),
      );
      for (const window of published.windows) {
        if ((updateTimes.get(window) ?? "") > probed.checkedAt) merged.set(window.id, window);
      }
      const windows = sortWindows(merged.values());
      probes.set(windows, probed);
      return { ...probed, checkedAt: published.checkedAt, windows };
    }
    return { ...probed, checkedAt: published.checkedAt, windows: published.windows };
  }
  return probed;
}

/** What a provider reports when its limits need the user's usage access first. */
const needsUsageAccessLimits: Effect.Effect<ServerProviderUsageLimits> = Effect.map(
  DateTime.now,
  (now) => ({ checkedAt: DateTime.formatIso(now), windows: [], needsUsageAccess: true }),
);

/** Runs a limits read that opens the provider's own sign-in files only once the user allows usage access. */
export const withUsageAccess = <E, R>(
  usageAccess: Effect.Effect<boolean>,
  read: Effect.Effect<ServerProviderUsageLimits, E, R>,
): Effect.Effect<ServerProviderUsageLimits, E, R> =>
  Effect.flatMap(usageAccess, (allowed) => (allowed ? read : needsUsageAccessLimits));

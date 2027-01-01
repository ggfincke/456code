import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import type { UsageLimitSourceSnapshots } from "@456code/contracts/providerUsageLimits";
import type { LimitPoolWindow } from "@456code/shared/usageLimits";

/** The limits this thread spends, as the message box and the model lists read them. */
export { resolveInstanceLimits as resolveThreadDetailsLimits } from "@456code/shared/usageLimits";

export function resolveThreadHttpQuotas(
  providerInstanceId: ProviderInstanceId | null,
  sources: UsageLimitSourceSnapshots,
) {
  if (providerInstanceId === null) return [];
  return sources.flatMap((source) =>
    source.kind === "http"
      ? (source.quotaAccounts ?? []).flatMap((account) =>
          account.providerInstanceId === providerInstanceId
            ? account.windows.map((window) => ({
                key: JSON.stringify([source.id, account.id, window.id]),
                accountLabel: account.label,
                window,
                limits: {
                  checkedAt: source.checkedAt,
                  failedRead: source.error ? { at: source.checkedAt } : undefined,
                },
              }))
            : [],
        )
      : [],
  );
}

export function nextPoolReset(window: LimitPoolWindow, now: number) {
  const pooled = window.members.length > 1;
  return (
    window.resets.find((reset) => reset.at > now && (!pooled || reset.restoresPercent > 0)) ?? null
  );
}

export function poolSources(window: Pick<LimitPoolWindow, "members">) {
  const hubs = window.members.flatMap(({ account }) =>
    account.environments.length === 0 && account.sourceLabel ? [account.sourceLabel] : [],
  );
  const signedIn = window.members.some(({ account }) => account.environments.length > 0);
  return { hubs: [...new Set(hubs)], signedIn };
}

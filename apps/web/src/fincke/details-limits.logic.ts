// apps/web/src/fincke/details-limits.logic.ts
// keeps usage's account boundaries while putting the thread's reports first
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ProviderDriverKind, ProviderInstanceId } from "@456code/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@456code/contracts/providerUsageLimits";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  hubRoutes,
  instanceHubs,
  limitsNotice,
  type LimitAccount,
  type LimitPresentations,
} from "@456code/shared/usageLimits";
import { collectExternalUsageLinks, collectLimitNotices } from "@456code/shared/usageLimitsCopy";
import * as Equal from "effect/Equal";
import { accountInitials } from "../components/usage/UsageLimitsPooled";
import type { MessageResolver } from "../i18n/messages";

export interface DetailsLimitGroup {
  readonly key: string;
  readonly driver: ProviderDriverKind | null;
  readonly source: string;
  readonly name: string | null;
  readonly email?: string | undefined;
  readonly namedBy?: LimitAccount["namedBy"];
  readonly accentColor?: string | undefined;
  readonly checkedAt: string;
  /** Set when reads failed since, so the numbers stay but carry no forecast. */
  readonly failedRead?: ServerProviderUsageLimits["failedRead"];
  readonly windows: readonly ServerProviderUsageWindow[];
  readonly current: boolean;
}

const UNREAD_AT = "1970-01-01T00:00:00.000Z";

function limitInputs(presentations: LimitPresentations) {
  return [...presentations].map(([id, { entry, serverConfig }]) => [
    id,
    entry.target.label,
    serverConfig?.usageLimitSources,
    serverConfig?.providers.map((provider) => [
      provider.instanceId,
      provider.driver,
      provider.displayName,
      provider.accentColor,
      provider.enabled,
      provider.installed,
      provider.availability,
      provider.auth.email,
      provider.auth.workspaceId,
      provider.auth.status,
      provider.auth.label,
      provider.auth.endpoint,
      provider.usageLimits,
    ]),
  ]);
}

export function sameLimitInputs(previous: LimitPresentations, next: LimitPresentations) {
  return Equal.equals(limitInputs(previous), limitInputs(next));
}

export function privateLabel(label: string) {
  return label.replace(/[^\s@]+@[^\s@:,]+/gu, accountInitials);
}

function noticeInputs(presentations: LimitPresentations): LimitPresentations {
  return new Map(
    [...presentations].map(([id, { entry, serverConfig }]) => [
      id,
      {
        entry,
        serverConfig: {
          // a provider with nothing to report keeps its login, which tells accounts apart
          providers: (serverConfig?.providers ?? []).map((provider) =>
            provider.usageLimits?.needsUsageAccess ||
            provider.usageLimits?.unavailable ||
            provider.usageLimits?.windows.length
              ? provider
              : { ...provider, usageLimits: undefined },
          ),
          usageLimitSources: serverConfig?.usageLimitSources?.filter(
            (source) =>
              source.error ||
              source.accounts.length ||
              source.quotaAccounts?.length ||
              source.unreadProviders?.length,
          ),
        },
      },
    ]),
  );
}

function providerGroups(
  presentations: LimitPresentations,
  currentKeys: ReadonlySet<string>,
  now: number,
) {
  const groups: DetailsLimitGroup[] = [];
  for (const pool of collectLimitPools(collectLimitAccounts(presentations), now)) {
    const windows = displayLimitWindows(pool);
    for (const [index, account] of pool.accounts.entries()) {
      const readings = windows.flatMap((window) => window.columns[index]?.window ?? []);
      if (!readings.length) continue;
      groups.push({
        key: account.key,
        driver: account.driver,
        name: account.displayName,
        namedBy: account.namedBy,
        accentColor: account.accentColor,
        email: account.email,
        source:
          account.environments.map((entry) => entry.label).join(", ") || account.sourceLabel || "",
        checkedAt: account.limits.checkedAt,
        failedRead: account.limits.failedRead,
        windows: readings,
        current: currentKeys.has(account.key),
      });
    }
  }
  return groups;
}

function quotaGroups(
  presentations: LimitPresentations,
  environmentId: EnvironmentId,
  instanceId: ProviderInstanceId | null,
) {
  const host = presentations.get(environmentId);
  // a remote quota source may have a newer reading on a host with different instance ids
  const local = host ? collectHttpQuotaSources(new Map([[environmentId, host]])) : [];
  const groups: DetailsLimitGroup[] = [];
  for (const source of collectHttpQuotaSources(presentations)) {
    const localSource = local.find((candidate) => candidate.key === source.key);
    for (const account of source.quotaAccounts ?? []) {
      if (!account.windows.length) continue;
      groups.push({
        key: JSON.stringify([source.key, account.id]),
        source: source.label,
        driver: null,
        name: account.label,
        checkedAt: source.checkedAt,
        failedRead: source.error ? { at: source.checkedAt } : undefined,
        windows: account.windows,
        current:
          instanceId !== null &&
          !!localSource?.quotaAccounts?.some(
            (candidate) =>
              candidate.id === account.id && candidate.providerInstanceId === instanceId,
          ),
      });
    }
  }
  return groups;
}

function threadReports(
  presentations: LimitPresentations,
  environmentId: EnvironmentId,
  instanceId: ProviderInstanceId | null,
) {
  const host = presentations.get(environmentId);
  const config = host?.serverConfig;
  const own = config?.providers.find((provider) => provider.instanceId === instanceId);
  const currentKeys = new Set<string>();
  if (!host || !config || !own) {
    return { ordered: presentations, currentKeys, ownReports: { providers: [] } };
  }

  // merged accounts retain their first report's key, even when a different host is fresher
  const sources = config.usageLimitSources ?? [];
  const hubs = instanceHubs(own, sources);
  const withOwn = (first: typeof own): LimitPresentations =>
    new Map([
      [
        environmentId,
        {
          entry: host.entry,
          serverConfig: {
            ...config,
            providers: [first, ...config.providers.filter((provider) => provider !== own)],
            usageLimitSources: [...hubs, ...sources.filter((source) => !hubs.includes(source))],
          },
        },
      ],
      ...[...presentations].filter(([id]) => id !== environmentId),
    ]);
  const ordered = withOwn(own);
  currentKeys.add(`${environmentId}:${own.instanceId}`);
  const unread = !own.usageLimits || limitsNotice(own.usageLimits) !== null;
  if (unread) {
    // another host may read the same login: a readable report here would take over its key
    const standIn = withOwn({
      ...own,
      usageLimits: {
        checkedAt: UNREAD_AT,
        credentialFingerprint: own.usageLimits?.credentialFingerprint,
        windows: [{ id: "unread", kind: "other", label: "unread", usedPercent: 0 }],
      },
    });
    const kept = new Set(collectLimitAccounts(standIn).map((account) => account.key));
    for (const { key } of collectLimitAccounts(ordered)) if (!kept.has(key)) currentKeys.add(key);
  }
  const routes = hubRoutes(hubs, own.driver, null);
  const usageLimitSources = unread
    ? hubs.map((source) => ({ ...source, accounts: source.accounts.filter(routes) }))
    : [];
  if (usageLimitSources.length > 0) {
    // a hub login also signed in natively inherits the native report's key
    const readable = usageLimitSources.flatMap((source) =>
      source.accounts.filter((account) => !limitsNotice(account.usageLimits)),
    );
    const routed: LimitPresentations = new Map(
      [...ordered].map(([id, presentation]) => {
        const signedIn = presentation.serverConfig?.providers.filter((provider) =>
          readable.some(
            (account) =>
              account.driver === provider.driver &&
              account.workspaceId === provider.auth.workspaceId &&
              account.email !== undefined &&
              account.email.toLowerCase() === provider.auth.email?.toLowerCase(),
          ),
        );
        return [
          id,
          {
            entry: presentation.entry,
            serverConfig: {
              providers: signedIn ?? [],
              usageLimitSources: id === environmentId ? usageLimitSources : [],
            },
          },
        ];
      }),
    );
    for (const account of collectLimitAccounts(routed)) currentKeys.add(account.key);
  }
  return { ordered, currentKeys, ownReports: { providers: [own], usageLimitSources } };
}

export function collectDetailsLimits(
  presentations: LimitPresentations,
  environmentId: EnvironmentId,
  instanceId: ProviderInstanceId | null,
  now: number,
  resolve: MessageResolver,
) {
  const { ordered, currentKeys, ownReports } = threadReports(
    presentations,
    environmentId,
    instanceId,
  );
  const [own] = ownReports.providers;
  const groups = [
    ...providerGroups(ordered, currentKeys, now),
    ...quotaGroups(presentations, environmentId, instanceId),
  ];
  const notices = collectLimitNotices(noticeInputs(ordered), resolve);
  // keep the same host count so usage formats the thread's notice with the same host prefix
  const ownNotices =
    own && notices.length
      ? collectLimitNotices(
          new Map(
            [...ordered].map(([id, { entry }]) => [
              id,
              { entry, serverConfig: id === environmentId ? ownReports : null },
            ]),
          ),
          resolve,
        )
      : [];
  const rows = [
    ...groups,
    ...notices.map((notice) => ({
      key: notice,
      text: privateLabel(notice),
      current: ownNotices.includes(notice),
      url: null,
    })),
    // as in usage, a link only gets its own row when its provider has no bars
    ...collectExternalUsageLinks(ordered, resolve)
      .filter((link) => !groups.some((group) => group.driver === link.driver))
      .map((link) => ({
        key: `${link.driver}:${link.url}`,
        text: privateLabel(`${link.label} · ${link.accounts.join(", ")}`),
        current: own?.driver === link.driver && own.usageLimits?.externalUsage?.url === link.url,
        url: link.url,
      })),
  ];
  return {
    rows: rows.sort((left, right) => Number(right.current) - Number(left.current)),
    hasNotices: notices.length > 0,
    oldest: groups.length ? Math.min(...groups.map((group) => Date.parse(group.checkedAt))) : null,
  };
}

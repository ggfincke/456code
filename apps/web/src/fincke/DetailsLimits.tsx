// apps/web/src/fincke/DetailsLimits.tsx
// shows limits across connected hosts with the thread's account first
import { resolveProviderInstanceDisplayName } from "@456code/client-runtime/state/provider-instance-display";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import type { LimitPresentations } from "@456code/shared/usageLimits";
import { formatDuration } from "@456code/shared/usageLimitsCopy";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ExternalLinkIcon, TrendingUpIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { ThreadDetailsControl } from "../components/chat/ThreadDetailsControl";
import { ThreadDetailsSection } from "../components/chat/ThreadDetailsSection";
import {
  limitReading,
  LimitRow,
  limitValueColor,
  openUsageLimits,
} from "../components/chat/ThreadDetailsUsage";
import { providerClients } from "../components/settings/providerDriverMeta";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/ui/collapsible";
import { useNowMinute } from "../hooks/useNowMinute";
import { useClientSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { ensureLocalApi } from "../localApi";
import { environmentPresentations } from "../state/presentation";
import {
  collectDetailsLimits,
  type DetailsLimitGroup,
  privateLabel,
  sameLimitInputs,
} from "./details-limits.logic";
import { tightestWindow } from "./providerLimits";

const connectedLimitsAtom = Atom.map(
  environmentPresentations.presentationsWithProvidersAtom,
  (hosts): LimitPresentations =>
    new Map(
      [...hosts].filter(([, host]) => host.connection.phase === "connected" && host.serverConfig),
    ),
).pipe(Atom.withEquality(sameLimitInputs));

export function DetailsLimits(props: {
  readonly environmentId: EnvironmentId;
  readonly providerInstanceId: ProviderInstanceId | null;
}): ReactNode {
  const gt = useGT();
  const m = useMessages();
  const hosts = useAtomValue(connectedLimitsAtom);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const { rows, hasNotices, oldest } = collectDetailsLimits(
    hosts,
    props.environmentId,
    props.providerInstanceId,
    now,
    m,
  );
  if (!rows.length) return null;

  const elapsed = oldest === null ? 0 : now - Math.floor(oldest / 60_000) * 60_000;
  const age = elapsed > 0 ? formatDuration(elapsed, m) : null;
  return (
    <ThreadDetailsSection
      headingId="thread-details-limits-heading"
      title={gt({ context: "provider usage limits" })`Limits`}
      actions={
        oldest !== null ? (
          <span className="text-xs text-muted-foreground">
            {hasNotices
              ? age
                ? gt`oldest reading ${{ age }} ago`
                : gt`readings from just now`
              : age
                ? gt`checked ${{ age }} ago`
                : gt`checked just now`}
          </span>
        ) : null
      }
    >
      <div className="flex min-w-0 flex-col gap-1 text-xs">
        {rows.map((row) =>
          "windows" in row ? (
            <AccountLimits
              key={row.key}
              group={row}
              accountNumber={accountNumber(row, rows)}
              hosts={hosts}
              now={now}
              showUsed={showUsed}
            />
          ) : (
            <LimitMessage key={row.key} text={row.text} url={row.url} />
          ),
        )}
      </div>
    </ThreadDetailsSection>
  );
}

function LimitMessage({ text, url }: { readonly text: string; readonly url: string | null }) {
  const gt = useGT();
  return (
    <div className="flex min-w-0 items-center">
      <Link
        to="/usage"
        onClick={openUsageLimits}
        title={text}
        className="line-clamp-2 min-w-0 flex-1 rounded-md px-2.5 py-1 wrap-anywhere text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {text}
      </Link>
      {url ? (
        <ThreadDetailsControl
          part="icon"
          aria-label={gt`Open ${{ text }} externally`}
          onClick={() => void ensureLocalApi().shell.openExternal(url)}
        >
          <ExternalLinkIcon aria-hidden className="size-3.5" />
        </ThreadDetailsControl>
      ) : null}
    </div>
  );
}

function accountName(group: DetailsLimitGroup, hosts: LimitPresentations) {
  if (!group.namedBy) return group.name;
  const { environmentId, instanceId } = group.namedBy;
  const provider = hosts
    .get(environmentId)
    ?.serverConfig?.providers.find((entry) => entry.instanceId === instanceId);
  return provider ? resolveProviderInstanceDisplayName(provider) : group.name;
}

/** Tells a provider's accounts apart w/o their emails. Null for its only account. */
function accountNumber(
  group: DetailsLimitGroup,
  rows: ReturnType<typeof collectDetailsLimits>["rows"],
) {
  const provider = group.driver ?? group.source;
  // sorted, so an account keeps its number when another thread puts it first
  const keys = rows
    .flatMap((row) =>
      "windows" in row && (row.driver ?? row.source) === provider ? [row.key] : [],
    )
    .toSorted();
  return keys.length > 1 ? keys.indexOf(group.key) + 1 : null;
}

function AccountLimits({
  group,
  accountNumber,
  hosts,
  now,
  showUsed,
}: {
  readonly group: DetailsLimitGroup;
  readonly accountNumber: number | null;
  readonly hosts: LimitPresentations;
  readonly now: number;
  readonly showUsed: boolean;
}) {
  const gt = useGT();
  const anchor = useRef<HTMLDivElement>(null);
  const weekly = group.windows.filter(
    (window) =>
      window.kind === "weekly" && (group.driver !== "claudeAgent" || window.id === "seven_day"),
  );
  const summary = tightestWindow(weekly.length ? weekly : group.windows);
  if (!summary) return null;
  const { displayed, tone, ahead } = limitReading(summary, now, showUsed, group);
  const provider = privateLabel(
    group.driver ? (providerClients.get(group.driver)?.label ?? group.driver) : group.source,
  );
  const displayName = accountName(group, hosts);
  const ownName =
    displayName && !displayName.includes("@") && displayName !== provider ? displayName : null;
  const name =
    ownName ?? (accountNumber === null ? null : gt`Account ${{ number: accountNumber }}`);
  const account = [provider, name, group.driver ? privateLabel(group.source) : null]
    .filter(Boolean)
    .join(" · ");
  const value = showUsed ? gt`${{ displayed }}% used` : gt`${{ displayed }}% left`;
  const windowLabel = privateLabel(summary.label);
  const label = [
    gt`${{ account }}, ${{ window: windowLabel }}: ${{ value }}`,
    ahead ? gt`Ahead of pace` : null,
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <Collapsible>
      <div ref={anchor} className="flex min-w-0 items-center">
        <Link
          to="/usage"
          onClick={openUsageLimits}
          aria-label={label}
          title={label}
          className="flex min-w-0 flex-1 flex-col gap-1.5 rounded-md px-2.5 py-1.5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {group.driver ? (
              <ProviderInstanceIcon
                driverKind={group.driver}
                displayName={provider}
                accentColor={group.accentColor}
                size="compact"
                iconClassName="size-4"
              />
            ) : null}
            <span dir="auto" className="truncate">
              {provider}
            </span>
            {name ? (
              <span dir="auto" className="truncate">
                {name}
              </span>
            ) : null}
            <span dir="auto" className="truncate text-muted-foreground">
              {windowLabel}
            </span>
            <span
              className={cn(
                "ms-auto inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap tabular-nums",
                limitValueColor(tone),
              )}
            >
              {ahead ? <TrendingUpIcon aria-hidden className="size-3" /> : null}
              {value}
            </span>
          </span>
          <span
            aria-hidden
            className="h-1 overflow-hidden rounded-full bg-muted-foreground/20 forced-colors:outline"
          >
            <span
              className={cn(
                "block h-full rounded-full forced-colors:bg-[Highlight]",
                tone === "error" ? "bg-error" : tone === "warning" ? "bg-warning" : "bg-success",
              )}
              style={{ width: `${displayed}%` }}
            />
          </span>
        </Link>
        <CollapsibleTrigger
          render={<ThreadDetailsControl part="icon" />}
          aria-label={gt`Every limit for ${{ account }}`}
        >
          <ChevronDownIcon
            aria-hidden
            className="size-4 -rotate-90 text-muted-foreground [[aria-expanded=true]>&]:rotate-0"
          />
        </CollapsibleTrigger>
      </div>
      <CollapsiblePanel>
        <div className="flex min-w-0 flex-wrap gap-1 px-2.5 py-1">
          {group.windows.map((window) => (
            <LimitRow
              key={`${window.kind}:${window.id}`}
              anchor={anchor}
              reading={limitReading(
                { ...window, label: privateLabel(window.label) },
                now,
                showUsed,
                group,
              )}
              accountLabel={account}
              now={now}
              showUsed={showUsed}
            />
          ))}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

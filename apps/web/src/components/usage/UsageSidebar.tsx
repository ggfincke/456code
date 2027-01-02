// apps/web/src/components/usage/UsageSidebar.tsx
// the usage page's left panel: what to show, for when, from which providers & environments
import type { UsageProviderKind } from "@456code/contracts/usage";
import { selectEnvironmentUsage } from "@456code/client-runtime/state/usage-selection";
import { formatTokens } from "@456code/shared/usageFormat";
import type { MergedUsage } from "@456code/shared/usageMerge";
import { useAtomValue } from "@effect/atom-react";
import {
  CircleGaugeIcon,
  CoinsIcon,
  FunnelXIcon,
  SigmaIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { T, useGT, useLocale, useMessages } from "gt-react";
import type { ComponentProps, ReactNode } from "react";

import { useSetEnvironmentPinned } from "../../hooks/useEnvironmentPin";
import { shortcutLabelForCommand } from "../../keybindings";
import { attachSidebarTree } from "../../lib/sidebarTree";
import { cn } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { isProjectPinShortcut, ProjectPinButton } from "../ProjectPinButton";
import { CheckboxMark } from "../ui/checkbox";
import {
  ProviderMark,
  UsageCoverageNotice,
  useEnvironmentStatus,
  useUsageOptionTitle,
  withEnvironment,
  withProvider,
  type UsageControlsProps,
} from "./UsageControls";
import type { UsagePagePreferences } from "./usagePagePreferences";
import { PROVIDER_ORDER, PROVIDER_PRESENTATION } from "./usageProviders";
import { METRIC_OPTIONS, WINDOW_OPTIONS } from "./usageShortcuts";
import { useCostParts } from "./useCostLabel";

const METRIC_ICONS = { cost: CoinsIcon, tokens: SigmaIcon, limits: CircleGaugeIcon };

function SidebarGroup({
  id,
  label,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="min-w-0 border-b border-(--frame-border) pb-1.5 last:border-b-0"
    >
      <h2
        id={id}
        className="flex h-7 items-center px-3 text-xs font-semibold text-sidebar-foreground"
      >
        {label}
      </h2>
      {children}
    </section>
  );
}

function SidebarRow({
  rowKey,
  current = false,
  icon,
  label,
  note,
  className,
  ...props
}: Omit<ComponentProps<"button">, "type"> & {
  readonly rowKey: string;
  readonly current?: boolean;
  readonly icon?: ReactNode;
  readonly label: string;
  readonly note?: ReactNode;
}) {
  return (
    <button
      type="button"
      data-sidebar-row={rowKey}
      className={cn(
        "flex h-[27px] w-full min-w-0 cursor-pointer items-center gap-2 px-3 text-start text-(length:--fincke-sidebar-row-text) text-sidebar-muted-foreground outline-hidden hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:h-[44px]",
        current &&
          "bg-sidebar-row-selected font-medium text-sidebar-foreground hover:bg-sidebar-row-selected",
        className,
      )}
      {...props}
    >
      {icon}
      <span dir="auto" className="min-w-0 flex-auto truncate">
        {label}
      </span>
      {note ? (
        <span
          data-note=""
          className={cn("text-xs tabular-nums", typeof note === "string" ? "shrink-0" : "contents")}
        >
          {note}
        </span>
      ) : null}
    </button>
  );
}

type Amount = Pick<MergedUsage, "costUsd" | "totalTokens" | "records" | "unpricedRecords">;

export function UsageSidebar({
  merged,
  periods,
  ...props
}: UsageControlsProps & {
  /** Null until the chosen period has answered, so no row shows another period's amount. */
  readonly merged: MergedUsage | null;
  /** The periods whose totals are known without asking for them. */
  readonly periods: ReadonlyMap<UsagePagePreferences["windowDays"], MergedUsage>;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const costParts = useCostParts();
  const optionTitle = useUsageOptionTitle();
  const { metric, hiddenProviders, environments, selectedEnvironmentIds } = props;
  const showingLimits = metric === "limits";
  const amount = (usage: Amount | null | undefined) => {
    if (!usage || showingLimits) return null;
    if (metric === "tokens") return formatTokens(usage.totalTokens, locale);
    const { amount, unpriced } = costParts(usage);
    if (unpriced === null) return amount;
    // the share gives way before the row's name does, and the amount never does
    return (
      <>
        <span className="shrink-0">{amount}</span>
        <span className="min-w-0 shrink-[99999] truncate"> · {unpriced}</span>
      </>
    );
  };
  const providerTotals = new Map(merged?.providers.map((entry) => [entry.provider, entry]));

  return (
    <div
      ref={attachSidebarTree}
      {...workspaceAreaProps("sidebar", 0, gt`Usage options`)}
      className="min-h-0 flex-1 overflow-y-auto text-sidebar-foreground"
    >
      <SidebarGroup id="usage-sidebar-show" label={gt({ context: "what the page shows" })`Show`}>
        {METRIC_OPTIONS.map((option) => {
          const Icon = METRIC_ICONS[option.value];
          return (
            <SidebarRow
              key={option.value}
              rowKey={`show:${option.value}`}
              current={metric === option.value}
              aria-pressed={metric === option.value}
              title={optionTitle(option)}
              icon={<Icon aria-hidden className="size-4 shrink-0 text-(--sidebar-icon-color)" />}
              label={m(option.label)}
              onClick={() => props.onSelectMetric(option.value)}
            />
          );
        })}
      </SidebarGroup>
      {showingLimits ? null : (
        <SidebarGroup id="usage-sidebar-period" label={gt`Period`}>
          {WINDOW_OPTIONS.map((option) => (
            <SidebarRow
              key={option.days}
              rowKey={`period:${option.days}`}
              current={props.windowDays === option.days}
              aria-pressed={props.windowDays === option.days}
              title={optionTitle(option)}
              label={m(option.label)}
              note={amount(
                (props.windowDays === option.days ? merged : null) ?? periods.get(option.days),
              )}
              onClick={() => props.onSelectWindow(option.days)}
            />
          ))}
        </SidebarGroup>
      )}
      <SidebarGroup id="usage-sidebar-providers" label={gt`Providers`}>
        <CheckRow
          rowKey="provider:all"
          checked={hiddenProviders.size === 0}
          label={gt`All providers`}
          note={hiddenProviders.size === 0 ? amount(merged) : null}
          onCheckedChange={(checked) => props.onHideProviders(checked ? [] : PROVIDER_ORDER)}
        />
        {PROVIDER_ORDER.map((provider: UsageProviderKind) => (
          <CheckRow
            key={provider}
            rowKey={`provider:${provider}`}
            checked={!hiddenProviders.has(provider)}
            icon={<ProviderMark provider={provider} className="size-3.5" />}
            label={PROVIDER_PRESENTATION[provider].label}
            note={amount(providerTotals.get(provider))}
            onCheckedChange={(checked) =>
              props.onHideProviders(withProvider(hiddenProviders, provider, checked))
            }
          />
        ))}
      </SidebarGroup>
      <SidebarGroup id="usage-sidebar-environments" label={gt`Environments`}>
        <CheckRow
          rowKey="environment:all"
          checked={selectedEnvironmentIds === null}
          label={gt`All environments`}
          note={selectedEnvironmentIds === null ? amount(merged) : null}
          onCheckedChange={(checked) => props.onSelectEnvironments(checked ? null : new Set())}
        />
        {environments.map((environment) => (
          <EnvironmentRow
            key={environment.environmentId}
            {...props}
            environment={environment}
            note={
              environment.summary && merged
                ? amount(
                    selectEnvironmentUsage(
                      environments,
                      new Set([environment.environmentId]),
                      hiddenProviders,
                    ).merged,
                  )
                : null
            }
          />
        ))}
        {environments.length === 0 ? (
          <SidebarNote>
            <T>No environments connected.</T>
          </SidebarNote>
        ) : null}
        {!showingLimits && props.isPartial ? (
          <SidebarNote>
            <T>Totals are partial while selected environments scan.</T>
          </SidebarNote>
        ) : null}
        {showingLimits ? null : (
          <UsageCoverageNotice
            environments={props.selectedEnvironments}
            duplicateSources={props.duplicateSources}
            contractMismatches={props.contractMismatches}
            className="px-3 text-sidebar-muted-foreground"
          />
        )}
      </SidebarGroup>
      <div className="py-1.5">
        <SidebarRow
          rowKey="model-prices"
          icon={
            <SlidersHorizontalIcon
              aria-hidden
              className="size-4 shrink-0 text-(--sidebar-icon-color)"
            />
          }
          label={gt`Model prices`}
          onClick={props.onOpenModelPrices}
        />
        {props.onClearFilters ? (
          <SidebarRow
            rowKey="clear-filters"
            icon={
              <FunnelXIcon aria-hidden className="size-4 shrink-0 text-(--sidebar-icon-color)" />
            }
            label={gt`Clear filters`}
            onClick={props.onClearFilters}
          />
        ) : null}
      </div>
    </div>
  );
}

function SidebarNote({ children }: { readonly children: ReactNode }) {
  return <p className="px-3 py-1.5 text-xs text-sidebar-muted-foreground">{children}</p>;
}

function CheckRow({
  checked,
  icon,
  onCheckedChange,
  ...props
}: Omit<ComponentProps<typeof SidebarRow>, "current" | "onClick"> & {
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <SidebarRow
      {...props}
      role="checkbox"
      aria-checked={checked}
      icon={
        <>
          <CheckboxMark checked={checked} />
          {icon}
        </>
      }
      onClick={() => onCheckedChange(!checked)}
    />
  );
}

function EnvironmentRow({
  environment,
  note,
  ...props
}: UsageControlsProps & {
  readonly environment: UsageControlsProps["environments"][number];
  readonly note: ReactNode;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const setPinned = useSetEnvironmentPinned();
  const status = useEnvironmentStatus()(environment, props.refreshing);
  const { environmentId, label, pinned } = environment;
  const togglePin = () => setPinned(environmentId, !pinned);
  return (
    // the pin shows itself on the hovered row of a highlighted list item, in place of the note
    <div data-highlighted="" className="group/environment relative flex min-w-0 items-center">
      <CheckRow
        rowKey={`environment:${environmentId}`}
        checked={
          props.selectedEnvironmentIds === null || props.selectedEnvironmentIds.has(environmentId)
        }
        label={label}
        note={props.metric === "limits" || status.ready ? note : status.label}
        className={
          pinned
            ? "pe-9"
            : "pointer-coarse:pe-9 pointer-fine:group-hover/environment:[&_[data-note]]:invisible"
        }
        onKeyDown={(event) => {
          if (!isProjectPinShortcut(event, keybindings)) return;
          event.preventDefault();
          event.stopPropagation();
          togglePin();
        }}
        onCheckedChange={(checked) =>
          props.onSelectEnvironments(
            withEnvironment(props.environments, props.selectedEnvironments, environmentId, checked),
          )
        }
      />
      <span className="absolute end-1.5 flex">
        <ProjectPinButton
          name={label}
          pinned={pinned}
          active={false}
          shortcutLabel={shortcutLabelForCommand(keybindings, "thread.pin")}
          onToggle={togglePin}
        />
      </span>
    </div>
  );
}

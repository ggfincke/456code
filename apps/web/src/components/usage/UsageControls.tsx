// apps/web/src/components/usage/UsageControls.tsx
// the choices behind the usage page & the compact form it draws them in without a left panel
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import { USAGE_CONTRACT_VERSION, type UsageProviderKind } from "@456code/contracts/usage";
import {
  updatingProvidersLabel,
  usageEnvironmentProgress,
} from "@456code/client-runtime/state/usage-progress";
import type { EnvironmentUsageStatus } from "@456code/client-runtime/state/usage-selection";
import { formatUsageContractMismatch } from "@456code/shared/usageFormatCopy";
import { isCompatibleUsageContractVersion, type MergedUsage } from "@456code/shared/usageMerge";
import { useAtomValue } from "@effect/atom-react";
import { ChevronDownIcon, CircleAlertIcon, SlidersHorizontalIcon } from "lucide-react";
import { T, useGT, useMessages, plural, part } from "gt-react";
import { Fragment, useState } from "react";

import {
  handleHighlightedPinKeyDown,
  isPinnedSectionBoundary,
  useSetEnvironmentPinned,
} from "../../hooks/useEnvironmentPin";
import { useOrderWhileOpen } from "../../hooks/useOrderWhileOpen";
import { shortcutLabelForCommand } from "../../keybindings";
import { cn } from "../../lib/utils";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { ProjectPinButton } from "../ProjectPinButton";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Button, InlineButton } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import type { UsagePagePreferences } from "./usagePagePreferences";
import { PROVIDER_ORDER, PROVIDER_PRESENTATION } from "./usageProviders";
import { METRIC_OPTIONS, WINDOW_OPTIONS, type UsageMetric } from "./usageShortcuts";

type WindowDays = UsagePagePreferences["windowDays"];

/** Everything the page can be asked for, however the controls are drawn. */
export interface UsageControlsProps {
  readonly metric: UsageMetric;
  readonly onSelectMetric: (metric: UsageMetric) => void;
  readonly windowDays: WindowDays;
  readonly onSelectWindow: (days: WindowDays) => void;
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly onSelectEnvironments: (ids: ReadonlySet<EnvironmentId> | null) => void;
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly onHideProviders: (hiddenProviders: readonly UsageProviderKind[]) => void;
  /** Shows every provider & environment again; null while nothing is filtered. */
  readonly onClearFilters: (() => void) | null;
  readonly refreshing: boolean;
  readonly isPartial: boolean;
  readonly duplicateSources: readonly string[];
  readonly contractMismatches: MergedUsage["contractMismatches"];
  readonly onOpenModelPrices: () => void;
}

function isUsageMetric(value: string | null | undefined): value is UsageMetric {
  return METRIC_OPTIONS.some((option) => option.value === value);
}

function usageWindowDays(value: string | null | undefined): WindowDays | undefined {
  return WINDOW_OPTIONS.find((option) => String(option.days) === value)?.days;
}

/** Names a section or a period together with its shortcut, for a tooltip. */
export function useUsageOptionTitle() {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const gt = useGT();
  const m = useMessages();
  return (option: (typeof METRIC_OPTIONS)[number] | (typeof WINDOW_OPTIONS)[number]) => {
    const shortcut = shortcutLabelForCommand(keybindings, option.command, {
      context: { usagePageOpen: true },
    });
    return shortcut ? gt`${{ label: m(option.label) }} (${{ shortcut }})` : m(option.label);
  };
}

/** The selection with one environment added or taken out; null again once it holds them all. */
export function withEnvironment(
  environments: readonly EnvironmentUsageStatus[],
  selectedEnvironments: readonly EnvironmentUsageStatus[],
  environmentId: EnvironmentId,
  selected: boolean,
): ReadonlySet<EnvironmentId> | null {
  const next = new Set(selectedEnvironments.map((entry) => entry.environmentId));
  if (selected) next.add(environmentId);
  else next.delete(environmentId);
  return next.size === environments.length ? null : next;
}

/** The hidden providers after showing or hiding one. */
export function withProvider(
  hiddenProviders: ReadonlySet<UsageProviderKind>,
  provider: UsageProviderKind,
  shown: boolean,
): readonly UsageProviderKind[] {
  return PROVIDER_ORDER.filter((entry) =>
    entry === provider ? !shown : hiddenProviders.has(entry),
  );
}

/** What an environment is doing about its usage, and whether that is worth a word. */
export function useEnvironmentStatus() {
  const gt = useGT();
  const m = useMessages();
  return (environment: EnvironmentUsageStatus, refreshing: boolean) => {
    const status = (label: string, ready = false) => ({ label, ready });
    if (environment.error !== null) return status(gt`Unavailable`);
    if (
      environment.summary !== null &&
      !isCompatibleUsageContractVersion(environment.summary.contractVersion, USAGE_CONTRACT_VERSION)
    ) {
      return status(gt`Update required`);
    }
    if (!environment.isConnected) return status(gt`Connecting…`);
    const progress = usageEnvironmentProgress(environment, refreshing);
    if (progress.phase === "loading") return status(gt`Scanning…`);
    if (progress.phase === "stale") return status(gt`Refreshing…`);
    if (progress.phase === "partway") {
      const label = (provider: UsageProviderKind) => PROVIDER_PRESENTATION[provider].label;
      return status(updatingProvidersLabel(progress.providers, label, m));
    }
    return status(gt({ context: "environment usage status" })`Ready`, true);
  };
}

export function ProviderMark({
  provider,
  className,
}: {
  readonly provider: UsageProviderKind;
  readonly className: string;
}) {
  const presentation = PROVIDER_PRESENTATION[provider];
  return (
    <ProviderInstanceIcon
      driverKind={presentation.driverKind}
      displayName={presentation.label}
      iconClassName={className}
    />
  );
}

export function UsageCoverageNotice({
  environments,
  duplicateSources,
  contractMismatches,
  className,
  plain = false,
}: {
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly duplicateSources: readonly string[];
  readonly contractMismatches: MergedUsage["contractMismatches"];
  readonly className?: string;
  /** Without the rule & inset that set it apart at the end of a list. */
  readonly plain?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const failed = environments.filter((environment) => environment.error !== null);
  const mismatchByEnvironment = new Map(
    contractMismatches.map((mismatch) => [mismatch.environmentId, mismatch]),
  );
  const incompatible = environments.flatMap((environment) => {
    const mismatch = mismatchByEnvironment.get(environment.environmentId);
    return mismatch === undefined ? [] : [{ environment, mismatch }];
  });
  if (failed.length === 0 && incompatible.length === 0 && duplicateSources.length === 0) {
    return null;
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-1 text-muted-foreground",
        !plain && "border-t border-border px-2 py-2 text-xs",
        className,
      )}
    >
      {failed.map((environment) => (
        <span key={environment.label}>
          {gt`${{ environment: environment.label }}: ${{ error: environment.error }}`}
        </span>
      ))}
      {incompatible.map(({ environment, mismatch }) => (
        <span key={environment.environmentId}>
          {formatUsageContractMismatch(environment.label, mismatch, m)}
        </span>
      ))}
      {duplicateSources.length > 0 ? (
        <span>
          {gt`Counted once across environments sharing a transcript directory: ${{ sources: duplicateSources.join(", ") }}`}
        </span>
      ) : null}
    </div>
  );
}

function UsageEnvironmentFilter({
  environments,
  selectedEnvironments,
  selectedEnvironmentIds,
  onSelectionChange,
  showUsageStatus,
  refreshing,
  isPartial,
  duplicateSources,
  contractMismatches,
  onOpenModelPrices,
}: {
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly onSelectionChange: (ids: ReadonlySet<EnvironmentId> | null) => void;
  readonly showUsageStatus: boolean;
  readonly refreshing: boolean;
  readonly isPartial: boolean;
  readonly duplicateSources: readonly string[];
  readonly contractMismatches: MergedUsage["contractMismatches"];
  readonly onOpenModelPrices: () => void;
}) {
  const gt = useGT();
  const environmentStatus = useEnvironmentStatus();
  const [menuOpen, setMenuOpen] = useState(false);
  const setEnvironmentPinned = useSetEnvironmentPinned();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const pinShortcutLabel = shortcutLabelForCommand(keybindings, "thread.pin");
  const orderedEnvironments = useOrderWhileOpen(
    environments,
    (environment) => environment.environmentId,
    menuOpen,
  );
  const allSelected = selectedEnvironmentIds === null;
  const label = allSelected
    ? gt`All environments`
    : selectedEnvironments.length === 1
      ? selectedEnvironments[0]!.label
      : gt`${plural(
          { count: selectedEnvironments.length },
          {
            one: part`${{ count: selectedEnvironments.length }} environments`,
            other: part`${{ count: selectedEnvironments.length }} environments`,
          },
        )}`;
  const hasIssue =
    selectedEnvironments.some((environment) => environment.error !== null) ||
    contractMismatches.length > 0;

  return (
    <Menu open={menuOpen} onOpenChange={setMenuOpen}>
      <MenuTrigger render={<InlineButton />} className="group/usage-environment min-w-0 max-w-full">
        <WorkspaceBreadcrumbText>{label}</WorkspaceBreadcrumbText>
        <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
          {showUsageStatus && hasIssue ? (
            <CircleAlertIcon
              className="size-3.5 text-warning-foreground"
              aria-label={gt`Some environments could not report usage`}
            />
          ) : (
            <ChevronDownIcon
              className="size-3.5 opacity-60 transition-opacity group-hover/usage-environment:opacity-100 group-focus-visible/usage-environment:opacity-100 group-data-popup-open/usage-environment:opacity-100"
              aria-hidden
            />
          )}
        </span>
      </MenuTrigger>
      <MenuPopup
        align="start"
        onKeyDown={(event) =>
          handleHighlightedPinKeyDown(
            event,
            keybindings,
            orderedEnvironments,
            (environment) => environment.environmentId,
            (environment) => setEnvironmentPinned(environment.environmentId, !environment.pinned),
          )
        }
      >
        <MenuCheckboxItem
          checked={allSelected}
          closeOnClick={false}
          onCheckedChange={(checked) => onSelectionChange(checked ? null : new Set())}
        >
          <T>All environments</T>
        </MenuCheckboxItem>
        <MenuSeparator />
        {orderedEnvironments.map((environment, index) => {
          const checked =
            selectedEnvironmentIds === null ||
            selectedEnvironmentIds.has(environment.environmentId);
          const status = environmentStatus(environment, refreshing);
          const showPinnedBreak = isPinnedSectionBoundary(
            orderedEnvironments,
            index,
            (candidate) => candidate.pinned,
          );
          return (
            <Fragment key={environment.environmentId}>
              {showPinnedBreak ? <MenuSeparator /> : null}
              <MenuCheckboxItem
                data-pin-item-id={environment.environmentId}
                checked={checked}
                closeOnClick={false}
                onCheckedChange={(nextChecked) =>
                  onSelectionChange(
                    withEnvironment(
                      environments,
                      selectedEnvironments,
                      environment.environmentId,
                      nextChecked,
                    ),
                  )
                }
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span dir="auto" className="min-w-0 flex-1 truncate">
                    {environment.label}
                  </span>
                  {showUsageStatus ? (
                    <span
                      className={cn(
                        "shrink-0 text-xs text-muted-foreground",
                        environment.error !== null && "text-destructive",
                      )}
                    >
                      {status.label}
                    </span>
                  ) : null}
                  <ProjectPinButton
                    name={environment.label}
                    pinned={environment.pinned}
                    shortcutLabel={pinShortcutLabel}
                    onToggle={() =>
                      setEnvironmentPinned(environment.environmentId, !environment.pinned)
                    }
                  />
                </span>
              </MenuCheckboxItem>
            </Fragment>
          );
        })}
        {environments.length === 0 ? (
          <p className="px-2 py-2 text-xs text-muted-foreground">
            <T>No environments connected.</T>
          </p>
        ) : null}
        {showUsageStatus && isPartial ? (
          <p className="px-2 py-2 text-xs text-muted-foreground">
            <T>Totals are partial while selected environments scan.</T>
          </p>
        ) : null}
        {showUsageStatus ? (
          <UsageCoverageNotice
            environments={selectedEnvironments}
            duplicateSources={duplicateSources}
            contractMismatches={contractMismatches}
          />
        ) : null}
        <MenuSeparator />
        <MenuItem onClick={onOpenModelPrices}>
          <SlidersHorizontalIcon aria-hidden />
          <T>Model prices</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function UsageProviderFilter({
  hiddenProviders,
  onChange,
}: {
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly onChange: (hiddenProviders: readonly UsageProviderKind[]) => void;
}) {
  const gt = useGT();
  const visible = PROVIDER_ORDER.filter((provider) => !hiddenProviders.has(provider));
  const label =
    visible.length === PROVIDER_ORDER.length
      ? gt`All providers`
      : visible.length === 0
        ? gt`No providers`
        : visible.length === 1
          ? PROVIDER_PRESENTATION[visible[0]!].label
          : gt`${plural(
              { count: visible.length },
              {
                one: part`${{ count: visible.length }} providers`,
                other: part`${{ count: visible.length }} providers`,
              },
            )}`;

  return (
    <Menu>
      <MenuTrigger render={<InlineButton />} className="group/usage-provider min-w-0 max-w-full">
        <span className="min-w-0 truncate">{label}</span>
        <ChevronDownIcon
          className="size-3.5 shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover/usage-provider:opacity-100 group-focus-visible/usage-provider:opacity-100 group-data-popup-open/usage-provider:opacity-100"
          aria-hidden
        />
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuCheckboxItem
          checked={hiddenProviders.size === 0}
          closeOnClick={false}
          onCheckedChange={(checked) => onChange(checked ? [] : PROVIDER_ORDER)}
        >
          <T>All providers</T>
        </MenuCheckboxItem>
        <MenuSeparator />
        {PROVIDER_ORDER.map((provider) => (
          <MenuCheckboxItem
            key={provider}
            checked={!hiddenProviders.has(provider)}
            closeOnClick={false}
            onCheckedChange={(checked) =>
              onChange(withProvider(hiddenProviders, provider, checked))
            }
          >
            <span className="flex min-w-0 items-center gap-2">
              <ProviderMark provider={provider} className="size-3.5" />
              <span className="truncate">{PROVIDER_PRESENTATION[provider].label}</span>
            </span>
          </MenuCheckboxItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

/** The page's own controls, for when the sidebar is collapsed or the window is narrow. */
export function UsageCompactControls(props: UsageControlsProps) {
  const gt = useGT();
  const m = useMessages();
  const optionTitle = useUsageOptionTitle();
  const showingLimits = props.metric === "limits";
  const windowLabel = WINDOW_OPTIONS.find((option) => option.days === props.windowDays)?.label;
  const metricLabel = METRIC_OPTIONS.find((option) => option.value === props.metric)?.label;
  const selectWindow = (value: string | null | undefined) => {
    const days = usageWindowDays(value);
    if (days !== undefined) props.onSelectWindow(days);
  };
  const selectMetric = (value: string | null | undefined) => {
    if (isUsageMetric(value)) props.onSelectMetric(value);
  };
  return (
    <div className="@container/usage-controls shrink-0 border-b border-(--frame-border)">
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 py-1.5 ps-(--workspace-gutter-start) pe-(--workspace-gutter-end)">
        <WorkspaceBreadcrumb ariaLabel={gt`Usage filters`} className="min-w-0">
          <WorkspaceBreadcrumbItem className="min-w-10 shrink">
            <UsageEnvironmentFilter
              environments={props.environments}
              selectedEnvironments={props.selectedEnvironments}
              selectedEnvironmentIds={props.selectedEnvironmentIds}
              onSelectionChange={props.onSelectEnvironments}
              showUsageStatus={!showingLimits}
              refreshing={props.refreshing}
              isPartial={props.isPartial}
              duplicateSources={props.duplicateSources}
              contractMismatches={props.contractMismatches}
              onOpenModelPrices={props.onOpenModelPrices}
            />
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
          <WorkspaceBreadcrumbItem className="min-w-10 shrink">
            <UsageProviderFilter
              hiddenProviders={props.hiddenProviders}
              onChange={props.onHideProviders}
            />
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        {props.onClearFilters ? (
          <Button size="xs" variant="ghost-muted" onClick={props.onClearFilters}>
            <T>Clear filters</T>
          </Button>
        ) : null}
        {/* Limits are always current, so they have no period. It sits before the section choice,
            so dropping it never moves that. */}
        <div className="ms-auto hidden shrink-0 items-center gap-2 @3xl/usage-controls:flex">
          {showingLimits ? null : (
            <ToggleGroup
              aria-label={gt`Usage period`}
              variant="segmented"
              value={[String(props.windowDays)]}
              onValueChange={(next) => selectWindow(next[0])}
            >
              {WINDOW_OPTIONS.map((option) => (
                <Toggle key={option.days} value={String(option.days)} title={optionTitle(option)}>
                  {m(option.label)}
                </Toggle>
              ))}
            </ToggleGroup>
          )}
          <ToggleGroup
            aria-label={gt`Usage metric`}
            variant="segmented"
            value={[props.metric]}
            onValueChange={(next) => selectMetric(next[0])}
          >
            {METRIC_OPTIONS.map((option) => (
              <Toggle key={option.value} value={option.value} title={optionTitle(option)}>
                {m(option.label)}
              </Toggle>
            ))}
          </ToggleGroup>
        </div>
        <div className="ms-auto flex shrink-0 items-center gap-1 @3xl/usage-controls:hidden">
          {showingLimits ? null : (
            <Select value={String(props.windowDays)} onValueChange={selectWindow}>
              <SelectTrigger
                aria-label={gt`Usage period`}
                size="compact"
                variant="ghost"
                className="w-auto min-w-0"
              >
                <SelectValue>{windowLabel && m(windowLabel)}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {WINDOW_OPTIONS.map((option) => (
                  <SelectItem
                    key={option.days}
                    value={String(option.days)}
                    title={optionTitle(option)}
                  >
                    {m(option.label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
          <Select value={props.metric} onValueChange={selectMetric}>
            <SelectTrigger
              aria-label={gt`Usage metric`}
              size="compact"
              variant="ghost"
              className="w-auto min-w-0"
            >
              <SelectValue>{metricLabel && m(metricLabel)}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {METRIC_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value} title={optionTitle(option)}>
                  {m(option.label)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      </div>
    </div>
  );
}

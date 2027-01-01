import { ChatGptUsageButton } from "../settings/ChatGptUsageButton";
import { usesChatGptSharing } from "@456code/shared/usageLimits";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { UsageProviderKind, UsageSummaryInput } from "@456code/contracts/usage";

import { AlertTriangleIcon, ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { T, useGT, useLocale, useMessages, plural, part } from "gt-react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { environmentIdsKey, refreshUsageLimits } from "@456code/client-runtime/state/usage";
import {
  usageEnvironmentProgress,
  usageLoadingState,
} from "@456code/client-runtime/state/usage-progress";

import {
  isModelCostUnknown,
  isPeriodCostUnknown,
  isProviderCostUnknown,
  isUsageCostUnknown,
  type DailyTotals,
  type HourlyTotals,
  type MergedUsage,
} from "@456code/shared/usageMerge";

import { cn } from "../../lib/utils";
import { usePrimarySettings } from "../../hooks/useSettings";
import { resolveHour12 } from "../../timestampFormat";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentPresentations } from "../../state/presentation";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import { isAtomCommandInterrupted } from "@456code/client-runtime/state/runtime";
import {
  selectEnvironmentUsage,
  type EnvironmentUsageStatus,
} from "@456code/client-runtime/state/usage-selection";
import { useUsage } from "../../state/usage";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  cacheCoverageNote,
  modelShare,
  nextModelSort,
  sortModels,
  summarizeCacheInput,
  type ModelSort,
  type ModelSortColumn,
} from "@456code/shared/usageBreakdown";
import {
  enumerateDays,
  enumerateHourStarts,
  formatCount,
  formatDateTimeShort,
  formatDayShort,
  formatPercent,
  formatTokens,
  formatUsd,
  makeWindow,
  shownSinceDay,
  spansYears,
} from "@456code/shared/usageFormat";
import { formatCacheSavings, usageSourceMessages } from "@456code/shared/usageFormatCopy";
import { Alert, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Skeleton } from "../ui/skeleton";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { isElectron } from "../../env";
import { AppRoutePage, AppRoutePageClose, useClosePage } from "../../fincke/AppRoutePage";
import { SidebarPageSlot } from "../../fincke/SidebarPageSlot";
import { useNowMinute } from "../../hooks/useNowMinute";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import type { UsageAccessPrompt } from "@456code/client-runtime/state/usage-access";
import { UsageAccessQuestion } from "./UsageAccessDialog";
import {
  ProviderMark,
  UsageCompactControls,
  UsageCoverageNotice,
  type UsageControlsProps,
} from "./UsageControls";
import { UsageLimitsSection } from "./UsageLimits";
import { UsagePriceOverrides } from "./UsagePriceOverrides";
import { UsageProviderChart } from "./UsageProviderChart";
import { SpeedPremium, UsageModelDialog } from "./UsageModelDialog";
import { UsageShareBar } from "./UsageShareBar";
import { UsageSidebar } from "./UsageSidebar";
import { UsageStateMessage } from "./UsageStateMessage";
import {
  breakdownHourLabel,
  costTypeSegments,
  speedCostSegments,
  tokenTypeSegments,
} from "./usageBreakdown";
import {
  METRIC_OPTIONS,
  WINDOW_OPTIONS,
  resolveUsageShortcut,
  type UsageMetric,
} from "./usageShortcuts";
import {
  PROVIDER_ORDER,
  PROVIDER_PRESENTATION,
  providersWithUsage,
  rankProvidersByMetric,
} from "./usageProviders";
import {
  readUsagePagePreferences,
  saveUsagePagePreferences,
  type UsagePagePreferences,
} from "./usagePagePreferences";
import { derivedPeriods, withLoadedPeriod, type LoadedPeriod } from "./usagePeriodAmounts";
import { useCostLabel } from "./useCostLabel";

function usageLoading(
  showingKept: boolean,
  selectedEnvironments: Parameters<typeof usageLoadingState>[0],
  refreshingUsage: boolean,
  hiddenProviders: ReadonlySet<UsageProviderKind>,
) {
  if (showingKept) {
    return { partial: true, everyProvider: true, providers: new Set<UsageProviderKind>() };
  }
  const state = usageLoadingState(selectedEnvironments, refreshingUsage);
  const providers = new Set([...state.providers].filter((p) => !hiddenProviders.has(p)));
  return {
    partial: state.everyProvider || providers.size > 0,
    everyProvider: state.everyProvider,
    providers,
  };
}

/** Everything is hidden by the filters: the same period has usage once they are cleared. */
function isFilteredOut(
  environments: readonly EnvironmentUsageStatus[],
  onClearFilters: (() => void) | null,
): boolean {
  return onClearFilters !== null && selectEnvironmentUsage(environments, null).merged.records > 0;
}

/** Keep dialog selection outside UsagePage so opening/closing rerenders only its host. */
const selectedUsageModelKeyAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("usage:selected-model-key"),
);

function selectUsageModel(key: string | null): void {
  appAtomRegistry.set(selectedUsageModelKeyAtom, key);
}

function UsageModelDialogHost({
  models,
  onSetPrice,
  ...dialogProps
}: Omit<Parameters<typeof UsageModelDialog>[0], "model" | "onSetPrice" | "onClose"> & {
  readonly models: MergedUsage["models"];
  readonly onSetPrice: (model: string) => void;
}) {
  const selectedKey = useAtomValue(selectedUsageModelKeyAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the shared selected-model atom on unmount
  useEffect(() => () => selectUsageModel(null), []);
  const model =
    selectedKey === null
      ? undefined
      : models.find((candidate) => `${candidate.provider}:${candidate.model}` === selectedKey);
  if (model === undefined) return null;
  return (
    <UsageModelDialog
      {...dialogProps}
      model={model}
      onSetPrice={() => {
        selectUsageModel(null);
        onSetPrice(model.model);
      }}
      onClose={() => selectUsageModel(null)}
    />
  );
}

export function UsagePage() {
  const [preferences, setPreferences] = useState(readUsagePagePreferences);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const hour12 = usePrimarySettings((settings) => resolveHour12(settings.timestampFormat));
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const close = useClosePage();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const [windowSelection, setWindowSelection] = useState(() => ({
    days: preferences.windowDays,
    window: makeWindow(
      preferences.windowDays,
      undefined,
      preferences.windowDays === 1 ? "hour" : "day",
    ),
  }));
  const metric = preferences.metric;
  const showingLimits = metric === "limits";
  const [refreshingUsage, setRefreshingUsage] = useState(false);
  const [refreshingLimits, setRefreshingLimits] = useState(false);
  const [limitsNotRefreshed, setLimitsNotRefreshed] = useState<ReadonlySet<EnvironmentId>>(
    new Set(),
  );
  const isRefreshing = refreshingUsage || refreshingLimits;
  const [priceDialog, setPriceDialog] = useState<{ readonly model?: string } | null>(null);
  const [selectedEnvironmentIds, setSelectedEnvironmentIds] =
    useState<ReadonlySet<EnvironmentId> | null>(null);
  const hiddenProviders = new Set(preferences.hiddenProviders);
  const { days: windowDays, window } = windowSelection;
  const isPast24Hours = windowDays === 1;
  const {
    merged: answeredUsage,
    environments,
    selectedEnvironments,
    shown,
    isPartial,
    isUnavailable,
    refresh,
  } = useUsage(window, selectedEnvironmentIds, hiddenProviders);
  const merged = shown?.merged ?? answeredUsage;
  const shownWindow = shown?.window ?? window;
  const shownHourly = shownWindow.resolution === "hour";
  const showingKept = shown !== null && shown.window !== window;
  const [loadedPeriods, setLoadedPeriods] = useState<readonly LoadedPeriod[]>([]);
  if (
    shown?.window === window &&
    !loadedPeriods.some(
      (period) => period.window === window && period.environments === environments,
    )
  ) {
    setLoadedPeriods(withLoadedPeriod(loadedPeriods, { days: windowDays, window, environments }));
  }
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const presentationsWithProviders = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
  );
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });

  const accessPrompts: UsageAccessPrompt[] = selectedEnvironments.flatMap((environment) =>
    environment.accessRequests.map((request) => ({
      environmentId: environment.environmentId,
      environmentLabel: environment.label,
      instanceId: request.instanceId,
      driver: request.driver,
    })),
  );

  const canReadDiagnostics = selectedEnvironments.some(
    (environment) => environment.canReadDiagnostics,
  );

  const updatePreferences = (patch: Partial<UsagePagePreferences>) => {
    const nextPreferences = { ...preferences, ...patch };
    setPreferences(nextPreferences);
    saveUsagePagePreferences(nextPreferences);
  };
  const selectWindow = (days: UsagePagePreferences["windowDays"]) => {
    updatePreferences({ windowDays: days });
    setWindowSelection({
      days,
      window: makeWindow(days, undefined, days === 1 ? "hour" : "day"),
    });
  };
  const selectMetric = (nextMetric: UsageMetric) => {
    updatePreferences({ metric: nextMetric });
  };
  const refreshEnvironmentLimits = async (environmentId: EnvironmentId, automatic: boolean) => {
    const result = await refreshUsageLimits(
      environmentId,
      () =>
        refreshProviders({
          environmentId,
          input: { limitsOnly: true, fresh: !automatic },
        }),
      automatic,
    );
    // an automatic refresh that was not due says nothing about the last one
    if (result === undefined || isAtomCommandInterrupted(result)) return;
    setLimitsNotRefreshed((current) => {
      const failed = result._tag === "Failure";
      if (current.has(environmentId) === failed) return current;
      const next = new Set(current);
      if (failed) next.add(environmentId);
      else next.delete(environmentId);
      return next;
    });
  };
  const refreshLimits = (automatic = false) =>
    Promise.all(
      Array.from(presentations, ([environmentId, presentation]) => {
        if (selectedEnvironmentIds !== null && !selectedEnvironmentIds.has(environmentId)) return;
        if (presentation.connection.phase === "connected" && presentation.serverConfig !== null) {
          return refreshEnvironmentLimits(environmentId, automatic);
        }
      }),
    );
  const onUsageKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      isCommandPaletteOpen() ||
      isModelPickerOpen()
    )
      return;

    const command = resolveUsageShortcut(event, keybindings);
    if (command === "usage.open") {
      event.preventDefault();
      event.stopPropagation();
      void close();
      return;
    }
    const metricOption = METRIC_OPTIONS.find((option) => option.command === command);
    const periodOption = WINDOW_OPTIONS.find((option) => option.command === command);
    if (!metricOption && !periodOption) return;

    event.preventDefault();
    event.stopPropagation();
    if (metricOption) selectMetric(metricOption.value);
    if (periodOption && !showingLimits) selectWindow(periodOption.days);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window capture keydown listener for usage metric, period, and close shortcuts
  useEffect(() => {
    globalThis.window.addEventListener("keydown", onUsageKeyDown, true);
    return () => globalThis.window.removeEventListener("keydown", onUsageKeyDown, true);
  }, []);

  const refreshPage = () => {
    if (isRefreshing) return;
    const nextWindow = makeWindow(windowDays, undefined, isPast24Hours ? "hour" : "day");
    if (
      nextWindow.sinceDay !== window.sinceDay ||
      nextWindow.untilDay !== window.untilDay ||
      nextWindow.sinceTime !== window.sinceTime ||
      nextWindow.untilTime !== window.untilTime
    ) {
      setWindowSelection({ days: windowDays, window: nextWindow });
    }
    // the other periods were read before this refresh
    setLoadedPeriods([]);
    setRefreshingUsage(true);
    setRefreshingLimits(true);
    void refresh(nextWindow).finally(() => setRefreshingUsage(false));
    void refreshLimits().finally(() => setRefreshingLimits(false));
  };
  const connectedLimitsEnvironments = environmentIdsKey(
    [...presentations]
      .filter(
        ([environmentId, presentation]) =>
          presentation.connection.phase === "connected" &&
          presentation.serverConfig !== null &&
          (selectedEnvironmentIds === null || selectedEnvironmentIds.has(environmentId)),
      )
      .map(([environmentId]) => environmentId),
  );
  const autoRefreshLimits = useEffectEvent(() => {
    void refreshLimits(true);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes provider limits from the server when the connected environment set changes
  useEffect(() => {
    if (connectedLimitsEnvironments) autoRefreshLimits();
  }, [connectedLimitsEnvironments]);

  const sinceDay = shownSinceDay(shownWindow, merged.daily);
  const days = enumerateDays(sinceDay, shownWindow.untilDay);
  const hours =
    shownWindow.sinceTime === undefined || shownWindow.untilTime === undefined
      ? []
      : enumerateHourStarts(shownWindow.sinceTime, shownWindow.untilTime);
  const showChatGptSharing =
    !hiddenProviders.has("codex") &&
    [...presentationsWithProviders].some(
      ([id, presentation]) =>
        (selectedEnvironmentIds === null || selectedEnvironmentIds.has(id)) &&
        (presentation.serverConfig?.providers ?? []).some(usesChatGptSharing),
    );

  const windowLabel =
    shownHourly && shownWindow.sinceTime !== undefined && shownWindow.untilTime !== undefined
      ? gt`${{ start: formatDateTimeShort(shownWindow.sinceTime, shownWindow.timeZone, hour12, locale) }} to ${{ end: formatDateTimeShort(shownWindow.untilTime, shownWindow.timeZone, hour12, locale) }}`
      : gt`${{ start: formatDayShort(sinceDay, locale, spansYears(sinceDay, shownWindow.untilDay)) }} to ${{ end: formatDayShort(shownWindow.untilDay, locale, spansYears(sinceDay, shownWindow.untilDay)) }}`;

  const hasFilters = hiddenProviders.size > 0 || selectedEnvironmentIds !== null;
  const clearFilters = hasFilters
    ? () => {
        updatePreferences({ hiddenProviders: [] });
        setSelectedEnvironmentIds(null);
      }
    : null;
  const limitsNotRefreshedLabels = selectedEnvironments
    .filter(({ environmentId }) => limitsNotRefreshed.has(environmentId))
    .map(({ label }) => label);
  const periodOption = WINDOW_OPTIONS.find((option) => option.days === windowDays);

  const controls: UsageControlsProps = {
    metric,
    onSelectMetric: selectMetric,
    windowDays,
    onSelectWindow: selectWindow,
    environments,
    selectedEnvironments,
    selectedEnvironmentIds,
    onSelectEnvironments: setSelectedEnvironmentIds,
    hiddenProviders,
    onHideProviders: (next) => updatePreferences({ hiddenProviders: next }),
    onClearFilters: clearFilters,
    refreshing: refreshingUsage,
    isPartial,
    duplicateSources: merged.duplicateSources,
    contractMismatches: merged.contractMismatches,
    onOpenModelPrices: () => setPriceDialog({}),
  };
  const limits = (
    <>
      {limitsNotRefreshedLabels.length > 0 ? (
        <div className="pb-6">
          <Alert variant="warning" size="compact">
            <AlertTriangleIcon />
            <AlertTitle>
              {gt`Could not refresh limits on ${{ environments: limitsNotRefreshedLabels.join(", ") }}. Any limits shown are from the last reading.`}
            </AlertTitle>
          </Alert>
        </div>
      ) : null}
      <UsageLimitsSection
        selectedEnvironmentIds={selectedEnvironmentIds}
        hiddenProviders={hiddenProviders}
        now={now}
        onClearFilters={clearFilters ?? undefined}
      />
    </>
  );
  const isStillReading =
    !refreshingUsage &&
    selectedEnvironments.some((environment) => {
      const progress = usageEnvironmentProgress(environment);
      return (
        progress.phase === "partway" &&
        progress.providers.some((provider) => !hiddenProviders.has(provider))
      );
    });
  const isEmpty = merged.records === 0 && !showingKept;
  let spending: ReactNode;
  if (isUnavailable) {
    spending = (
      <UsageStateMessage title={gt`Usage is unavailable`}>
        <UsageCoverageNotice
          environments={selectedEnvironments}
          duplicateSources={[]}
          contractMismatches={merged.contractMismatches}
          plain
        />
      </UsageStateMessage>
    );
  } else if (shown === null || (isEmpty && isStillReading)) {
    spending = <UsageSkeleton />;
  } else if (isEmpty && isFilteredOut(environments, clearFilters)) {
    spending = (
      <UsageStateMessage
        title={gt`Your filters hide all usage in this period`}
        onClearFilters={clearFilters ?? undefined}
      />
    );
  } else if (isEmpty) {
    spending = (
      <NoUsage
        selectedEnvironments={selectedEnvironments}
        hiddenProviders={hiddenProviders}
        isPartial={isPartial}
      />
    );
  } else {
    spending = (
      <div className="flex flex-col gap-4">
        {showingKept && periodOption ? (
          <p role="status" className="text-sm text-muted-foreground">
            {gt`Still showing ${{ range: windowLabel }}. Loading ${{ period: m(periodOption.label) }}…`}
          </p>
        ) : null}
        <UsageOverview
          merged={merged}
          shownWindow={shownWindow}
          hour12={hour12}
          days={days}
          hours={hours}
          showingKept={showingKept}
          metric={metric === "tokens" ? "tokens" : "cost"}
          selectedEnvironments={selectedEnvironments}
          hiddenProviders={hiddenProviders}
          refreshingUsage={refreshingUsage}
          showChatGptSharing={showChatGptSharing}
          onSelectModel={selectUsageModel}
        />
      </div>
    );
  }

  return (
    <AppRoutePage label={gt`Usage`}>
      <div className="flex min-h-0 flex-1 max-md:pt-safe max-md:pb-safe">
        <div
          {...workspaceAreaProps("usage", 1, gt`Usage content`)}
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          <WorkspacePageHeader
            electron={isElectron}
            className="border-b border-(--frame-border) max-md:pl-(--workspace-gutter-start)!"
          >
            <h1 className="shrink-0 text-sm font-medium text-foreground">
              <T>Usage</T>
            </h1>
            {showingLimits ? null : (
              <span className="min-w-0 truncate text-xs text-muted-foreground">{windowLabel}</span>
            )}
            <div className="ms-auto flex shrink-0 items-center gap-1">
              <Button
                onClick={refreshPage}
                aria-label={gt`Refresh usage and limits`}
                aria-busy={isRefreshing}
                disabled={isRefreshing || (!canReadDiagnostics && !connectedLimitsEnvironments)}
                size="icon-sm"
                variant="ghost"
              >
                <RefreshIcon size="sm" refreshing={isRefreshing} />
              </Button>
              <AppRoutePageClose />
            </div>
          </WorkspacePageHeader>
          <SidebarPageSlot label={gt`Usage`} fallback={<UsageCompactControls {...controls} />}>
            <UsageSidebar
              {...controls}
              merged={shown === null || showingKept || isUnavailable ? null : merged}
              periods={derivedPeriods(loadedPeriods, selectedEnvironmentIds, hiddenProviders)}
            />
          </SidebarPageSlot>

          <ScrollArea className="min-h-0 flex-1" observeContent>
            {accessPrompts.length > 0 ? (
              <WorkspacePageContainer width="wide">
                <UsageAccessQuestion prompts={accessPrompts} />
              </WorkspacePageContainer>
            ) : selectedEnvironments.length === 0 ? (
              <WorkspacePageContainer width="wide">
                <UsageStateMessage
                  title={
                    environments.length === 0
                      ? showingLimits
                        ? gt`Connect an environment to see limits.`
                        : gt`Connect an environment to see usage.`
                      : showingLimits
                        ? gt`Select an environment to see limits.`
                        : gt`Select an environment to see usage.`
                  }
                  onClearFilters={
                    environments.length === 0 ? undefined : (clearFilters ?? undefined)
                  }
                />
              </WorkspacePageContainer>
            ) : showingLimits ? (
              <WorkspacePageContainer width="wide">{limits}</WorkspacePageContainer>
            ) : (
              <div className="@container/usage">
                {/* limits come first when stacked; beside the amounts they keep the right rail */}
                <div className="flex flex-col @5xl/usage:flex-row-reverse">
                  <section
                    aria-labelledby="usage-limits-heading"
                    className="flex shrink-0 flex-col gap-4 border-b border-(--frame-border) px-5 pt-6 pb-8 sm:px-6 @5xl/usage:w-80 @5xl/usage:border-s @5xl/usage:border-b-0 @5xl/usage:pb-12"
                  >
                    <h2 id="usage-limits-heading" className="text-sm font-medium text-foreground">
                      <T context="provider usage limits">Limits</T>
                    </h2>
                    {limits}
                  </section>
                  <WorkspacePageContainer width="wide" className="min-w-0 flex-1">
                    {spending}
                  </WorkspacePageContainer>
                </div>
              </div>
            )}
          </ScrollArea>
        </div>
      </div>
      {showingLimits ? null : (
        <UsageModelDialogHost
          models={merged.models}
          environments={shown?.environments ?? selectedEnvironments}
          metric={metric === "tokens" ? "tokens" : "cost"}
          chartWindow={{
            days,
            hours,
            resolution: shownHourly ? "hour" : "day",
            timeZone: shownWindow.timeZone,
            referenceTime: shownWindow.untilTime,
            hour12,
          }}
          onSetPrice={(model) => setPriceDialog({ model })}
        />
      )}
      {priceDialog ? (
        <UsagePriceOverrides
          usage={environments}
          initialSelectedEnvironmentIds={selectedEnvironmentIds}
          initialModel={priceDialog.model}
          onOpenChange={(open) => {
            if (open) return;
            setPriceDialog(null);
            // a new price changes every period's cost
            setLoadedPeriods([]);
          }}
        />
      ) : null}
    </AppRoutePage>
  );
}

/** Nothing was recorded, unless a source says why it could not be read. */
function NoUsage({
  selectedEnvironments,
  hiddenProviders,
  isPartial,
}: {
  /** Another environment has yet to answer, which can take as long as it stays out of reach. */
  readonly isPartial: boolean;
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
}) {
  const gt = useGT();
  const m = useMessages();
  const sources = selectedEnvironments.flatMap(
    (environment) =>
      environment.summary?.sources.filter(
        (source) => !hiddenProviders.has(source.fingerprint.provider),
      ) ?? [],
  );
  const messages = usageSourceMessages(sources, m);
  const unread =
    selectedEnvironments.some(({ error }) => error !== null) ||
    sources.some(({ status }) => status === "failed" || status === "partial");
  return (
    <UsageStateMessage
      title={
        isPartial
          ? gt`No usage in this period so far`
          : unread
            ? gt`No usage could be read for this period`
            : gt`No usage in this period`
      }
    >
      {isPartial ? (
        <p>
          <T>Totals are partial while selected environments scan.</T>
        </p>
      ) : null}
      {messages.length === 0 && !unread && !isPartial ? (
        <p>
          <T>Nothing was recorded on the selected environments.</T>
        </p>
      ) : (
        <>
          {messages.map((message) => (
            <p key={message}>{message}</p>
          ))}
          <UsageCoverageNotice
            environments={selectedEnvironments}
            duplicateSources={[]}
            contractMismatches={[]}
            plain
          />
        </>
      )}
    </UsageStateMessage>
  );
}

/** What the headline cost stands for: an API-price estimate, and how much of the usage it covers. */
function EstimateNote({ merged }: { readonly merged: MergedUsage }) {
  const gt = useGT();
  const locale = useLocale();
  return (
    <p className="text-xs text-muted-foreground">
      {isUsageCostUnknown(merged)
        ? gt`No price is known for this usage, so its cost cannot be estimated.`
        : merged.unpricedRecords > 0
          ? gt`Estimated at API prices, not your actual bill. ${{ share: formatPercent(merged.costQuality.unpricedShare, undefined, locale) }} of records have no price and are left out.`
          : gt`Estimated at API prices, not your actual bill. Every record has a price.`}
    </p>
  );
}

/** How many of the selected environments the amounts include, when that is not all of them. */
function EnvironmentCoverageNote({
  environments,
  merged,
}: {
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly merged: MergedUsage;
}) {
  const gt = useGT();
  const scanning = environments.filter(
    ({ summary, error }) => summary === null && error === null,
  ).length;
  const included =
    environments.filter(({ summary }) => summary !== null).length -
    merged.contractMismatches.length;
  if (included >= environments.length) return null;
  return (
    <p
      className={cn("text-xs", scanning > 0 ? "text-muted-foreground" : "text-warning-foreground")}
    >
      {scanning > 0
        ? gt`Includes ${{ included }} of ${{ total: environments.length }} selected environments so far.`
        : gt`Includes ${{ included }} of ${{ total: environments.length }} selected environments. The others could not report.`}
    </p>
  );
}

function UsageOverview({
  merged,
  shownWindow,
  hour12,
  days,
  hours,
  showingKept,
  metric,
  selectedEnvironments,
  hiddenProviders,
  refreshingUsage,
  showChatGptSharing,
  onSelectModel,
}: {
  readonly merged: MergedUsage;
  readonly shownWindow: UsageSummaryInput;
  readonly hour12: boolean;
  readonly days: readonly string[];
  readonly hours: readonly string[];
  readonly showingKept: boolean;
  readonly metric: "tokens" | "cost";
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly refreshingUsage: boolean;
  readonly showChatGptSharing: boolean;
  readonly onSelectModel: (key: string) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const costLabel = useCostLabel();
  const [breakdown, setBreakdown] = useState<"model" | "time">("model");
  const [pickedModelSort, setPickedModelSort] = useState<ModelSort | null>(null);
  const shownHourly = shownWindow.resolution === "hour";
  const loading = usageLoading(showingKept, selectedEnvironments, refreshingUsage, hiddenProviders);
  // Copy the primitive; JSX reads of loading.partial would merge all derivations into one compiler cache
  // scope.
  const loadingPartial = loading.partial === true;
  const loadingProviders = new Set(
    PROVIDER_ORDER.filter((provider) => loading.everyProvider || loading.providers.has(provider)),
  );
  const providersWithData = new Set(providersWithUsage(merged.providers));
  // Only loading.providers excludes hidden providers without data. Filter a fresh array so the compiler can
  // cache independently.
  const activeProviders = [...PROVIDER_ORDER].filter(
    (provider) => providersWithData.has(provider) || loading.providers.has(provider),
  );
  const chartLoadingProviders = new Set(
    activeProviders.filter((provider) => loadingProviders.has(provider)),
  );
  const sourceMessages = usageSourceMessages(
    selectedEnvironments.flatMap(
      (environment) =>
        environment.summary?.sources.filter(
          (source) => !hiddenProviders.has(source.fingerprint.provider),
        ) ?? [],
    ),
    m,
  );
  const breakdownPeriods: readonly (DailyTotals | HourlyTotals)[] = (
    shownHourly ? merged.hourly : merged.daily
  ).toReversed();
  // Until a header is clicked, the table follows the headline metric.
  const modelSort = pickedModelSort ?? { column: metric, descending: true };
  const breakdownModels = sortModels(merged.models, modelSort, metric);
  const sortBy = (column: ModelSortColumn) => setPickedModelSort(nextModelSort(modelSort, column));
  const breakdownPeak = breakdownModels.reduce(
    (peak, model) =>
      Math.max(
        peak,
        metric === "tokens" ? model.totalTokens : isModelCostUnknown(model) ? 0 : model.costUsd,
      ),
    0,
  );
  const rankedProviders = rankProvidersByMetric(activeProviders, merged.providers, metric);
  const providerTotalsByKind = new Map(merged.providers.map((entry) => [entry.provider, entry]));
  const allUsageUnpriced = isUsageCostUnknown(merged);
  const cacheInput = summarizeCacheInput(merged);
  const cachedInputDisplay =
    cacheInput.cachedInputTokens === null
      ? gt`Unknown`
      : `${formatTokens(cacheInput.cachedInputTokens, locale)}${cacheInput.cachedIsLowerBound ? "+" : ""}`;
  const uncachedInputDisplay =
    cacheInput.uncachedInputTokens === null
      ? gt`Unknown`
      : formatTokens(cacheInput.uncachedInputTokens, locale);
  const coverageNote = cacheCoverageNote(merged, m, locale);

  return (
    <div aria-busy={loadingPartial} className="@container/overview flex flex-col gap-6">
      {sourceMessages.map((message) => (
        <p key={message} className="mb-4 text-sm text-muted-foreground">
          {message}
        </p>
      ))}
      <section className="grid gap-6 @2xl/overview:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <div className="flex flex-col gap-1">
            <p
              className={cn(
                "text-4xl font-semibold tabular-nums",
                allUsageUnpriced && metric === "cost" ? "text-muted-foreground" : "text-foreground",
                figureClass(loadingPartial),
              )}
            >
              {metric === "cost"
                ? allUsageUnpriced
                  ? gt`Unpriced`
                  : formatUsd(merged.costUsd, locale)
                : formatTokens(merged.totalTokens, locale)}
            </p>
            <p className={cn("text-xs text-muted-foreground", figureClass(loadingPartial))}>
              {gt`${plural(
                { count: merged.sessions },
                {
                  one: part`${{ formatted: formatCount(merged.sessions, locale) }} session`,
                  other: part`${{ formatted: formatCount(merged.sessions, locale) }} sessions`,
                },
              )}`}
            </p>
            {metric === "cost" ? <EstimateNote merged={merged} /> : null}
            {showingKept ? null : (
              <EnvironmentCoverageNote environments={selectedEnvironments} merged={merged} />
            )}
          </div>

          {showChatGptSharing ? (
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                <T>ChatGPT shared usage</T>
              </span>
              <ChatGptUsageButton size="xs" />
            </div>
          ) : null}

          {rankedProviders.map((provider) => {
            const totals = providerTotalsByKind.get(provider);
            const providerCostUnknown = totals !== undefined && isProviderCostUnknown(totals);
            const share = metric === "cost" ? (totals?.costShare ?? 0) : (totals?.tokenShare ?? 0);
            const providerSessions = totals?.sessions ?? 0;
            const formatted = formatCount(providerSessions, locale);
            const sessionLabel = gt`${plural(
              { count: providerSessions },
              { one: part`${{ formatted }} session`, other: part`${{ formatted }} sessions` },
            )}`;
            const providerLoading = loadingProviders.has(provider);
            const awaitingData = providerLoading && !providersWithData.has(provider);
            const unpricedPart =
              metric === "cost" && !providerCostUnknown && totals && totals.unpricedRecords > 0
                ? ` · ${gt`${{ share: formatPercent(totals.unpricedRecords / totals.records, undefined, locale) }} unpriced`}`
                : "";
            return (
              <div key={provider} className="flex flex-col gap-1">
                <dl className="flex items-baseline justify-between gap-4">
                  <dt className="flex min-w-0 items-center gap-2 text-sm text-foreground">
                    <span
                      aria-hidden
                      className="size-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor: PROVIDER_PRESENTATION[provider].color,
                      }}
                    />
                    <ProviderMark provider={provider} className="size-4" />
                    <span className="flex min-w-0 items-baseline gap-1.5">
                      <span className="truncate">{PROVIDER_PRESENTATION[provider].label}</span>
                      <span
                        className={cn(
                          "shrink-0 whitespace-nowrap text-2xs text-muted-foreground tabular-nums",
                          figureClass(providerLoading),
                          awaitingData && "invisible",
                        )}
                      >
                        {sessionLabel}
                      </span>
                    </span>
                  </dt>
                  <dd
                    className={cn(
                      "shrink-0 text-sm font-medium text-foreground tabular-nums",
                      providerCostUnknown && metric === "cost" && "text-muted-foreground",
                      figureClass(providerLoading),
                    )}
                  >
                    {awaitingData
                      ? "-"
                      : metric === "cost"
                        ? providerCostUnknown
                          ? gt`Unpriced`
                          : formatUsd(totals?.costUsd ?? 0, locale)
                        : formatTokens(totals?.totalTokens ?? 0, locale)}
                  </dd>
                </dl>
                <p
                  className={cn(
                    "text-xs text-muted-foreground",
                    figureClass(providerLoading),
                    awaitingData && "invisible",
                  )}
                >
                  {metric === "cost"
                    ? providerCostUnknown
                      ? gt`${{ tokens: formatTokens(totals?.totalTokens ?? 0, locale) }} ${plural(
                          { n: Math.round(totals?.totalTokens ?? 0) },
                          {
                            one: "token",
                            other: "tokens",
                          },
                        )}`
                      : gt`${{ share: formatPercent(share, undefined, locale) }} of cost · ${{ tokens: formatTokens(totals?.totalTokens ?? 0, locale) }} ${plural(
                          { n: Math.round(totals?.totalTokens ?? 0) },
                          {
                            one: "token",
                            other: "tokens",
                          },
                        )}`
                    : providerCostUnknown
                      ? gt`${{ share: formatPercent(share, undefined, locale) }} of tokens · Unpriced`
                      : gt`${{ share: formatPercent(share, undefined, locale) }} of tokens · ${{ cost: totals ? costLabel(totals) : formatUsd(0, locale) }}`}
                  {unpricedPart}
                </p>
              </div>
            );
          })}
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <h2 className="text-sm font-medium text-foreground">
            {shownHourly
              ? metric === "tokens"
                ? gt`Hourly processed tokens`
                : gt`Hourly cost`
              : metric === "tokens"
                ? gt`Daily processed tokens`
                : gt`Daily cost`}
          </h2>
          <UsageProviderChart
            providers={activeProviders}
            loadingProviders={chartLoadingProviders}
            days={days}
            daily={merged.daily}
            hours={hours}
            hourly={merged.hourly}
            metric={metric}
            referenceTime={shownWindow.untilTime}
            resolution={shownHourly ? "hour" : "day"}
            timeZone={shownWindow.timeZone}
            hour12={hour12}
          />
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-foreground">
          <T>Totals</T>
        </h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 py-1 @2xl/overview:grid-cols-5">
          <Metric
            loading={loadingPartial}
            label={gt`Processed tokens`}
            value={formatTokens(merged.totalTokens, locale)}
          />
          <Metric loading={loadingPartial} label={gt`Cached input`} value={cachedInputDisplay} />
          <Metric
            loading={loadingPartial}
            label={gt`Uncached input`}
            value={uncachedInputDisplay}
          />
          <Metric
            loading={loadingPartial}
            label={gt`Output tokens`}
            value={formatTokens(merged.outputTokens, locale)}
          />
          <Metric
            loading={loadingPartial}
            label={gt`Cache savings`}
            value={
              allUsageUnpriced ? gt`Unpriced` : formatCacheSavings(merged.costQuality, m, locale)
            }
          />
        </dl>
        {coverageNote !== null ? (
          <p className="text-xs text-muted-foreground">{coverageNote}</p>
        ) : null}
      </section>

      {merged.totalTokens > 0 && (metric === "tokens" || !allUsageUnpriced) ? (
        <section
          className={cn(
            "grid gap-x-12 gap-y-8 @3xl/overview:grid-cols-2",
            figureClass(loadingPartial),
          )}
        >
          {metric === "tokens" ? (
            <UsageShareBar
              label={gt`Tokens by type`}
              segments={tokenTypeSegments(merged, merged.cacheCoverage)}
              format={(value) => formatTokens(value, locale)}
            />
          ) : (
            <>
              <UsageShareBar
                label={gt`Cost by type`}
                segments={costTypeSegments(merged.categoryCost)}
                format={(value: number) => formatUsd(value, locale)}
              />
              {merged.speedCost.fast + merged.speedCost.ultrafast > 0 ? (
                <UsageShareBar
                  label={gt`Cost by speed`}
                  segments={speedCostSegments(merged.speedCost)}
                  format={(value: number) => formatUsd(value, locale)}
                  aside={<SpeedPremium premiumUsd={merged.speedCost.premium} />}
                />
              ) : null}
            </>
          )}
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-foreground">
            <T>Breakdown</T>
          </h2>
          <ToggleGroup
            aria-label={gt`Usage breakdown`}
            variant="segmented"
            value={[breakdown]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "model" || value === "time") setBreakdown(value);
            }}
          >
            {(
              [
                { value: "model", label: gt`Model` },
                { value: "time", label: shownHourly ? gt`Hour` : gt`Day` },
              ] as const
            ).map((option) => (
              <Toggle key={option.value} value={option.value}>
                {option.label}
              </Toggle>
            ))}
          </ToggleGroup>
        </div>

        {breakdown === "model" ? (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-right text-xs text-muted-foreground">
                <th className="py-2 pr-3 pl-2 text-left font-normal">#</th>
                <SortableHeader
                  column="model"
                  sort={modelSort}
                  onSort={sortBy}
                  className="w-full py-2 text-left"
                >
                  <T>Model</T>
                </SortableHeader>
                <SortableHeader
                  column="cost"
                  sort={modelSort}
                  onSort={sortBy}
                  className="py-2 pl-6"
                >
                  <T>Cost</T>
                </SortableHeader>
                <SortableHeader
                  column="share"
                  sort={modelSort}
                  onSort={sortBy}
                  className="hidden py-2 pl-6 @xl/overview:table-cell"
                >
                  <T context="column heading, percentage share">Share</T>
                </SortableHeader>
                <SortableHeader
                  column="tokens"
                  sort={modelSort}
                  onSort={sortBy}
                  className="py-2 pr-2 pl-6"
                >
                  <T>Tokens</T>
                </SortableHeader>
              </tr>
            </thead>
            <tbody>
              {breakdownModels.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-muted-foreground">
                    <T>No activity in this window.</T>
                  </td>
                </tr>
              ) : (
                breakdownModels.map((model, index) => {
                  const key = `${model.provider}:${model.model}`;
                  const value =
                    metric === "tokens"
                      ? model.totalTokens
                      : isModelCostUnknown(model)
                        ? 0
                        : model.costUsd;
                  const hasBar = value > 0 && breakdownPeak > 0;
                  const share = modelShare(model, metric === "tokens" ? "tokens" : "cost");
                  const rowFigures = figureClass(loadingProviders.has(model.provider));
                  return (
                    <tr
                      key={key}
                      className="relative border-b border-border/50 text-right whitespace-nowrap text-muted-foreground tabular-nums transition-colors hover:bg-muted/50 has-focus-visible:bg-muted/50"
                    >
                      <td className="py-2.5 pr-3 pl-2 text-left text-xs">{index + 1}</td>
                      <td className="py-2.5 text-left whitespace-normal">
                        <button
                          type="button"
                          onClick={() => onSelectModel(key)}
                          className={cn(
                            "flex items-center gap-2 text-left text-foreground outline-none after:absolute after:inset-0",
                            !hasBar && "py-1",
                          )}
                        >
                          <ProviderMark provider={model.provider} className="size-3.5" />
                          {model.model}
                        </button>
                        {hasBar ? (
                          <div aria-hidden className={cn("mt-1.5 h-0.5 max-w-48", rowFigures)}>
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `max(0.5rem, ${(value / breakdownPeak) * 100}%)`,
                                backgroundColor: PROVIDER_PRESENTATION[model.provider].color,
                              }}
                            />
                          </div>
                        ) : null}
                      </td>
                      <td className={cn("py-2.5 pl-6 text-foreground", rowFigures)}>
                        {isModelCostUnknown(model) ? (
                          <span className="text-muted-foreground">
                            <T>Unpriced</T>
                          </span>
                        ) : (
                          costLabel(model)
                        )}
                      </td>
                      <td className={cn("hidden py-2.5 pl-6 @xl/overview:table-cell", rowFigures)}>
                        {share === null ? "" : formatPercent(share, undefined, locale)}
                      </td>
                      <td className={cn("py-2.5 pr-2 pl-6", rowFigures)}>
                        {formatTokens(model.totalTokens, locale)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        ) : (
          <div
            className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            role="region"
            aria-label={gt`Usage breakdown by time`}
            tabIndex={0}
          >
            <table className="w-full text-sm whitespace-nowrap">
              <colgroup>
                <col className="w-2/5" />
              </colgroup>
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="py-2 pl-2 font-normal">{shownHourly ? gt`Hour` : gt`Day`}</th>
                  {activeProviders.map((provider) => (
                    <th key={provider} className="py-2 pl-4 text-right font-normal">
                      {PROVIDER_PRESENTATION[provider].label}
                    </th>
                  ))}
                  <th className="py-2 pl-4 text-right font-normal">
                    <T>Total</T>
                  </th>
                  <th className="py-2 pr-2 pl-4 text-right font-normal">
                    {metric === "tokens" ? <T>Cost</T> : <T>Tokens</T>}
                  </th>
                </tr>
              </thead>
              <tbody>
                {breakdownPeriods.length === 0 ? (
                  <tr>
                    <td
                      colSpan={activeProviders.length + 3}
                      className="py-6 text-center text-muted-foreground"
                    >
                      <T>No activity in this window.</T>
                    </td>
                  </tr>
                ) : (
                  breakdownPeriods.map((period) => {
                    const periodCostUnknown = isPeriodCostUnknown(period);
                    const { records = 0, unpricedRecords = 0 } = period;
                    const periodCost = periodCostUnknown
                      ? gt`Unpriced`
                      : costLabel({ costUsd: period.costUsd, records, unpricedRecords });
                    return (
                      <tr
                        key={"hourStart" in period ? period.hourStart : period.day}
                        className="border-b border-border/50 transition-colors hover:bg-muted/50"
                      >
                        <td className="py-2 pl-2 text-foreground">
                          {"hourStart" in period
                            ? breakdownHourLabel(
                                period.hourStart,
                                hours,
                                shownWindow.timeZone,
                                hour12,
                                locale,
                              )
                            : formatDayShort(
                                period.day,
                                locale,
                                spansYears(days[0] ?? "", days.at(-1) ?? ""),
                              )}
                        </td>
                        {activeProviders.map((provider) => {
                          const cell = period.byProvider.get(provider);
                          return (
                            <td
                              key={provider}
                              className={cn(
                                "py-2 pl-4 text-right text-muted-foreground tabular-nums",
                                figureClass(loadingProviders.has(provider)),
                              )}
                            >
                              {metric === "tokens"
                                ? formatTokens(cell?.totalTokens ?? 0, locale)
                                : cell
                                  ? costLabel(cell)
                                  : formatUsd(0, locale)}
                            </td>
                          );
                        })}
                        <td
                          className={cn(
                            "py-2 pl-4 text-right tabular-nums",
                            metric === "cost" && periodCostUnknown
                              ? "text-muted-foreground"
                              : "text-foreground",
                            figureClass(loadingPartial),
                          )}
                        >
                          {metric === "tokens"
                            ? formatTokens(period.totalTokens, locale)
                            : periodCost}
                        </td>
                        <td
                          className={cn(
                            "py-2 pr-2 pl-4 text-right text-muted-foreground tabular-nums",
                            figureClass(loadingPartial),
                          )}
                        >
                          {metric === "tokens"
                            ? periodCost
                            : formatTokens(period.totalTokens, locale)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function SortableHeader({
  column,
  sort,
  onSort,
  className,
  children,
}: {
  readonly column: ModelSortColumn;
  readonly sort: ModelSort;
  readonly onSort: (column: ModelSortColumn) => void;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const active = sort.column === column;
  const ArrowIcon = sort.descending ? ArrowDownIcon : ArrowUpIcon;
  return (
    <th
      aria-sort={active ? (sort.descending ? "descending" : "ascending") : undefined}
      className={cn("font-normal", className)}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          "inline-flex items-center gap-1 underline-offset-4 outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline",
          active && "text-foreground",
          // numeric columns are right-aligned, so the arrow leads to keep the label anchored
          column !== "model" && "flex-row-reverse",
        )}
      >
        {children}
        {active ? <ArrowIcon aria-hidden className="size-3" /> : null}
      </button>
    </th>
  );
}

function figureClass(loading: boolean) {
  return cn("transition-opacity", loading && "opacity-40 delay-150");
}

function Metric({
  label,
  value,
  loading,
}: {
  readonly label: string;
  readonly value: string;
  readonly loading: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn("text-base font-medium text-foreground tabular-nums", figureClass(loading))}
      >
        {value}
      </dd>
    </div>
  );
}

function UsageSkeleton() {
  const gt = useGT();
  return (
    <div className="@container/overview flex flex-col gap-6">
      <section className="grid gap-6 @2xl/overview:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <Skeleton className="h-10 w-36" />
            <Skeleton className="h-4 w-32" />
          </div>
          {PROVIDER_ORDER.map((provider) => (
            <div key={provider} className="flex flex-col gap-1">
              <div className="flex min-h-5 items-center justify-between gap-4">
                <span className="flex items-center gap-2">
                  <Skeleton shape="pill" className="size-2 shrink-0" />
                  <Skeleton shape="pill" className="size-4 shrink-0" />
                  <Skeleton className="h-3.5 w-20" />
                </span>
                <Skeleton className="h-3.5 w-14" />
              </div>
              <Skeleton className="h-4 w-36" />
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-3">
          <Skeleton className="h-5 w-24" />
          <div className="flex flex-col gap-1">
            <Skeleton className="ml-16 h-56" />
            <Skeleton className="ml-16 h-4" />
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-foreground">
          <T>Totals</T>
        </h2>
        <MetricSkeletons
          labels={[
            gt`Processed tokens`,
            gt`Cached input`,
            gt`Uncached input`,
            gt`Output tokens`,
            gt`Cache savings`,
          ]}
        />
      </section>

      <section className="grid gap-x-12 gap-y-8 @3xl/overview:grid-cols-2">
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-2" />
          <Skeleton className="h-4 w-72" />
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-foreground">
            <T>Breakdown</T>
          </h2>
          <Skeleton shape="card" className="h-7 w-28" />
        </div>
        <Skeleton className="h-44" />
      </section>
    </div>
  );
}

function MetricSkeletons({ labels }: { readonly labels: readonly string[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-4 py-1 @2xl/overview:grid-cols-5">
      {labels.map((label) => (
        <div key={label} className="flex flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">{label}</span>
          <Skeleton className="h-6 w-16" />
        </div>
      ))}
    </div>
  );
}

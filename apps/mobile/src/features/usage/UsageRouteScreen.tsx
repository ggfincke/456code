import { useEnvironmentSymbol } from "../../state/environmentSymbol";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ChatGptUsageSummary } from "./ChatGptUsageSummary";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { EnvironmentId } from "@456code/contracts/baseSchemas";
import { USAGE_CONTRACT_VERSION, type UsageProviderKind } from "@456code/contracts/usage";
import { type RouteProp, useIsFocused, useNavigation, useRoute } from "@react-navigation/native";
import { toggleUsageProvider } from "@456code/client-runtime/state/usage";
import {
  updatingProvidersLabel,
  usageEnvironmentProgress,
  usageProgress,
} from "@456code/client-runtime/state/usage-progress";
import { cacheCoverageNote, sortModels, summarizeCacheInput } from "@456code/shared/usageBreakdown";
import {
  isCompatibleUsageContractVersion,
  isCostUnknown,
  isProviderCostUnknown,
  isUsageCostUnknown,
  splitOutputTokens,
  type DailyTotals,
  type MergedUsage,
} from "@456code/shared/usageMerge";
import {
  enumerateDays,
  enumerateHourStarts,
  formatCount,
  formatPercent,
  formatTokens,
  formatUsd,
  makeWindow,
  shownSinceDay,
  spansYears,
  type UsageWindowDays,
} from "@456code/shared/usageFormat";
import { formatUsageContractMismatch, usageSourceMessages } from "@456code/shared/usageFormatCopy";
import {
  msg,
  T,
  useGT,
  useLocale,
  useMessages,
  Var,
  plural,
  part,
  type Msg,
} from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { use, useRef, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useReduceMotionEnabled } from "../../lib/appState";
import { AppText as Text } from "../../components/ui/AppText";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import { cn } from "../../lib/cn";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type { MessageResolver } from "../../i18n/messages";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import {
  type EnvironmentUsageStatus,
  hasReportedUsage,
  useUsage,
  type UsageView,
} from "../../state/usage";
import { useWrappedUnopened } from "../../state/wrapped-notice";
import { SettingsSection } from "../settings/components/SettingsSection";
import { wrappedDates } from "../wrapped/wrappedDates";
import { usageAxisDayLabel, usageAxisHourLabel } from "./usageAxisLabels";
import type { UsageAccessPrompt } from "@456code/client-runtime/state/usage-access";
import { UsageAccessCard } from "./UsageAccessCard";
import { UsageDailyChart } from "./UsageDailyChart";
import { toggleUsageEnvironment } from "./usageEnvironmentSelection";
import { useRefreshLimits } from "./UsageLimitsSection";
import { UsageLimitsSection } from "./UsageLimitsPooled";
import type { UsageChartMetric } from "./usageChartData";
import { type UsageSection, usageSectionForTab } from "./usageSection";
import {
  PROVIDER_LABEL,
  PROVIDER_ORDER,
  useProviderColors,
  useUsageMixColors,
} from "./usageProviders";

const VIEW_OPTIONS = [
  { value: "limits", label: msg({ context: "usage view tab, subscription limits" })`Limits` },
  { value: "cost", label: msg({ context: "usage view tab" })`Cost` },
  { value: "tokens", label: msg({ context: "usage view tab" })`Tokens` },
] as const satisfies readonly { value: UsageSection; label: string | Msg }[];

const WINDOW_OPTIONS = [
  {
    value: 1,
    label: msg({ context: "short label for the past 24 hours" })`24h`,
    accessibilityLabel: msg("Past 24 hours"),
  },
  {
    value: 7,
    label: msg({ context: "short label for the past 7 days" })`7d`,
    accessibilityLabel: msg("Past 7 days"),
  },
  {
    value: 30,
    label: msg({ context: "short label for the past 30 days" })`30d`,
    accessibilityLabel: msg("Past 30 days"),
  },
  {
    value: 90,
    label: msg({ context: "short label for the past 90 days" })`90d`,
    accessibilityLabel: msg("Past 90 days"),
  },
  {
    value: "all",
    label: msg({ context: "short label for all time" })`All`,
    accessibilityLabel: msg("All time"),
  },
] as const;

const CHART_HEIGHT = 156;
const WIDE_CHART_HEIGHT = 260;
// Below this the page keeps the phone's single column.
const WIDE_WIDTH = 600;
const MAX_CONTENT_WIDTH = 1080;
const providerLabel = (provider: UsageProviderKind) => PROVIDER_LABEL[provider];

export function UsageRouteScreen(props: {
  readonly workspace?: boolean;
  readonly headerTrailing?: ReactNode;
}) {
  const route = useRoute<RouteProp<{ Usage: { tab?: string } | undefined }, "Usage">>();
  return (
    <UsageScreen
      workspace={props.workspace}
      headerTrailing={props.headerTrailing}
      tabParam={route.params?.tab}
    />
  );
}

function UsageScreen(props: {
  readonly workspace?: boolean;
  readonly headerTrailing?: ReactNode;
  readonly tabParam: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const viewOptions = VIEW_OPTIONS.map((option) => ({ ...option, label: m(option.label) }));
  const windowOptions = WINDOW_OPTIONS.map((option) => ({
    ...option,
    label: m(option.label),
    accessibilityLabel: m(option.accessibilityLabel),
  }));
  const insets = useSafeAreaInsets();
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const lastSection = AsyncResult.isSuccess(preferences)
    ? preferences.value.usageSection
    : undefined;
  const [selection, setSelection] = useState<{
    params: typeof props.tabParam;
    view: UsageSection;
  } | null>(null);
  if (selection && selection.params !== props.tabParam) setSelection(null);
  const view = selection?.view ?? usageSectionForTab(props.tabParam, lastSection ?? "limits");
  const setView = (view: UsageSection) => {
    setSelection({ params: props.tabParam, view });
    void savePreferences({ usageSection: view });
  };
  const [measuredWidth, setWidth] = useState(0);
  // A workspace pane knows its width in the render that resizes it; measuring lags a frame.
  const width = useWorkspaceSettledContentWidth() ?? measuredWidth;
  const wide = width >= WIDE_WIDTH;
  const [windowSelection, setWindowSelection] = useState(() => ({
    days: 30 as UsageWindowDays,
    window: makeWindow(30),
  }));
  const { days: windowDays, window } = windowSelection;
  const [selectedEnvironmentIds, setSelectedEnvironmentIds] =
    useState<ReadonlySet<EnvironmentId> | null>(null);
  const [hiddenProviders, setHiddenProviders] = useState<ReadonlySet<UsageProviderKind>>(
    () => new Set(),
  );
  const usage = useUsage(window, selectedEnvironmentIds, hiddenProviders, !headerOnly);
  const { environments, selectedEnvironments, refresh } = usage;
  const isFocused = useIsFocused();
  const limits = useRefreshLimits(
    selectedEnvironmentIds,
    isFocused && view === "limits" && !headerOnly,
  );
  const canReadDiagnostics = selectedEnvironments.some(
    (environment) => environment.canReadDiagnostics,
  );
  const accessPrompts: UsageAccessPrompt[] = selectedEnvironments.flatMap((environment) =>
    environment.accessRequests.map((request) => ({
      ...request,
      environmentId: environment.environmentId,
      environmentLabel: environment.label,
    })),
  );

  const [refreshingUsage, setRefreshingUsage] = useState(false);
  const refreshingRef = useRef(false);
  const showingLimits = view === "limits";
  const metric: UsageChartMetric = view === "tokens" ? "tokens" : "cost";
  const selectWindow = (days: UsageWindowDays) => {
    setWindowSelection({
      days,
      window: makeWindow(days, undefined, days === 1 ? "hour" : "day"),
    });
  };
  const refreshWindow = () => {
    if (refreshingRef.current) return;
    const nextWindow = makeWindow(windowDays, undefined, windowDays === 1 ? "hour" : "day");
    if (
      nextWindow.sinceDay !== window.sinceDay ||
      nextWindow.untilDay !== window.untilDay ||
      nextWindow.sinceTime !== window.sinceTime ||
      nextWindow.untilTime !== window.untilTime
    ) {
      setWindowSelection({ days: windowDays, window: nextWindow });
    }
    refreshingRef.current = true;
    setRefreshingUsage(true);
    void refresh(nextWindow).finally(() => {
      refreshingRef.current = false;
      setRefreshingUsage(false);
    });
  };

  const clearFilters = () => {
    setSelectedEnvironmentIds(null);
    setHiddenProviders(new Set());
  };
  const hidesProviders = !showingLimits && hiddenProviders.size > 0;
  const filterSummary = [
    selectedEnvironmentIds === null
      ? null
      : gt`${{ shown: selectedEnvironments.length }} of ${{ total: environments.length }} environments`,
    hidesProviders
      ? gt`${{ shown: PROVIDER_ORDER.length - hiddenProviders.size }} of ${{ total: PROVIDER_ORDER.length }} providers`
      : null,
  ]
    .filter(Boolean)
    .join(", ");

  const showEnvironmentFilter = environments.length > 0 || selectedEnvironmentIds !== null;
  const providerGroup = {
    id: "providers",
    title: gt`Providers`,
    items: [null, ...PROVIDER_ORDER].map((provider) => ({
      id: `provider:${provider ?? "all"}`,
      title: provider === null ? gt`All providers` : PROVIDER_LABEL[provider],
      selected: provider === null ? hiddenProviders.size === 0 : !hiddenProviders.has(provider),
      onPress: () => setHiddenProviders((hidden) => toggleUsageProvider(hidden, provider)),
    })),
  };
  const symbolOf = useEnvironmentSymbol();
  const filterMenu = {
    title: showingLimits ? gt`Filter usage environments` : gt`Filters`,
    icon:
      selectedEnvironmentIds === null && (showingLimits || hiddenProviders.size === 0)
        ? ("line.3.horizontal.decrease" as const)
        : ("line.3.horizontal.decrease.circle.fill" as const),
    items: [
      {
        id: "all",
        title: gt`All environments`,
        selected: selectedEnvironmentIds === null,
        onPress: () => setSelectedEnvironmentIds(null),
      },
      ...environments.map((environment) => ({
        id: `environment:${environment.environmentId}`,
        title: environment.label,
        icon: symbolOf(environment.environmentId),
        subtitle: usageEnvironmentStatus(environment, refreshingUsage, m),
        selected:
          selectedEnvironmentIds === null || selectedEnvironmentIds.has(environment.environmentId),
        onPress: () =>
          setSelectedEnvironmentIds((selected) =>
            toggleUsageEnvironment(selected, environments, environment.environmentId),
          ),
      })),
      ...(showingLimits ? [] : [providerGroup]),
    ],
  };

  return (
    <SettingsScreen
      title={gt({ context: "screen title" })`Usage`}
      menus={showEnvironmentFilter ? [filterMenu] : undefined}
      trailing={props.headerTrailing}
      workspaceRoot={props.workspace}
    >
      {headerOnly ? null : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="px-5 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          refreshControl={
            showingLimits || canReadDiagnostics ? (
              <RefreshControl
                refreshing={showingLimits ? limits.refreshing : refreshingUsage}
                onRefresh={showingLimits ? () => void limits.refresh() : refreshWindow}
              />
            ) : undefined
          }
        >
          <View className="w-full gap-4 self-center" style={{ maxWidth: MAX_CONTENT_WIDTH }}>
            {wide ? (
              <View className="flex-row items-center gap-3">
                {showingLimits ? (
                  <View className="flex-1" />
                ) : (
                  <SegmentedControl
                    options={windowOptions}
                    selected={windowDays}
                    onSelect={selectWindow}
                    size="compact"
                    className="flex-1"
                  />
                )}
                <SegmentedControl
                  options={viewOptions}
                  selected={view}
                  onSelect={setView}
                  size="compact"
                  role="tab"
                  className="flex-1"
                />
              </View>
            ) : (
              <SegmentedControl
                options={viewOptions}
                selected={view}
                onSelect={setView}
                role="tab"
              />
            )}
            {filterSummary !== "" ? (
              <View className="flex-row items-center justify-between gap-3">
                <Text className="min-w-0 shrink text-sm text-foreground-muted">
                  <T>
                    Showing <Var>{filterSummary}</Var>
                  </T>
                </Text>
                <Button size="compact" label={gt`Clear filters`} onPress={clearFilters} />
              </View>
            ) : null}
            <Animated.View
              key={showingLimits ? "limits" : "usage"}
              entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
              className="gap-4"
            >
              {accessPrompts.length > 0 ? (
                <UsageAccessCard prompts={accessPrompts} />
              ) : showingLimits ? (
                <UsageLimitsSection
                  now={limits.now}
                  failedLabels={limits.failedLabels}
                  selectedEnvironmentIds={selectedEnvironmentIds}
                  wide={wide}
                  onClearFilters={clearFilters}
                />
              ) : (
                <>
                  {wide ? null : (
                    <SegmentedControl
                      options={windowOptions}
                      selected={windowDays}
                      onSelect={selectWindow}
                      size="compact"
                    />
                  )}
                  {hiddenProviders.has("codex") ? null : (
                    <ChatGptUsageSummary selectedEnvironmentIds={selectedEnvironmentIds} />
                  )}
                  <UsageSpending
                    hiddenProviders={hiddenProviders}
                    usage={usage}
                    metric={metric}
                    refreshing={refreshingUsage}
                    period={
                      windowOptions.find(({ value }) => value === windowDays)?.accessibilityLabel
                    }
                    width={width}
                    onClearFilters={filterSummary === "" ? undefined : clearFilters}
                  />
                </>
              )}
            </Animated.View>
            <WrappedCard />
          </View>
        </ScrollView>
      )}
    </SettingsScreen>
  );
}

/** The amounts for the picked period, or why there are none. */
function UsageSpending({
  hiddenProviders,
  usage,
  metric,
  refreshing,
  period,
  width,
  onClearFilters,
}: {
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly usage: UsageView;
  readonly metric: UsageChartMetric;
  readonly refreshing: boolean;
  /** The name of the period picked last. */
  readonly period: string | undefined;
  readonly width: number;
  /** Given only while a filter is set. */
  readonly onClearFilters: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environments, selectedEnvironments, shown } = usage;
  if (selectedEnvironments.length === 0) {
    return environments.length === 0 ? (
      <EmptyState
        variant="plain"
        title={gt`No environments`}
        detail={gt`Connect an environment to see usage.`}
      />
    ) : (
      <EmptyState
        variant="plain"
        title={gt`No environment selected`}
        detail={gt`Select an environment to see usage.`}
      />
    );
  }
  if (usage.isUnavailable) {
    return (
      <EmptyState
        variant="plain"
        title={gt`Usage is unavailable`}
        detail={environmentProblems(selectedEnvironments, m).join("\n")}
      />
    );
  }
  const isEmpty = shown !== null && !shown.isKept && shown.merged.records === 0;
  const isStillReading =
    !refreshing &&
    selectedEnvironments.some((environment) => {
      const progress = usageEnvironmentProgress(environment);
      return (
        progress.phase === "partway" &&
        progress.providers.some((provider) => !hiddenProviders.has(provider))
      );
    });
  if (shown === null || (isEmpty && isStillReading)) {
    return (
      <View className="items-center gap-3 py-16">
        <AppActivityIndicator colorClassName="accent-foreground-muted" />
        <Text className="text-center text-base text-foreground-muted">
          <T>Scanning provider transcripts…</T>
        </Text>
      </View>
    );
  }
  if (isEmpty && onClearFilters && hasReportedUsage(environments)) {
    return (
      <EmptyState
        variant="plain"
        title={gt`Your filters hide all usage in this period`}
        detail={gt`There is usage outside them.`}
        action={<Button label={gt`Clear filters`} onPress={onClearFilters} />}
      />
    );
  }
  if (isEmpty) {
    return <NoUsage selectedEnvironments={selectedEnvironments} isPartial={usage.isPartial} />;
  }
  return (
    <UsageOverview
      shown={shown}
      period={period}
      selectedEnvironments={selectedEnvironments}
      metric={metric}
      progress={usageProgress(selectedEnvironments, { refreshing, providerLabel }, m)}
      width={width}
    />
  );
}

function WrappedCard() {
  const gt = useGT();
  const navigation = useNavigation();
  const isUnopened = useWrappedUnopened();
  const dates = wrappedDates(useLocale());
  const covers = gt`${{ from: dates.from }} to ${{ until: dates.until }}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Open Wrapped 2026`}
      accessibilityHint={covers}
      onPress={() => (navigation as { navigate: (name: string) => void }).navigate("Wrapped")}
      className="flex-row items-center justify-between rounded-[24px] border-continuous bg-grouped-card px-4 py-3.5 active:opacity-80"
    >
      <View className="flex-1 gap-0.5 pr-3">
        <View className="flex-row items-center gap-1.5">
          <Text className="text-xs font-t3-semibold text-primary">
            <T>Wrapped 2026</T>
          </Text>
          {isUnopened ? <View className="size-2 rounded-full bg-primary" /> : null}
        </View>
        <Text className="text-base font-t3-medium text-foreground">
          <T>See your year across connected machines</T>
        </Text>
        <Text className="text-sm text-foreground-muted">{covers}</Text>
      </View>
      <SymbolView name="chevron.right" size={13} tintColorClassName="accent-foreground-tertiary" />
    </Pressable>
  );
}

/** One line per environment whose usage is missing, left out, or only a saved copy. */
function environmentProblems(
  environments: readonly EnvironmentUsageStatus[],
  resolve: MessageResolver,
): readonly string[] {
  return environments.flatMap((environment) => {
    const mismatch = environmentMismatch(environment, resolve);
    if (mismatch !== null) return [mismatch];
    if (environment.error === null && environment.isConnected) return [];
    return [`${environment.label}: ${usageEnvironmentStatus(environment, false, resolve)}`];
  });
}

/** Nothing was recorded, unless a source says why it could not be read. */
function NoUsage({
  selectedEnvironments,
  isPartial,
}: {
  /** Another environment has yet to answer, which can take as long as it stays out of reach. */
  readonly isPartial: boolean;
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
}) {
  const gt = useGT();
  const m = useMessages();
  const sources = selectedEnvironments.flatMap(({ summary }) => summary?.sources ?? []);
  const isUnread =
    selectedEnvironments.some(({ error }) => error !== null) ||
    sources.some(({ status }) => status === "failed" || status === "partial");
  const reasons = [
    ...(isPartial ? [gt`Totals are partial while selected environments scan.`] : []),
    ...usageSourceMessages(sources, m),
    ...environmentProblems(selectedEnvironments, m),
  ];
  return (
    <EmptyState
      variant="plain"
      title={
        isPartial
          ? gt`No usage in this period so far`
          : isUnread
            ? gt`No usage could be read for this period`
            : gt`No usage in this period`
      }
      detail={
        reasons.length > 0
          ? reasons.join("\n")
          : gt`Nothing was recorded on the selected environments.`
      }
    />
  );
}

/** How many of the selected environments the amounts include, and why the others are missing. */
function CoverageNotes({
  environments,
  merged,
}: {
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly merged: MergedUsage;
}) {
  const gt = useGT();
  const m = useMessages();
  const total = environments.length;
  const included =
    environments.filter(({ summary }) => summary !== null).length -
    merged.contractMismatches.length;
  const isScanning = environments.some(({ summary, error }) => summary === null && error === null);
  const notes = [
    included >= total
      ? null
      : isScanning
        ? gt`Includes ${{ included }} of ${{ total }} selected environments so far.`
        : gt`Includes ${{ included }} of ${{ total }} selected environments.`,
    ...environmentProblems(environments, m),
    merged.duplicateSources.length > 0
      ? gt`Counted once across environments sharing a transcript directory: ${{ sources: merged.duplicateSources.join(", ") }}`
      : null,
    ...usageSourceMessages(
      environments.flatMap(({ summary }) => summary?.sources ?? []),
      m,
    ),
  ].filter((note) => note !== null);
  // two machines can share a name, and so a note
  return [...new Set(notes)].map((note) => (
    <Text key={note} className="text-sm text-foreground-muted">
      {note}
    </Text>
  ));
}

function UsageOverview({
  shown,
  period,
  selectedEnvironments,
  metric,
  progress,
  width,
}: {
  readonly shown: NonNullable<UsageView["shown"]>;
  /** The period picked last, which `shown` stands in for while it loads. */
  readonly period: string | undefined;
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly metric: UsageChartMetric;
  readonly progress: ReturnType<typeof usageProgress>;
  readonly width: number;
}) {
  const gt = useGT();
  const locale = useLocale();
  const wide = width >= WIDE_WIDTH;
  const { merged, window, isKept } = shown;
  const isPast24Hours = window.resolution === "hour";
  const sinceDay = shownSinceDay(window, merged.daily);
  const chart = {
    merged,
    days:
      isPast24Hours && window.sinceTime !== undefined && window.untilTime !== undefined
        ? enumerateHourStarts(window.sinceTime, window.untilTime)
        : enumerateDays(sinceDay, window.untilDay),
    daily: isPast24Hours
      ? merged.hourly.map((hour) => ({
          day: hour.hourStart,
          costUsd: hour.costUsd,
          totalTokens: hour.totalTokens,
          byProvider: hour.byProvider,
        }))
      : merged.daily,
    metric,
    sinceDay,
    untilDay: window.untilDay,
    isPast24Hours,
    timeZone: window.timeZone,
  };
  const withYear = spansYears(sinceDay, window.untilDay);
  const range = gt`${{ start: usageAxisDayLabel(sinceDay, locale, withYear) }} to ${{ end: usageAxisDayLabel(window.untilDay, locale, withYear) }}`;
  return (
    <>
      {isKept && period !== undefined ? (
        <Text accessibilityLiveRegion="polite" className="text-sm text-foreground-muted">
          {gt`Still showing ${{ range }}. Loading ${{ period: period }}…`}
        </Text>
      ) : (
        <CoverageNotes environments={selectedEnvironments} merged={merged} />
      )}
      <UsageUpdating dimmed={progress.dimmed || isKept} label={isKept ? null : progress.label}>
        {wide ? (
          <View className="flex-row gap-6">
            <View className="w-72 gap-4 rounded-[24px] border-continuous bg-grouped-card p-4">
              <UsageSummary merged={merged} metric={metric} />
              <UsageRows entries={rankProviders(merged.providers, metric)} metric={metric} />
            </View>
            <View className="min-w-0 flex-1">
              <ChartCard
                {...chart}
                height={WIDE_CHART_HEIGHT}
                fill
                title={
                  isPast24Hours
                    ? metric === "cost"
                      ? gt`Hourly cost`
                      : gt`Hourly processed tokens`
                    : metric === "cost"
                      ? gt`Daily cost`
                      : gt`Daily processed tokens`
                }
              />
            </View>
          </View>
        ) : (
          <ChartCard {...chart} height={CHART_HEIGHT} />
        )}
        <TotalsSection
          merged={merged}
          isPast24Hours={isPast24Hours}
          columns={width >= 900 ? 6 : wide ? 3 : 2}
        />
        <BreakdownSection merged={merged} metric={metric} wide={wide} />
        {merged.models.length > 0 ? (
          <SettingsSection title={gt`By model`}>
            <View className="p-4">
              <UsageRows
                entries={sortModels(merged.models, { column: metric, descending: true }, metric)}
                metric={metric}
                columns={wide ? 2 : 1}
              />
            </View>
          </SettingsSection>
        ) : null}
      </UsageUpdating>
    </>
  );
}

function UsageUpdating({
  dimmed,
  label,
  children,
}: {
  readonly dimmed: boolean;
  readonly label: string | null;
  readonly children: ReactNode;
}) {
  const reduceMotion = useReduceMotionEnabled();
  // The delay keeps a quick refresh from flashing the content.
  const dimStyle = {
    opacity: dimmed ? 0.5 : 1,
    transitionProperty: "opacity",
    transitionDuration: reduceMotion ? 0 : 150,
    transitionDelay: dimmed ? 150 : 0,
  } as const;

  return (
    <View>
      <Animated.View style={dimStyle} className="gap-6" accessibilityState={{ busy: dimmed }}>
        {children}
      </Animated.View>
      {label !== null ? (
        <Animated.View
          entering={FadeIn.delay(150).duration(150).reduceMotion(ReduceMotion.System)}
          accessibilityLiveRegion="polite"
          pointerEvents="none"
          className="absolute right-4 top-4 h-5 max-w-[55%] flex-row items-center gap-1.5"
        >
          <AppActivityIndicator size="small" colorClassName="accent-adaptive-sky-600-400" />
          <Text className="shrink text-sm text-adaptive-sky-600-400" numberOfLines={1}>
            {label}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

function ChartCard(props: {
  readonly merged: MergedUsage;
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly metric: UsageChartMetric;
  readonly sinceDay: string;
  readonly untilDay: string;
  readonly isPast24Hours: boolean;
  readonly timeZone: string;
  readonly height: number;
  /** Replaces the summary when it sits beside the chart. */
  readonly title?: string;
  /** Grows the chart past `height` to match a taller neighbouring column. */
  readonly fill?: boolean;
}) {
  const { merged, metric } = props;
  const locale = useLocale();
  const hasActivity = props.daily.some((period) => period.totalTokens > 0);
  const withYear = spansYears(props.sinceDay, props.untilDay);
  const [fillHeight, setFillHeight] = useState(0);
  const height = props.fill ? Math.max(fillHeight, props.height) : props.height;
  const unpriced = metric === "cost" && isUsageCostUnknown(merged);
  const chart =
    hasActivity && !unpriced ? (
      <UsageDailyChart days={props.days} daily={props.daily} metric={metric} height={height} />
    ) : (
      <View style={{ height }} className="items-center justify-center">
        <Text className="text-base text-foreground-muted">
          {hasActivity ? (
            <T>No priced usage in this window.</T>
          ) : (
            <T>No activity in this window.</T>
          )}
        </Text>
      </View>
    );

  return (
    <View
      className={`gap-4 rounded-[24px] border-continuous bg-grouped-card p-4${props.fill ? " flex-1" : ""}`}
    >
      {props.title ? (
        <Text className="text-sm font-t3-medium text-foreground">{props.title}</Text>
      ) : (
        <UsageSummary merged={merged} metric={metric} />
      )}

      {props.fill ? (
        // Absolute so the measured slot can shrink again when the neighbour gets shorter.
        <View
          className="flex-1"
          style={{ minHeight: props.height }}
          onLayout={(event) => setFillHeight(event.nativeEvent.layout.height)}
        >
          <View className="absolute inset-0">{chart}</View>
        </View>
      ) : (
        chart
      )}

      <View className="flex-row items-center justify-between">
        <Text className="text-xs text-foreground-tertiary">
          {props.isPast24Hours
            ? usageAxisHourLabel(props.days[0] ?? "", locale, props.timeZone)
            : usageAxisDayLabel(props.sinceDay, locale, withYear)}
        </Text>
        <Text className="text-xs text-foreground-tertiary">
          {props.isPast24Hours
            ? usageAxisHourLabel(props.days[props.days.length - 1] ?? "", locale, props.timeZone)
            : usageAxisDayLabel(props.untilDay, locale, withYear)}
        </Text>
      </View>
      {props.title ? null : (
        <UsageRows entries={rankProviders(merged.providers, metric)} metric={metric} />
      )}
    </View>
  );
}

function sessionLabel(count: number, locale: string, resolve: MessageResolver) {
  const formatted = formatCount(count, locale);
  return resolve(
    msg`${plural({ count }, { one: part`${{ formatted }} session`, other: part`${{ formatted }} sessions` })}`,
  );
}

function tokenLabel(count: number, tokens: string, resolve: MessageResolver) {
  return resolve(
    msg`${plural({ count }, { one: part`${{ tokens }} token`, other: part`${{ tokens }} tokens` })}`,
  );
}

function UsageSummary({
  merged,
  metric,
}: {
  readonly merged: MergedUsage;
  readonly metric: UsageChartMetric;
}) {
  const m = useMessages();
  const gt = useGT();
  const locale = useFormattingLocale();
  const sessions = sessionLabel(merged.sessions, locale, m);
  const cost = metric === "cost";
  const unpriced = isUsageCostUnknown(merged);
  return (
    <View
      accessible
      accessibilityLabel={
        metric === "tokens"
          ? `${tokenLabel(merged.totalTokens, formatCount(merged.totalTokens, locale), m)}, ${sessions}`
          : undefined
      }
      className="gap-0.5"
    >
      <Text
        className="text-4xl font-t3-bold tabular-nums text-foreground"
        adjustsFontSizeToFit
        numberOfLines={1}
      >
        {cost
          ? unpriced
            ? gt({ context: "usage with no known price" })`Unpriced`
            : formatUsd(merged.costUsd, locale)
          : formatTokens(merged.totalTokens, locale)}
      </Text>
      <Text className="text-sm text-foreground-muted">{sessions}</Text>
      {cost ? (
        <Text className="text-sm text-foreground-muted">
          {unpriced
            ? gt`No price is known for this usage, so its cost cannot be estimated.`
            : merged.unpricedRecords > 0
              ? gt`Estimated at API prices, not your actual bill. ${{ share: formatPercent(merged.costQuality.unpricedShare, undefined, locale) }} of records have no price and are left out.`
              : gt`Estimated at API prices, not your actual bill. Every record has a price.`}
        </Text>
      ) : null}
    </View>
  );
}

/** Unknown cost sorts last, as `sortModels` does for models. */
function rankProviders(
  providers: MergedUsage["providers"],
  metric: UsageChartMetric,
): MergedUsage["providers"] {
  const rank = (entry: MergedUsage["providers"][number]) =>
    metric === "tokens" ? entry.totalTokens : isProviderCostUnknown(entry) ? -1 : entry.costUsd;
  // Hermes lacks toSorted.
  return [...providers].sort((a, b) => rank(b) - rank(a) || b.totalTokens - a.totalTokens);
}

function UsageRows({
  entries,
  metric,
  columns = 1,
}: {
  readonly entries: MergedUsage["providers"] | MergedUsage["models"];
  readonly metric: UsageChartMetric;
  readonly columns?: 1 | 2;
}) {
  const colors = useProviderColors();
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  if (entries.length === 0) return null;
  const cost = metric === "cost";
  return (
    <View className="flex-row flex-wrap gap-y-4">
      {entries.map((entry, index) => {
        const { provider } = entry;
        const model = "model" in entry;
        const unpriced = isCostUnknown(entry);
        const amount = unpriced
          ? gt({ context: "usage with no known price" })`Unpriced`
          : formatUsd(entry.costUsd, locale);
        const tokens = formatTokens(entry.totalTokens, locale);
        const share =
          cost && unpriced
            ? null
            : formatPercent(cost ? entry.costShare : entry.tokenShare, undefined, locale);
        const name = model ? entry.model : PROVIDER_LABEL[provider];
        const detail = model ? PROVIDER_LABEL[provider] : sessionLabel(entry.sessions, locale, m);
        const spokenTokens = tokenLabel(
          entry.totalTokens,
          formatCount(entry.totalTokens, locale),
          m,
        );
        return (
          <View
            key={model ? `${provider}:${entry.model}` : provider}
            accessible
            accessibilityLabel={[
              name,
              detail,
              cost ? amount : spokenTokens,
              share && (cost ? gt`${{ share }} of cost` : gt`${{ share }} of tokens`),
              cost ? spokenTokens : amount,
            ]
              .filter(Boolean)
              .join(", ")}
            className={cn(
              "flex-row items-center gap-3",
              columns === 1 ? "w-full" : index % 2 === 0 ? "w-1/2 pr-4" : "w-1/2 pl-4",
            )}
          >
            <ProviderIcon provider={provider === "claude" ? "claudeAgent" : provider} size={20} />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-base font-t3-medium text-foreground" numberOfLines={2}>
                {name}
              </Text>
              <View className="flex-row items-center gap-1.5">
                {model ? null : (
                  <View
                    className="size-2 rounded-full"
                    style={{ backgroundColor: colors[provider] }}
                  />
                )}
                <Text className="shrink text-sm tabular-nums text-foreground-muted">
                  {[share, detail].filter(Boolean).join(" · ")}
                </Text>
              </View>
            </View>
            <View className="max-w-[46%] items-end gap-0.5">
              <Text className="text-base font-t3-medium tabular-nums text-foreground">
                {cost ? amount : tokens}
              </Text>
              <Text className="text-sm tabular-nums text-foreground-muted">
                {cost ? tokenLabel(entry.totalTokens, tokens, m) : amount}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

function TotalsSection(props: {
  readonly merged: MergedUsage;
  readonly isPast24Hours: boolean;
  readonly columns: number;
}) {
  const { merged } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const activePeriods = (props.isPast24Hours ? merged.hourly : merged.daily).filter(
    (period) => period.totalTokens > 0,
  ).length;
  const periodAverage = activePeriods === 0 ? 0 : merged.totalTokens / activePeriods;
  const unpriced = isUsageCostUnknown(merged);
  const cacheInput = summarizeCacheInput(merged);
  // Only turns with a complete cache split count here, so a missing split never reads as a miss.
  const observedCached = merged.cacheCoverage.completeCachedInputTokens;
  const observedInput = observedCached + (cacheInput.uncachedInputTokens ?? 0);
  const { thinking } = splitOutputTokens(merged);

  return (
    <SettingsSection title={gt`Totals`} footer={cacheCoverageNote(merged, m, locale) ?? undefined}>
      <View className="flex-row flex-wrap gap-y-5 px-2 py-4">
        <MetricCell
          columns={props.columns}
          label={gt`Processed tokens`}
          value={formatTokens(merged.totalTokens, locale)}
          detail={
            props.isPast24Hours
              ? gt`${{ tokens: formatTokens(periodAverage, locale) }} per active hour`
              : gt`${{ tokens: formatTokens(periodAverage, locale) }} per active day`
          }
        />
        <MetricCell
          columns={props.columns}
          label={gt`Cache savings`}
          value={
            unpriced
              ? gt({ context: "usage with no known price" })`Unpriced`
              : formatUsd(merged.costQuality.cacheSavingsUsd, locale)
          }
          detail={
            unpriced
              ? null
              : merged.costUsd > 0
                ? gt`${{
                    ratio: new Intl.NumberFormat(locale, {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    }).format(merged.costQuality.cacheSavingsUsd / merged.costUsd),
                  }}x the raw cost`
                : gt({
                    context:
                      "detail under the cache savings amount, compared with full input prices",
                  })`vs full input rates`
          }
        />
        <MetricCell
          columns={props.columns}
          label={gt`Cached input`}
          value={
            cacheInput.cachedInputTokens === null
              ? gt`Unknown`
              : `${formatTokens(cacheInput.cachedInputTokens, locale)}${cacheInput.cachedIsLowerBound ? "+" : ""}`
          }
          detail={
            observedInput === 0
              ? null
              : gt`${{ share: formatPercent(observedCached / observedInput, undefined, locale) }} of observed input`
          }
        />
        <MetricCell
          columns={props.columns}
          label={gt`Uncached input`}
          value={
            cacheInput.uncachedInputTokens === null
              ? gt`Unknown`
              : formatTokens(cacheInput.uncachedInputTokens, locale)
          }
          detail={
            cacheInput.uncachedInputTokens === null
              ? null
              : gt`${plural(
                  { n: merged.cacheCreationTokens },
                  {
                    one: part`${{ tokens: formatTokens(merged.cacheCreationTokens, locale) }} token written to cache`,
                    other: part`${{ tokens: formatTokens(merged.cacheCreationTokens, locale) }} tokens written to cache`,
                  },
                )}`
          }
        />
        <MetricCell
          columns={props.columns}
          label={gt({ context: "output tokens" })`Output`}
          value={formatTokens(merged.outputTokens, locale)}
          detail={
            thinking > 0 ? gt`incl. ${{ tokens: formatTokens(thinking, locale) }} reasoning` : null
          }
        />
        <MetricCell
          columns={props.columns}
          label={gt({ context: "share of usage records with no known price" })`Unpriced`}
          value={formatPercent(merged.costQuality.unpricedShare, undefined, locale)}
          detail={gt({
            context: "detail under a percentage of usage records that have no known price",
          })`of records, excluded from cost`}
        />
      </View>
    </SettingsSection>
  );
}

function BreakdownSection(props: {
  readonly merged: MergedUsage;
  readonly metric: UsageChartMetric;
  readonly wide: boolean;
}) {
  const tokens = props.metric === "tokens";
  const { categoryCost, speedCost } = props.merged;
  const { thinking, otherOutput } = splitOutputTokens(props.merged);
  const cacheInput = summarizeCacheInput(props.merged);
  const colors = useUsageMixColors();
  const gt = useGT();
  const locale = useFormattingLocale();
  const byType = [
    {
      label: gt({ context: "input tokens" })`Input`,
      value: tokens ? (cacheInput.uncachedInputTokens ?? 0) : categoryCost.input,
      color: colors.input,
    },
    {
      label: gt`Input (cache unknown)`,
      value: tokens ? cacheInput.unknownInputTokens : 0,
      color: colors.unknownCacheInput,
    },
    {
      label: gt`Cache read`,
      value: tokens ? props.merged.cachedInputTokens : categoryCost.cacheRead,
      color: colors.cacheRead,
    },
    {
      label: gt`Cache write`,
      value: tokens ? props.merged.cacheCreationTokens : categoryCost.cacheWrite,
      color: colors.cacheWrite,
    },
    {
      label: gt`Thinking`,
      value: tokens ? thinking : 0,
      color: colors.other,
    },
    {
      label: tokens && thinking > 0 ? gt`Other output` : gt({ context: "output tokens" })`Output`,
      value: tokens ? otherOutput : categoryCost.output,
      color: colors.output,
    },
    // Reported cost with no rates to split it, or from older servers. Below a
    // cent it is rounding, not usage.
    {
      label: gt({ context: "cost category" })`Other`,
      value: !tokens && categoryCost.unsplit >= 0.005 ? categoryCost.unsplit : 0,
      color: colors.other,
    },
  ];
  const bySpeed = [
    {
      label: gt({ context: "model speed tier" })`Standard`,
      value: speedCost.standard,
      color: colors.standard,
    },
    {
      label: gt({ context: "model speed tier" })`Fast`,
      value: speedCost.fast,
      color: colors.fast,
    },
    {
      label: gt({ context: "model speed tier" })`Ultrafast`,
      value: speedCost.ultrafast,
      color: colors.ultrafast,
    },
  ];
  if (tokens ? props.merged.totalTokens <= 0 : props.merged.costUsd <= 0) return null;

  return (
    <SettingsSection
      title={
        tokens
          ? gt({ context: "usage view tab" })`Tokens`
          : gt({ context: "section heading" })`Cost`
      }
    >
      <View className={props.wide ? "flex-row" : undefined}>
        <View className={props.wide ? "min-w-0 flex-1" : undefined}>
          <ShareBar label={gt`By type`} segments={byType} metric={props.metric} />
        </View>
        {!tokens && speedCost.fast + speedCost.ultrafast > 0 ? (
          <View
            className={
              props.wide
                ? "min-w-0 flex-1 border-l border-border-subtle"
                : "border-t border-border-subtle"
            }
          >
            <ShareBar
              label={gt`By speed`}
              segments={bySpeed}
              metric="cost"
              aside={gt`${{ cost: formatUsd(speedCost.premium, locale) }} premium`}
            />
          </View>
        ) : null}
      </View>
    </SettingsSection>
  );
}

function ShareBar(props: {
  readonly metric: UsageChartMetric;
  readonly label: string;
  readonly segments: readonly { label: string; value: number; color: string }[];
  readonly aside?: string;
}) {
  const locale = useFormattingLocale();
  const visible = props.segments.filter((segment) => segment.value > 0);
  const total = visible.reduce((sum, segment) => sum + segment.value, 0);
  if (total <= 0) return null;

  return (
    <View className="gap-3 p-4">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="text-sm text-foreground-muted">{props.label}</Text>
        {props.aside ? (
          <Text className="text-sm tabular-nums text-foreground-muted">{props.aside}</Text>
        ) : null}
      </View>
      <View className="h-2 flex-row gap-0.5">
        {visible.map((segment) => (
          <View
            key={segment.label}
            className="h-full rounded-sm"
            // Grow by percent share: flex-grow values summing under 1 leave part of the track empty.
            style={{ flex: (segment.value / total) * 100, backgroundColor: segment.color }}
          />
        ))}
      </View>
      <View className="flex-row flex-wrap gap-x-4 gap-y-1.5">
        {visible.map((segment) => (
          <View key={segment.label} className="flex-row items-center gap-1.5">
            <View className="size-2 rounded-sm" style={{ backgroundColor: segment.color }} />
            <Text className="text-sm text-foreground-muted">{segment.label}</Text>
            <Text className="text-sm tabular-nums text-foreground">
              {props.metric === "tokens"
                ? formatTokens(segment.value, locale)
                : formatUsd(segment.value, locale)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function MetricCell(props: {
  readonly label: string;
  readonly value: string;
  readonly detail: string | null;
  readonly columns: number;
}) {
  return (
    <View accessible className="gap-0.5 px-2" style={{ width: `${100 / props.columns}%` }}>
      <Text className="text-sm text-foreground-muted">{props.label}</Text>
      <Text className="text-xl font-t3-medium tabular-nums text-foreground">{props.value}</Text>
      {props.detail ? (
        <Text className="text-xs text-foreground-tertiary">{props.detail}</Text>
      ) : null}
    </View>
  );
}

/** Why a version difference keeps this environment out of the totals, or null when it counts. */
function environmentMismatch(
  environment: EnvironmentUsageStatus,
  resolve: MessageResolver,
): string | null {
  if (
    !environment.summary ||
    isCompatibleUsageContractVersion(environment.summary.contractVersion, USAGE_CONTRACT_VERSION)
  ) {
    return null;
  }
  return formatUsageContractMismatch(
    environment.label,
    {
      direction:
        environment.summary.contractVersion < USAGE_CONTRACT_VERSION
          ? "serverBehind"
          : "clientBehind",
    },
    resolve,
  );
}

function usageEnvironmentStatus(
  environment: EnvironmentUsageStatus,
  refreshing: boolean,
  resolve: MessageResolver,
): string {
  const mismatch = environmentMismatch(environment, resolve);
  if (mismatch !== null) return mismatch;
  if (environment.error)
    return environment.summary
      ? resolve(msg`${{ error: environment.error }} Showing saved totals.`)
      : environment.error;
  if (!environment.isConnected)
    return environment.summary
      ? resolve(msg("Disconnected · showing saved usage"))
      : resolve(msg("Waiting for connection…"));
  const progress = usageEnvironmentProgress(environment, refreshing);
  if (progress.phase === "loading") return resolve(msg("Loading usage…"));
  if (progress.phase === "stale") return resolve(msg("Updating usage…"));
  if (progress.phase === "partway")
    return updatingProvidersLabel(progress.providers, providerLabel, resolve);
  return resolve(msg("Usage up to date"));
}

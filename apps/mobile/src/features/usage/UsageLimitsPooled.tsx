// apps/mobile/src/features/usage/UsageLimitsPooled.tsx
// pooled account usage and native account detail navigation
import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@456code/contracts/baseSchemas";
import { providerClients } from "@456code/client-runtime/provider-clients";
import { normalizeProviderAccentColor } from "@456code/client-runtime/state/provider-instance-display";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  limitRunsOutAt,
  paceRemainingPercent,
  poolLimitRunsOutAt,
  remainingPercent,
  usageLimitDisplayPercent,
  usageWindowSeverity,
  type LimitAccount,
  type LimitPoolWindow,
  type LimitSeverity,
} from "@456code/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
  formatDuration,
} from "@456code/shared/usageLimitsCopy";
import { msg, T, useGT, useMessages, Var, plural, part } from "gt-react-native";
import { type ReactNode, use, useId, useState } from "react";
import { Pressable, View } from "react-native";
import { useNowMinuteMs } from "../../lib/clock";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import type * as Atom from "effect/reactivity/Atom";
import { Defs, Path, Pattern, Rect, Svg } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ProviderIcon } from "../../components/ProviderIcon";
import { RowPressable } from "../../components/ui/RowPressable";
import type { MessageResolver } from "../../i18n/messages";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { environmentPresentations } from "../../state/presentation";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import {
  hasLimitsToShow,
  type LimitReading,
  poolReading,
  resetTime,
  runsOutLabel,
  sourceReading,
  windowReading,
  windowResetLabel,
} from "./usageLimitReadings";
import { refillLabel, ResetCredits, resetLabels } from "./UsageLimitsSection";
import { usageProviderKind, useLimitSeverityColor, useProviderColors } from "./usageProviders";

const PACE_LABEL = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
} as const;

function ReadingText({ reading }: { readonly reading: LimitReading }) {
  return (
    <Text
      className={
        reading.failed
          ? "text-sm tabular-nums text-warning-foreground"
          : "text-sm tabular-nums text-foreground-muted"
      }
    >
      {reading.text}
    </Text>
  );
}

function accountName(account: LimitAccount, resolve: MessageResolver) {
  if (account.displayName) return account.displayName;
  if (!account.email) return providerClients.get(account.driver)?.label ?? account.driver;
  return (
    emailInitials(account.email) || resolve(msg({ context: "fallback account name" })`Account`)
  );
}

function emailInitials(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}

function accountHue(email: string) {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

// Same hashed hue as the web account chip, so an account keeps its color across clients.
function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  return (
    <View
      className="size-5 items-center justify-center rounded-full"
      style={{ backgroundColor: `hsl(${hue}, 45%, 82%)` }}
    >
      <Text className="text-[9px] font-t3-bold" style={{ color: `hsl(${hue}, 45%, 28%)` }}>
        {emailInitials(email)}
      </Text>
    </View>
  );
}

// Same gap-and-tick as the Limits rows; labeled pooled bars use edge notches to stay off text.
function PaceGap({
  timeLeft,
  children,
  notched = false,
}: {
  readonly timeLeft: number | null;
  readonly children: ReactNode;
  readonly notched?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const tickX =
    timeLeft === null || width < 6
      ? null
      : Math.min(Math.max((width * timeLeft) / 100, 3), width - 3);
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {tickX === null || notched
        ? children
        : (
            [
              [0, tickX - 3],
              [tickX + 3, width],
            ] as const
          ).map(([start, end]) => (
            <View
              key={start}
              className="absolute top-0 bottom-0 overflow-hidden"
              style={{ left: start, width: end - start }}
            >
              <View className="absolute top-0 bottom-0" style={{ left: -start, width }}>
                {children}
              </View>
            </View>
          ))}
      {tickX !== null && notched ? (
        (["top", "bottom"] as const).map((edge) => (
          <View
            key={edge}
            className={
              edge === "top"
                ? "absolute top-0 h-1.5 w-1.5 items-center rounded-b-[2px] bg-grouped-card py-px"
                : "absolute bottom-0 h-1.5 w-1.5 items-center rounded-t-[2px] bg-grouped-card py-px"
            }
            style={{ left: tickX - 3 }}
          >
            <View className="w-0.5 flex-1 rounded-full bg-foreground" />
          </View>
        ))
      ) : tickX !== null ? (
        <View
          className="absolute top-0.5 bottom-0.5 w-0.5 rounded-full bg-foreground"
          style={{ left: tickX - 1 }}
        />
      ) : null}
    </View>
  );
}

function AccountSegment({
  remaining,
  severity,
  color,
  refillPercent,
  solid = false,
}: {
  readonly remaining: number;
  readonly severity: LimitSeverity | null;
  readonly color: string;
  readonly refillPercent: number;
  readonly solid?: boolean;
}) {
  const fillColor = useLimitSeverityColor(severity, color) ?? color;
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const patternId = useId().replace(/:/g, "");
  const [size, setSize] = useState({ width: 0, height: 0 });
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((previous) =>
          previous.width === width && previous.height === height ? previous : { width, height },
        );
      }}
    >
      {size.width > 0 && size.height > 0 ? (
        // Numeric canvas dimensions clear Android SVG geometry cached before a segment resized.
        // The shapes are numeric too: iOS resolves percentages against the canvas size it first drew.
        <Svg width={size.width} height={size.height} accessible={false}>
          <Defs>
            <Pattern id={patternId} width={6} height={6} patternUnits="userSpaceOnUse">
              <Path
                d="M-1 1L1 -1M0 6L6 0M5 7L7 5"
                stroke={fillColor}
                strokeWidth={1}
                opacity={0.22}
              />
            </Pattern>
          </Defs>
          <Rect
            width={(size.width * usageLimitDisplayPercent(remaining, showUsed)) / 100}
            height={size.height}
            fill={fillColor}
            opacity={solid ? 0.85 : 0.35}
          />
          {refillPercent > 0 ? (
            <Rect
              x={
                (size.width *
                  (showUsed
                    ? Math.max(0, 100 - remaining - refillPercent)
                    : 100 - Math.min(100 - remaining, refillPercent))) /
                100
              }
              width={(size.width * Math.min(100 - remaining, refillPercent)) / 100}
              height={size.height}
              fill={`url(#${patternId})`}
            />
          ) : null}
        </Svg>
      ) : null}
    </View>
  );
}

function PoolWindowRow({
  pool,
  color,
  now,
  environmentIds,
  label,
  heading,
  accountLabel,
  description,
  wide,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
  readonly label?: string | null;
  readonly heading?: ReactNode;
  readonly accountLabel: string;
  readonly description?: string;
  readonly wide: boolean;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const [barWidth, setBarWidth] = useState(0);
  // Each segment needs room for its account, percent and reset to label itself.
  const segmentWidth = barWidth / Math.max(pool.columns.length, 1);
  const inlineLabels = wide && segmentWidth >= 96;
  const inlineReset = wide && segmentWidth >= 150;
  const inlineName = wide && segmentWidth >= 220;
  const runsOutAt = poolLimitRunsOutAt(pool, now);
  const nextRefill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  const openAccount = (account: LimitAccount) =>
    navigation.navigate("SettingsUsageAccount", {
      accountKey: account.key,
      windowId: pool.id,
      windowKind: pool.kind,
      environmentIds,
    });
  const single = pool.columns.length === 1 ? pool.members[0] : undefined;
  const refill = nextRefill
    ? `${refillLabel(nextRefill.member.window, now, nextRefill.restoresPercent, m)} (${resetTime(nextRefill.at, now)})`
    : null;
  // accounts in a shared pool reset at different times, so only a lone account has one reset to name
  const reset = single ? windowResetLabel(single.window, now, m) : refill;
  const runsOut = runsOutLabel(runsOutAt, single?.window.resetsAt, now, m);
  const pace = pool.pace && !runsOut ? m(PACE_LABEL[pool.pace]) : null;
  const timeLeft = single ? paceRemainingPercent(single.window, now) : null;
  const quotaLabel = showUsed
    ? gt`${{ used: usageLimitDisplayPercent(pool.remainingPercent, true) }}% used`
    : gt`${{ remaining: pool.remainingPercent }}% left`;
  const summary = (
    <View className="gap-1.5">
      <View className="flex-row items-center gap-2">
        {heading ??
          (label !== null ? (
            <Text className="min-w-0 flex-1 text-base font-t3-medium text-foreground">
              {label ?? pool.label}
            </Text>
          ) : null)}
        <Text className="text-base font-t3-medium tabular-nums text-foreground">{quotaLabel}</Text>
        {single ? (
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-foreground-tertiary"
          />
        ) : null}
      </View>
      {description ? <Text className="text-sm text-foreground-muted">{description}</Text> : null}
      {single ? (
        <View className="h-2.5">
          <PaceGap
            timeLeft={timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed)}
          >
            <View className="absolute inset-0 overflow-hidden rounded-full bg-subtle">
              <AccountSegment
                remaining={pool.remainingPercent}
                severity={usageWindowSeverity(pool, now, runsOutAt)}
                color={normalizeProviderAccentColor(single.account.accentColor) ?? color}
                refillPercent={single.window.resetsAt ? single.refillPercent : 0}
                solid
              />
            </View>
          </PaceGap>
        </View>
      ) : null}
      {runsOut ? (
        <Text className="text-sm font-t3-medium tabular-nums text-warning-foreground">
          {runsOut}
        </Text>
      ) : null}
      {reset || pace ? (
        <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1">
          {reset ? (
            <Text className="text-sm tabular-nums text-foreground-muted">{reset}</Text>
          ) : null}
          {pace ? <Text className="text-sm text-foreground-muted">{pace}</Text> : null}
        </View>
      ) : null}
    </View>
  );
  if (single) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          accountLabel,
          label === null ? null : (label ?? pool.label),
          description,
          quotaLabel,
          timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`,
          runsOut,
          reset,
          pace,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={gt`Show account details`}
        onPress={() => openAccount(single.account)}
        className="min-h-[44px] justify-center active:opacity-60"
      >
        {summary}
      </Pressable>
    );
  }
  const bar = (
    <View
      className="flex-row gap-1"
      onLayout={(event) => setBarWidth(event.nativeEvent.layout.width)}
    >
      {pool.columns.map((member, index) => {
        if (!member.window)
          return (
            <View
              key={member.account.key}
              className={wide ? "h-9 min-w-0 flex-1" : "h-7 min-w-0 flex-1"}
            />
          );
        const { account, window } = member;
        const remaining = remainingPercent(window);
        const used = usageLimitDisplayPercent(remaining, true);
        const timeLeft = paceRemainingPercent(window, now);
        const credits = account.limits.resetCredits?.availableCount ?? 0;
        const resetsIn = resetLabels(window, now, m)?.compact;
        return (
          <Pressable
            key={account.key}
            accessibilityRole="button"
            accessibilityLabel={
              showUsed
                ? timeLeft === null
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used`
                  : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used, ${{ timeLeft }}% of the window left`
                : timeLeft === null
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left`
                  : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left, ${{ timeLeft }}% of the window left`
            }
            accessibilityHint={gt`Show account details`}
            onPress={() => openAccount(account)}
            className={wide ? "h-9 min-w-0 flex-1 rounded-md" : "h-7 min-w-0 flex-1 rounded-md"}
          >
            <PaceGap
              timeLeft={timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed)}
              notched
            >
              <View className="absolute inset-0 rounded-md bg-subtle" />
              <View className="absolute inset-0 overflow-hidden rounded-md">
                <AccountSegment
                  remaining={remainingPercent(window)}
                  severity={usageWindowSeverity(window, now, runsOutAt)}
                  color={normalizeProviderAccentColor(account.accentColor) ?? color}
                  refillPercent={window.resetsAt ? member.refillPercent : 0}
                />
              </View>
            </PaceGap>
            {inlineLabels ? (
              <View
                pointerEvents="none"
                className="absolute inset-0 flex-row items-center justify-between gap-2 overflow-hidden rounded-md px-2"
              >
                <View className="min-w-0 shrink flex-row items-center gap-1.5">
                  {account.email ? <AccountChip email={account.email} /> : null}
                  {account.email && !(account.displayName && inlineName) ? null : (
                    <Text
                      numberOfLines={1}
                      className="min-w-0 shrink text-xs font-t3-medium text-foreground"
                    >
                      {accountName(account, m)}
                    </Text>
                  )}
                  <Text className="text-sm font-t3-bold tabular-nums text-foreground">
                    {usageLimitDisplayPercent(remainingPercent(window), showUsed)}%
                  </Text>
                </View>
                {inlineReset && (resetsIn || credits) ? (
                  <View className="shrink-0 flex-row items-center gap-1 rounded bg-grouped-card/85 px-1.5 py-0.5">
                    {resetsIn ? (
                      <>
                        <SymbolView
                          name="arrow.clockwise"
                          size={11}
                          tintColorClassName="accent-foreground-muted"
                        />
                        <Text className="text-xs tabular-nums text-foreground-muted">
                          {resetsIn}
                        </Text>
                      </>
                    ) : null}
                    {credits ? (
                      <>
                        <SymbolView name="ticket" size={12} tintColorClassName="accent-icon" />
                        <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                          {credits}
                        </Text>
                      </>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : (
              <View
                pointerEvents="none"
                className="absolute inset-0 items-center justify-center overflow-hidden rounded-md"
              >
                <Text
                  numberOfLines={1}
                  className="max-w-full shrink text-xs font-t3-medium tabular-nums text-foreground"
                >
                  {index + 1}
                </Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
  const legend = (
    <View>
      {pool.columns.map(({ account, window }, index) => {
        if (!window) return null;
        const segmentColor = normalizeProviderAccentColor(account.accentColor) ?? color;
        const remaining = remainingPercent(window);
        const used = usageLimitDisplayPercent(remaining, true);
        const credits = account.limits.resetCredits?.availableCount ?? 0;
        const reset = resetLabels(window, now, m);
        const resetsIn = reset?.full;
        return (
          <Pressable
            key={account.key}
            accessibilityRole="button"
            accessibilityLabel={
              showUsed
                ? resetsIn && credits
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used, ${{ resetsIn }}, ${plural(
                      { credits },
                      {
                        one: part`${{ credits }} reset credit banked`,
                        other: part`${{ credits }} reset credits banked`,
                      },
                    )}`
                  : resetsIn
                    ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used, ${{ resetsIn }}`
                    : credits
                      ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used, ${plural(
                          { credits },
                          {
                            one: part`${{ credits }} reset credit banked`,
                            other: part`${{ credits }} reset credits banked`,
                          },
                        )}`
                      : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used`
                : resetsIn && credits
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left, ${{ resetsIn }}, ${plural(
                      { credits },
                      {
                        one: part`${{ credits }} reset credit banked`,
                        other: part`${{ credits }} reset credits banked`,
                      },
                    )}`
                  : resetsIn
                    ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left, ${{ resetsIn }}`
                    : credits
                      ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left, ${plural(
                          { credits },
                          {
                            one: part`${{ credits }} reset credit banked`,
                            other: part`${{ credits }} reset credits banked`,
                          },
                        )}`
                      : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left`
            }
            accessibilityHint={gt`Show account details`}
            onPress={() => openAccount(account)}
            className="min-h-[44px] flex-row items-center gap-2 active:opacity-60"
          >
            <View className="relative size-5 items-center justify-center overflow-hidden rounded-md bg-subtle-strong">
              <View
                pointerEvents="none"
                className="absolute inset-0"
                style={{ backgroundColor: segmentColor, opacity: 0.35 }}
              />
              <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                {index + 1}
              </Text>
            </View>
            <Text
              numberOfLines={1}
              className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
            >
              {accountName(account, m)}
            </Text>
            <Text className="text-sm font-t3-medium tabular-nums text-foreground">
              {usageLimitDisplayPercent(remainingPercent(window), showUsed)}%
            </Text>
            <View className="flex-row items-center gap-1">
              {resetsIn ? (
                <>
                  <SymbolView
                    name="arrow.clockwise"
                    size={12}
                    tintColorClassName="accent-foreground-muted"
                  />
                  <Text className="text-xs tabular-nums text-foreground-muted">
                    {reset?.compact}
                  </Text>
                </>
              ) : null}
              {credits ? (
                <>
                  {resetsIn ? <Text className="text-xs text-foreground-tertiary">·</Text> : null}
                  <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
                  <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                    {credits}
                  </Text>
                </>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
  if (wide) {
    return (
      <View className="flex-row items-center gap-6">
        <View className="w-44 gap-1">{summary}</View>
        <View className="min-w-0 flex-1 gap-1">
          {bar}
          {inlineLabels ? null : legend}
        </View>
      </View>
    );
  }
  return (
    <View className="gap-2">
      {summary}
      {bar}
      {legend}
    </View>
  );
}

function LimitsWarning({ messages }: { readonly messages: readonly string[] }) {
  return (
    <View
      accessible
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      className="flex-row items-start gap-2 rounded-xl border border-warning-border bg-warning px-3.5 py-3"
    >
      <SymbolView
        name="exclamationmark.triangle"
        size={16}
        tintColorClassName="accent-warning-foreground"
      />
      <View className="min-w-0 flex-1 gap-0.5">
        {messages.map((message) => (
          <Text key={message} className="text-sm font-t3-medium text-warning-foreground">
            {message}
          </Text>
        ))}
      </View>
    </View>
  );
}

type Presentations = Atom.Type<typeof environmentPresentations.presentationsWithProvidersAtom>;

const CONNECTING_PHASES: ReadonlySet<string> = new Set(["connected", "connecting", "reconnecting"]);

/** Why the limits are blank: still on their way, filtered out, out of reach, or never reported. */
function NoLimits({
  every,
  selected,
  now,
  onClearFilters,
}: {
  readonly every: Presentations;
  readonly selected: Presentations;
  readonly now: number;
  /** Given only while a filter is set. */
  readonly onClearFilters: (() => void) | undefined;
}) {
  const gt = useGT();
  const unread = [...selected.values()].filter(({ serverConfig }) => serverConfig === null);
  if (unread.some(({ connection }) => CONNECTING_PHASES.has(connection.phase))) {
    return (
      <Text className="py-12 text-center text-base text-foreground-muted">
        <T>Loading limits…</T>
      </Text>
    );
  }
  if (every.size === 0) {
    return (
      <EmptyState
        variant="plain"
        title={gt`No environments`}
        detail={gt`Connect an environment to see limits.`}
      />
    );
  }
  if (onClearFilters && hasLimitsToShow(every, now)) {
    return (
      <EmptyState
        variant="plain"
        title={gt`Your filters hide every limit`}
        detail={gt`Other environments report limits.`}
        action={<Button label={gt`Clear filters`} onPress={onClearFilters} />}
      />
    );
  }
  if (selected.size === 0) {
    return (
      <EmptyState
        variant="plain"
        title={gt`No environment selected`}
        detail={gt`Select an environment to see limits.`}
      />
    );
  }
  if (unread.length > 0 && unread.length < selected.size) {
    return (
      <EmptyState
        variant="plain"
        title={gt`No limits reported by connected environments`}
        detail={gt`Some selected environments are offline.`}
      />
    );
  }
  return unread.length === selected.size ? (
    <EmptyState
      variant="plain"
      title={gt`Limits are unavailable`}
      detail={gt`None of the selected environments is connected.`}
    />
  ) : (
    <EmptyState
      variant="plain"
      title={gt`No limits reported`}
      detail={gt`No provider on the selected environments reports subscription limits.`}
    />
  );
}

export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
  wide = false,
  onClearFilters,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly wide?: boolean;
  readonly onClearFilters: () => void;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    use(NativeWorkspaceTabActivityContext)?.active ?? true,
  );
  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const pools = collectLimitPools(collectLimitAccounts(selected), now);
  const quotaSources = collectHttpQuotaSources(selected);
  const m = useMessages();
  const notices = collectLimitNotices(selected, m);
  const externalLinks = collectExternalUsageLinks(selected, m);
  const colors = useProviderColors();
  const gt = useGT();
  const keptLabels = [...selected.values()]
    .filter(
      ({ connection, serverConfig }) =>
        serverConfig !== null && !CONNECTING_PHASES.has(connection.phase),
    )
    .map(({ entry }) => entry.target.label);
  const hasLimits = pools.length > 0 || quotaSources.length > 0;
  return (
    <View className="gap-4">
      {failedLabels.length > 0 ? (
        <LimitsWarning
          messages={[
            gt`Could not refresh limits on ${{ environments: failedLabels.join(", ") }}. Any limits shown are from the last reading.`,
          ]}
        />
      ) : null}
      {hasLimits && keptLabels.length > 0 ? (
        <Text className="text-sm text-foreground-muted">
          <T>
            Not connected: <Var>{keptLabels.join(", ")}</Var>. Showing the last limits read there.
          </T>
        </Text>
      ) : null}
      {!hasLimits && notices.length === 0 && externalLinks.length === 0 ? (
        <NoLimits
          every={presentations}
          selected={selected}
          now={now}
          onClearFilters={selectedEnvironmentIds === null ? undefined : onClearFilters}
        />
      ) : null}
      {quotaSources.map((source) => (
        <View key={source.key} className="gap-3 rounded-[24px] bg-grouped-card p-4">
          <View>
            <Text accessibilityRole="header" className="text-base font-t3-medium text-foreground">
              {source.label}
            </Text>
            <ReadingText reading={sourceReading(source, now, m)} />
          </View>
          {source.quotaAccounts?.map((account) => (
            <View key={account.id} className="gap-1">
              <Text className="text-sm font-t3-medium text-foreground">{account.label}</Text>
              {account.windows.map((window) => {
                const remaining = remainingPercent(window);
                return (
                  <View key={window.id} accessible className="gap-0.5">
                    <View className="flex-row justify-between gap-3">
                      <Text className="shrink text-sm text-foreground">{window.label}</Text>
                      <Text className="text-sm font-t3-medium tabular-nums text-foreground">
                        {showUsed
                          ? gt`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
                          : gt`${{ remaining }}% left`}
                      </Text>
                    </View>
                    <Text className="text-sm tabular-nums text-foreground-muted">
                      {windowResetLabel(window, now, m)}
                    </Text>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      ))}
      {pools.map((pool) => {
        const windows = displayLimitWindows(pool);
        const single = pool.accounts.length === 1 ? pool.accounts[0] : undefined;
        const provider = providerClients.get(pool.driver)?.label ?? pool.driver;
        const account = single && accountName(single, m);
        const count = single?.limits.resetCredits?.availableCount ?? 0;
        const credits =
          count > 0
            ? gt`${plural({ count }, { one: part`${{ count }} reset credit banked`, other: part`${{ count }} reset credits banked` })}`
            : undefined;
        const reading = poolReading(windows, now, m);
        const heading = (
          <View className="min-w-0 grow shrink flex-row items-center gap-2">
            <ProviderIcon provider={pool.driver} size={20} />
            <View className="min-w-0 flex-1">
              <Text className="text-base font-t3-medium text-foreground">{provider}</Text>
              {account && account !== provider ? (
                <Text numberOfLines={1} className="text-sm text-foreground-muted">
                  {account}
                </Text>
              ) : null}
              {reading ? <ReadingText reading={reading} /> : null}
            </View>
            {count > 0 ? (
              <View className="flex-row items-center gap-1" accessible accessibilityLabel={credits}>
                <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
                <Text className="text-sm font-t3-medium tabular-nums text-foreground">{count}</Text>
              </View>
            ) : null}
          </View>
        );
        const rows = windows.map((window) => ({
          window,
          details:
            pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined,
        }));
        const inlineHeading = rows.length === 1 && rows[0]?.details?.label === null;
        // an inline heading sits inside the row's button, so VoiceOver reads it only from this label
        const accountLabel = [
          provider,
          account === provider ? null : account,
          credits,
          inlineHeading ? reading?.text : null,
        ]
          .filter(Boolean)
          .join(", ");
        return (
          <View
            key={pool.driver}
            className="gap-4 rounded-[24px] border-continuous bg-grouped-card p-4"
          >
            {inlineHeading ? null : heading}
            {rows.map(({ window, details }) => (
              <PoolWindowRow
                key={`${window.kind}:${window.id}`}
                pool={window}
                color={colors[usageProviderKind(pool.driver) ?? "codex"]}
                now={now}
                environmentIds={
                  selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds]
                }
                heading={inlineHeading ? heading : null}
                accountLabel={accountLabel}
                label={details?.label}
                description={details?.description}
                wide={wide}
              />
            ))}
          </View>
        );
      })}
      {externalLinks.map((link) => (
        <View
          key={`${link.driver}:${link.url}`}
          className="gap-3 rounded-xl border border-border-subtle p-4"
        >
          <Text className="text-base font-t3-medium text-foreground">{link.label}</Text>
          <Text className="text-xs text-foreground-muted">{link.accounts.join(", ")}</Text>
          {link.message ? (
            <Text className="text-sm text-foreground-muted">{link.message}</Text>
          ) : null}
          <Pressable
            accessibilityRole="link"
            className="min-h-11 justify-center"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            <Text className="text-sm font-t3-medium text-primary">
              <T>Manage usage</T>
            </Text>
          </Pressable>
        </View>
      ))}
      {notices.length > 0 ? <LimitsWarning messages={notices} /> : null}
    </View>
  );
}

interface DetailsLimitReading {
  readonly label: string;
  readonly remaining: number;
  readonly severity: LimitSeverity | null;
  readonly runsOut?: string | null;
}

/** One account in Details: the limit that runs out first, w/ its other limits underneath. */
function DetailsLimitRow(props: {
  readonly driver: LimitAccount["driver"] | null;
  readonly name: string;
  readonly accentColor?: string | undefined;
  readonly readings: readonly DetailsLimitReading[];
  readonly onPress?: ((readingIndex: number) => void) | undefined;
}) {
  const gt = useGT();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const colors = useProviderColors();
  const tightest = props.readings.reduce(
    (best, reading, index) =>
      reading.remaining < (props.readings[best]?.remaining ?? 101) ? index : best,
    0,
  );
  const { label = "", remaining = 0, severity = null } = props.readings[tightest] ?? {};
  const kind = props.driver === null ? null : usageProviderKind(props.driver);
  const barColor = useLimitSeverityColor(
    severity,
    normalizeProviderAccentColor(props.accentColor) ?? colors[kind ?? "codex"],
  );
  const amount = (value: number) =>
    showUsed
      ? gt`${{ used: usageLimitDisplayPercent(value, true) }}% used`
      : gt`${{ remaining: value }}% left`;
  const others = props.readings
    .filter((_, index) => index !== tightest)
    .map((reading) => `${reading.label} ${amount(reading.remaining)}`);
  const forecasts = props.readings.flatMap((reading) =>
    reading.runsOut ? [`${reading.label}: ${reading.runsOut}`] : [],
  );
  const accessibilityLabel = [
    props.name,
    `${label} ${amount(remaining)}`,
    ...others,
    ...forecasts,
  ].join(", ");
  const content = (
    <View className="gap-1.5 px-4 py-3">
      <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
        <View className="min-w-0 shrink grow flex-row items-center gap-2">
          {props.driver === null ? null : <ProviderIcon provider={props.driver} size={18} />}
          <Text className="min-w-0 shrink text-base text-foreground">
            {props.name} <Text className="text-sm text-foreground-muted">{label}</Text>
          </Text>
        </View>
        <Text className="text-sm font-t3-medium tabular-nums text-foreground">
          {amount(remaining)}
        </Text>
      </View>
      <View className="h-1.5 overflow-hidden rounded-full bg-subtle-strong">
        <View
          className="h-full rounded-full"
          style={{
            width: `${usageLimitDisplayPercent(remaining, showUsed)}%`,
            ...(barColor === null ? {} : { backgroundColor: barColor }),
          }}
        />
      </View>
      {others.length > 0 ? (
        <Text className="text-xs tabular-nums text-foreground-muted">{others.join(" · ")}</Text>
      ) : null}
      {forecasts.map((forecast) => (
        <Text key={forecast} className="text-xs tabular-nums text-warning-foreground">
          {forecast}
        </Text>
      ))}
    </View>
  );
  const { onPress } = props;
  return onPress ? (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={gt`Show account details`}
      className="min-h-11 bg-grouped-card active:opacity-60"
      onPress={() => onPress(tightest)}
    >
      {content}
    </RowPressable>
  ) : (
    <View accessible accessibilityLabel={accessibilityLabel}>
      {content}
    </View>
  );
}

function maskEmails(label: string) {
  return label.replace(/[^\s@]+@[^\s@:,]+/gu, "•••");
}

/** Every limit the thread's environment reports, for the Details list. */
export function DetailsLimitsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly now: number;
  readonly failedLabels: readonly string[];
}) {
  const { environmentId, now } = props;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const closeInspectorSheet = use(InspectorSheetContext);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const selected = new Map([...presentations].filter(([id]) => id === environmentId));
  const accounts = collectLimitPools(collectLimitAccounts(selected), now).flatMap((pool) => {
    const windows = displayLimitWindows(pool);
    return pool.accounts.flatMap((account, index) => {
      const readings = windows.flatMap((window) => {
        const member = window.columns[index];
        if (!member?.window) return [];
        const runsOutAt = limitRunsOutAt(member.window, account.limits, now);
        return [
          {
            window,
            label: member.window.label,
            remaining: remainingPercent(member.window),
            severity: usageWindowSeverity(member.window, now, runsOutAt),
            runsOut: runsOutLabel(runsOutAt, member.window.resetsAt, now, m),
          },
        ];
      });
      return readings.length === 0 ? [] : [{ account, readings }];
    });
  });
  const quotas = collectHttpQuotaSources(selected).flatMap((source) =>
    (source.quotaAccounts ?? []).flatMap((account) =>
      account.windows.length === 0
        ? []
        : [
            {
              key: `${source.key}:${account.id}`,
              checkedAt: source.checkedAt,
              name: account.label.includes("@")
                ? source.label
                : `${source.label} · ${account.label}`,
              readings: account.windows.map((window) => ({
                label: window.label,
                remaining: remainingPercent(window),
                severity: usageWindowSeverity(window, now),
              })),
            },
          ],
    ),
  );
  const notices = [
    ...collectLimitNotices(selected, m),
    ...(props.failedLabels.length > 0
      ? [gt`Could not refresh limits. Showing the last known values.`]
      : []),
  ].map(maskEmails);
  const links = collectExternalUsageLinks(selected, m);
  const checkedAt = [
    ...accounts.map(({ account }) => Date.parse(account.limits.checkedAt)),
    ...quotas.map((quota) => Date.parse(quota.checkedAt)),
  ].filter(Number.isFinite);
  const elapsed =
    checkedAt.length === 0 ? null : now - Math.floor(Math.min(...checkedAt) / 60_000) * 60_000;
  const age = elapsed !== null && elapsed > 0 ? formatDuration(elapsed, m) : null;
  const checked =
    elapsed === null
      ? null
      : age === null
        ? gt`checked just now`
        : notices.length > 0
          ? gt`oldest reading ${{ age }} ago`
          : gt`checked ${{ age }} ago`;
  const openAccount = (account: LimitAccount, window: LimitPoolWindow) => {
    const open = () =>
      navigation.navigate("SettingsUsageAccount", {
        accountKey: account.key,
        windowId: window.id,
        windowKind: window.kind,
        environmentIds: [environmentId],
      });
    if (closeInspectorSheet) closeInspectorSheet(open);
    else open();
  };
  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2">
        <Text
          textRole="footnote"
          accessibilityRole="header"
          className="shrink font-t3-medium text-foreground-muted"
        >
          {gt({ context: "provider usage limits" })`Limits`}
        </Text>
        {checked === null ? null : (
          <Text textRole="footnote" className="shrink tabular-nums text-foreground-muted">
            {checked}
          </Text>
        )}
      </View>
      {accounts.length > 0 || quotas.length > 0 || links.length > 0 ? (
        <ListSection separated>
          {accounts.map(({ account, readings }) => {
            const provider = providerClients.get(account.driver)?.label ?? account.driver;
            const name = account.displayName?.includes("@") ? null : account.displayName;
            return (
              <DetailsLimitRow
                key={account.key}
                driver={account.driver}
                name={!name || name === provider ? provider : `${provider} · ${name}`}
                accentColor={account.accentColor}
                readings={readings}
                onPress={(index) => {
                  const reading = readings[index];
                  if (reading) openAccount(account, reading.window);
                }}
              />
            );
          })}
          {quotas.map((quota) => (
            <DetailsLimitRow
              key={quota.key}
              driver={null}
              name={quota.name}
              readings={quota.readings}
            />
          ))}
          {links.map((link) => (
            <ListRow
              key={`${link.driver}:${link.url}`}
              icon="arrow.up.right.square"
              label={link.label}
              description={link.message ?? gt`Manage usage`}
              onPress={() => void tryOpenExternalUrl(link.url)}
            />
          ))}
        </ListSection>
      ) : notices.length === 0 ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          <T>No provider here reports subscription limits.</T>
        </Text>
      ) : null}
      {notices.map((notice) => (
        <Text key={notice} textRole="footnote" className="px-2 text-foreground-muted">
          {notice}
        </Text>
      ))}
    </View>
  );
}

type AccountScreenProps = StaticScreenProps<{
  accountKey: string;
  windowId: string;
  windowKind: LimitPoolWindow["kind"];
  environmentIds: readonly string[] | null;
}>;

export function UsageLimitAccountScreen({ route }: AccountScreenProps) {
  const insets = useSafeAreaInsets();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { accountKey, windowId, windowKind, environmentIds } = route.params;
  const now = useNowMinuteMs();
  const selectedIds =
    environmentIds === null ? null : new Set(environmentIds.map((id) => EnvironmentId.make(id)));
  const selected =
    selectedIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedIds.has(id)));
  const accounts = collectLimitAccounts(selected);
  const account = accounts.find((candidate) => candidate.key === accountKey);
  const pool = collectLimitPools(accounts, now)
    .find((candidate) => candidate.driver === account?.driver)
    ?.windows.find((candidate) => candidate.id === windowId && candidate.kind === windowKind);
  const window = pool?.members.find((member) => member.account.key === accountKey)?.window;
  const evenPace = window ? paceRemainingPercent(window, now) : null;
  const reset = pool?.resets.find((candidate) => candidate.member.account.key === accountKey);
  const [revealed, setRevealed] = useState(false);
  const gt = useGT();
  const m = useMessages();
  const runsOut =
    account && window
      ? runsOutLabel(limitRunsOutAt(window, account.limits, now), window.resetsAt, now, m)
      : null;
  const reading = account && window ? windowReading(window, account.limits, now, m) : null;
  return (
    <SettingsScreen title={gt({ context: "screen title" })`Account`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!account || !window ? (
          <Text className="text-base text-foreground-muted">
            <T>This account is no longer reporting limits on the selected environments.</T>
          </Text>
        ) : (
          <>
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <ProviderIcon provider={account.driver} size={24} />
                <Text className="flex-1 text-xl font-t3-bold text-foreground">
                  {account.displayName ??
                    providerClients.get(account.driver)?.label ??
                    account.driver}
                </Text>
              </View>
              {account.email ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={revealed ? gt`Hide account email` : gt`Reveal account email`}
                  onPress={() => setRevealed((value) => !value)}
                  className="min-h-[44px] justify-center"
                >
                  <Text className="text-sm text-foreground-muted">
                    {revealed ? account.email : "••••••@••••••"}
                  </Text>
                </Pressable>
              ) : null}
              {account.plan ? (
                <Text selectable className="text-sm text-foreground-muted">
                  {account.plan}
                </Text>
              ) : null}
            </View>
            <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">{window.label}</Text>
              <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
                {showUsed ? (
                  <T>
                    <Var>{usageLimitDisplayPercent(remainingPercent(window), true)}</Var>% used
                  </T>
                ) : (
                  <T>
                    <Var>{remainingPercent(window)}</Var>% left
                  </T>
                )}
              </Text>
              {runsOut ? (
                <Text className="text-sm font-t3-medium text-warning-foreground">{runsOut}</Text>
              ) : null}
              <Text selectable className="text-sm text-foreground-muted">
                {windowResetLabel(window, now, m)}
              </Text>
              {evenPace !== null ? (
                <Text className="text-sm text-foreground-muted">
                  {showUsed ? (
                    <T>
                      Even pace: <Var>{usageLimitDisplayPercent(evenPace, true)}</Var>% used by now
                    </T>
                  ) : (
                    <T>
                      Even pace: <Var>{evenPace}</Var>% left by now
                    </T>
                  )}
                </Text>
              ) : null}
              {reset && reset.restoresPercent > 0 ? (
                <Text className="text-sm text-foreground-muted">
                  <T>
                    Restores <Var>{reset.restoresPercent}</Var>% of the pool
                  </T>
                </Text>
              ) : null}
              {reading ? <ReadingText reading={reading} /> : null}
              {reading?.failed && account.limits.failedRead?.message ? (
                <Text selectable className="text-sm text-warning-foreground">
                  {account.limits.failedRead.message}
                </Text>
              ) : null}
            </View>
            <View className="gap-2 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">
                {account.environments.length
                  ? gt({ context: "heading for environments signed in to the account" })`Signed in`
                  : gt({ context: "heading for where account limits come from" })`Source`}
              </Text>
              {account.environments.length ? (
                account.environments.map((environment) => (
                  <Text key={environment.environmentId} className="text-sm text-foreground-muted">
                    {environment.label}
                  </Text>
                ))
              ) : (
                <Text className="text-sm text-foreground-muted">{account.sourceLabel}</Text>
              )}
            </View>
            {account.redeem && account.limits.resetCredits ? (
              <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Reset credits</T>
                </Text>
                <ResetCredits
                  key={account.key}
                  environmentId={account.redeem.environmentId}
                  input={account.redeem.input}
                  credits={account.limits.resetCredits}
                  now={now}
                />
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

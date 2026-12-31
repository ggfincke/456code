// apps/mobile/src/features/threads/ThreadSettingsRows.shared.tsx
// renders shared native model and option selection rows

import {
  formatCoralWindowReading,
  provenanceLabel,
} from "@456code/client-runtime/state/coral-usage";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type { MessageResolver } from "../../i18n/messages";
import type { CoralModelDetails, ModelOption } from "../../lib/modelOptions";

export type ModelRowProps = {
  readonly option: ModelOption;
  readonly selected: boolean;
  /** Other rows can be selected at the same time. */
  readonly multiple?: boolean;
  readonly onPress: () => void;
  readonly isFavorite: boolean;
  readonly favoritesLoaded: boolean;
  readonly onToggleFavorite: () => void;
  readonly showProvider?: boolean;
};

type RowSelectionProps = {
  readonly leadingSelection?: ReactNode;
  readonly trailingSelection?: ReactNode;
  readonly minimumHeight?: number;
};

function coralRowFacts(coral: CoralModelDetails, locale: string, resolve: MessageResolver) {
  const reading = formatCoralWindowReading(coral, locale);
  const window =
    reading.tone !== "unknown"
      ? resolve(msg`${{ window: reading.text }} window`)
      : coral.provenance !== undefined
        ? provenanceLabel("unavailable", resolve)
        : null;
  const calibration =
    coral.provenance === "stale" || coral.provenance === "ignored"
      ? provenanceLabel(coral.provenance, resolve)
      : null;
  const note =
    coral.unavailableReason ??
    (coral.stale
      ? resolve(msg({ context: "cached model metadata from an earlier refresh" })`Stale`)
      : calibration);
  const facts = [
    coral.loaded ? resolve(msg({ context: "model is currently in memory" })`Loaded`) : null,
    window,
    note,
  ].filter((fact) => fact !== null);
  // screen readers skip the "~" that marks an estimate
  const estimated = reading.tone === "estimated" ? provenanceLabel("estimated", resolve) : null;
  return { facts, spoken: estimated === null ? facts : [...facts, estimated] };
}

export function ModelRowContent(
  props: ModelRowProps &
    RowSelectionProps & {
      readonly subtitleNumberOfLines: number;
    },
) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const badge = props.option.providerBadge;
  const disabled =
    props.option.isUnavailable === true || (props.option.isHidden === true && !props.selected);
  const providerNameLabel = props.showProvider && badge?.showBadge ? badge.displayName : null;
  const coral = props.option.coral ? coralRowFacts(props.option.coral, locale, m) : null;
  const loaded = props.option.coral?.loaded === true;
  const subtitle = [providerNameLabel, props.option.subtitle, ...(coral?.facts ?? [])]
    .filter(Boolean)
    .join(" · ");
  const subtitleText = subtitle ? (
    <Text
      className={cn("text-xs text-foreground-muted", loaded && "min-w-0 shrink")}
      numberOfLines={props.subtitleNumberOfLines}
    >
      {subtitle}
    </Text>
  ) : null;
  return (
    <View
      style={props.minimumHeight === undefined ? undefined : { minHeight: props.minimumHeight }}
      className={cn(
        "mx-[8px] mb-[2px] flex-row items-center rounded-xl pl-[12px] pr-[3px]",
        props.selected && "bg-grouped-card",
      )}
    >
      <Pressable
        accessibilityLabel={[
          props.option.label,
          props.showProvider ? props.option.providerLabel : null,
          props.option.subtitle,
          ...(coral?.spoken ?? []),
          props.option.notice,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityRole={props.multiple ? "checkbox" : "radio"}
        accessibilityState={{
          checked: props.selected,
          disabled,
        }}
        className="min-h-[48px] min-w-0 flex-1 flex-row items-center gap-[8px] pr-2 active:opacity-70"
        disabled={disabled}
        onPress={props.onPress}
      >
        {props.leadingSelection}
        {props.showProvider ? (
          <View className="w-[20px] shrink-0 items-center justify-center">
            {badge?.showBadge ? (
              <ProviderInstanceIcon
                iconUrl={props.option.providerIconUrl}
                provider={props.option.providerDriver}
                displayName={badge.displayName}
                accentColor={badge.accentColor}
                badgeText={badge.initials}
                showBadge
                surfaceClassName={props.selected ? "border-grouped-card" : "border-screen"}
                size={20}
              />
            ) : (
              <ProviderIcon
                iconUrl={props.option.providerIconUrl}
                provider={props.option.providerDriver}
                size={20}
              />
            )}
          </View>
        ) : null}
        <View className="min-w-0 flex-1 py-1.5">
          <View className="flex-row items-center gap-[8px]">
            <Text
              className={cn(
                "min-w-0 shrink text-base text-foreground",
                props.selected ? "font-t3-semibold" : "font-t3-medium",
              )}
              numberOfLines={2}
            >
              {props.option.label}
            </Text>
            {props.option.isDefault ? (
              <View className="rounded-md bg-foreground/[0.07] px-1.5 py-0.5">
                <Text className="text-3xs font-t3-semibold text-foreground-muted">
                  {gt({ context: "badge on the default model" })`Default`}
                </Text>
              </View>
            ) : null}
            {props.option.isLegacy ? (
              <View className="rounded-md bg-foreground/[0.05] px-1.5 py-0.5">
                <Text className="text-3xs font-t3-medium text-foreground-muted">
                  {gt({ context: "badge on an older model" })`Legacy`}
                </Text>
              </View>
            ) : null}
            {props.option.isHidden ? (
              <Text className="text-xs text-foreground-muted">
                {gt({ context: "model is hidden from the picker" })`Hidden`}
              </Text>
            ) : null}
            {props.option.isUnavailable ? (
              <Text className="text-xs text-foreground">
                {gt({ context: "model cannot be used" })`Unavailable`}
              </Text>
            ) : null}
          </View>
          {loaded ? (
            <View className="flex-row items-center gap-[5px]">
              <View className="size-1.5 shrink-0 rounded-full bg-adaptive-emerald-600-400" />
              {subtitleText}
            </View>
          ) : (
            subtitleText
          )}
          {props.option.notice ? (
            <Text className="text-xs text-foreground-muted">{props.option.notice}</Text>
          ) : null}
        </View>
        {props.trailingSelection}
      </Pressable>
      <Pressable
        accessibilityLabel={
          props.isFavorite
            ? gt`Remove from favorites: ${{ provider: props.option.providerLabel }}, ${{ model: props.option.label }}`
            : gt`Add to favorites: ${{ provider: props.option.providerLabel }}, ${{ model: props.option.label }}`
        }
        accessibilityRole="button"
        accessibilityState={{ disabled: !props.favoritesLoaded, selected: props.isFavorite }}
        className="min-h-[46px] min-w-[46px] items-center justify-center android:min-h-[48px] android:min-w-[48px]"
        disabled={!props.favoritesLoaded}
        onPress={props.onToggleFavorite}
      >
        <SymbolView
          name={props.isFavorite ? "star.fill" : "star"}
          size={18}
          tintColorClassName={props.isFavorite ? "accent-icon" : "accent-icon-subtle"}
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}

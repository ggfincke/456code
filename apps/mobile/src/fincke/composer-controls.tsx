// apps/mobile/src/fincke/composer-controls.tsx
// touch controls for the plan mode chip, reasoning, coral quick read, and low usage

import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { ProviderInteractionMode } from "@456code/contracts/providerPolicy";
import type { approximateTimeUntil } from "@456code/shared/usageLimits";
import { Pressable } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { ComposerToolbarRow, ComposerToolbarScroller } from "../components/ComposerToolbar";
import { AppText as Text } from "../components/ui/AppText";
import { SymbolView } from "../components/ui/AppSymbol";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { CoralQuickReadChip } from "../features/threads/coral/CoralQuickRead";
import { EffortBars, useEffortTint } from "./EffortBars";

function UsageRing({ remaining }: { readonly remaining: number }) {
  const { themeVariables } = useAppearancePreferences();
  const color =
    themeVariables[remaining <= 10 ? "--color-danger-foreground" : "--color-warning-foreground"];
  const length = 2 * Math.PI * 5;
  return (
    <Svg
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      width={14}
      height={14}
      viewBox="0 0 14 14"
    >
      <Circle cx={7} cy={7} r={5} fill="none" stroke={color} strokeOpacity={0.2} strokeWidth={2} />
      {remaining > 0 ? (
        <Circle
          cx={7}
          cy={7}
          r={5}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray={`${(length * remaining) / 100} ${length}`}
          rotation={-90}
          origin="7,7"
        />
      ) : null}
    </Svg>
  );
}

export function ComposerControls(props: {
  readonly mode?: {
    readonly value: ProviderInteractionMode;
    readonly disabled: boolean;
    readonly onChange: (value: ProviderInteractionMode) => void;
  };
  readonly effort?: {
    readonly label: string;
    readonly levelIds: ReadonlyArray<string>;
    readonly levelId: string | null;
    readonly disabled: boolean;
    readonly onPress: () => void;
  };
  /** Set only while a Coral model answers an existing thread. */
  readonly coralThreadRef?: ScopedThreadRef | null;
  readonly usage?: {
    readonly label: string;
    readonly remaining: number;
    /** set when the limit runs out before its reset, which can be long before it looks low */
    readonly runsOutIn?: ReturnType<typeof approximateTimeUntil> | null;
    readonly onPress: () => void;
  };
}) {
  const { themeVariables } = useAppearancePreferences();
  const effortTint = useEffortTint(props.effort?.levelId);
  // like codex, plan mode shows only while it is on; /plan turns it on & the chip turns it off
  const planMode = props.mode?.value === "plan" ? props.mode : undefined;
  if (!planMode && !props.effort && !props.coralThreadRef && !props.usage) return null;
  return (
    <ComposerToolbarRow
      paddingTop={0}
      paddingBottom={0}
      paddingHorizontal={4}
      style={{ minHeight: 44 }}
    >
      <ComposerToolbarScroller fadeSurface="sheet">
        {planMode ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Plan mode on"
            accessibilityHint="Turns plan mode off"
            accessibilityState={{ disabled: planMode.disabled }}
            disabled={planMode.disabled}
            onPress={() => planMode.onChange("default")}
            className="h-11 flex-row items-center gap-1.5 rounded-xl bg-primary/12 px-3 active:opacity-60"
            style={{ opacity: planMode.disabled ? 0.45 : 1 }}
          >
            <SymbolView
              name="list.bullet"
              size={14}
              tintColorClassName="accent-primary-text"
              type="monochrome"
            />
            <Text className="text-sm font-t3-medium text-primary-text">Plan</Text>
            <SymbolView
              name="xmark"
              size={10}
              tintColorClassName="accent-primary-text"
              type="monochrome"
            />
          </Pressable>
        ) : null}
        {props.effort ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Reasoning effort, ${props.effort.label}`}
            accessibilityHint="Opens reasoning settings"
            accessibilityState={{ disabled: props.effort.disabled }}
            disabled={props.effort.disabled}
            onPress={props.effort.onPress}
            className="h-11 max-w-[220px] flex-row items-center gap-1.5 rounded-xl px-3 active:bg-subtle"
            style={{ opacity: props.effort.disabled ? 0.45 : 1 }}
          >
            <EffortBars
              levelIds={props.effort.levelIds}
              levelId={props.effort.levelId}
              color={effortTint ?? themeVariables["--color-primary-text"]}
              height={12}
            />
            <Text
              className="shrink text-sm font-t3-medium text-foreground-secondary"
              numberOfLines={1}
              style={effortTint ? { color: effortTint } : undefined}
            >
              {props.effort.label}
            </Text>
            <SymbolView
              name="chevron.down"
              size={10}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          </Pressable>
        ) : null}
        {props.coralThreadRef ? <CoralQuickReadChip threadRef={props.coralThreadRef} /> : null}
        {props.usage ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${props.usage.label}: ${props.usage.remaining}% left${
              props.usage.runsOutIn
                ? `. Runs out in about ${props.usage.runsOutIn.count}${props.usage.runsOutIn.unit}`
                : ""
            }`}
            accessibilityHint="Opens thread settings, which lists usage limits"
            onPress={props.usage.onPress}
            className="h-11 flex-row items-center gap-1.5 rounded-xl px-3 active:bg-subtle"
          >
            <UsageRing remaining={props.usage.remaining} />
            <Text
              className={
                props.usage.remaining <= 10
                  ? "text-sm font-t3-medium tabular-nums text-danger-foreground"
                  : "text-sm font-t3-medium tabular-nums text-warning-foreground"
              }
            >
              {props.usage.remaining}%
            </Text>
          </Pressable>
        ) : null}
      </ComposerToolbarScroller>
    </ComposerToolbarRow>
  );
}

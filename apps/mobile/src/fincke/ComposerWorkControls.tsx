// apps/mobile/src/fincke/ComposerWorkControls.tsx
// the composer's Fan-out & Depth buttons, which say as much as the toolbar has room for
import { depthLabel, testingLabel, timingLabel } from "@456code/client-runtime/fan-out";
import { DEFAULT_DEPTH_POLICY } from "@456code/contracts/fanOut";
import * as Equal from "effect/Equal";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../lib/cn";
import { contextChipAccent, contextChipPresentation } from "../lib/composerChipPresentation";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import type { DraftDepth } from "./depth";

/** From the most to the least said. */
const DETAILS = ["values", "labels", "icons"] as const;
type Detail = (typeof DETAILS)[number];

interface WorkControl {
  readonly icon: AppSymbolName;
  readonly name: string;
  /** What the button says while its choice is active. */
  readonly active: string | null;
  /** Tests are still owed, or wait for a push. */
  readonly clock: boolean;
}

export function ComposerWorkControls(props: {
  readonly fanOut: {
    /** The armed lineup's aggression, or null while the draft starts no fan-out. */
    readonly level: string | null;
    readonly disabled: boolean;
    readonly onPress: () => void;
  };
  readonly depth: DraftDepth;
  readonly disabled: boolean;
  readonly onDepthPress: () => void;
  readonly size: "regular" | "large";
  /** Room both buttons have together. */
  readonly available: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const [widths, setWidths] = useState<Partial<Record<Detail, number>>>({});
  const { fanOut, size } = props;
  const { selection, job } = props.depth;
  const { policy } = selection;
  const level = depthLabel(policy.investigation, m);
  const pending =
    job != null &&
    (job.status === "requested" || job.status === "checking" || job.policy.testing !== "none");
  const timing = policy.testing === "none" ? null : timingLabel(policy.timing, m);
  const testing = gt`Testing: ${{ level: testingLabel(policy.testing, m) }}`;
  // when the tests run matters most once some are owed or the user moved them
  const depthValue =
    timing !== null && (pending || policy.timing !== DEFAULT_DEPTH_POLICY.timing)
      ? timing
      : policy.testing !== DEFAULT_DEPTH_POLICY.testing
        ? testing
        : level;
  const testStatus = (() => {
    if (!pending) return null;
    switch (job.status) {
      case "checking":
        return gt`Tests running`;
      case "requested":
        return gt`Tests requested`;
      case "failed":
        return gt`The last tests failed`;
      default:
        return gt`Tests pending across waves`;
    }
  })();
  const depthActive =
    pending || selection.outsideJob === true || !Equal.equals(policy, DEFAULT_DEPTH_POLICY);

  const fanOutControl: WorkControl = {
    icon: "fan-out",
    name: gt`Fan-out`,
    active: fanOut.level === null ? null : gt`Fan-out · ${{ level: fanOut.level }}`,
    clock: false,
  };
  const depthControl: WorkControl = {
    icon: "depth",
    name: gt({ context: "noun, how much an agent reads and tests" })`Depth`,
    active: depthActive ? gt`Depth · ${{ level: depthValue }}` : null,
    clock: pending || (timing !== null && policy.timing === "before-push"),
  };
  const detail =
    DETAILS.find((candidate) => {
      const width = widths[candidate];
      return width !== undefined && width <= props.available;
    }) ?? "icons";

  return (
    <View className="shrink-0 flex-row items-center">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          fanOut.level === null ? gt`Fan-out, off` : gt`Fan-out, on, ${{ level: fanOut.level }}`
        }
        accessibilityHint={
          fanOut.level === null ? gt`Turns Fan-out on and opens the lineup` : gt`Turns Fan-out off`
        }
        accessibilityState={{ disabled: fanOut.disabled, selected: fanOut.level !== null }}
        disabled={fanOut.disabled}
        onPress={fanOut.onPress}
        className={cn("active:opacity-60", fanOut.disabled && "opacity-45")}
      >
        <ControlFace control={fanOutControl} detail={detail} size={size} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[gt`Depth, ${{ level }}`, testing, timing, testStatus]
          .filter(Boolean)
          .join(". ")}
        accessibilityHint={gt`Opens investigation and testing choices`}
        accessibilityState={{ disabled: props.disabled, selected: depthActive }}
        disabled={props.disabled}
        onPress={props.onDepthPress}
        className={cn("active:opacity-60", props.disabled && "opacity-45")}
      >
        <ControlFace control={depthControl} detail={detail} size={size} />
      </Pressable>
      {/* unseen copies, wide enough not to shrink, tell which detail fits */}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        className="absolute left-0 top-0 h-0 w-[2000px] items-start overflow-hidden opacity-0"
      >
        {(["values", "labels"] as const).map((candidate) => (
          <View
            key={candidate}
            className="flex-row"
            onLayout={(event) => {
              const { width } = event.nativeEvent.layout;
              setWidths((current) =>
                current[candidate] === width ? current : { ...current, [candidate]: width },
              );
            }}
          >
            <ControlFace control={fanOutControl} detail={candidate} size={size} />
            <ControlFace control={depthControl} detail={candidate} size={size} />
          </View>
        ))}
      </View>
    </View>
  );
}

function ControlFace({
  control,
  detail,
  size,
}: {
  readonly control: WorkControl;
  readonly detail: Detail;
  readonly size: "regular" | "large";
}) {
  const { themeVariables } = useAppearancePreferences();
  const { icon, active, clock } = control;
  const accent =
    active === null
      ? undefined
      : contextChipAccent(
          icon === "fan-out"
            ? contextChipPresentation("fanout").accent
            : themeVariables["--color-primary-text"],
          themeVariables,
          themeVariables["--color-foreground"],
        );
  const color = accent ?? themeVariables["--color-foreground-muted"];
  const iconsOnly = detail === "icons";
  return (
    <View className={cn("h-[44px] justify-center", iconsOnly ? "w-[44px] items-center" : "px-0.5")}>
      <View
        className={cn(
          "h-8 flex-row items-center rounded-full",
          iconsOnly ? "w-8 justify-center" : "gap-1.5 px-2",
        )}
        style={accent ? { backgroundColor: themeColorWithAlpha(accent, 0.11) } : undefined}
      >
        <SymbolView name={icon} size={size === "large" ? 20 : 18} tintColor={color} />
        {iconsOnly ? null : (
          <Text
            className={cn("font-t3-medium", size === "large" ? "text-base" : "text-sm")}
            numberOfLines={1}
            style={{ color }}
          >
            {detail === "values" ? (active ?? control.name) : control.name}
          </Text>
        )}
        {clock ? (
          <View className={iconsOnly ? "absolute -right-1 -top-0.5" : undefined}>
            <SymbolView name="clock" size={12} tintColor={color} type="monochrome" />
          </View>
        ) : null}
      </View>
    </View>
  );
}

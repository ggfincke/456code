// apps/mobile/src/fincke/FanOutChip.tsx
// the lineup a `$fan-out` draft starts with, above the input; tap it to change it
import {
  fanOutAggressionLabel,
  fanOutRoleLabel,
  fanOutStageModel,
} from "@t3tools/client-runtime/fan-out";
import type { EnvironmentId, FanOutLineup, FanOutRole, ProjectId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { ProviderIcon } from "../components/ProviderIcon";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { useNowMinuteMs } from "../lib/clock";
import { cn } from "../lib/cn";
import { contextChipAccent } from "../lib/composerChipPresentation";
import { useEnvironmentServerConfig } from "../state/entities";
import { FAN_OUT_ACCENT } from "./fanOut";
import { fanOutModelView } from "./fanOutModels";

export function FanOutChip(props: {
  readonly lineup: FanOutLineup;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { themeVariables } = useAppearancePreferences();
  const config = useEnvironmentServerConfig(props.environmentId);
  const now = useNowMinuteMs();
  const { lineup } = props;
  const aggression = fanOutAggressionLabel(lineup.aggression, m);

  const stage = (role: FanOutRole) => {
    const enabled = role === "workers" || lineup[role].enabled;
    const selection = fanOutStageModel(lineup, role, {
      providers: config?.providers ?? [],
      settings: config?.settings,
      projectId: props.projectId,
      now,
    });
    const view = enabled && selection ? fanOutModelView(config, selection, props.projectId) : null;
    const effort = view?.effort?.currentLabel.toLowerCase();
    const model = !view
      ? gt`no model`
      : view.unavailable
        ? gt`${{ model: view.name }} (unavailable)`
        : effort
          ? `${view.name} ${effort}`
          : view.name;
    const text =
      role === "workers"
        ? model
        : role === "crossCheck"
          ? enabled
            ? gt`${{ model }} check`
            : gt`no check`
          : enabled
            ? gt`${{ model }} final`
            : gt`final off`;
    const spoken = enabled ? model : gt({ context: "a review step that is turned off" })`off`;
    const tone = !enabled ? "off" : view && !view.unavailable ? "on" : "missing";
    return { role, view, text, tone, spoken } as const;
  };
  const stages = [stage("workers"), stage("crossCheck"), stage("finalReview")];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        gt`Fan-out, ${{ level: aggression }}`,
        ...stages.map(({ role, spoken }) => `${fanOutRoleLabel(role, m)}: ${spoken}`),
      ].join(". ")}
      accessibilityHint={gt`Opens the fan-out lineup`}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "mb-1.5 min-h-11 max-w-full flex-row flex-wrap items-center gap-x-1.5 gap-y-1 self-start rounded-xl bg-subtle px-3 py-2 active:opacity-60",
        props.disabled && "opacity-45",
      )}
    >
      <Text
        className="text-sm font-t3-bold"
        style={{
          color: contextChipAccent(
            FAN_OUT_ACCENT,
            themeVariables,
            themeVariables["--color-foreground"],
          ),
        }}
      >
        {gt`Fan-out`}
      </Text>
      <Text className="text-sm text-foreground-muted">{aggression}</Text>
      {stages.map(({ role, view, text, tone }, index) => (
        <View key={role} className="max-w-full shrink flex-row items-center gap-1.5">
          {index > 0 ? (
            <SymbolView
              name="arrow.right"
              size={10}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          ) : null}
          {view ? <ProviderIcon provider={view.driver} iconUrl={view.iconUrl} size={14} /> : null}
          <Text
            className={cn(
              "min-w-0 shrink text-sm",
              tone === "on" && "text-foreground",
              tone === "off" && "text-foreground-muted",
              tone === "missing" && "text-warning-foreground",
            )}
            numberOfLines={1}
          >
            {text}
          </Text>
        </View>
      ))}
    </Pressable>
  );
}

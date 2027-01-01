// apps/mobile/src/fincke/FanOutChip.tsx
// the lineup a `$fan-out` draft starts with, above the input; tap it to change it
import {
  fanOutAggressionLabel,
  fanOutReviewModel,
  fanOutRoleLabel,
  fanOutWorkingNow,
} from "@456code/client-runtime/fan-out";
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import type { FanOutLineup } from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { mostlyFanOutModel, sameFanOutModel } from "@456code/shared/fanOut";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { ProviderIcon } from "../components/ProviderIcon";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../lib/cn";
import { contextChipAccent } from "../lib/composerChipPresentation";
import { useEnvironmentServerConfig } from "../state/entities";
import { FAN_OUT_ACCENT } from "./fanOut";
import { fanOutModelView, type FanOutModelView } from "./fanOutModels";
import { useFanOutReadinessSource } from "./fanOutReadiness";

/** From the most to the least said; the chip shows the first one that fits on its line. */
const DETAILS = ["efforts", "names", "icons"] as const;
type Detail = (typeof DETAILS)[number];
/** Past this many the shortest chip gives a number instead of icons. */
const MAX_ICONS = 4;

interface ChipStage {
  readonly role: "crossCheck" | "finalReview";
  readonly enabled: boolean;
  readonly view: FanOutModelView | null;
}

export function FanOutChip(props: {
  readonly lineup: FanOutLineup;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const config = useEnvironmentServerConfig(props.environmentId);
  const [available, setAvailable] = useState(0);
  const [widths, setWidths] = useState<Partial<Record<Detail, number>>>({});
  const { lineup } = props;
  const aggression = fanOutAggressionLabel(lineup.aggression, m);

  const { source } = useFanOutReadinessSource(lineup, {
    providers: config?.providers ?? [],
    settings: config?.settings,
    projectId: props.projectId,
  });
  const describe = (selection: ModelSelection | undefined) =>
    selection ? fanOutModelView(config, selection, props.projectId) : null;
  const working = fanOutWorkingNow(lineup, source);
  const workers = working.length > 0 ? working.map(describe) : [null];
  const mostly = mostlyFanOutModel(lineup);
  const leans =
    working.length > 1 &&
    mostly !== null &&
    working[0] !== undefined &&
    sameFanOutModel(working[0], mostly);
  const stages = (["crossCheck", "finalReview"] as const).map((role): ChipStage => {
    const { enabled } = lineup[role];
    return {
      role,
      enabled,
      view: enabled ? describe(fanOutReviewModel(lineup, role, source)) : null,
    };
  });

  const spoken = (view: FanOutModelView | null) => modelText(view, "efforts", gt`no model`, gt);
  const spokenWorkers = [workers.map(spoken).join(", "), lineup.sharing?.weights?.join(":")]
    .filter(Boolean)
    .join(", ");
  const fits = (candidate: Detail) => (widths[candidate] ?? 0) <= available;
  const detail = available === 0 ? "efforts" : (DETAILS.find(fits) ?? "icons");
  const line = (shown: Detail) => (
    <ChipLine
      aggression={aggression}
      workers={workers}
      leans={leans}
      ratio={lineup.sharing?.weights?.join(":")}
      stages={stages}
      detail={shown}
    />
  );

  return (
    <View
      className="mb-1.5 overflow-hidden"
      onLayout={(event) => setAvailable(event.nativeEvent.layout.width)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          gt`Fan-out, ${{ level: aggression }}`,
          `${fanOutRoleLabel("workers", m)}: ${leans ? gt`mostly ${{ models: spokenWorkers }}` : spokenWorkers}`,
          ...stages.map(
            ({ role, enabled, view }) =>
              `${fanOutRoleLabel(role, m)}: ${enabled ? spoken(view) : gt({ context: "a review step that is turned off" })`off`}`,
          ),
        ].join(". ")}
        accessibilityHint={gt`Opens the fan-out lineup`}
        accessibilityState={{ disabled: props.disabled }}
        disabled={props.disabled}
        onPress={props.onPress}
        className={cn(
          "max-w-full self-start rounded-xl bg-subtle active:opacity-60",
          props.disabled && "opacity-45",
        )}
      >
        {line(detail)}
      </Pressable>
      {/* unseen copies, wide enough not to shrink, tell which detail fits */}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        className="absolute left-0 top-0 w-[4000px] items-start opacity-0"
      >
        {(["efforts", "names"] as const).map((candidate) => (
          <View
            key={candidate}
            onLayout={(event) => {
              const { width } = event.nativeEvent.layout;
              setWidths((current) =>
                current[candidate] === width ? current : { ...current, [candidate]: width },
              );
            }}
          >
            {line(candidate)}
          </View>
        ))}
      </View>
    </View>
  );
}

function modelText(
  view: FanOutModelView | null,
  detail: Detail,
  missing: string,
  gt: ReturnType<typeof useGT>,
): string {
  if (!view) return missing;
  if (view.unavailable) return gt`${{ model: view.name }} (unavailable)`;
  const effort = view.effort?.currentLabel.toLowerCase();
  return detail === "efforts" && effort ? `${view.name} ${effort}` : view.name;
}

function ChipLine(props: {
  readonly aggression: string;
  readonly workers: ReadonlyArray<FanOutModelView | null>;
  readonly leans: boolean;
  readonly ratio: string | undefined;
  readonly stages: ReadonlyArray<ChipStage>;
  readonly detail: Detail;
}) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const { workers, detail } = props;
  const short = detail === "icons";
  const missing = gt`no model`;
  const usable = (view: FanOutModelView | null) => view !== null && !view.unavailable;
  const counted = short && workers.length > MAX_ICONS;

  const stageText = ({ role, enabled, view }: ChipStage) => {
    if (!enabled) return role === "crossCheck" ? gt`no check` : gt`final off`;
    if (short && usable(view)) {
      return role === "crossCheck"
        ? gt({ context: "noun, another model checks the work" })`check`
        : gt({ context: "noun, the last review of the work" })`final`;
    }
    const model = modelText(view, detail, missing, gt);
    return role === "crossCheck" ? gt`${{ model }} check` : gt`${{ model }} final`;
  };

  return (
    <View className="min-h-11 flex-row items-center gap-x-1.5 px-3 py-2">
      <Text
        className="shrink-0 text-sm font-t3-bold"
        numberOfLines={1}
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
      <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
        {props.aggression}
      </Text>
      {props.ratio ? (
        <Text className="shrink-0 text-sm text-foreground">{props.ratio}</Text>
      ) : props.leans && !counted ? (
        <Text className="shrink-0 text-sm text-foreground" numberOfLines={1}>
          {gt({ context: "this model gets most of the units" })`mostly`}
        </Text>
      ) : null}
      {counted ? (
        <Text className="shrink text-sm text-foreground" numberOfLines={1}>
          {gt`${plural(
            { count: workers.length },
            {
              one: part`${{ count: workers.length }} model`,
              other: part`${{ count: workers.length }} models`,
            },
          )}`}
        </Text>
      ) : (
        workers.map((view, index) => (
          <View
            key={view ? `${view.driver}:${view.option?.key ?? view.name}` : "none"}
            className={cn(
              "flex-row items-center gap-1.5",
              !(short && usable(view) && workers.length > 1) && "shrink",
            )}
          >
            {index > 0 ? <Text className="text-sm text-foreground-muted">+</Text> : null}
            {view ? <ProviderIcon provider={view.driver} iconUrl={view.iconUrl} size={14} /> : null}
            {short && usable(view) && workers.length > 1 ? null : (
              <Text
                className={cn(
                  "min-w-0 shrink text-sm",
                  usable(view) ? "text-foreground" : "text-warning-foreground",
                )}
                numberOfLines={1}
              >
                {modelText(view, detail, missing, gt)}
              </Text>
            )}
          </View>
        ))
      )}
      {props.stages
        .filter(({ enabled }) => enabled || detail === "efforts")
        .map((stage) => (
          <View key={stage.role} className="shrink flex-row items-center gap-1.5">
            <SymbolView
              name="arrow.right"
              size={10}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
            {stage.view ? (
              <ProviderIcon provider={stage.view.driver} iconUrl={stage.view.iconUrl} size={14} />
            ) : null}
            <Text
              className={cn(
                "min-w-0 shrink text-sm",
                !stage.enabled
                  ? "text-foreground-muted"
                  : usable(stage.view)
                    ? "text-foreground"
                    : "text-warning-foreground",
              )}
              numberOfLines={1}
            >
              {stageText(stage)}
            </Text>
          </View>
        ))}
    </View>
  );
}

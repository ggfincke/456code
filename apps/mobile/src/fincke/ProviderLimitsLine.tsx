// apps/mobile/src/fincke/ProviderLimitsLine.tsx
// a provider's limit windows under its thread settings header, one line or a row per pool

import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import { finckeLimitPools } from "@456code/shared/fincke-limit-pools";
import {
  approximateTimeUntil,
  instanceLimitReadings,
  type InstanceLimitReading,
  type LimitSeverity,
} from "@456code/shared/usageLimits";
import { formatDuration } from "@456code/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { environmentServerConfigsAtom } from "../state/server";

function toneColor(
  severity: LimitSeverity | null,
  ocean: boolean,
  theme: Record<string, string>,
): string {
  if (severity === "critical") return ocean ? "#f07178" : theme["--color-danger-foreground"]!;
  if (severity === "warning") return ocean ? "#ffcb6b" : theme["--color-warning-foreground"]!;
  return ocean ? "#80cbc4" : theme["--color-foreground"]!;
}

function LimitWindowText(props: {
  readonly reading: InstanceLimitReading;
  readonly name: string;
  readonly now: number;
  readonly color: string;
  readonly numberOfLines?: number;
}) {
  const { window, remaining } = props.reading;
  const gt = useGT();
  const messages = useMessages();
  const resetsAt = window.resetsAt === undefined ? Number.NaN : Date.parse(window.resetsAt);
  const reset = Number.isFinite(resetsAt) ? formatDuration(resetsAt - props.now, messages) : null;
  return (
    <Text
      className="text-xs tabular-nums text-foreground-muted"
      numberOfLines={props.numberOfLines}
      accessibilityLabel={
        reset
          ? gt`${{ name: window.label }}, ${{ remaining }}% left, resets in ${{ reset }}`
          : gt`${{ name: window.label }}, ${{ remaining }}% left`
      }
    >
      {props.name}{" "}
      <Text className="text-xs font-t3-medium" style={{ color: props.color }}>
        {remaining}%
      </Text>
      {reset ? (
        <Text className="text-xs text-foreground-tertiary">
          {" · "}
          {reset}
        </Text>
      ) : null}
    </Text>
  );
}

// what the percentages can't say: when a limit runs out, & that the numbers may be old
function LimitNotes(props: {
  readonly readings: ReadonlyArray<InstanceLimitReading>;
  readonly now: number;
  readonly warningColor: string;
}) {
  const failed = props.readings.filter((reading) => reading.failed);
  const gt = useGT();
  const messages = useMessages();
  const lastRead =
    failed.length > 0
      ? formatDuration(props.now - Math.min(...failed.map((reading) => reading.readAt)), messages)
      : null;
  return (
    <>
      {props.readings.map(({ window, runsOutAt }) => {
        if (runsOutAt === null) return null;
        const { count, unit } = approximateTimeUntil(runsOutAt, props.now);
        return (
          <Text
            key={window.id}
            className="mx-4 px-1 pb-1.5 text-xs"
            style={{ color: props.warningColor }}
          >
            {gt`${{ name: window.label }} runs out in about ${{ count }}${{ unit }}`}
          </Text>
        );
      })}
      {lastRead ? (
        <Text className="mx-4 px-1 pb-1.5 text-xs text-foreground-muted">
          {gt`Could not refresh. Last read ${{ lastRead }} ago`}
        </Text>
      ) : null}
    </>
  );
}

export function ProviderLimitsLine(props: {
  readonly environmentId: EnvironmentId | null;
  readonly instanceId: string;
  readonly model?: string | null;
}) {
  const { themeId, themeVariables } = useAppearancePreferences();
  const configs = useAtomValue(environmentServerConfigsAtom);
  // the sheet mounts on open, so reset countdowns read as of opening, like desktop's picker
  const [now] = useState(() => Date.now());
  const config = props.environmentId ? configs.get(props.environmentId) : undefined;
  if (!config) return null;
  const instanceId = props.instanceId as ProviderInstanceId;
  // reads the snapshot the server already pushes, so the sheet never polls on its own
  const readings = instanceLimitReadings({
    instanceId,
    model: props.model,
    providers: config.providers,
    sources: config.usageLimitSources ?? [],
    now,
  });
  if (readings.length === 0) return null;
  const ocean = themeId === "fincke-ocean";
  const colorFor = ({ severity }: InstanceLimitReading) =>
    toneColor(severity, ocean, themeVariables);
  const notes = (
    <LimitNotes
      readings={readings}
      now={now}
      warningColor={toneColor("warning", ocean, themeVariables)}
    />
  );
  const readingOf = new Map(readings.map((reading) => [reading.window, reading]));
  const pools = finckeLimitPools(readings.map((reading) => reading.window));
  if (pools) {
    // column-major so pool names and windows line up without measuring text; names give way first
    return (
      <>
        <View className="mx-4 flex-row gap-x-3 px-1 pb-1.5">
          <View className="min-w-0 shrink">
            {pools.map((pool) => (
              <Text
                key={pool.name}
                className="text-xs text-foreground-muted"
                numberOfLines={1}
                accessibilityElementsHidden
              >
                {pool.name}
              </Text>
            ))}
          </View>
          {pools[0]!.cells.map(({ column }, index) => (
            <View key={column}>
              {pools.map((pool) => {
                const cell = pool.cells[index]!;
                const reading = cell.window && readingOf.get(cell.window);
                return reading ? (
                  <LimitWindowText
                    key={pool.name}
                    reading={reading}
                    name={cell.shortName}
                    now={now}
                    color={colorFor(reading)}
                    numberOfLines={1}
                  />
                ) : (
                  <Text key={pool.name} className="text-xs" accessibilityElementsHidden>
                    {" "}
                  </Text>
                );
              })}
            </View>
          ))}
        </View>
        {notes}
      </>
    );
  }

  return (
    <>
      <View className="mx-4 flex-row flex-wrap items-center gap-x-2 px-1 pb-1.5">
        {readings.map((reading, index) => (
          <Fragment key={reading.window.id}>
            {index > 0 ? (
              <Text className="text-xs text-foreground-tertiary" accessibilityElementsHidden>
                |
              </Text>
            ) : null}
            <LimitWindowText
              reading={reading}
              name={reading.window.label}
              now={now}
              color={colorFor(reading)}
            />
          </Fragment>
        ))}
      </View>
      {notes}
    </>
  );
}

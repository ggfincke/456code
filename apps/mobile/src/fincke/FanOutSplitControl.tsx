// apps/mobile/src/fincke/FanOutSplitControl.tsx
// picks how the working models share the units
import { fanOutWeightRows, presetFanOutWeights } from "@456code/client-runtime/fan-out";
import { FAN_OUT_WEIGHT_LIMIT } from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { NumberField } from "../components/ui/NumberField";
import { cn } from "../lib/cn";
import { MenuButton, MenuChevron } from "./MenuButton";
import { Segments } from "./Segments";

const CUSTOM = "custom";
const EVEN = "even";
const MAX_SEGMENTS = 3;

export function FanOutSplitControl(props: {
  readonly label: string;
  /** Smaller label text, for the launch card. */
  readonly compact?: boolean;
  /** The working models. */
  readonly models: ReadonlyArray<ModelSelection>;
  readonly nameOf: (selection: ModelSelection) => string;
  /** False on older servers, or while a run has an unavailable worker. Offers Mostly instead. */
  readonly canWeight: boolean;
  readonly weights: readonly number[] | undefined;
  readonly mostly: ModelSelection | null;
  readonly disabled: boolean;
  readonly onChange: (mostly: ModelSelection | null, weights?: readonly number[]) => void;
}) {
  const gt = useGT();
  const { label, mostly, disabled, canWeight } = props;
  const shares =
    props.weights ?? (canWeight && mostly ? presetFanOutWeights(props.models, mostly) : undefined);
  const key = ({ instanceId, model }: ModelSelection) => JSON.stringify([instanceId, model]);
  // "mostly" moves a model to the front of the lineup, which must not move its choice too
  const models = (canWeight ? [] : props.models)
    .map((selection) => ({ selection, value: key(selection), name: props.nameOf(selection) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.value.localeCompare(b.value));
  const options = [
    { value: EVEN, label: gt({ context: "how models share the units" })`Even` },
    ...models.map(({ value, name }) => ({ value, label: gt`Mostly ${{ model: name }}` })),
    ...(canWeight
      ? [{ value: CUSTOM, label: gt({ context: "how models share the units" })`Custom` }]
      : []),
  ];
  const selected = shares ? CUSTOM : mostly === null ? EVEN : key(mostly);
  const current = options.find((option) => option.value === selected)?.label ?? "";
  const select = (value: string) => {
    if (value === selected) return;
    if (value === CUSTOM) {
      props.onChange(null, presetFanOutWeights(props.models, mostly));
      return;
    }
    const next = models.find((entry) => entry.value === value)?.selection ?? null;
    props.onChange(next);
  };
  return (
    <View className="min-h-14 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2">
      <Text
        textRole={props.compact ? "footnote" : "body"}
        className={cn("shrink text-foreground", disabled && "opacity-45")}
      >
        {label}
      </Text>
      {options.length > MAX_SEGMENTS ? (
        <View className="-mr-2 max-w-full">
          <MenuButton
            accessibilityLabel={gt`${{ setting: label }}, ${{ value: current }}`}
            actions={options.map((option) => ({
              id: option.value,
              title: option.label,
              state: option.value === selected ? "on" : "off",
            }))}
            disabled={disabled}
            onSelect={select}
          >
            <Text textRole="footnote" className="min-w-0 shrink font-t3-medium text-foreground">
              {current}
            </Text>
            <MenuChevron />
          </MenuButton>
        </View>
      ) : (
        <Segments
          accessibilityLabel={label}
          options={options}
          selected={selected}
          disabled={disabled}
          onSelect={select}
          className="min-w-36 max-w-full shrink"
        />
      )}
      {shares &&
        fanOutWeightRows(shares).map(({ weight, percent, decrease, increase }, index) => {
          const selection = props.models[index];
          if (!selection) return null;
          const model = props.nameOf(selection);
          return (
            <View className="w-full flex-row items-center" key={key(selection)}>
              <Text textRole="footnote" className="flex-1 text-foreground" numberOfLines={1}>
                {model}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {percent}%
              </Text>
              <Pressable
                className="size-11 items-center justify-center"
                accessibilityRole="button"
                disabled={disabled || !decrease}
                accessibilityLabel={gt`Decrease share for ${{ model }}`}
                onPress={() => decrease && props.onChange(null, decrease)}
              >
                <Text className={cn("text-foreground", (disabled || !decrease) && "opacity-45")}>
                  −
                </Text>
              </Pressable>
              <NumberField
                label={gt`Share for ${{ model }}`}
                min={1}
                max={FAN_OUT_WEIGHT_LIMIT}
                value={weight}
                disabled={disabled}
                onValueChange={(next) => props.onChange(null, shares.with(index, next))}
              />
              <Pressable
                className="size-11 items-center justify-center"
                accessibilityRole="button"
                disabled={disabled || !increase}
                accessibilityLabel={gt`Increase share for ${{ model }}`}
                onPress={() => increase && props.onChange(null, increase)}
              >
                <Text className={cn("text-foreground", (disabled || !increase) && "opacity-45")}>
                  +
                </Text>
              </Pressable>
            </View>
          );
        })}
    </View>
  );
}

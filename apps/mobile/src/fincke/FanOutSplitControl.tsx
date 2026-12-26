// apps/mobile/src/fincke/FanOutSplitControl.tsx
// picks how the working models share the units: evenly, or mostly to one of them
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { sameFanOutModel } from "@t3tools/shared/fanOut";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { cn } from "../lib/cn";
import { MenuButton, MenuChevron } from "./MenuButton";
import { Segments } from "./Segments";

const EVEN = "even";
const MAX_SEGMENTS = 3;

export function FanOutSplitControl(props: {
  readonly label: string;
  /** Smaller label text, for the launch card. */
  readonly compact?: boolean;
  /** The working models. */
  readonly models: ReadonlyArray<ModelSelection>;
  readonly nameOf: (selection: ModelSelection) => string;
  /** Null for an even split. */
  readonly mostly: ModelSelection | null;
  readonly disabled: boolean;
  readonly onChange: (mostly: ModelSelection | null) => void;
}) {
  const gt = useGT();
  const { label, mostly, disabled } = props;
  const key = ({ instanceId, model }: ModelSelection) => JSON.stringify([instanceId, model]);
  // "mostly" moves a model to the front of the lineup, which must not move its choice too
  const models = props.models
    .map((selection) => ({ selection, value: key(selection), name: props.nameOf(selection) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.value.localeCompare(b.value));
  const options = [
    { value: EVEN, label: gt({ context: "how models share the units" })`Even` },
    ...models.map(({ value, name }) => ({ value, label: gt`Mostly ${{ model: name }}` })),
  ];
  const selected = mostly === null ? EVEN : key(mostly);
  const current = options.find((option) => option.value === selected)?.label ?? "";
  const select = (value: string) => {
    const next = models.find((entry) => entry.value === value)?.selection ?? null;
    if (next === null ? mostly !== null : mostly === null || !sameFanOutModel(next, mostly)) {
      props.onChange(next);
    }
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
          className="max-w-full shrink"
        />
      )}
    </View>
  );
}

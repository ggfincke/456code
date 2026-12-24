// apps/mobile/src/fincke/Segments.tsx
// a segmented choice inside a card, w/ 44pt segments that can be disabled
import * as Haptics from "expo-haptics";
import { Pressable, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { segmentedControlColors } from "../components/ui/segmentedControlColors";
import { useControlTheme } from "../components/ui/useControlTheme";
import { cn } from "../lib/cn";

export function Segments<Value extends string>(props: {
  readonly accessibilityLabel: string;
  readonly options: ReadonlyArray<{
    readonly value: Value;
    readonly label: string;
    readonly hint?: string;
  }>;
  readonly selected: Value;
  readonly disabled: boolean;
  readonly onSelect: (value: Value) => void;
  readonly className?: string;
}) {
  const { colors, colorScheme, themeId } = useControlTheme();
  const stacked = useWindowDimensions().fontScale >= 1.5;
  const { trackColor, selectedColor, selectedTextColor, mutedColor } = segmentedControlColors(
    colors,
    colorScheme,
    "card",
    "ios",
    themeId,
  );
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={props.accessibilityLabel}
      className={cn(
        "p-[3px]",
        stacked ? "rounded-2xl" : "flex-row rounded-full",
        props.disabled && "opacity-45",
        props.className,
      )}
      style={{ backgroundColor: trackColor }}
    >
      {props.options.map(({ value, label, hint }) => {
        const selected = value === props.selected;
        return (
          <Pressable
            key={value}
            accessibilityRole="radio"
            accessibilityLabel={label}
            accessibilityHint={hint}
            accessibilityState={{ checked: selected, disabled: props.disabled }}
            disabled={props.disabled}
            onPress={() => {
              if (selected) return;
              void Haptics.selectionAsync();
              props.onSelect(value);
            }}
            className={cn(
              "min-h-11 items-center justify-center px-2 active:opacity-70",
              stacked ? "rounded-2xl py-1" : "shrink grow rounded-full",
            )}
            style={selected ? { backgroundColor: selectedColor } : undefined}
          >
            <Text
              textRole="footnote"
              className={selected ? "font-t3-bold" : "font-t3-medium"}
              style={{ color: selected ? selectedTextColor : mutedColor }}
              {...(stacked
                ? {}
                : { numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.7 })}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

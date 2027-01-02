import { Select, T, useGT, Var, plural, part } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";

export function BrowserPreviewButton(props: {
  readonly count: number;
  readonly needsHuman?: boolean;
  readonly onPress: () => void;
  readonly compact?: boolean;
}) {
  const compact = props.compact ?? true;
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        props.needsHuman
          ? gt`${plural(
              { count: props.count },
              {
                "=1": "View browser, needs you",
                other: part`View ${{ count: props.count }} browser tabs, needs you`,
              },
            )}`
          : gt`${plural(
              { count: props.count },
              {
                "=1": "View browser",
                other: part`View ${{ count: props.count }} browser tabs`,
              },
            )}`
      }
      accessibilityHint={gt`Watch and control browser tabs for this thread and its subagents`}
      onPress={props.onPress}
      className={
        compact
          ? "size-11 shrink-0 items-center justify-center rounded-full active:bg-subtle"
          : "h-11 shrink-0 flex-row items-center justify-center gap-2 rounded-full px-4 active:bg-subtle"
      }
    >
      <View>
        <SymbolView name="globe" size={20} tintColorClassName="accent-icon" type="monochrome" />
        {props.needsHuman ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no"
            className="absolute -bottom-0.5 -right-0.5 size-2 rounded-full bg-warning-foreground"
          />
        ) : null}
      </View>
      {!compact ? (
        <AppText className="font-t3-medium text-xs text-foreground">
          <T>
            <Select value={props.count === 1 ? "singular" : "other"} singular="One tab open">
              <Var>{props.count}</Var> tabs open
            </Select>
          </T>
        </AppText>
      ) : props.count > 1 ? (
        <View className="absolute right-1.5 top-1.5 min-w-4 items-center rounded-full bg-primary px-1">
          <AppText className="text-2xs font-t3-bold text-primary-foreground">{props.count}</AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

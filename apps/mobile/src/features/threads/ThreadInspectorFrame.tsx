// apps/mobile/src/features/threads/ThreadInspectorFrame.tsx
// what every thread inspector pane shares: the tool strip, a waiting request & back closing the sheet
import { HeaderHeightContext } from "@react-navigation/elements";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { use, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { segmentedControlColors } from "../../components/ui/segmentedControlColors";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { cn } from "../../lib/cn";
import { NativeColumnLayoutMetricsContext } from "../../native/native-layout-metrics";
import { useHardwareKeyboardCommand } from "../keyboard/hardwareKeyboardCommands";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import type {
  ThreadDetailsTool,
  ThreadDetailsToolKey,
  ThreadWaitingRequest,
} from "./thread-details-tools";

const NO_COMMANDS: ReadonlyArray<never> = [];
const BACK_COMMANDS = ["back"] as const;
// in points, because the strip compares them with what it measures
const TOUCH_TARGET = 44;
const STRIP_PADDING = 3;
const TOOL_ICON_SIZE = 18;
const TOOL_LABEL_GAP = 7;
const TOOL_LABEL_PADDING = 10;

export function ThreadInspectorFrame(props: {
  /** False while the pane is mounted behind another one. */
  readonly active: boolean;
  readonly waitingRequest: ThreadWaitingRequest | null;
  /** The strip, with the tool this pane shows. Panes reached from elsewhere have none. */
  readonly strip?: {
    readonly tools: ReadonlyArray<ThreadDetailsTool>;
    readonly selected: ThreadDetailsToolKey;
  };
  readonly children: ReactNode;
}) {
  const closeInspectorSheet = use(InspectorSheetContext);
  const metrics = use(NativeColumnLayoutMetricsContext);
  const headerHeight = use(HeaderHeightContext);
  const topInset = useContentTopInset();
  useHardwareKeyboardCommand(
    props.active && closeInspectorSheet !== null ? BACK_COMMANDS : NO_COMMANDS,
    () => {
      if (closeInspectorSheet === null) return false;
      closeInspectorSheet();
      return true;
    },
  );
  // a column leaves the thread, and its request, in view
  const waitingRequest = closeInspectorSheet === null ? null : props.waitingRequest;
  const hasTop = props.strip !== undefined || waitingRequest !== null;
  // the top area already clears the bar, so the pane under it must not inset itself again
  const paneMetrics =
    hasTop && metrics ? { ...metrics, safeArea: { ...metrics.safeArea, top: 0 } } : metrics;
  return (
    <View className="flex-1 bg-screen">
      <View
        className={hasTop ? "gap-2 px-3 pb-2" : undefined}
        style={hasTop ? { paddingTop: topInset + 8 } : undefined}
      >
        {props.strip ? <ThreadToolStrip {...props.strip} /> : null}
        {waitingRequest !== null && closeInspectorSheet !== null ? (
          <WaitingRequestBanner request={waitingRequest} onReturn={() => closeInspectorSheet()} />
        ) : null}
      </View>
      <NativeColumnLayoutMetricsContext value={paneMetrics}>
        <HeaderHeightContext value={hasTop ? 0 : headerHeight}>
          <View className="flex-1">{props.children}</View>
        </HeaderHeightContext>
      </NativeColumnLayoutMetricsContext>
    </View>
  );
}

function ThreadToolStrip(props: {
  readonly tools: ReadonlyArray<ThreadDetailsTool>;
  readonly selected: ThreadDetailsToolKey;
}) {
  const gt = useGT();
  const closeInspectorSheet = use(InspectorSheetContext);
  const [stripWidth, setStripWidth] = useState(0);
  const [labelWidth, setLabelWidth] = useState(0);
  // the open Duo's column can be too narrow for the label; every pane's own bar names it too
  const showsLabel =
    stripWidth === 0 || labelWidth === 0
      ? closeInspectorSheet !== null
      : stripWidth - 2 * STRIP_PADDING - TOUCH_TARGET * (props.tools.length - 1) >=
        Math.ceil(labelWidth) + TOOL_ICON_SIZE + TOOL_LABEL_GAP + 2 * TOOL_LABEL_PADDING;
  const selectedLabel = props.tools.find((tool) => tool.key === props.selected)?.label;
  const { colors, colorScheme, themeId } = useControlTheme();
  const { trackColor, selectedColor, selectedTextColor, mutedColor } = segmentedControlColors(
    colors,
    colorScheme,
    "card",
    "ios",
    themeId,
  );
  return (
    <View
      accessibilityLabel={gt`Thread tools`}
      className="flex-row rounded-2xl border-continuous"
      style={{ backgroundColor: trackColor, padding: STRIP_PADDING }}
      onLayout={(event) => setStripWidth(event.nativeEvent.layout.width)}
    >
      <Text
        accessible={false}
        accessibilityElementsHidden
        numberOfLines={1}
        className="absolute font-t3-bold opacity-0"
        onLayout={(event) => setLabelWidth(event.nativeEvent.layout.width)}
      >
        {selectedLabel}
      </Text>
      {props.tools.map((tool) => {
        const selected = tool.key === props.selected;
        return (
          <Pressable
            key={tool.key}
            accessibilityRole="tab"
            accessibilityLabel={tool.label}
            accessibilityState={{ disabled: tool.disabled === true, selected }}
            disabled={tool.disabled}
            onPress={() => {
              if (selected) return;
              void Haptics.selectionAsync();
              tool.onPress();
            }}
            className={cn(
              "min-h-[44px] min-w-[44px] flex-row items-center justify-center rounded-xl border-continuous active:opacity-70",
              selected && showsLabel ? "shrink grow-[2] py-1" : "grow",
              tool.disabled && "opacity-45",
            )}
            style={
              selected
                ? {
                    backgroundColor: selectedColor,
                    ...(showsLabel
                      ? { gap: TOOL_LABEL_GAP, paddingHorizontal: TOOL_LABEL_PADDING }
                      : {}),
                  }
                : undefined
            }
          >
            <SymbolView
              name={tool.icon}
              size={TOOL_ICON_SIZE}
              tintColor={selected ? selectedTextColor : mutedColor}
              type="monochrome"
            />
            {selected && showsLabel ? (
              <Text
                numberOfLines={1}
                className="shrink font-t3-bold"
                style={{ color: selectedTextColor }}
              >
                {tool.label}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function WaitingRequestBanner(props: {
  readonly request: ThreadWaitingRequest;
  readonly onReturn: () => void;
}) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={gt`Closes this sheet and returns to the thread`}
      onPress={props.onReturn}
      className="min-h-[44px] flex-row items-center gap-3 rounded-2xl border border-warning-border bg-warning px-3.5 py-2 active:opacity-70"
    >
      <SymbolView
        name="exclamationmark.triangle"
        size={16}
        tintColorClassName="accent-warning-foreground"
      />
      <View className="min-w-0 flex-1 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
        <Text textRole="footnote" className="shrink font-t3-medium text-warning-foreground">
          {props.request === "approval"
            ? gt`This thread is waiting for your approval`
            : gt`This thread asked you a question`}
        </Text>
        <Text textRole="footnote" className="shrink font-t3-bold text-warning-foreground">
          <T>Back to thread</T>
        </Text>
      </View>
    </Pressable>
  );
}

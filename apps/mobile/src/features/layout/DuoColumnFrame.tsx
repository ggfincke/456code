// apps/mobile/src/features/layout/DuoColumnFrame.tsx
// frame the open Duo's columns inside UIKit's rail and keep their children mounted across folds

import type { ReactNode } from "react";
import { View } from "react-native";
import { DUO_COLUMN_BORDER, DUO_COLUMN_MARGIN, DUO_MIN_MAIN_WIDTH } from "../../lib/layout";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { useAdaptiveWorkspaceLayout } from "./adaptive-workspace-context";

export function DuoColumnFrame(props: { readonly children: ReactNode; readonly main?: boolean }) {
  const { layout } = useAdaptiveWorkspaceLayout();
  const metrics = useNativeColumnLayoutMetrics();
  // a hinge or a narrow split can leave exactly 320pt for chat
  const tight = props.main && metrics && metrics.width < DUO_MIN_MAIN_WIDTH;
  return (
    <View
      className={layout.isOpenDuo ? "flex-1 overflow-hidden border-border" : "flex-1"}
      style={
        layout.isOpenDuo
          ? {
              marginVertical: 14,
              marginHorizontal: tight ? 0 : DUO_COLUMN_MARGIN,
              borderWidth: tight ? 0 : DUO_COLUMN_BORDER,
              borderRadius: 26,
              borderCurve: "continuous",
            }
          : undefined
      }
    >
      {props.children}
    </View>
  );
}

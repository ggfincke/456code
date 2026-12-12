import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Platform, Pressable, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { WindowOverlay } from "./WindowOverlay";

export function CameraPanel({
  onClose,
  overSheet,
  preview,
  children,
}: {
  onClose: () => void;
  overSheet: boolean;
  preview: ReactNode;
  children: ReactNode;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const panel: ViewStyle = {
    height: overSheet && Platform.OS === "ios" ? "55%" : "47%",
  };
  return (
    <WindowOverlay
      onRequestClose={onClose}
      background={
        <View
          pointerEvents="none"
          className="absolute inset-x-0 bottom-0 overflow-hidden rounded-t-[32px] bg-black"
          style={panel}
        >
          {preview}
        </View>
      }
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Cancel`}
        className="flex-1"
        onPress={onClose}
      />
      <View
        className="items-center justify-end"
        style={[panel, { paddingBottom: Math.max(insets.bottom + 8, 32) }]}
      >
        {children}
      </View>
    </WindowOverlay>
  );
}

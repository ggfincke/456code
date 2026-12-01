// apps/mobile/src/fincke/ComposerScrim.tsx
// fades the conversation out behind the composer & the rows above it

import { Platform, View } from "react-native";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { themeColorWithAlpha } from "../lib/mobileTheme";

const FADE_HEIGHT = 20;

/** Fills the composer overlay, plus `bottomInset` of clearance below it. Draws nothing on Android. */
export function ComposerScrim(props: { readonly bottomInset: number }) {
  const screen = useAppearancePreferences().themeVariables["--color-screen"];
  if (Platform.OS === "android") return null;
  return (
    // uniwind's gradient classes draw nothing here on iOS, so the gradient is inline
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: -FADE_HEIGHT,
        left: 0,
        right: 0,
        bottom: -props.bottomInset,
        experimental_backgroundImage: `linear-gradient(to bottom, ${themeColorWithAlpha(screen, 0)} 0px, ${screen} ${FADE_HEIGHT}px, ${screen} 100%)`,
      }}
    />
  );
}

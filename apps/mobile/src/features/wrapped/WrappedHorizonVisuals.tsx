import { WRAPPED_START as START } from "@t3tools/client-runtime/state/wrapped";
import { View } from "react-native";
import Svg, { Defs, G, LinearGradient, Mask, Image, Rect, Stop } from "react-native-svg";

import { MOBILE_BRAND_MARK_SOURCE } from "../../components/brandAssets";
export function BrandReflection({ width }: { readonly width: number }) {
  const height = Math.min(180, Math.round(width * 0.44));
  const depth = Math.round(height * 0.86);
  return (
    <View>
      <View style={{ paddingHorizontal: 24 }}>
        <Svg width={height} height={height} viewBox="0 0 100 100">
          <Image href={MOBILE_BRAND_MARK_SOURCE} width={100} height={100} />
        </Svg>
      </View>
      <View
        style={{
          borderTopWidth: 3,
          borderTopColor: START.accent,
          experimental_backgroundImage: `linear-gradient(${START.water}, ${START.bg} 85%)`,
          paddingHorizontal: 24,
          height: depth,
          overflow: "hidden",
        }}
      >
        <Svg width={height} height={height} viewBox="0 0 100 100">
          <Defs>
            <LinearGradient id="depth" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#fff" stopOpacity="0.42" />
              <Stop offset="0.72" stopColor="#fff" stopOpacity="0" />
            </LinearGradient>
            <Mask id="fade">
              <Rect x="0" y="0" width="100" height="100" fill="url(#depth)" />
            </Mask>
          </Defs>
          <G mask="url(#fade)">
            <Image
              href={MOBILE_BRAND_MARK_SOURCE}
              width={100}
              height={100}
              transform="translate(0, 100) scale(1, -1)"
            />
          </G>
        </Svg>
      </View>
    </View>
  );
}

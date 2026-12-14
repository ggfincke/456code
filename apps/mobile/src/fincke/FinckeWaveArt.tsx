// apps/mobile/src/fincke/FinckeWaveArt.tsx
// renders the two ocean headers in native svg

import Svg, { Path, Rect } from "react-native-svg";
import {
  FINCKE_WAVE_BACK,
  FINCKE_WAVE_BUTTON_FIELD,
  FINCKE_WAVE_FIELD,
  FINCKE_WAVE_FRONT,
  FINCKE_WAVE_HIGHLIGHT_OFFSET,
  waveViewBox,
} from "@t3tools/shared/fincke-wave";

export const PINK_WAVE_HEIGHT = 64;

// match the desktop's 64px band, with three 16px ribbons rising together
export function PinkOceanWave() {
  return (
    <Svg
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      height={PINK_WAVE_HEIGHT}
      width="100%"
      preserveAspectRatio="none"
      viewBox="0 0 100 100"
    >
      <Path d="M0 22 C42 32 59 -8 100 2 V77 C59 67 42 107 0 97 Z" fill="#681D33" />
      <Path d="M0 22 C42 32 59 -8 100 2 V52 C59 42 42 82 0 72 Z" fill="#E36C8D" />
      <Path d="M0 22 C42 32 59 -8 100 2 V27 C59 17 42 57 0 47 Z" fill="#FFB5CA" />
    </Svg>
  );
}

// fincke.dev's --bg, the field the ribbons sit on
export const FINCKE_WAVE_FIELD_COLOR = "#0f111a";

// `slice` keeps the ribbon's proportions in a box narrower than the field (a phone column
// under a tall header) by cropping its far end instead of thickening the ribbons
export function FinckeWaveArt({
  compact = false,
  slice = false,
}: {
  readonly compact?: boolean;
  readonly slice?: boolean;
}) {
  const field = compact ? FINCKE_WAVE_BUTTON_FIELD : FINCKE_WAVE_FIELD;
  const base = compact ? "#80cbc4" : FINCKE_WAVE_FIELD_COLOR;
  const wave = compact ? "#c6e8e4" : "#80cbc4";

  return (
    <Svg
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      height="100%"
      width="100%"
      preserveAspectRatio={slice ? "xMinYMid slice" : "none"}
      viewBox={waveViewBox(field)}
    >
      <Rect {...field} fill={base} />
      <Path d={FINCKE_WAVE_BACK} fill="#508f8a" />
      <Path d={FINCKE_WAVE_FRONT} fill={wave} />
      <Path
        d={FINCKE_WAVE_FRONT}
        transform={`translate(0 ${FINCKE_WAVE_HIGHLIGHT_OFFSET})`}
        fill={compact ? "#edf9f6" : "#b7e4dd"}
      />
    </Svg>
  );
}

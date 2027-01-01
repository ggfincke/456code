// apps/mobile/src/fincke/FinckeWaveArt.tsx
// renders each theme's wave for the list header & the send button in native svg

import Svg, { Path, Rect } from "react-native-svg";
import {
  FINCKE_BAND_BACK,
  FINCKE_BAND_FRONT,
  FINCKE_BAND_HIGHLIGHT,
  FINCKE_BAND_VIEW_BOX,
  FINCKE_WAVE_BACK,
  FINCKE_WAVE_BUTTON_FIELD,
  FINCKE_WAVE_FIELD,
  FINCKE_WAVE_FRONT,
  FINCKE_WAVE_HIGHLIGHT_OFFSET,
  waveViewBox,
} from "@456code/shared/fincke-wave";

import type { MobileWave } from "../lib/mobileTheme";

const DECORATION = {
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
  pointerEvents: "none",
  height: "100%",
  width: "100%",
} as const;

// the band stretches to its box. the ribbon keeps its proportions in a box narrower than its
// field (a phone column under a tall header) by cropping its far end, not thickening
export function FinckeWaveHeaderArt({ wave }: { readonly wave: MobileWave }) {
  const { back, front, highlight } = wave.header;
  if (wave.shape === "band") {
    return (
      <Svg {...DECORATION} preserveAspectRatio="none" viewBox={FINCKE_BAND_VIEW_BOX}>
        <Path d={FINCKE_BAND_BACK} fill={back} />
        <Path d={FINCKE_BAND_FRONT} fill={front} />
        <Path d={FINCKE_BAND_HIGHLIGHT} fill={highlight} />
      </Svg>
    );
  }
  return (
    <Svg
      {...DECORATION}
      preserveAspectRatio="xMinYMid slice"
      viewBox={waveViewBox(FINCKE_WAVE_FIELD)}
    >
      <Ribbons back={back} front={front} highlight={highlight} />
    </Svg>
  );
}

export function FinckeWaveButtonArt({ wave }: { readonly wave: MobileWave }) {
  const { base, ...ribbons } = wave.button;
  return (
    <Svg {...DECORATION} preserveAspectRatio="none" viewBox={waveViewBox(FINCKE_WAVE_BUTTON_FIELD)}>
      <Rect {...FINCKE_WAVE_BUTTON_FIELD} fill={base} />
      <Ribbons {...ribbons} />
    </Svg>
  );
}

function Ribbons(props: MobileWave["header"]) {
  return (
    <>
      <Path d={FINCKE_WAVE_BACK} fill={props.back} />
      <Path d={FINCKE_WAVE_FRONT} fill={props.front} />
      <Path
        d={FINCKE_WAVE_FRONT}
        transform={`translate(0 ${FINCKE_WAVE_HIGHLIGHT_OFFSET})`}
        fill={props.highlight}
      />
    </>
  );
}

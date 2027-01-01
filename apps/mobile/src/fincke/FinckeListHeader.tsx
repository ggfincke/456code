// apps/mobile/src/fincke/FinckeListHeader.tsx
// full-bleed wave behind the list's title, plus an optional controls row

import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { FINCKE_WAVE_FIELD } from "@456code/shared/fincke-wave";

import { CompactBrandTitle } from "../components/CompactBrandTitle";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { getMobileWave } from "../lib/mobileTheme";
import { FinckeWaveHeaderArt } from "./FinckeWaveArt";
import { useShowFinckeWaveBrand } from "./wave-brand";

// the header below the native title row, close to desktop's sidebar header
export const BAND_HEIGHT = 72;
// the ribbon field's top 124 units fill pullUp + BAND_HEIGHT behind the title. the rest of the
// field, down past the back ribbon, hangs below at that same scale so the ribbons keep their
// thickness
const TITLE_UNITS = 124;
// desktop's flat band, with the brand on its own row below
const FLAT_BAND_HEIGHT = 64;
const FLAT_BAND_TITLE_HEIGHT = 44;
// centers the brand between the band's lower edge & the home filter chips, which sit 6pt up
// into that row
const FLAT_BAND_TITLE_TOP = 2;

// how far every theme's header runs past BAND_HEIGHT when it's pulled up by `pullUp`; with
// little pull-up it still grows to fit the flat band & its title
export function finckeWaveTail(pullUp: number) {
  const height = pullUp + BAND_HEIGHT;
  return Math.max(
    (height * (FINCKE_WAVE_FIELD.height - TITLE_UNITS)) / TITLE_UNITS,
    FLAT_BAND_HEIGHT + FLAT_BAND_TITLE_HEIGHT - height,
  );
}
// field y the brand's top sits at: just clear of the back ribbon's lower edge under the
// whole wordmark & stage badge, like desktop's sidebar
const BRAND_TOP_UNITS = 92;

export function FinckeListHeader(props: {
  // how far the wave reaches up behind the native header (the list's top inset)
  readonly pullUp?: number;
  // the list's horizontal content padding, cancelled so the wave spans the column
  readonly bleedLeft?: number;
  readonly bleedRight?: number;
  // draws the brand under the wave, taking it from the native title row on top of it
  readonly showBrand?: boolean;
  // off leaves only the controls row, with the brand in the native title row
  readonly artwork?: boolean;
  readonly children?: ReactNode;
}) {
  const { themeId, themeAppearance } = useAppearancePreferences();
  const [size, setSize] = useState<{ readonly width: number; readonly height: number } | null>(
    null,
  );
  const pullUp = props.pullUp ?? 0;
  const artwork = props.artwork !== false;
  useShowFinckeWaveBrand(artwork && props.showBrand === true);
  if (!artwork) return props.children === undefined ? null : <View>{props.children}</View>;

  const wave = getMobileWave(themeId, themeAppearance);
  const flat = wave.shape === "band";
  return (
    <View>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setSize((current) =>
            current?.width === width && current.height === height ? current : { width, height },
          );
        }}
        style={{
          height: pullUp + BAND_HEIGHT + finckeWaveTail(pullUp),
          marginTop: -pullUp,
          marginLeft: -(props.bleedLeft ?? 0),
          marginRight: -(props.bleedRight ?? 0),
          overflow: "hidden",
        }}
      >
        {/* * react-native-svg keeps the pixels it drew at an earlier size when its view grows,
              which shows as a stale, seamed strip of the wave. the header resizes after mount (the
              header inset lands late, folding changes the width), so the art draws only at a
              measured size and remounts whole when it changes */}
        {size ? (
          <View
            key={`${size.width}x${size.height}`}
            style={flat ? styles.flatBand : StyleSheet.absoluteFill}
          >
            <FinckeWaveHeaderArt wave={wave} />
          </View>
        ) : null}
      </View>
      {props.children}
      {props.showBrand && size ? (
        <View
          style={{
            position: "absolute",
            top: flat
              ? size.height - pullUp - FLAT_BAND_TITLE_HEIGHT + FLAT_BAND_TITLE_TOP
              : ribbonBrandTop(size, pullUp),
            left: 16 - (props.bleedLeft ?? 0),
          }}
        >
          <CompactBrandTitle allowFontScaling={false} wave />
        </View>
      ) : null}
    </View>
  );
}

// the art slices the field to cover the header, so map field units through that same fit
function ribbonBrandTop(size: { readonly width: number; readonly height: number }, pullUp: number) {
  const field = FINCKE_WAVE_FIELD;
  const scale = Math.max(size.width / field.width, size.height / field.height);
  const sliceOffset = (size.height - field.height * scale) / 2;
  return -pullUp + sliceOffset + (BRAND_TOP_UNITS - field.y) * scale;
}

const styles = StyleSheet.create({
  flatBand: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: FLAT_BAND_TITLE_HEIGHT,
    height: FLAT_BAND_HEIGHT,
  },
});

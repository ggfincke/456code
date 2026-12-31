// apps/web/src/fincke/FinckeWaveArt.tsx
// draws the wave artwork under the sidebar header & on the send button
import {
  FINCKE_BAND_BACK,
  FINCKE_BAND_FRONT,
  FINCKE_BAND_HIGHLIGHT,
  FINCKE_BAND_VIEW_BOX,
  FINCKE_WAVE_BACK,
  FINCKE_WAVE_BUTTON_FIELD,
  FINCKE_WAVE_FRONT,
  FINCKE_WAVE_HIGHLIGHT_OFFSET,
  FINCKE_WAVE_SIDEBAR_FIELD,
  waveViewBox,
} from "@456code/shared/fincke-wave";

import { cn } from "../lib/utils";
import "./waveBackdrop.css";

// light themes darken the back ribbon, since mixing it toward a pale sidebar washes it out
const BACK_COLOR =
  "[--fincke-back-default:color-mix(in_srgb,var(--primary)_70%,var(--foreground))] dark:[--fincke-back-default:color-mix(in_srgb,var(--primary)_65%,var(--sidebar))]";

/**
 * The sidebar header's wave, hanging off the bottom edge of the row it fills.
 *
 * Both shapes are drawn & waveBackdrop.css shows the theme's own. The second half of each
 * `max()` is the row's button edge, so the wave clears the buttons in short rows too.
 */
export function FinckeWaveBackdrop() {
  return (
    <div
      aria-hidden
      className={cn(
        // oxlint-disable-next-line shadcn/no-unknown-classes -- sidebarTokens.css selects on it
        "fincke-wave-backdrop pointer-events-none absolute inset-0 z-0 select-none",
        BACK_COLOR,
      )}
    >
      <svg
        data-stage-art="fincke"
        data-fincke-wave="band"
        className="absolute left-0 top-[max(calc(100%-8px),calc(50%+var(--workspace-titlebar-control-size)/2))] h-16 w-full"
        fill="none"
        preserveAspectRatio="none"
        viewBox={FINCKE_BAND_VIEW_BOX}
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d={FINCKE_BAND_BACK} data-fincke-ribbon="back" />
        <path d={FINCKE_BAND_FRONT} data-fincke-ribbon="front" />
        <path d={FINCKE_BAND_HIGHLIGHT} data-fincke-ribbon="highlight" />
      </svg>
      <svg
        data-stage-art="fincke"
        data-fincke-wave="ribbon"
        className="absolute left-0 top-[max(calc(100%-12px),calc(50%+var(--workspace-titlebar-control-size)/2))] h-18 w-full"
        fill="none"
        preserveAspectRatio="none"
        viewBox={waveViewBox(FINCKE_WAVE_SIDEBAR_FIELD)}
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d={FINCKE_WAVE_BACK} data-fincke-ribbon="back" />
        <path d={FINCKE_WAVE_FRONT} data-fincke-ribbon="front" />
        <path
          d={FINCKE_WAVE_FRONT}
          transform={`translate(0 ${FINCKE_WAVE_HIGHLIGHT_OFFSET})`}
          data-fincke-ribbon="highlight"
        />
      </svg>
    </div>
  );
}

export function FinckeWaveButtonArt() {
  return (
    <svg
      data-stage-art="fincke"
      data-fincke-wave="button"
      className={cn("h-full w-full", BACK_COLOR)}
      fill="none"
      preserveAspectRatio="none"
      viewBox={waveViewBox(FINCKE_WAVE_BUTTON_FIELD)}
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect {...FINCKE_WAVE_BUTTON_FIELD} data-fincke-ribbon="base" />
      <path d={FINCKE_WAVE_BACK} data-fincke-ribbon="back" />
      <path d={FINCKE_WAVE_FRONT} data-fincke-ribbon="front" />
      <path
        d={FINCKE_WAVE_FRONT}
        transform={`translate(0 ${FINCKE_WAVE_HIGHLIGHT_OFFSET})`}
        data-fincke-ribbon="highlight"
      />
    </svg>
  );
}

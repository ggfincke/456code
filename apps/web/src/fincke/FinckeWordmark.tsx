// apps/web/src/fincke/FinckeWordmark.tsx
// renders the brand as fincke.dev's mono wordmark w/ the leading digits in the wave accent
import "@fontsource-variable/jetbrains-mono/wght.css";

import { APP_BASE_NAME } from "../branding";

import "./waveBackdrop.css";

// an accent can match the sidebar's lightness, so the digits keep its hue at a readable one
const DIGITS_COLOR =
  "[--fincke-digits-default:oklch(from_var(--primary)_min(l,0.48)_c_h)] dark:[--fincke-digits-default:oklch(from_var(--primary)_max(l,0.7)_c_h)]";

const [, DIGITS = "", REST = APP_BASE_NAME] = /^(\d*)(.*)$/.exec(APP_BASE_NAME) ?? [];

export function FinckeWordmark() {
  return (
    <span data-fincke-wordmark className="truncate">
      <span data-fincke-wordmark-digits className={DIGITS_COLOR}>
        {DIGITS}
      </span>
      {REST}
    </span>
  );
}

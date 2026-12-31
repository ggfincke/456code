// apps/web/src/fincke/StopRing.tsx
// the ring around the composer stop button in the ocean themes
import "./stopButton.css";

export function FinckeStopRing() {
  return (
    <svg data-fincke-stop-ring="" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="14" fill="none" strokeWidth="2" />
    </svg>
  );
}

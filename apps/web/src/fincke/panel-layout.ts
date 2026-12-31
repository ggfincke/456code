// apps/web/src/fincke/panel-layout.ts
// decides whether a side panel fits beside the chat, & how wide it may get there

/** The space around and between panels, in px. The same as --frame-gap. */
export const PANEL_GAP = 6;
/** The narrowest chat column a panel may sit beside, in px. */
export const CHAT_COLUMN_MIN_WIDTH = 480;
/** Includes the gap before the panel, as its saved width does. */
export const PANEL_MIN_WIDTH = 360 + PANEL_GAP;
const PANEL_MAX_WINDOW_FRACTION = 0.7;

export interface PanelRow {
  readonly windowWidth: number;
  /** The row the column and the panel share, without the sidebar. Infinity until it is measured. */
  readonly rowWidth: number;
  /** The narrowest the column beside the panel may get. */
  readonly columnMinWidth: number;
}

export function resolvePanelLayout(row: PanelRow): {
  /** False when the panel has to open over the column. */
  readonly fitsBeside: boolean;
  /** Never below the panel's minimum: an inverted clamp would overwrite the saved width. */
  readonly maxWidth: number;
} {
  const available = Math.floor(row.rowWidth - row.columnMinWidth);
  return {
    fitsBeside: available >= PANEL_MIN_WIDTH,
    maxWidth: Math.max(
      PANEL_MIN_WIDTH,
      Math.min(Math.floor(row.windowWidth * PANEL_MAX_WINDOW_FRACTION), available),
    ),
  };
}

/** Phone widths, where the panel is a sheet. The same width at which the sidebar becomes one. */
export const RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY = "(max-width: 767px)";

/** How the panel shows: as a phone sheet, over the whole chat row, or beside the chat. */
export type RightPanelLayout = "sheet" | "over" | "beside";

export type ThreadPanelPresentation = "inline" | "popover";

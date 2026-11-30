// apps/mobile/src/fincke/duo-rail.ts
// decides which buttons fit on the Duo's vertical rail above the workspace tabs
import type { NativeLayoutMetrics } from "../lib/reserved-regions";

export type DuoRailButton = "sidebar" | "compose" | "search" | "tool";

// measured from UIKit's vertical bars, in points
const BUTTON_HEIGHT = 48;
const BUTTON_PITCH = 52;
const GROUP_GAP = 12;
const TAB_CAP_HEIGHT = 61;
const TAB_PITCH = 50;

const groupHeight = (buttons: number) => BUTTON_HEIGHT + BUTTON_PITCH * (buttons - 1);

/**
 * Points between the status block & the workspace tabs, or null when the geometry is unknown.
 * A Live Activity makes the status block taller.
 */
export function duoRailRoom(metrics: NativeLayoutMetrics | null, tabCount: number): number | null {
  if (!metrics || metrics.verticalBarEdge === "none") return null;
  const right = metrics.verticalBarEdge === "right";
  // rotation reports the new edge before the rail's safe area, so both have to agree
  if ((right ? metrics.safeArea.right : metrics.safeArea.left) <= 0) return null;
  const statusBottoms = metrics.reservedRegions
    .filter(
      (region) =>
        region.kind === "occlusion" &&
        (right ? region.x + region.width >= metrics.width - 1 : region.x <= 1),
    )
    .map((region) => region.y + region.height);
  if (statusBottoms.length === 0) return null;
  const tabsHeight = TAB_CAP_HEIGHT + TAB_PITCH * (tabCount - 1);
  const tabsTop = metrics.height - (metrics.bottomBarInset ?? 0) - tabsHeight;
  return Math.max(0, tabsTop - Math.max(...statusBottoms) - GROUP_GAP);
}

/** Whether More fits beside the buttons that keep a group of their own. */
export function duoRailFitsMore(room: number | null, otherGroups: number): boolean {
  return room === null || room - otherGroups * (BUTTON_HEIGHT + GROUP_GAP) >= BUTTON_HEIGHT;
}

/**
 * The buttons that fit above More, in priority order. `otherGroups` counts buttons that keep a
 * group of their own, such as back. A tool shares a second group with More.
 */
export function duoRailButtons(input: {
  readonly room: number | null;
  readonly otherGroups: number;
  readonly candidates: ReadonlyArray<DuoRailButton>;
}): ReadonlySet<DuoRailButton> {
  if (input.room === null) return new Set(input.candidates.slice(0, 1));
  const room = input.room - input.otherGroups * (BUTTON_HEIGHT + GROUP_GAP);
  for (let count = input.candidates.length; count > 0; count -= 1) {
    const buttons = input.candidates.slice(0, count);
    const height = buttons.includes("tool")
      ? groupHeight(count - 1) + GROUP_GAP + groupHeight(2)
      : groupHeight(count + 1);
    if (height <= room) return new Set(buttons);
  }
  return new Set();
}

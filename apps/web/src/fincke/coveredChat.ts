// apps/web/src/fincke/coveredChat.ts
// brings the chat back from under a side panel that covers it

import type { ScopedThreadRef } from "@456code/contracts/environment";

import { closeRightPanel } from "../lib/closeRightPanel";
import { requestWorkspaceContentFocus, requestWorkspaceFocus } from "../lib/workspaceFocus";
import { type RightPanelSurface, useRightPanelStore } from "../rightPanelStore";

// in page order, so an approval comes before the question under it
const WAITING_CARD_SELECTOR = "[data-approval-card], [data-pending-user-input-toggle]";

/** Clears the panel off the terminal drawer, which sits in the chat's column. */
export function uncoverTerminalDrawer(
  threadRef: ScopedThreadRef | null,
  activeSurface: RightPanelSurface | null,
  panel: { readonly over: boolean; readonly maximized: boolean },
): void {
  if (threadRef === null) return;
  if (panel.over) closeRightPanel(threadRef, activeSurface);
  else if (panel.maximized) useRightPanelStore.getState().setMaximized(threadRef, false);
}

/** Leaves a covering panel: beside the chat again when both fit, closed otherwise. */
export function returnToChat(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly fitsBeside: boolean;
  readonly requestWaiting: boolean;
  readonly closePanel: () => void;
  readonly view: Window;
}): void {
  const { threadRef, view } = input;
  if (threadRef === null) return;
  if (input.fitsBeside) useRightPanelStore.getState().setMaximized(threadRef, false);
  else input.closePanel();
  // the last focus request wins, so this one follows whatever closing asked for
  if (input.requestWaiting) {
    requestWorkspaceFocus({ area: "composer", selector: WAITING_CARD_SELECTOR }, view.document);
  } else if (input.fitsBeside && !view.matchMedia("(pointer: coarse)").matches) {
    // the panel stays open, so nothing else moves focus off it. on touch the editor would
    // raise the keyboard
    requestWorkspaceContentFocus(view.document);
  }
}

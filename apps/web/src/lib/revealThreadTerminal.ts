import type { ScopedThreadRef } from "@456code/contracts/environment";

import { withoutDetailsSurface } from "../fincke/details-placement";
import {
  selectThreadRightPanelState,
  useRightPanelStore,
  withoutConversationSurfaces,
} from "../rightPanelStore";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { isThreadPoppedOut } from "../threadPopoutStore";
import { closeRightPanel } from "./closeRightPanel";
import { focusTerminalOnNavigation } from "./terminalFocus";

/** `sheetLayout`: whether the thread's window draws the panel over the chat. */
export function revealThreadTerminal(
  threadRef: ScopedThreadRef,
  terminalId: string,
  options: { readonly sheetLayout: boolean },
) {
  const panels = useRightPanelStore.getState();
  const stored = selectThreadRightPanelState(panels.byThreadKey, threadRef);
  const surface = stored.surfaces.find(
    (surface) => surface.kind === "terminal" && surface.terminalIds.includes(terminalId),
  );
  if (surface) {
    panels.activateTerminal(threadRef, surface.id, terminalId);
    panels.activateSurface(threadRef, surface.id);
    focusTerminalOnNavigation(threadRef, terminalId);
    return;
  }
  const panel = isThreadPoppedOut(threadRef) ? withoutConversationSurfaces(stored) : stored;
  const shown = options.sheetLayout ? withoutDetailsSurface(panel) : panel;
  if (shown.isOpen) {
    if (options.sheetLayout) {
      closeRightPanel(
        threadRef,
        shown.surfaces.find((surface) => surface.id === shown.activeSurfaceId) ?? null,
      );
    } else if (shown.maximized) {
      panels.setMaximized(threadRef, false);
    }
  }
  useTerminalUiStateStore.getState().ensureTerminal(threadRef, terminalId, {
    open: true,
    active: true,
  });
  focusTerminalOnNavigation(threadRef, terminalId);
}

// apps/web/src/fincke/use-thread-details.ts
// keeps the chat's details placement and the right panel's exit animation in sync
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { useEffect } from "react";
import { usePanelAnimationSettings, usePanelPresence } from "../panelAnimations";
import type { RightPanelLayout } from "../rightPanelLayout";
import {
  selectThreadPanelOpen,
  selectThreadRightPanelState,
  type ThreadRightPanelState,
  useRightPanelStore,
  withoutConversationSurfaces,
} from "../rightPanelStore";
import {
  DEFAULT_DETAILS_PANEL_STATE,
  detailsPlacement,
  panelStateWithDetails,
  showsDefaultDetails,
} from "./details-placement";

export function useThreadDetails(input: {
  activeThreadRef: ScopedThreadRef | null;
  activeThreadKey: string | null;
  rightPanelLayout: RightPanelLayout;
  offersDetails: boolean;
  poppedOut: boolean;
  backgroundThread: boolean;
}) {
  const {
    activeThreadRef,
    activeThreadKey,
    rightPanelLayout,
    offersDetails,
    poppedOut,
    backgroundThread,
  } = input;
  const placement = offersDetails ? detailsPlacement(rightPanelLayout) : "popup";
  const stored = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, activeThreadRef),
  );
  const dismissed = useRightPanelStore(
    (state) =>
      !selectThreadPanelOpen(state.threadPanelVisibilityByThreadKey, activeThreadRef, "inline"),
  );
  const popoverOpen = useRightPanelStore((state) =>
    selectThreadPanelOpen(state.threadPanelVisibilityByThreadKey, activeThreadRef, "popover"),
  );
  const showDefault = showsDefaultDetails({ stored, dismissed, placement, offersDetails });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publish the first paint's default before proactive tabs join it in the store
  useEffect(() => {
    if (showDefault && !backgroundThread && activeThreadRef) {
      useRightPanelStore.getState().showDefaultDetails(activeThreadRef);
    }
  }, [showDefault, backgroundThread, activeThreadRef]);

  // presence compares by identity. giving it a freshly filtered panel renders forever.
  const raw = showDefault ? DEFAULT_DETAILS_PANEL_STATE : stored;
  const inWindow = (state: ThreadRightPanelState) =>
    poppedOut ? withoutConversationSurfaces(state) : state;
  const rightPanelState = panelStateWithDetails(inWindow(raw), placement === "tab");
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  const presence = usePanelPresence(
    rightPanelState.isOpen && activeThreadRef !== null,
    raw,
    panelAnimationsActive,
    activeThreadKey,
    panelAnimationDurationMs,
  );
  let renderedRightPanelState = presence.value === null ? null : rightPanelState;
  if (!rightPanelState.isOpen && presence.value) {
    const retained = inWindow(presence.value);
    // keep drawing details as it slides out on resize, or the launcher flashes in its place.
    const hidingDetails = offersDetails && raw.isOpen && retained.activeSurfaceId === "details";
    renderedRightPanelState = panelStateWithDetails(retained, placement === "tab" || hidingDetails);
  }
  return {
    placement,
    popoverOpen,
    rightPanelState,
    renderedRightPanelState,
    rightPanelPresent: presence.present,
    panelAnimationsActive,
    panelAnimationDurationMs,
  };
}

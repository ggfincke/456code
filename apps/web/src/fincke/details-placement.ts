// apps/web/src/fincke/details-placement.ts
// matches thread details to the panel layout of the window showing the chat
import { scopedThreadKey, scopeThreadRef } from "@456code/client-runtime/environment";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { readRightPanelLayout } from "../hooks/useRightPanelSheetLayout";
import type { RightPanelLayout } from "../rightPanelLayout";
import {
  selectThreadRightPanelState,
  type ThreadRightPanelState,
  useRightPanelStore,
  withoutConversationSurfaces,
} from "../rightPanelStore";

export { DEFAULT_DETAILS_PANEL_STATE } from "../rightPanelStore";

export type DetailsPlacement = "tab" | "popup";

export function detailsPlacement(layout: RightPanelLayout): DetailsPlacement {
  return layout === "beside" ? "tab" : "popup";
}

export function showsDefaultDetails(input: {
  stored: ThreadRightPanelState;
  dismissed: boolean;
  placement: DetailsPlacement;
  offersDetails: boolean;
}): boolean {
  return (
    input.offersDetails &&
    input.placement === "tab" &&
    !input.dismissed &&
    !input.stored.isOpen &&
    input.stored.surfaces.length === 0
  );
}

export function withoutDetailsSurface(state: ThreadRightPanelState): ThreadRightPanelState {
  const surfaces = state.surfaces.filter((surface) => surface.kind !== "details");
  if (surfaces.length === state.surfaces.length) return state;
  if (state.activeSurfaceId !== "details") return { ...state, surfaces };
  const { maximized: _maximized, ...rest } = state;
  return { ...rest, surfaces, isOpen: false, activeSurfaceId: null };
}

/** The stored panel as a chat draws it: Details is a tab only where the chat offers one. */
export function panelStateWithDetails(
  state: ThreadRightPanelState,
  offersTab: boolean,
): ThreadRightPanelState {
  if (!offersTab) return withoutDetailsSurface(state);
  // a narrow window opens the launcher when details is its only, hidden tab
  return state.activeSurfaceId === null &&
    state.surfaces.some((surface) => surface.kind === "details")
    ? { ...state, activeSurfaceId: "details" }
    : state;
}

export function shownPanelStateFor(
  ref: ScopedThreadRef | null,
  view: Window,
): ThreadRightPanelState {
  const stored = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
  const panel = view === globalThis.window ? stored : withoutConversationSurfaces(stored);
  if (!panel.surfaces.some((surface) => surface.kind === "details")) return panel;
  return panelStateWithDetails(panel, detailsPlacement(readRightPanelLayout(view)) === "tab");
}

/**
 * Panels are saved per machine, so a hidden right side would come back when a draft moves.
 * Whether it shows, and Details, move along. Other tabs stay with the machine they run on.
 */
export function carryDetailsPanel(draft: ScopedThreadRef, environmentId: EnvironmentId): void {
  if (draft.environmentId === environmentId) return;
  // a draft session also has a project id, which would win over the thread id in its key.
  const keyOn = (id: EnvironmentId) => scopedThreadKey(scopeThreadRef(id, draft.threadId));
  const fromKey = keyOn(draft.environmentId);
  const toKey = keyOn(environmentId);
  useRightPanelStore.setState((state) => {
    const source = state.byThreadKey[fromKey];
    const visibility = state.threadPanelVisibilityByThreadKey[fromKey];
    if (!source && !visibility) return state;
    const target = state.byThreadKey[toKey];
    const surfaces = [
      ...(source?.surfaces ?? []).filter((surface) => surface.kind === "details"),
      ...(target?.surfaces ?? []).filter((surface) => surface.kind !== "details"),
    ];
    const active = surfaces.find((surface) => surface.id === target?.activeSurfaceId);
    return {
      byThreadKey: {
        ...state.byThreadKey,
        [toKey]: {
          ...target,
          isOpen: source?.isOpen === true && surfaces.length > 0,
          activeSurfaceId: (active ?? surfaces[0])?.id ?? null,
          surfaces,
        },
      },
      threadPanelVisibilityByThreadKey: {
        ...state.threadPanelVisibilityByThreadKey,
        [toKey]: { inlineOpen: visibility?.inlineOpen ?? true, popoverOpen: false },
      },
    };
  });
}

export function openThreadDetails(ref: ScopedThreadRef, view: Window): void {
  const panels = useRightPanelStore.getState();
  if (detailsPlacement(readRightPanelLayout(view)) === "tab") panels.open(ref, "details");
  else panels.setThreadPanelOpen(ref, "popover", true);
}

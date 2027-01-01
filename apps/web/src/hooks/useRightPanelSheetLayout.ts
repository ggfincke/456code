import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

import { CHAT_COLUMN_MIN_WIDTH, PANEL_GAP, resolvePanelLayout } from "../fincke/panel-layout";
import { observeResize } from "../lib/observeResize";
import { useOwnerWindow } from "../lib/ownerWindow";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY, type RightPanelLayout } from "../rightPanelLayout";

// Element fullscreen grows the viewport to the screen. Switching layout then would remount
// the panel, and removing the fullscreen element (e.g. a video) makes the browser exit fullscreen.
// Kept per window, so a thread pop-out follows its own size. Only chat rows write it: a hidden
// thread stays mounted behind the list pages, whose narrower column gives other answers.
const layoutBeforeFullscreen = new WeakMap<Window, RightPanelLayout>();

function resolveLayout(view: Window, rowWidth: number, columnMinWidth: number): RightPanelLayout {
  if (view.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY).matches) return "sheet";
  const { fitsBeside } = resolvePanelLayout({
    windowWidth: view.innerWidth,
    rowWidth,
    columnMinWidth,
  });
  return fitsBeside ? "beside" : "over";
}

/** The icon strip plus the sidebar's committed width, not the one a drag or its slide shows. */
function leftColumnsWidth(view: Window): number {
  const wrapper = view.document.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]');
  if (!wrapper) return 0;
  const width = (name: string) => Number.parseFloat(wrapper.style.getPropertyValue(name)) || 0;
  const open = wrapper.dataset.sidebarState === "expanded";
  return width("--workbench-rail-width") + (open ? width("--sidebar-width") : 0);
}

function rememberLayout(view: Window, columnMinWidth: number, layout: RightPanelLayout) {
  if (columnMinWidth === CHAT_COLUMN_MIN_WIDTH) layoutBeforeFullscreen.set(view, layout);
}

function readWindowLayout(view: Window, columnMinWidth: number): RightPanelLayout {
  if (view.document.fullscreenElement) {
    const remembered =
      columnMinWidth === CHAT_COLUMN_MIN_WIDTH ? layoutBeforeFullscreen.get(view) : undefined;
    return remembered ?? "beside";
  }
  const rowWidth = view.innerWidth - leftColumnsWidth(view) - PANEL_GAP * 2;
  const layout = resolveLayout(view, rowWidth, columnMinWidth);
  rememberLayout(view, columnMinWidth, layout);
  return layout;
}

/** The layout a thread would get in this window, for callers that run without a mounted one. */
export function readRightPanelLayout(view: Window): RightPanelLayout {
  return readWindowLayout(view, CHAT_COLUMN_MIN_WIDTH);
}

function createRowLayout(row: HTMLElement, columnMinWidth: number) {
  const view = row.ownerDocument.defaultView ?? window;
  const listeners = new Set<() => void>();
  let layout: RightPanelLayout | null = null;
  let rowWidth = 0;
  let stopWatching: (() => void) | null = null;

  const watch = () => {
    const sidebar = row.closest<HTMLElement>('[data-slot="sidebar-wrapper"]');
    const update = () => {
      if (rowWidth <= 0 || view.document.fullscreenElement) return;
      // The row follows a sidebar drag live, so the answer waits for the release.
      if (sidebar?.dataset.sidebarDragState !== undefined) return;
      const next = resolveLayout(view, rowWidth, columnMinWidth);
      rememberLayout(view, columnMinWidth, next);
      if (next === layout) return;
      layout = next;
      for (const listener of listeners) listener();
    };
    // The last observed width can still be the fullscreen one, or that of an abandoned drag.
    const remeasure = () => {
      rowWidth = row.clientWidth;
      update();
    };
    const stopObserving = observeResize(row, (entries) => {
      rowWidth = entries.at(-1)?.contentRect.width ?? rowWidth;
      update();
    });
    // A release leaves the row at the width of the last drag frame, so no resize reports it.
    const dragObserver = new MutationObserver(remeasure);
    if (sidebar) {
      dragObserver.observe(sidebar, { attributeFilter: ["data-sidebar-drag-state"] });
    }
    const phone = view.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
    phone.addEventListener("change", update);
    view.document.addEventListener("fullscreenchange", remeasure);
    return () => {
      stopObserving();
      dragObserver.disconnect();
      phone.removeEventListener("change", update);
      view.document.removeEventListener("fullscreenchange", remeasure);
    };
  };

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      stopWatching ??= watch();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        stopWatching?.();
        stopWatching = null;
      };
    },
    getSnapshot: () => (layout ??= readWindowLayout(view, columnMinWidth)),
  };
}

const rowLayouts = new WeakMap<HTMLElement, Map<number, ReturnType<typeof createRowLayout>>>();

function rowLayoutOf(row: HTMLElement, columnMinWidth: number) {
  const byMinWidth = rowLayouts.get(row) ?? new Map<number, ReturnType<typeof createRowLayout>>();
  rowLayouts.set(row, byMinWidth);
  const known = byMinWidth.get(columnMinWidth);
  if (known) return known;
  const created = createRowLayout(row, columnMinWidth);
  byMinWidth.set(columnMinWidth, created);
  return created;
}

const subscribeToNothing = () => () => {};

/**
 * How the right panel shows in the row it shares with the chat, or with a page's list when that
 * passes its own minimum. Renders the caller only when the answer changes, not as the row
 * resizes. Without a row it answers for the window as a whole.
 */
export function useRightPanelLayout(
  row: HTMLElement | null,
  columnMinWidth = CHAT_COLUMN_MIN_WIDTH,
): RightPanelLayout {
  const view = useOwnerWindow();
  return useSyncExternalStore(
    row === null ? subscribeToNothing : rowLayoutOf(row, columnMinWidth).subscribe,
    () =>
      row === null
        ? readWindowLayout(view, columnMinWidth)
        : rowLayoutOf(row, columnMinWidth).getSnapshot(),
    () => "beside" as const,
  );
}

/**
 * Brings a page's list back from under its panel, with focus on the row that was open. The list
 * was inert, so the panel never learned that focus came from that row.
 */
export function uncoverList(list: HTMLElement | null, uncover: () => void): void {
  // Closing the panel clears the selection, so the row is found first.
  const target =
    list?.querySelector<HTMLElement>('[aria-current="true"]') ??
    list?.closest<HTMLElement>("[data-workspace-area]");
  flushSync(uncover);
  target?.focus();
}

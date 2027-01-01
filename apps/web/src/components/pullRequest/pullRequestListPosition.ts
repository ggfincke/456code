// apps/web/src/components/pullRequest/pullRequestListPosition.ts
// keeps the reader's place when the list moves between the page & the sidebar
import { focusWithoutRing } from "~/lib/workspaceFocus";

/** Row heights differ between the two, so a place is a row & how far it was from the top. */
export interface PullRequestListPosition {
  /** Null at the very top, above the first row. */
  readonly key: string | null;
  readonly offset: number;
  /** The row that had keyboard focus. */
  readonly focusedKey: string | null;
}

const ROW_SELECTOR = "[data-pull-request-key]";
const TOOLBAR_SELECTOR = "[data-pull-request-toolbar]";
// the rest of a long list mounts just after its first screenful.
const RESTORE_WINDOW_MS = 1_000;

const rowsOf = (scroller: HTMLElement) =>
  Array.from(scroller.querySelectorAll<HTMLElement>(ROW_SELECTOR));

const rowOf = (scroller: HTMLElement, key: string) =>
  rowsOf(scroller).find((row) => row.dataset.pullRequestKey === key);

/** Where rows come into view, which is below a toolbar that stays put. */
function viewTop(scroller: HTMLElement): number {
  const toolbar = scroller.querySelector(TOOLBAR_SELECTOR);
  const { top } = scroller.getBoundingClientRect();
  return toolbar === null ? top : Math.max(top, toolbar.getBoundingClientRect().bottom);
}

export function readPullRequestListPosition(scroller: HTMLElement): PullRequestListPosition {
  const active = scroller.ownerDocument.activeElement;
  const focusedRow = scroller.contains(active) ? active?.closest<HTMLElement>(ROW_SELECTOR) : null;
  const focusedKey = focusedRow?.dataset.pullRequestKey ?? null;
  if (scroller.scrollTop <= 0) return { key: null, offset: 0, focusedKey };
  const top = viewTop(scroller);
  const row = rowsOf(scroller).find((entry) => entry.getBoundingClientRect().bottom > top);
  return {
    key: row?.dataset.pullRequestKey ?? null,
    offset: row === undefined ? 0 : row.getBoundingClientRect().top - top,
    focusedKey,
  };
}

/** False while the rows it needs are still missing. */
function placeList(
  scroller: HTMLElement,
  position: PullRequestListPosition,
  openKey: string | null,
): boolean {
  const anchor = position.key === null ? null : rowOf(scroller, position.key);
  if (anchor) {
    scroller.scrollTop += anchor.getBoundingClientRect().top - viewTop(scroller) - position.offset;
  }
  const open = openKey === null ? null : rowOf(scroller, openKey);
  if (open) {
    const row = open.getBoundingClientRect();
    const top = viewTop(scroller);
    const { bottom } = scroller.getBoundingClientRect();
    if (row.top < top) scroller.scrollTop += row.top - top;
    else if (row.bottom > bottom) scroller.scrollTop += row.bottom - bottom;
  }
  const { activeElement, body } = scroller.ownerDocument;
  const focusKey = position.focusedKey ?? openKey;
  const focus = focusKey === null ? null : rowOf(scroller, focusKey);
  if (focus && (activeElement === null || activeElement === body)) {
    const button = focus.querySelector<HTMLElement>("button");
    if (button) focusWithoutRing(button);
  }
  return anchor !== undefined && open !== undefined && focus !== undefined;
}

/**
 * Puts the list back where it was, with the open pull request in view. Rows that mount late get
 * another try until the reader takes over. Returns how to stop.
 */
export function restorePullRequestListPosition(
  scroller: HTMLElement,
  position: PullRequestListPosition,
  openKey: string | null,
): () => void {
  const stopping = new AbortController();
  const stop = () => stopping.abort();
  let frame = 0;
  // Rows off screen only have an estimated height, so placing one brings others to their real
  // height and moves it. Place again until a frame changes nothing.
  const settle = () => {
    const before = scroller.scrollTop;
    placeList(scroller, position, openKey);
    if (Math.abs(scroller.scrollTop - before) < 1) stop();
    else frame = requestAnimationFrame(settle);
  };
  const place = () => {
    if (!placeList(scroller, position, openKey)) return false;
    observer.disconnect();
    frame = requestAnimationFrame(settle);
    return true;
  };
  const observer = new MutationObserver(place);
  const timer = setTimeout(stop, RESTORE_WINDOW_MS);
  stopping.signal.addEventListener("abort", () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  });
  for (const type of ["wheel", "pointerdown", "touchstart", "keydown"]) {
    scroller.ownerDocument.addEventListener(type, stop, {
      capture: true,
      passive: true,
      signal: stopping.signal,
    });
  }
  if (!place()) observer.observe(scroller, { childList: true, subtree: true });
  return stop;
}

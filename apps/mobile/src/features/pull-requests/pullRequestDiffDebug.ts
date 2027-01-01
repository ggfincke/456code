import type { RefObject } from "react";

import {
  isNativeReviewDiffDrawEvent,
  type NativeReviewDiffViewHandle,
  type NativeReviewDiffViewProps,
} from "../diffs/nativeReviewDiffSurface";

/** How many rows stay in view above a linked line. */
export const PULL_REQUEST_DIFF_LEAD_ROWS = 3;

export function pullRequestDiffInitialPosition(
  targetFileId: string | undefined,
  focusIndex: number,
  /** Links followed so far. Native ignores a row it already opened at, so odd and even turns
   * open at odd and even rows. */
  linkTurn = 0,
): Pick<NativeReviewDiffViewProps, "initialRowIndex" | "initialFileId"> {
  const row = Math.max(0, focusIndex - PULL_REQUEST_DIFF_LEAD_ROWS);
  // Explicit empty values also clear a previous destination on a reused native view.
  return {
    initialRowIndex: focusIndex >= 0 ? Math.max(0, row - ((row + linkTurn) % 2)) : -1,
    initialFileId: focusIndex >= 0 ? "" : (targetFileId ?? ""),
  };
}

export function handlePullRequestDiffDebugEvent(
  event: Parameters<NonNullable<NativeReviewDiffViewProps["onDebug"]>>[0],
  input: {
    readonly rowCount: number;
    /** The last row native can draw: a folded final file ends at its header. */
    readonly lastShownRowIndex: number;
    readonly targetFileId: string | undefined;
    readonly focusIndex: number;
    readonly isIos: boolean;
    readonly nativeView: RefObject<NativeReviewDiffViewHandle | null>;
    readonly jumpStarted: () => boolean;
    readonly setJumpStarted: (started: boolean) => void;
    readonly onDebug: NonNullable<NativeReviewDiffViewProps["onDebug"]>;
    readonly loadMore: () => void;
  },
) {
  const drawn = isNativeReviewDiffDrawEvent(event.nativeEvent);
  // Delivery outcomes and content mounts must reach the bridge even before rows decode.
  if (!drawn) input.onDebug(event);
  const decoded =
    event.nativeEvent.message === "rows-decoded" && event.nativeEvent.rows === input.rowCount;
  if (!drawn && !decoded) return;
  // Filtering replaces the native row payload asynchronously. Old draw events
  // must not consume the file jump or highlight the new payload's row indices.
  if (
    typeof event.nativeEvent.totalRows === "number" &&
    event.nativeEvent.totalRows !== input.rowCount
  )
    return;
  if (drawn) input.onDebug(event);
  if (
    input.targetFileId &&
    !input.jumpStarted() &&
    input.nativeView.current &&
    (!input.isIos || decoded)
  ) {
    input.setJumpStarted(true);
    if (input.focusIndex >= 0) return;
    void input.nativeView.current.scrollToFile(input.targetFileId, false).catch(() => {
      input.setJumpStarted(false);
    });
    return;
  }
  if (!drawn) return;
  const lastRow = event.nativeEvent.lastRowIndex;
  if (
    typeof lastRow === "number" &&
    lastRow >= Math.min(input.rowCount - 40, input.lastShownRowIndex)
  )
    input.loadMore();
}

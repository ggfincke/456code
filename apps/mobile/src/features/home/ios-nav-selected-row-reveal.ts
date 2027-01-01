// apps/mobile/src/features/home/ios-nav-selected-row-reveal.ts
// scrolls the open thread's row back into the list after a fold, a rotation or a link

import type { LegendListRef } from "@legendapp/list/react-native";
import { useEffect, useRef, type RefObject } from "react";

// the list measures itself again after the new layout commits; until then its height is the old one
const LAYOUT_SETTLE_MS = 250;

/**
 * Reveals the row once per change of thread or layout, & only if it is off screen. Returns a
 * cancel for when the user scrolls: from then on the list stays where they put it.
 */
export function useSelectedRowReveal(input: {
  readonly listRef: RefObject<LegendListRef | null>;
  /** The selected row's key in the list's data, null when none is selected or listed. */
  readonly rowKey: string | null;
  readonly threadKey: string | null;
  /** Changes when the list's own space does. */
  readonly layoutKey: string;
  /** Whether the list shows on screen with its usual rows. A reveal waits until it does. */
  readonly ready: boolean;
  readonly bottomClearance: number;
}): () => void {
  const { listRef, rowKey, threadKey, layoutKey, ready, bottomClearance } = input;
  const selection = threadKey === null ? null : JSON.stringify([threadKey, layoutKey]);
  const pendingRef = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- arms one native scroll per thread or layout change; a row that is listed later must not arm it again
  useEffect(() => {
    pendingRef.current = selection;
  }, [selection]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list, which has no position to derive until it has laid out
  useEffect(() => {
    if (!ready || rowKey === null || selection === null || pendingRef.current !== selection) return;
    const timer = setTimeout(() => {
      const list = listRef.current;
      if (!list || pendingRef.current !== selection) return;
      const index = list
        .getState()
        .data.findIndex((row: { readonly key: string }) => row.key === rowKey);
      if (index < 0) return;
      pendingRef.current = null;
      void list.scrollIndexIntoView({
        index,
        animated: false,
        viewportMargin: { end: bottomClearance },
      });
    }, LAYOUT_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [listRef, rowKey, selection, ready, bottomClearance]);
  return () => {
    pendingRef.current = null;
  };
}

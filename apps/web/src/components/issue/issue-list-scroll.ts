// apps/web/src/components/issue/issue-list-scroll.ts
// restore the full list and its narrower queue as the sidebar portal moves
import { useLayoutEffect, useRef } from "react";

import { LRUCache } from "~/lib/lruCache";
import { holdScrollTop } from "../pullRequest/holdLinkedNodeInView";

const positions = new LRUCache<number>(32, 128 * 1024);

export function useIssueListScroll(
  listKey: string,
  mode: "full" | "queue" | "panel",
  selectedUrl: string | null,
) {
  const scroller = useRef<HTMLDivElement>(null);
  const previousRow = useRef<string | null>(null);

  const attach = (node: HTMLDivElement) => {
    scroller.current = node;
    const queue = node.hasAttribute("data-issue-queue");
    const key = queue ? `queue:${listKey}` : listKey;
    const top = positions.get(key) ?? 0;
    let restoring = top > 0 && !queue;
    const save = () => {
      if (!restoring) positions.set(key, node.scrollTop, 8 + key.length * 2);
    };
    // the queue has a fixed toolbar and shorter rows, so its offset differs from the page's
    const release = restoring
      ? holdScrollTop(node, top, () => {
          restoring = false;
        })
      : null;
    if (!restoring) node.scrollTop = top;
    node.addEventListener("scroll", save);
    return () => {
      node.removeEventListener("scroll", save);
      release?.();
      scroller.current = null;
    };
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow selection into the queue and return focus after the full list remounts
  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    if (mode !== "full") {
      previousRow.current ??= selectedUrl;
      if (mode !== "queue") return;
      const row = node.querySelector<HTMLElement>('[aria-current="true"]');
      row?.scrollIntoView({ block: "nearest" });
      if (document.activeElement === document.body) row?.focus({ preventScroll: true });
    } else if (previousRow.current !== null) {
      const row = node.querySelector<HTMLElement>(
        `[data-sidebar-row="${CSS.escape(`issue:${previousRow.current}`)}"]`,
      );
      previousRow.current = null;
      row?.focus({ preventScroll: true });
    }
  }, [mode, selectedUrl]);
  return attach;
}

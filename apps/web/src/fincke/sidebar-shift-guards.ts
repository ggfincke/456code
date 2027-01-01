// apps/web/src/fincke/sidebar-shift-guards.ts
// runs the flat list's shift guard on every list & header of the nested projects sidebar
import { createSidebarShiftGuard } from "../components/Sidebar.shiftGuard";

/**
 * Guards each `[data-shift-list]` in `root` as a list of its own.
 *
 * Mark only positioned elements w/ no positioned element between them and `root`, or a shift
 * above them goes unseen. Start each w/ a hidden child: a list that was empty counts as unmoved.
 */
export function createSidebarShiftGuards(root: HTMLElement) {
  const guards = new Map<HTMLElement, ReturnType<typeof createSidebarShiftGuard>>();
  const update = () => {
    for (const [list, guard] of guards) {
      if (root.contains(list)) {
        guard.update();
      } else {
        guard.dispose();
        guards.delete(list);
      }
    }
    for (const list of root.querySelectorAll<HTMLElement>("[data-shift-list]")) {
      if (!guards.has(list)) guards.set(list, createSidebarShiftGuard(list));
    }
  };
  update();
  return {
    /** Call after each commit that can move rows. */
    update,
    dispose() {
      for (const guard of guards.values()) guard.dispose();
      guards.clear();
    },
  };
}

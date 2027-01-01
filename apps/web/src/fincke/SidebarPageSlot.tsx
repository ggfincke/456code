// apps/web/src/fincke/SidebarPageSlot.tsx
// lets a page draw its left panel over the thread sidebar, which stays mounted for its shortcuts
import { useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useSidebar } from "../components/ui/sidebar";
import { cn } from "../lib/utils";
import { WORKBENCH_SIDEBAR_PANEL_CLASS } from "./workbenchFrame";

/** What AppSidebarLayout hides under a page: all of the thread sidebar but its header. */
const COVERED_SELECTOR = "[data-sidebar-folder-drop] > :not(:first-child)";

interface OpenPage {
  readonly label: string;
}

let host: HTMLElement | null = null;
let openPages: readonly OpenPage[] = [];
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function attachHost(node: HTMLElement | null) {
  host = node;
  notify();
  return () => {
    host = null;
    notify();
  };
}

function openPage(label: string) {
  const page: OpenPage = { label };
  openPages = [...openPages, page];
  notify();
  return () => {
    openPages = openPages.filter((candidate) => candidate !== page);
    notify();
  };
}

/** The label of the page that has the sidebar, also while the sidebar is collapsed. */
export function useSidebarPageLabel(): string | null {
  return useSyncExternalStore(subscribe, () => openPages.at(-1)?.label ?? null);
}

/** Mounted once by AppSidebarLayout, over the thread sidebar's panel. */
export function SidebarPageSlotHost(): ReactNode {
  const { isMobile, open } = useSidebar();
  const covered = useSidebarPageLabel() !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves browser focus off a thread row before the page hides it
  useLayoutEffect(() => {
    if (covered && document.activeElement?.closest(COVERED_SELECTOR)) {
      host?.focus({ preventScroll: true });
    }
  }, [covered]);

  if (isMobile) return null;
  return (
    <div
      // Without a host, pages draw their fallback instead.
      ref={open ? attachHost : null}
      hidden={!covered}
      tabIndex={-1}
      data-sidebar-page-slot=""
      className={cn(
        WORKBENCH_SIDEBAR_PANEL_CLASS,
        "absolute inset-x-0 top-(--workbench-header-height) bottom-0 -outline-offset-2 outline-ring not-focus-visible:outline-hidden focus-visible:outline-2 [&[hidden]]:hidden",
      )}
    />
  );
}

/**
 * Draws `children` into the sidebar while mounted. Where the sidebar is a sheet (under 768px)
 * or collapsed, `fallback` is drawn in place instead.
 */
export function SidebarPageSlot({
  children,
  fallback = null,
  label,
}: {
  children: ReactNode;
  fallback?: ReactNode;
  label: string;
}): ReactNode {
  const target = useSyncExternalStore(subscribe, () => host);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- claims the sidebar before paint, so switching pages never shows the threads
  useLayoutEffect(() => openPage(label), [label]);
  return target ? createPortal(children, target) : fallback;
}

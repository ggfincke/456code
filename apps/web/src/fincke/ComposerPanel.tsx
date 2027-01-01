// apps/web/src/fincke/ComposerPanel.tsx
// the card composer controls open, w/ a title row & rows of settings below it
import type { ComponentProps, ReactNode } from "react";
import { useRef, useState } from "react";

import { PopoverPopup } from "../components/ui/popover";

const PANEL_GAP = 4;

/**
 * Edits resize both the trigger and the panel, so the panel keeps the corner it opened at and only
 * its bottom edge moves. A new window size places it again.
 */
export function usePanelCorner() {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const heldRef = useRef<{ panel: HTMLElement; window: string; corner: DOMRect }>(null);
  const [anchor] = useState(() => ({
    getBoundingClientRect: () => {
      const size = `${window.innerWidth}x${window.innerHeight}`;
      const panel = panelRef.current;
      const held = heldRef.current;
      // Every opening mounts a new panel, so a corner from the last one never carries over.
      if (held && held.panel === panel && held.window === size) return held.corner;
      const trigger = triggerRef.current?.getBoundingClientRect() ?? new DOMRect();
      if (!panel) return trigger;
      const above = trigger.top - PANEL_GAP - panel.offsetHeight;
      const below = trigger.bottom + PANEL_GAP;
      const y =
        above >= PANEL_GAP || trigger.top > window.innerHeight - trigger.bottom
          ? Math.max(PANEL_GAP, above)
          : below;
      const corner = new DOMRect(trigger.x, y, trigger.width, 0);
      heldRef.current = { panel, window: size, corner };
      return corner;
    },
  }));
  return { triggerRef, panelRef, anchor };
}

export function ComposerPanelPopup({
  title,
  headerEnd,
  children,
  ...popup
}: Omit<ComponentProps<typeof PopoverPopup>, "title" | "children"> & {
  title: ReactNode;
  headerEnd?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PopoverPopup
      {...popup}
      align="start"
      sideOffset={0}
      collisionAvoidance={{ side: "none", align: "shift" }}
      className="w-100 max-w-[calc(100vw-2rem)] before:hidden"
      padding="none"
      contentResizes
      touchBackdrop
    >
      <div className="flex max-h-(--available-height) flex-col">
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/70 ps-3 pe-2 text-sm font-medium">
          {title}
          {headerEnd}
        </div>
        <div className="min-h-0 divide-y divide-border/50 overflow-y-auto">{children}</div>
      </div>
    </PopoverPopup>
  );
}

/** One setting: its title and control on a line, what the choice means below. */
export function ComposerPanelRow({
  title,
  description,
  control,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-1 px-3 py-2.5">
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm">{title}</span>
        <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          {control}
        </div>
      </div>
      {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      {children}
    </div>
  );
}

// apps/web/src/fincke/ComposerPanel.tsx
// the card composer controls open, w/ a title row & rows of settings below it
import type { ComponentProps, ReactNode } from "react";

import { PopoverPopup } from "../components/ui/popover";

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
      side="top"
      collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "none" }}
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

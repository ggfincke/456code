// apps/web/src/fincke/PanelTitleTab.tsx
// joins the open panel's title to its canvas across the toolbar divider
import type { ReactNode } from "react";

export function PanelTitleTab({
  icon,
  children,
  status,
}: {
  icon: ReactNode;
  children: ReactNode;
  status: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center text-sm font-medium text-foreground max-md:flex-1 md:-mb-px md:-ml-px md:max-w-56 md:gap-1.75 md:self-stretch md:border-x md:border-(--frame-border) md:bg-background md:px-2.75 md:text-xs md:font-normal">
      {icon ? <span className="hidden shrink-0 md:inline-flex">{icon}</span> : null}
      {children}
      {status ? (
        <span className="hidden shrink-0 empty:hidden md:inline-flex">{status}</span>
      ) : null}
    </div>
  );
}

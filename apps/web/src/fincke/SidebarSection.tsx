// apps/web/src/fincke/SidebarSection.tsx
// a sidebar group: one header line w/ a chevron, a name & a count or short note, then its rows
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../lib/utils";
import { NeedsYouCount } from "./NeedsYouCount";

const COUNT_CLASS =
  "shrink-0 rounded-full px-1.5 font-mono text-3xs leading-4 font-medium tabular-nums";

export function SidebarSectionCount(props: { children: ReactNode }) {
  return (
    <span className={cn(COUNT_CLASS, "bg-sidebar-foreground/10 text-sidebar-foreground")}>
      {props.children}
    </span>
  );
}

/** For threads that wait on the user, which have to show on a folded section too. */
export function SidebarSectionAttentionCount(props: { count: number }) {
  return (
    <NeedsYouCount
      className={cn(COUNT_CLASS, "bg-(--fincke-yellow,var(--warning)) text-black")}
      count={props.count}
    />
  );
}

export function SidebarSection(props: {
  /** This header's id for arrow-key navigation, e.g. `section:needs-you`. */
  rowKey: string;
  label: string;
  size?: "default" | "lg";
  expanded: boolean;
  onToggle: () => void;
  trailing?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={props.label}
      className="min-w-0 border-t border-(--frame-border) group-data-[collapsible=icon]:hidden"
    >
      <h3>
        <button
          type="button"
          data-sidebar-row={props.rowKey}
          data-thread-selection-safe
          aria-expanded={props.expanded}
          onClick={props.onToggle}
          className={cn(
            "flex w-full min-w-0 cursor-pointer items-center gap-2 px-3 text-left font-semibold text-sidebar-foreground outline-hidden hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-11",
            props.size === "lg" ? "h-8 text-sm" : "h-7 text-xs",
          )}
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 shrink-0 text-icon-muted", props.expanded && "rotate-90")}
          />
          <span className="flex-1 whitespace-nowrap">{props.label}</span>
          {props.trailing}
        </button>
      </h3>
      {props.expanded ? props.children : null}
    </section>
  );
}

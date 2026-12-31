import { X } from "lucide-react";
import type { ReactNode } from "react";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

interface PanelTabCloseButtonProps {
  /** Touch has no hover to show the X, so only the active tab's icon closes it there. */
  active: boolean;
  children: ReactNode;
  label: string;
  onClick: () => void;
  tooltip?: string;
}

export function PanelTabCloseButton({
  active,
  children,
  label,
  onClick,
  tooltip,
}: PanelTabCloseButtonProps) {
  const button = (
    <button
      type="button"
      className={cn(
        "cursor-pointer group/close relative flex size-4 shrink-0 items-center justify-center rounded-sm hover:bg-muted",
        !active && "pointer-coarse:pointer-events-none",
      )}
      aria-label={label}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onClick}
    >
      <span
        className={cn(
          "relative flex size-3 items-center justify-center group-hover/tab:hidden group-focus-visible/close:hidden",
          active && "pointer-coarse:hidden",
        )}
      >
        {children}
      </span>
      <X
        className={cn(
          "hidden size-3 group-hover/tab:block group-focus-visible/close:block",
          active && "pointer-coarse:block",
        )}
      />
    </button>
  );

  if (!tooltip) return button;

  return <SharedTooltipTrigger render={button} label={tooltip} />;
}

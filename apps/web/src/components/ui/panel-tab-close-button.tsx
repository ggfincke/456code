import { X } from "lucide-react";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

interface PanelTabCloseButtonProps {
  /** Shown when active or on hover; inactive tabs overlay it on the right so they keep their width. */
  active: boolean;
  label: string;
  onClick: () => void;
  tooltip?: string;
}

export function PanelTabCloseButton({ active, label, onClick, tooltip }: PanelTabCloseButtonProps) {
  const button = (
    <button
      type="button"
      tabIndex={-1}
      className={cn(
        "flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground",
        active
          ? "relative"
          : "pointer-events-none absolute right-0.5 bg-background opacity-0 group-hover/tab:pointer-events-auto group-hover/tab:opacity-100 pointer-coarse:hidden",
      )}
      aria-label={label}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => {
        event.stopPropagation();
        event.preventDefault();
      }}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <X aria-hidden className="size-3.5" />
    </button>
  );

  if (!tooltip) return button;

  return <SharedTooltipTrigger render={button} label={tooltip} />;
}

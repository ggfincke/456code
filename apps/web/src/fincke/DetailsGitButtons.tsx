// apps/web/src/fincke/DetailsGitButtons.tsx
// draws the commit and pull request buttons in thread details
import { useState, type MouseEvent, type ReactNode } from "react";

import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_LABEL_CLASS } from "~/components/chat/threadDetailsPanelStyles";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

export function DetailsGitButton(props: {
  /** main joins the menu arrow on its right; pullRequest stands alone. */
  part: "main" | "pullRequest";
  icon: ReactNode;
  label: string;
  /** What a press does, in full. Contains the label. */
  title: string;
  /** Keeps the button focusable, so the reason can be read. */
  disabledReason: string | null;
  onClick: (event: MouseEvent<HTMLElement>) => void;
}): ReactNode {
  const { part, icon, label, title, disabledReason, onClick } = props;
  const [hintOpen, setHintOpen] = useState(false);
  const disabled = disabledReason !== null;
  return (
    <Tooltip open={hintOpen} onOpenChange={setHintOpen}>
      <TooltipTrigger
        closeOnClick={!disabled}
        render={
          <ThreadDetailsControl
            data-toolbar-control=""
            part={part === "main" ? "primary" : "row"}
            className={
              part === "main" ? "justify-center" : "ms-2 w-auto max-w-1/2 shrink justify-center"
            }
            aria-label={title}
            aria-disabled={disabled || undefined}
            aria-description={disabledReason ?? undefined}
            // touch has no hover, so a tap on a disabled button shows why
            onClick={(event) => (disabled ? setHintOpen(true) : onClick(event))}
          />
        }
      >
        <span aria-hidden className="contents [&_svg]:text-muted-foreground">
          {icon}
        </span>
        <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>{label}</span>
      </TooltipTrigger>
      <TooltipPopup side="bottom" describesTrigger={false}>
        {disabledReason ?? title}
      </TooltipPopup>
    </Tooltip>
  );
}

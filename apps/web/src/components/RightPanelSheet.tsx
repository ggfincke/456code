import { T, useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { type ReactNode } from "react";

import { Button } from "./ui/button";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "./ui/sheet";

export function RightPanelSheet(props: {
  animationDurationMs: number;
  children: ReactNode;
  open: boolean;
  onClose: () => void;
  /** What waits in the chat under this sheet. Shows a labelled way back to it. */
  pendingRequest?: "approval" | "question" | "both" | null;
  /** Closes the sheet and focuses the waiting card. Without it the button only closes the sheet. */
  onReturnToPending?: () => void;
}) {
  const gt = useGT();
  const pendingRequest = props.pendingRequest ?? null;
  return (
    <Sheet
      open={props.open}
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        // Base UI's dismiss handler fires on held Esc repeats after a nested popup closes.
        if (eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
          return eventDetails.cancel();
        }
        props.onClose();
      }}
    >
      <SheetPopup
        transitionDurationMs={props.animationDurationMs}
        side="right"
        showCloseButton={false}
        keepMounted
        className="w-[min(42vw,28rem)] min-w-80 max-w-[28rem] max-[760px]:w-[min(88vw,24rem)] max-[760px]:min-w-0 wco:mt-(--workspace-topbar-height) wco:h-[calc(100%-var(--workspace-topbar-height))] wco:max-h-[calc(100%-var(--workspace-topbar-height))]"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>
            <T>Workspace panel</T>
          </SheetTitle>
        </SheetHeader>
        {pendingRequest === null ? null : (
          <div className="flex shrink-0 items-center border-b border-border p-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={props.onReturnToPending ?? props.onClose}
              data-sheet-pending={pendingRequest}
            >
              <ArrowLeftIcon />
              {pendingRequest === "both"
                ? gt`Approval and question waiting`
                : pendingRequest === "approval"
                  ? gt`Approval waiting`
                  : gt`Question waiting`}
            </Button>
          </div>
        )}
        {props.children}
      </SheetPopup>
    </Sheet>
  );
}

// apps/web/src/fincke/PlanImplementButtons.tsx
// the composer's pill on a ready plan: implement it, or set up a fan-out that does
import { fanOutAggressionLabel, fanOutWorkingNow } from "@t3tools/client-runtime/fan-out";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { FanOutLineup } from "@t3tools/contracts/fanOut";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { T, useGT, useMessages } from "gt-react";
import { SplitIcon } from "lucide-react";
import type { MouseEventHandler, PointerEventHandler } from "react";

import { SendArrowIcon } from "../components/chat/SendArrowIcon";
import { Spinner } from "../components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "../lib/utils";
import { useFanOutLineupCatalog } from "./fanOutLineupCatalog";

/** What "Fan out" on a ready plan starts from, shown before it is pressed. */
export interface PlanFanOut {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly lineup: FanOutLineup;
  /** The composer's own model, which implements the plan alone or leads the fan-out. */
  readonly lead: ModelSelection;
}

const halfClassName =
  "flex w-10 cursor-pointer items-center justify-center bg-message-action text-message-action-foreground outline-none hover:bg-message-action-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none sm:w-9 [&_svg]:pointer-events-none";

export function PlanImplementButtons({
  fanOut,
  disabled,
  busy,
  onPointerDown,
  onImplement,
  onFanOut,
}: {
  fanOut: PlanFanOut;
  disabled: boolean;
  busy: boolean;
  onPointerDown?: PointerEventHandler<HTMLButtonElement> | undefined;
  onImplement: MouseEventHandler<HTMLButtonElement>;
  onFanOut: MouseEventHandler<HTMLButtonElement>;
}) {
  const gt = useGT();
  return (
    <div
      role="group"
      aria-label={gt`Implement plan`}
      className={cn(
        "flex h-9 shrink-0 overflow-hidden rounded-full shadow-xs shadow-message-action/24 sm:h-8",
        disabled && "opacity-64 shadow-none",
      )}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="submit"
              className={halfClassName}
              onPointerDown={onPointerDown}
              onClick={onImplement}
              disabled={disabled}
              aria-label={busy ? gt`Sending...` : gt`Implement`}
              aria-busy={busy || undefined}
            />
          }
        >
          {busy ? <Spinner size="sm" aria-hidden="true" /> : <SendArrowIcon />}
        </TooltipTrigger>
        <TooltipPopup>
          <ImplementHint fanOut={fanOut} />
        </TooltipPopup>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              className={cn(halfClassName, "border-s border-message-action-foreground/20")}
              onPointerDown={onPointerDown}
              onClick={onFanOut}
              disabled={disabled}
              aria-label={gt`Implement with fan-out`}
              aria-haspopup="dialog"
            />
          }
        >
          <SplitIcon className="size-4" aria-hidden="true" />
        </TooltipTrigger>
        <TooltipPopup>
          <FanOutHint fanOut={fanOut} />
        </TooltipPopup>
      </Tooltip>
    </div>
  );
}

function ImplementHint({ fanOut }: { fanOut: PlanFanOut }) {
  const { describe } = useFanOutLineupCatalog(fanOut.environmentId, fanOut.projectId);
  return (
    <>
      <div>
        <T context="verb, builds the plan">Implement</T>
      </div>
      <div className="text-muted-foreground">{describe(fanOut.lead).nameWithEffort}</div>
    </>
  );
}

function FanOutHint({ fanOut }: { fanOut: PlanFanOut }) {
  const gt = useGT();
  const m = useMessages();
  const { describe, source } = useFanOutLineupCatalog(fanOut.environmentId, fanOut.projectId);
  const { lineup } = fanOut;
  const workers = fanOutWorkingNow(lineup, source);
  return (
    <>
      <div>
        <T context="verb, builds the plan with several agents">Fan out</T>
      </div>
      <div className="text-muted-foreground">
        {[
          fanOutAggressionLabel(lineup.aggression, m),
          workers.map((worker) => describe(worker).nameWithEffort).join(" + ") || gt`no model`,
        ].join(" · ")}
      </div>
    </>
  );
}

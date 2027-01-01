// apps/web/src/fincke/FanOutChip.tsx
// the composer's `$fan-out` chip, which sums up the lineup & opens its editor
import {
  fanOutAggressionLabel,
  fanOutReviewModel,
  fanOutWorkingNow,
} from "@456code/client-runtime/fan-out";
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import type { FanOutLineup } from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { mostlyFanOutModel, sameFanOutModel } from "@456code/shared/fanOut";
import { T, useGT, useMessages } from "gt-react";
import { ArrowRightIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";

import { composerFloatingLayerProps } from "../components/chat/composerEventScope";
import { Popover, PopoverTrigger } from "../components/ui/popover";
import { useNowMinute } from "../hooks/useNowMinute";
import { cn } from "../lib/utils";
import type { ProviderInstanceEntry } from "../providerInstances";
import { useFanOutLineupCatalog } from "./fanOutLineupCatalog";
import { FanOutModelIcon } from "./FanOutLineupModelControls";
import { type FanOutDraftSwitch, FanOutLineupPopup } from "./FanOutLineupPopup";

export function FanOutChip({
  lineup,
  onChange,
  environmentId,
  projectId = null,
  anchor,
  open,
  onOpenChange,
  armed,
  blockedReason,
  onArmedChange,
}: FanOutDraftSwitch & {
  lineup: FanOutLineup;
  onChange: (lineup: FanOutLineup) => void;
  environmentId: EnvironmentId;
  projectId?: ProjectId | null;
  anchor: RefObject<HTMLDivElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const catalog = useFanOutLineupCatalog(environmentId, projectId);
  const now = Date.parse(`${useNowMinute()}:00Z`);

  const source = { ...catalog.source, now };

  const workers = fanOutWorkingNow(lineup, source);
  const mostly = mostlyFanOutModel(lineup);
  const [first] = workers;
  const mostlyFirst =
    workers.length > 1 && first && mostly !== null && sameFanOutModel(first, mostly);
  const shown = (selection: ModelSelection | undefined) => {
    const described = selection && catalog.describe(selection);
    return {
      active: described?.offered === true,
      entry: described?.entry,
      model: described?.nameWithEffort ?? gt`no model`,
    };
  };
  const review = (role: "crossCheck" | "finalReview") => {
    const check = role === "crossCheck";
    if (!lineup[role].enabled) return { text: check ? gt`no check` : gt`final off` };
    const { model, ...stage } = shown(fanOutReviewModel(lineup, role, source));
    return { ...stage, text: check ? gt`${{ model }} check` : gt`${{ model }} final` };
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-composer-shortcut="composer.fanOut"
            className="flex max-w-full min-w-0 cursor-pointer flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md border border-(--fan-out-accent)/40 bg-(--fan-out-accent)/10 px-2 py-1 text-start text-xs outline-none [--fan-out-accent:var(--fincke-purple,var(--context-chip-skill))] hover:bg-(--fan-out-accent)/20 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-(--fan-out-accent)/20"
          />
        }
      >
        <span className="font-medium text-(--fan-out-accent)">
          {armed ? <T>Fan-out</T> : <T>Fan-out, off</T>}
        </span>
        <span aria-hidden="true" className="text-muted-foreground">
          ·
        </span>
        <span>{fanOutAggressionLabel(lineup.aggression, m)}</span>
        <span aria-hidden="true" className="text-muted-foreground">
          ·
        </span>
        {(first ? workers : [undefined]).map((selection, index) => {
          const { model, ...stage } = shown(selection);
          return (
            <ChipStage key={selection ? JSON.stringify(selection) : "none"} {...stage} text={model}>
              {index > 0 ? (
                <span aria-hidden="true" className="me-0.5 shrink-0 text-muted-foreground">
                  +
                </span>
              ) : lineup.sharing?.weights ? (
                <span className="shrink-0">{lineup.sharing.weights.join(":")}</span>
              ) : mostlyFirst ? (
                <span className="shrink-0">
                  <T context="this model gets most of the units">mostly</T>
                </span>
              ) : null}
            </ChipStage>
          );
        })}
        {(["crossCheck", "finalReview"] as const).map((role) => (
          <ChipStage key={role} {...review(role)}>
            <ArrowRightIcon
              aria-hidden="true"
              className="me-0.5 size-3 shrink-0 text-muted-foreground"
            />
          </ChipStage>
        ))}
      </PopoverTrigger>
      <FanOutLineupPopup
        {...composerFloatingLayerProps}
        anchor={anchor}
        armed={armed}
        blockedReason={blockedReason}
        onArmedChange={onArmedChange}
        lineup={lineup}
        onChange={onChange}
        environmentId={environmentId}
        projectId={projectId}
      />
    </Popover>
  );
}

function ChipStage({
  active = false,
  entry,
  text,
  children,
}: {
  /** False mutes a stage that is off or has no usable model. */
  active?: boolean;
  entry?: ProviderInstanceEntry | undefined;
  text: string;
  /** What joins it to the stage before. */
  children?: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full min-w-0 items-center gap-1",
        !active && "text-muted-foreground",
      )}
    >
      {children}
      <FanOutModelIcon entry={entry} />
      <span className="min-w-0 truncate">{text}</span>
    </span>
  );
}

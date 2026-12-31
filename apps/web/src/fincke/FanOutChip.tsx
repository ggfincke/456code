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
import { mostlyFanOutModel, sameFanOutModel, withFanOutModelSet } from "@456code/shared/fanOut";
import { T, useGT, useMessages } from "gt-react";
import { ArrowRightIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { composerFloatingLayerProps } from "../components/chat/composerEventScope";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { ComposerHandleContext } from "../composerHandleContext";
import { useNowMinute } from "../hooks/useNowMinute";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import type { ProviderInstanceEntry } from "../providerInstances";
import { useFanOutLineupCatalog } from "./fanOutLineupCatalog";
import { FanOutLineupFields } from "./FanOutLineupFields";
import { FanOutModelIcon } from "./FanOutLineupModelControls";
import { FanOutRecentMenu } from "./FanOutRecentMenu";
import { useFanOutModels, useFanOutSharing } from "./fanOutState";

const PANEL_GAP = 4;

export function FanOutChip({
  lineup,
  onChange,
  environmentId,
  projectId = null,
  defaultOpen = false,
  onClose,
}: {
  lineup: FanOutLineup;
  onChange: (lineup: FanOutLineup) => void;
  environmentId: EnvironmentId;
  projectId?: ProjectId | null;
  defaultOpen?: boolean;
  onClose?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const catalog = useFanOutLineupCatalog(environmentId, projectId);
  const now = Date.parse(`${useNowMinute()}:00Z`);

  const source = { ...catalog.source, now };
  const sharing = useFanOutSharing(environmentId);
  const recent = useFanOutModels(environmentId, true)?.recent ?? [];
  const savedWorkers = useEnvironmentSettings(environmentId).fanOutLineup.workers;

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

  // edits resize both the chip & the panel, so the panel keeps the corner it opened at & only
  // its bottom edge moves; a new window size places it again
  const chipRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const heldRef = useRef<{ window: string; corner: DOMRect }>(null);
  const [anchor] = useState(() => ({
    getBoundingClientRect: () => {
      const size = `${window.innerWidth}x${window.innerHeight}`;
      if (heldRef.current?.window === size) return heldRef.current.corner;
      const chip = chipRef.current?.getBoundingClientRect() ?? new DOMRect();
      const height = panelRef.current?.offsetHeight;
      if (height === undefined) return chip;
      const above = chip.top - PANEL_GAP - height;
      const below = chip.bottom + PANEL_GAP;
      const y =
        above >= PANEL_GAP || chip.top > window.innerHeight - chip.bottom
          ? Math.max(PANEL_GAP, above)
          : below;
      const corner = new DOMRect(chip.x, y, chip.width, 0);
      heldRef.current = { window: size, corner };
      return corner;
    },
  }));

  return (
    <Popover
      defaultOpen={defaultOpen}
      onOpenChange={(open) => {
        if (open) heldRef.current = null;
        else onClose?.();
      }}
    >
      <PopoverTrigger
        ref={chipRef}
        render={
          <button
            type="button"
            className="flex max-w-full min-w-0 cursor-pointer flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md border border-(--fan-out-accent)/40 bg-(--fan-out-accent)/10 px-2 py-1 text-start text-xs outline-none [--fan-out-accent:var(--fincke-purple,var(--context-chip-skill))] hover:bg-(--fan-out-accent)/20 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-(--fan-out-accent)/20"
          />
        }
      >
        <span className="font-medium text-(--fan-out-accent)">
          <T>Fan-out</T>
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
      <PopoverPopup
        {...composerFloatingLayerProps}
        aria-label={gt`Fan-out lineup`}
        ref={panelRef}
        anchor={anchor}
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
            <T>Fan-out lineup</T>
            {recent.length > 0 ? (
              <FanOutRecentMenu
                recent={recent}
                catalog={catalog}
                onPick={(set) => onChange(withFanOutModelSet(lineup, set))}
              />
            ) : null}
          </div>
          <div className="min-h-0 divide-y divide-border/50 overflow-y-auto">
            {/* without a composer handle, closing a nested picker returns focus to its trigger */}
            <ComposerHandleContext value={null}>
              <FanOutLineupFields
                lineup={lineup}
                onChange={onChange}
                environmentId={environmentId}
                projectId={projectId}
                sharing={sharing}
                // saved models are removed in Settings; one added here has no other way out.
                canRemoveWorker={(selection) =>
                  !savedWorkers.some((saved) => sameFanOutModel(saved, selection))
                }
              />
            </ComposerHandleContext>
          </div>
        </div>
      </PopoverPopup>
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

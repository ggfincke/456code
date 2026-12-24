// apps/web/src/fincke/FanOutChip.tsx
// the composer's `$fan-out` chip, which sums up the lineup & opens its editor
import { fanOutAggressionLabel, fanOutStageModel } from "@t3tools/client-runtime/fan-out";
import type { EnvironmentId, FanOutLineup, FanOutRole, ProjectId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ArrowRightIcon } from "lucide-react";

import { composerFloatingLayerProps } from "../components/chat/composerEventScope";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { ComposerHandleContext } from "../composerHandleContext";
import { useNowMinute } from "../hooks/useNowMinute";
import { cn } from "../lib/utils";
import { useFanOutLineupCatalog } from "./fanOutLineupCatalog";
import { FanOutLineupFields } from "./FanOutLineupFields";
import { FanOutModelIcon } from "./FanOutLineupModelControls";

export function FanOutChip({
  lineup,
  onChange,
  environmentId,
  projectId = null,
  defaultOpen = false,
}: {
  lineup: FanOutLineup;
  onChange: (lineup: FanOutLineup) => void;
  environmentId: EnvironmentId;
  projectId?: ProjectId | null;
  defaultOpen?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const catalog = useFanOutLineupCatalog(environmentId, projectId);
  const now = Date.parse(`${useNowMinute()}:00Z`);

  const stage = (role: FanOutRole) => {
    const selection = fanOutStageModel(lineup, role, { ...catalog.source, now });
    if (role === "crossCheck" && !lineup.crossCheck.enabled) return { text: gt`no check` };
    if (role === "finalReview" && !lineup.finalReview.enabled) return { text: gt`final off` };
    const shown = selection && catalog.describe(selection);
    const model = shown?.nameWithEffort ?? gt`no model`;
    return {
      active: shown?.offered === true,
      entry: shown?.entry,
      text:
        role === "crossCheck"
          ? gt`${{ model }} check`
          : role === "finalReview"
            ? gt`${{ model }} final`
            : model,
    };
  };

  return (
    <Popover defaultOpen={defaultOpen}>
      <PopoverTrigger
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
        {(["workers", "crossCheck", "finalReview"] as const).map((role, index) => {
          const { active, entry, text } = stage(role);
          return (
            <span
              key={role}
              className={cn(
                "inline-flex max-w-full min-w-0 items-center gap-1",
                !active && "text-muted-foreground",
              )}
            >
              {index > 0 ? (
                <ArrowRightIcon
                  aria-hidden="true"
                  className="me-0.5 size-3 shrink-0 text-muted-foreground"
                />
              ) : null}
              <FanOutModelIcon entry={entry} />
              <span className="min-w-0 truncate">{text}</span>
            </span>
          );
        })}
      </PopoverTrigger>
      <PopoverPopup
        {...composerFloatingLayerProps}
        aria-label={gt`Fan-out lineup`}
        side="top"
        align="start"
        className="w-100 max-w-[calc(100vw-2rem)] before:hidden"
        padding="none"
        touchBackdrop
      >
        <div className="flex max-h-(--available-height) flex-col">
          <div className="shrink-0 border-b border-border/70 px-3 py-2.5 text-sm font-medium">
            <T>Fan-out lineup</T>
          </div>
          <div className="min-h-0 divide-y divide-border/50 overflow-y-auto">
            {/* without a composer handle, closing a nested picker returns focus to its trigger */}
            <ComposerHandleContext value={null}>
              <FanOutLineupFields
                lineup={lineup}
                onChange={onChange}
                environmentId={environmentId}
                projectId={projectId}
              />
            </ComposerHandleContext>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

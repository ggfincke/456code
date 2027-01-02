// apps/web/src/fincke/ComposerLimitIndicator.tsx
// a static ring beside the composer model chip, shown while a limit is low or about to run out
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import {
  approximateTimeUntil,
  limitSeverity,
  limitToWarnAbout,
  type InstanceLimitReading,
} from "@456code/shared/usageLimits";
import { formatDuration, formatResetsIn } from "@456code/shared/usageLimitsCopy";
import { useState } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { useNowMinute } from "../hooks/useNowMinute";
import { usePrimarySettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import type { ProviderInstanceEntry } from "../providerInstances";
import { formatUpcomingTimestamp } from "../timestampFormat";
import { limitToneColor, useProviderLimits } from "./providerLimits";

const RING_RADIUS = 5;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

function runsOutText(runsOutAt: number | null, now: number): string | null {
  if (runsOutAt === null) return null;
  const { count, unit } = approximateTimeUntil(runsOutAt, now);
  return `Runs out in about ${count}${unit}`;
}

export function ComposerLimitIndicator({
  environmentId,
  instanceId,
  model,
  instanceEntries,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly model?: string | null;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
}) {
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const reading = limitToWarnAbout(
    useProviderLimits({ environmentId, instanceId, model, instanceEntries, now }),
  );
  if (reading === null) return null;
  const { window, remaining, runsOutAt } = reading;
  const color = limitToneColor(remaining, runsOutAt);
  const severity = limitSeverity(remaining, runsOutAt);
  const forecast = runsOutText(runsOutAt, now);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={[`${window.label}: ${remaining}% left`, forecast]
              .filter(Boolean)
              .join(". ")}
            data-composer-limit-indicator
            className={cn(
              "inline-flex shrink-0 cursor-default items-center gap-1 text-xs font-medium tabular-nums",
              severity === "critical" ? "text-error-foreground" : "text-warning-foreground",
            )}
          />
        }
      >
        <svg aria-hidden viewBox="0 0 14 14" className="size-3.5 -rotate-90" style={{ color }}>
          <circle
            cx="7"
            cy="7"
            r={RING_RADIUS}
            fill="none"
            stroke="currentColor"
            strokeOpacity={0.2}
            strokeWidth="2"
          />
          {remaining > 0 ? (
            <circle
              cx="7"
              cy="7"
              r={RING_RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={`${(RING_LENGTH * remaining) / 100} ${RING_LENGTH}`}
            />
          ) : null}
        </svg>
        {remaining}%
      </TooltipTrigger>
      <TooltipPopup side="top">
        <LimitTooltipBody reading={reading} />
      </TooltipPopup>
    </Tooltip>
  );
}

// the popup mounts on open, so its countdown reads the clock at hover time
function LimitTooltipBody({ reading }: { readonly reading: InstanceLimitReading }) {
  const { window, remaining, runsOutAt, readAt, failed } = reading;
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const [now] = useState(() => Date.now());
  const forecast = runsOutText(runsOutAt, now);
  const resetsIn = formatResetsIn(window, now);
  const resetsAt = window.resetsAt
    ? formatUpcomingTimestamp(window.resetsAt, timestampFormat, now)
    : null;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-foreground">
        {window.label}: {remaining}% left
      </span>
      {forecast ? <span className="text-warning-foreground">{forecast}</span> : null}
      {resetsAt ? (
        <span className="text-muted-foreground">
          Resets {resetsAt}
          {resetsIn ? ` · ${resetsIn}` : ""}
        </span>
      ) : null}
      {failed ? (
        <span className="text-muted-foreground">
          Could not refresh. Last read {formatDuration(now - readAt)} ago
        </span>
      ) : null}
    </div>
  );
}

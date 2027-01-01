// apps/web/src/fincke/ModelPickerLimitsLine.tsx
// the shown provider's limit windows under the model picker search, one line or two rows per pool
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import { finckeLimitPools } from "@456code/shared/fincke-limit-pools";
import type { InstanceLimitReading } from "@456code/shared/usageLimits";
import { Fragment, useState } from "react";

import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import type { ProviderInstanceEntry } from "../providerInstances";
import { compactResetsIn, limitToneColor, useProviderLimits } from "./providerLimits";

const DIM_TEXT = { color: "var(--fincke-dim, var(--muted-foreground))" };

function LimitWindowItem({
  reading,
  shortName,
  now,
}: {
  readonly reading: InstanceLimitReading;
  readonly shortName?: string;
  readonly now: number;
}) {
  const { window, remaining, runsOutAt, severity } = reading;
  const resetsIn = compactResetsIn(window, now);
  // a limit that reset since it was read keeps its old number but has nothing to warn about
  const color = limitToneColor(severity === null ? 100 : remaining, runsOutAt);
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      {shortName === undefined ? (
        <span>{window.label}</span>
      ) : (
        <>
          <span className="sr-only">{window.label}</span>
          <span aria-hidden>{shortName}</span>
        </>
      )}
      <span className="font-medium" style={{ color }}>
        {remaining}%<span className="sr-only"> left</span>
      </span>
      {resetsIn ? (
        <span style={DIM_TEXT}>
          <span aria-hidden>· </span>
          <span className="sr-only">resets in </span>
          {resetsIn}
        </span>
      ) : null}
    </span>
  );
}

export function ModelPickerLimitsLine({
  environmentId,
  entry,
  model,
  instanceEntries,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly entry: ProviderInstanceEntry;
  /** the thread's model, when this is the instance it runs on */
  readonly model: string | null;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
}) {
  // the picker mounts on open, so the reset countdowns read as of opening
  const [now] = useState(() => Date.now());
  const readings = useProviderLimits({
    environmentId,
    instanceId: entry.instanceId,
    model,
    instanceEntries,
    now,
  });
  if (readings.length === 0) return null;
  const icon = (
    <ProviderInstanceIcon
      driverKind={entry.driverKind}
      displayName={entry.displayName}
      accentColor={entry.accentColor}
      acpRegistryAgentId={entry.acpRegistryAgentId}
      acpRegistryIconUrl={entry.acpRegistryIconUrl}
      className="size-3.5"
      iconClassName="size-3.5"
    />
  );
  const readingOf = new Map(readings.map((reading) => [reading.window, reading]));
  const pools = finckeLimitPools(readings.map((reading) => reading.window));
  if (pools) {
    // the picker is too narrow for a name & its windows side by side, so each name sits above them
    return (
      <div
        className="grid w-fit shrink-0 items-center gap-x-3 px-3 pt-1.5 pb-1 text-xs text-muted-foreground tabular-nums"
        style={{ gridTemplateColumns: `repeat(${pools[0]!.cells.length + 1}, auto)` }}
      >
        {pools.map((pool, row) => (
          <Fragment key={pool.name}>
            {row === 0 ? icon : <span />}
            <span
              aria-hidden
              className={row === 0 ? "col-[2/-1] truncate" : "col-[2/-1] mt-1 truncate"}
            >
              {pool.name}
            </span>
            <span />
            {pool.cells.map((cell) => {
              const reading = cell.window && readingOf.get(cell.window);
              return reading ? (
                <LimitWindowItem
                  key={cell.column}
                  reading={reading}
                  shortName={cell.shortName}
                  now={now}
                />
              ) : (
                <span key={cell.column} />
              );
            })}
          </Fragment>
        ))}
      </div>
    );
  }
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-3 pt-1.5 pb-1 text-xs text-muted-foreground tabular-nums">
      {icon}
      {readings.map((reading, index) => (
        <Fragment key={reading.window.id}>
          {index > 0 ? (
            <span aria-hidden style={DIM_TEXT}>
              |
            </span>
          ) : null}
          <LimitWindowItem reading={reading} now={now} />
        </Fragment>
      ))}
    </div>
  );
}

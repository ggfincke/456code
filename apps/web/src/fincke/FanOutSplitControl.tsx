// apps/web/src/fincke/FanOutSplitControl.tsx
// picks how the working models share the units
import { fanOutWeightRows, presetFanOutWeights } from "@456code/client-runtime/fan-out";
import { FAN_OUT_WEIGHT_LIMIT } from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { sameFanOutModel } from "@456code/shared/fanOut";
import { T, useGT } from "gt-react";

import { Button } from "../components/ui/button";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useCommitOnBlur } from "../hooks/useCommitOnBlur";
import { cn } from "../lib/utils";

const CUSTOM = "custom";
const EVEN = "even";
const splitKey = ({ instanceId, model }: ModelSelection) => JSON.stringify([instanceId, model]);

/** Saves on Enter or when focus leaves, since each change to a running fan-out goes to the server. */
function WeightInput({
  label,
  weight,
  busy,
  onCommit,
}: {
  label: string;
  weight: number;
  busy: boolean;
  onCommit: (weight: number) => void;
}) {
  const field = useCommitOnBlur(
    String(weight),
    (text) => {
      const next = Math.min(Number(text), FAN_OUT_WEIGHT_LIMIT);
      // an empty or zero share keeps the last one
      if (next >= 1 && next !== weight) onCommit(next);
    },
    (_, text) => text.replace(/\D/g, "").slice(0, 3),
  );
  return (
    <input
      {...field}
      aria-label={label}
      className="h-6 w-8 rounded-sm bg-transparent text-center text-foreground outline-none hover:bg-accent focus:bg-accent focus:ring-1 focus:ring-ring focus:ring-inset"
      inputMode="numeric"
      onFocus={(event) => {
        field.onFocus();
        event.currentTarget.select();
      }}
      readOnly={busy}
    />
  );
}

export function FanOutSplitControl({
  models,
  nameOf,
  mostly,
  busy = false,
  canWeight,
  weights,
  blocked = [],
  onChange,
}: {
  /** The working models. */
  models: ReadonlyArray<ModelSelection>;
  nameOf: (selection: ModelSelection) => string;
  /** False on older servers, or while a run has an unavailable worker. Offers Mostly instead. */
  readonly canWeight: boolean;
  readonly weights: readonly number[] | undefined;
  /** Working models that cannot run now. They keep their share for when they can. */
  blocked?: ReadonlyArray<ModelSelection>;
  mostly: ModelSelection | null;
  busy?: boolean;
  onChange: (mostly: ModelSelection | null, weights?: readonly number[]) => void;
}) {
  const gt = useGT();
  const shares = weights ?? (canWeight && mostly ? presetFanOutWeights(models, mostly) : undefined);
  // "mostly" moves a model to the front of the lineup, which must not move its button too
  const choices = (canWeight ? [] : models)
    .map((selection) => ({ selection, key: splitKey(selection), name: nameOf(selection) }))
    .toSorted((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  return (
    <>
      <ToggleGroup
        aria-label={gt({ context: "how models share the units" })`Split`}
        className="max-w-full flex-wrap"
        value={[shares ? CUSTOM : mostly === null ? EVEN : splitKey(mostly)]}
        onValueChange={([value]) => {
          // pressing the current split again reports no value, which keeps it selected
          if (busy || value === undefined) return;
          if (value === CUSTOM) {
            onChange(null, presetFanOutWeights(models, mostly));
            return;
          }
          const next = choices.find(({ key }) => key === value)?.selection ?? null;
          if (next === null || mostly === null || !sameFanOutModel(next, mostly)) onChange(next);
        }}
      >
        <Toggle value={EVEN} aria-disabled={busy}>
          <T context="how models share the units">Even</T>
        </Toggle>
        {choices.map(({ key, name }) => (
          <Toggle key={key} value={key} aria-disabled={busy}>
            {gt`Mostly ${{ model: name }}`}
          </Toggle>
        ))}
        {canWeight && (
          <Toggle value={CUSTOM} aria-disabled={busy}>
            <T context="how models share the units">Custom</T>
          </Toggle>
        )}
      </ToggleGroup>
      {shares && (
        <div className="w-full basis-full">
          {fanOutWeightRows(shares).map(({ weight, percent, decrease, increase }, index) => {
            const selection = models[index];
            if (!selection) return null;
            const model = nameOf(selection);
            const stopped = blocked.some((other) => sameFanOutModel(other, selection));
            return (
              <div
                className="flex items-center gap-2 text-xs tabular-nums"
                key={splitKey(selection)}
              >
                <span className={cn("flex-1 truncate", stopped && "text-muted-foreground")}>
                  {model}
                </span>
                {stopped ? (
                  <span className="text-muted-foreground">
                    <T context="a model that cannot take units right now">Not running</T>
                  </span>
                ) : null}
                <span className={cn("text-muted-foreground", stopped && "opacity-64")}>
                  {percent}%
                </span>
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  disabled={busy || !decrease}
                  aria-label={gt`Decrease share for ${{ model }}`}
                  onClick={() => decrease && onChange(null, decrease)}
                >
                  −
                </Button>
                <WeightInput
                  label={gt`Share for ${{ model }}`}
                  weight={weight}
                  busy={busy}
                  onCommit={(next) => onChange(null, shares.with(index, next))}
                />
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  disabled={busy || !increase}
                  aria-label={gt`Increase share for ${{ model }}`}
                  onClick={() => increase && onChange(null, increase)}
                >
                  +
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

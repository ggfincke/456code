// apps/web/src/fincke/FanOutSplitControl.tsx
// picks how the working models share the units: evenly, or mostly to one of them
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { sameFanOutModel } from "@456code/shared/fanOut";
import { T, useGT } from "gt-react";

import { Toggle, ToggleGroup } from "../components/ui/toggle-group";

const EVEN = "even";
const splitKey = ({ instanceId, model }: ModelSelection) => JSON.stringify([instanceId, model]);

export function FanOutSplitControl({
  models,
  nameOf,
  mostly,
  busy = false,
  onChange,
}: {
  /** The working models. */
  models: ReadonlyArray<ModelSelection>;
  nameOf: (selection: ModelSelection) => string;
  /** Null for an even split. */
  mostly: ModelSelection | null;
  busy?: boolean;
  onChange: (mostly: ModelSelection | null) => void;
}) {
  const gt = useGT();
  // "mostly" moves a model to the front of the lineup, which must not move its button too
  const choices = models
    .map((selection) => ({ selection, key: splitKey(selection), name: nameOf(selection) }))
    .toSorted((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  return (
    <ToggleGroup
      aria-label={gt({ context: "how models share the units" })`Split`}
      className="max-w-full flex-wrap"
      value={[mostly === null ? EVEN : splitKey(mostly)]}
      onValueChange={([value]) => {
        // pressing the current split again reports no value, which keeps it selected
        if (value === undefined) return;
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
    </ToggleGroup>
  );
}

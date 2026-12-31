// apps/web/src/fincke/fanOutModel.ts
// names a fan-out model the way the model picker does, and fits a lineup to its server
import { formatModelSelectionEffort } from "@456code/client-runtime/state/thread-execution";
import type { FanOutLineup } from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { fanOutModelSet, withFanOutModelSet } from "@456code/shared/fanOut";

import { getTriggerDisplayModelName } from "../components/chat/providerIconUtils";
import type { ProviderInstanceEntry } from "../providerInstances";

/**
 * A server only remembers a sent lineup that says who shares the units, and one without
 * `fanOutSharing` runs the first worker alone, so the chip must not show it any other way.
 */
export function fanOutLineupFor(lineup: FanOutLineup, sharing: boolean): FanOutLineup {
  if (sharing) return withFanOutModelSet(lineup, fanOutModelSet(lineup));
  const { sharing: _ignored, ...rest } = lineup;
  return rest;
}

/** A model this environment no longer lists keeps its id as its name. */
export function describeFanOutModel(
  selection: ModelSelection,
  entries: ReadonlyArray<ProviderInstanceEntry>,
) {
  const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
  const model = entry?.models.find(
    (candidate) =>
      candidate.slug === selection.model || candidate.aliases?.includes(selection.model) === true,
  );
  return {
    entry,
    name: model ? getTriggerDisplayModelName(model, entry?.driverKind) : selection.model,
    effort: model
      ? formatModelSelectionEffort({ ...selection, model: model.slug }, entry?.models)
      : null,
  };
}

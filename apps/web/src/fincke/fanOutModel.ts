// apps/web/src/fincke/fanOutModel.ts
// names a fan-out model the way the model picker does
import { formatModelSelectionEffort } from "@456code/client-runtime/state/thread-execution";
import type { ModelSelection } from "@456code/contracts/modelSelection";

import { getTriggerDisplayModelName } from "../components/chat/providerIconUtils";
import type { ProviderInstanceEntry } from "../providerInstances";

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

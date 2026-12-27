import {
  CORAL_CONTEXT_PROFILE_CONFIG_ID,
  CORAL_OPTION_AUTO_VALUE,
  CORAL_THINKING_CONFIG_ID,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
} from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ThreadModelSettings,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as DateTime from "effect/DateTime";
import {
  buildExplicitProviderOptionSelectionsFromDescriptors,
  createModelSelection,
} from "./model.ts";

const CORAL_THINKING_OPTION_ID = CORAL_THINKING_CONFIG_ID;
const CORAL_CONTEXT_PROFILE_OPTION_ID = CORAL_CONTEXT_PROFILE_CONFIG_ID;
const CORAL_EFFORT_OPTION_ID = "coral.effort";
const CORAL_OPTION_RESET_VALUE = CORAL_OPTION_AUTO_VALUE;

const CORAL_OPTION_IDS: ReadonlySet<string> = new Set([
  CORAL_THINKING_OPTION_ID,
  CORAL_CONTEXT_PROFILE_OPTION_ID,
  CORAL_EFFORT_OPTION_ID,
]);

const CORAL_AUTO_RESET_OPTION_IDS: ReadonlySet<string> = new Set([
  CORAL_THINKING_OPTION_ID,
  CORAL_CONTEXT_PROFILE_OPTION_ID,
]);

export function isCoralModelOptionId(id: string): boolean {
  return CORAL_OPTION_IDS.has(id);
}

export function isCoralAutoResetOptionId(id: string): boolean {
  return CORAL_AUTO_RESET_OPTION_IDS.has(id);
}

function hasCoralModelOption(
  options: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): boolean {
  return options?.some((option) => isCoralModelOptionId(option.id)) ?? false;
}

export function stripCoralModelOptions(
  options: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  if (!options || options.length === 0) return undefined;
  const kept = options.filter((option) => !isCoralModelOptionId(option.id));
  return kept.length > 0 ? kept : undefined;
}

// Missing details do not mean a saved level disappeared. Only a list offering Auto can reset it.
export function coralThinkingUnavailable(
  value: string | boolean,
  offered: ReadonlyArray<string>,
): boolean {
  return offered.includes(CORAL_OPTION_RESET_VALUE) && !offered.includes(String(value));
}

export function canonicalizeCoralOptionSelections(
  options: ReadonlyArray<ProviderOptionSelection> | null | undefined,
  descriptors?: ReadonlyArray<ProviderOptionDescriptor>,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  if (!options || options.length === 0) return undefined;
  const result: Array<ProviderOptionSelection> = [];
  const seen = new Set<string>();
  for (const option of options) {
    const id = option.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (typeof option.value === "string") {
      const value = option.value.trim();
      if (!value) continue;
      if (isCoralModelOptionId(id) && value === CORAL_OPTION_RESET_VALUE) continue;
      if (id === CORAL_THINKING_OPTION_ID && descriptors) {
        const thinking = descriptors.find((descriptor) => descriptor.id === id);
        if (
          thinking?.type === "select" &&
          coralThinkingUnavailable(
            value,
            thinking.options.map((choice) => choice.id),
          )
        )
          continue;
      }
      result.push({ id, value });
    } else {
      result.push({ id, value: option.value });
    }
  }
  return result.length > 0 ? result : undefined;
}

export function resolveCoralDispatchOptions(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  selections: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  const canonical = canonicalizeCoralOptionSelections(selections, descriptors);
  if (!canonical) return undefined;
  // Coral still validates the context profile and hosted effort atomically.
  const nonCoral = canonical.filter((option) => !isCoralModelOptionId(option.id));
  if (nonCoral.length === 0) return canonical;
  const normalizedNonCoral = buildExplicitProviderOptionSelectionsFromDescriptors(
    descriptors,
    nonCoral,
  );
  const keptNonCoralIds = new Set(normalizedNonCoral?.map((option) => option.id));
  const merged = canonical.flatMap((option) => {
    if (isCoralModelOptionId(option.id)) return [option];
    if (!keptNonCoralIds.has(option.id)) return [];
    const normalized = normalizedNonCoral?.find((candidate) => candidate.id === option.id);
    return normalized ? [normalized] : [];
  });
  return merged.length > 0 ? merged : undefined;
}

export function canonicalizeCoralModelSelection(selection: ModelSelection): ModelSelection {
  return createModelSelection(
    selection.instanceId,
    selection.model,
    canonicalizeCoralOptionSelections(selection.options),
  );
}

export function lookupThreadModelSettings(
  modelSettings: OrchestrationV2ThreadModelSettings | null | undefined,
  instanceId: ProviderInstanceId,
  model: string,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  if (!modelSettings || !Object.hasOwn(modelSettings, instanceId)) return undefined;
  const byModel = modelSettings[instanceId];
  if (!byModel || !Object.hasOwn(byModel, model)) return undefined;
  return canonicalizeCoralOptionSelections(byModel[model]);
}

function optionSelectionsEqual(
  left: ReadonlyArray<ProviderOptionSelection> | undefined,
  right: ReadonlyArray<ProviderOptionSelection>,
): boolean {
  return (
    left !== undefined &&
    left.length === right.length &&
    left.every(
      (entry, index) => entry.id === right[index]?.id && entry.value === right[index]?.value,
    )
  );
}

function updateThreadModelSettings(
  modelSettings: OrchestrationV2ThreadModelSettings | null | undefined,
  instanceId: ProviderInstanceId,
  model: string,
  options: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): OrchestrationV2ThreadModelSettings | undefined {
  const normalized = canonicalizeCoralOptionSelections(options);
  const existingByModel =
    modelSettings && Object.hasOwn(modelSettings, instanceId)
      ? modelSettings[instanceId]
      : undefined;

  if (normalized === undefined) {
    if (!existingByModel || !Object.hasOwn(existingByModel, model)) {
      return modelSettings && Object.keys(modelSettings).length > 0 ? modelSettings : undefined;
    }
    const nextByModel = { ...existingByModel };
    delete nextByModel[model];
    const nextSettings = { ...modelSettings };
    if (Object.keys(nextByModel).length === 0) {
      delete nextSettings[instanceId];
    } else {
      nextSettings[instanceId] = nextByModel;
    }
    return Object.keys(nextSettings).length > 0 ? nextSettings : undefined;
  }

  if (
    modelSettings &&
    existingByModel &&
    Object.hasOwn(existingByModel, model) &&
    optionSelectionsEqual(existingByModel[model], normalized)
  ) {
    return modelSettings;
  }

  return {
    ...modelSettings,
    [instanceId]: {
      ...existingByModel,
      [model]: normalized,
    },
  };
}

export function initialThreadModelSettings(
  modelSelection: ModelSelection,
  isCoral: boolean,
): OrchestrationV2ThreadModelSettings | undefined {
  if (!isCoral && !hasCoralModelOption(modelSelection.options)) {
    return undefined;
  }
  return updateThreadModelSettings(
    undefined,
    modelSelection.instanceId,
    modelSelection.model,
    modelSelection.options,
  );
}

export interface ReduceAppThreadModelSelectionInput {
  readonly thread: Pick<
    OrchestrationV2AppThread,
    "providerInstanceId" | "modelSelection" | "modelSettings"
  >;
  readonly nextModelSelection: ModelSelection;
  readonly isCoral: boolean;
  /**
   * True on explicit model-selection commands so switching B -> A with omitted options
   * restores A's saved overrides. False for turn dispatches whose options were already resolved.
   */
  readonly restoreRememberedOnSwitch: boolean;
}

export interface ReducedAppThreadModelSelection {
  readonly modelSelection: ModelSelection;
  readonly modelSettings: OrchestrationV2ThreadModelSettings | undefined;
}

export function reduceAppThreadModelSelection(
  input: ReduceAppThreadModelSelectionInput,
): ReducedAppThreadModelSelection {
  const incoming = input.nextModelSelection;
  const current = input.thread.modelSelection;
  const sameTarget = current.instanceId === incoming.instanceId && current.model === incoming.model;
  const currentAlreadyStored =
    input.thread.modelSettings !== undefined &&
    Object.hasOwn(input.thread.modelSettings, current.instanceId) &&
    Object.hasOwn(input.thread.modelSettings[current.instanceId]!, current.model);
  const coralRelevant = input.isCoral || hasCoralModelOption(incoming.options);
  if (!coralRelevant) {
    // Preserve legacy Coral options on the thread when switching away to a non-Coral provider.
    const preservedSettings =
      !sameTarget &&
      !currentAlreadyStored &&
      hasCoralModelOption(current.options) &&
      canonicalizeCoralOptionSelections(current.options) !== undefined
        ? updateThreadModelSettings(
            input.thread.modelSettings,
            current.instanceId,
            current.model,
            current.options,
          )
        : input.thread.modelSettings;
    return {
      modelSelection: incoming,
      modelSettings: preservedSettings,
    };
  }

  // Preserve legacy Coral options already on the thread before switching away from its model.
  const baseSettings =
    !sameTarget &&
    !currentAlreadyStored &&
    (current.instanceId === incoming.instanceId || hasCoralModelOption(current.options)) &&
    canonicalizeCoralOptionSelections(current.options) !== undefined
      ? updateThreadModelSettings(
          input.thread.modelSettings,
          current.instanceId,
          current.model,
          current.options,
        )
      : input.thread.modelSettings;

  const explicitOptionsProvided = incoming.options !== undefined;
  if (explicitOptionsProvided) {
    const resolvedOptions = canonicalizeCoralOptionSelections(incoming.options);
    return {
      modelSelection: createModelSelection(incoming.instanceId, incoming.model, resolvedOptions),
      modelSettings: updateThreadModelSettings(
        baseSettings,
        incoming.instanceId,
        incoming.model,
        resolvedOptions,
      ),
    };
  }

  if (sameTarget) {
    return {
      modelSelection: createModelSelection(incoming.instanceId, incoming.model),
      modelSettings: updateThreadModelSettings(
        baseSettings,
        incoming.instanceId,
        incoming.model,
        undefined,
      ),
    };
  }

  if (input.restoreRememberedOnSwitch) {
    const savedOptions = lookupThreadModelSettings(
      baseSettings,
      incoming.instanceId,
      incoming.model,
    );
    return {
      modelSelection: createModelSelection(incoming.instanceId, incoming.model, savedOptions),
      modelSettings: baseSettings,
    };
  }

  return {
    modelSelection: createModelSelection(incoming.instanceId, incoming.model),
    modelSettings: updateThreadModelSettings(
      baseSettings,
      incoming.instanceId,
      incoming.model,
      undefined,
    ),
  };
}

export function applyAppThreadModelSelection(
  thread: OrchestrationV2AppThread,
  reduced: ReducedAppThreadModelSelection,
  now: DateTime.Utc,
): OrchestrationV2AppThread {
  const { modelSettings: _previousModelSettings, ...threadWithoutModelSettings } = thread;
  return {
    ...threadWithoutModelSettings,
    providerInstanceId: reduced.modelSelection.instanceId,
    modelSelection: reduced.modelSelection,
    ...(reduced.modelSettings === undefined ? {} : { modelSettings: reduced.modelSettings }),
    updatedAt: now,
  };
}

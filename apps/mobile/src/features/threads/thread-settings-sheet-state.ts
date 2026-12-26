// apps/mobile/src/features/threads/thread-settings-sheet-state.ts
// guards native model and effort selection sessions

import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import type { ProviderOptionChoice } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  buildExplicitProviderOptionSelectionsFromDescriptors,
  getProviderOptionDescriptors,
} from "@t3tools/shared/model";

export function createEffortSelectionSession(
  snapshot: {
    readonly identity: string;
    readonly choices: ReadonlyArray<ProviderOptionChoice>;
    readonly currentValue: string | null;
    readonly defaultIndex: number;
  },
  readCurrent: () => {
    readonly identity: string;
    readonly disabled: boolean;
    readonly onCommit: (value: string) => void;
  } | null,
) {
  let active = true;
  let lastCommitted = snapshot.currentValue;
  const preview = (index: number) => {
    const current = readCurrent();
    return active &&
      current?.identity === snapshot.identity &&
      !current.disabled &&
      Number.isInteger(index)
      ? snapshot.choices[index]
      : undefined;
  };
  const commit = (index: number) => {
    const choice = preview(index);
    const current = readCurrent();
    if (!choice || !current || choice.id === lastCommitted) return false;
    lastCommitted = choice.id;
    current.onCommit(choice.id);
    return true;
  };
  return {
    activate: () => {
      active = true;
    },
    preview,
    commit,
    reset: () => commit(snapshot.defaultIndex),
    dispose: () => {
      active = false;
    },
  };
}

export function modelFavoriteKey(provider: ProviderInstanceId, model: string): string {
  return `${provider}:${model}`;
}

export function isCatalogModelVisible(model: ModelOption): boolean {
  return !model.isRetired || model.isUnavailable === true;
}

export function searchCatalogModels(
  groups: ReadonlyArray<ProviderGroup>,
  query: string,
  favoriteKeys: ReadonlySet<string>,
) {
  return rankModelPickerSearch(
    groups.flatMap((group) => group.models),
    query,
    (option) => ({
      driverKind: option.providerDriver,
      providerDisplayName: option.providerLabel,
      name: option.label,
      slug: option.selection.model,
      shortName: option.shortName ?? "",
      subProvider: option.subtitle,
      isFavorite: favoriteKeys.has(option.key),
    }),
  ).filter(isCatalogModelVisible);
}

export function favoriteCatalogModels(
  providerGroups: ReadonlyArray<ProviderGroup>,
  favoriteKeys: ReadonlySet<string>,
): ReadonlyArray<ModelOption> {
  if (favoriteKeys.size === 0) {
    return [];
  }
  const models = providerGroups.flatMap((group) =>
    group.models.filter(
      (model) =>
        favoriteKeys.has(model.key) &&
        isCatalogModelVisible(model) &&
        !group.subProviders?.some(
          (subProvider) =>
            subProvider.name === model.subtitle && subProvider.unavailableReason !== undefined,
        ),
    ),
  );
  const rank = new Map([...favoriteKeys].map((key, index) => [key, index]));
  return models.sort((left, right) => rank.get(left.key)! - rank.get(right.key)!);
}

export function pendingModelAfterPress(input: {
  readonly pressed: ModelOption;
  readonly pressedIsApplied: boolean;
  readonly restoreSelection?: (selection: ModelSelection) => ModelSelection;
}): ModelOption | null {
  if (input.pressedIsApplied) {
    return null;
  }
  return input.restoreSelection
    ? { ...input.pressed, selection: input.restoreSelection(input.pressed.selection) }
    : input.pressed;
}

export function canCommitPendingModel(
  pending: ModelOption,
  groups: ReadonlyArray<ProviderGroup>,
): boolean {
  return groups.some((group) =>
    group.models.some(
      (model) => model.key === pending.key && !model.isUnavailable && !model.isHidden,
    ),
  );
}

export function resolvePendingCatalogModel(
  pending: ModelOption,
  groups: ReadonlyArray<ProviderGroup>,
): ModelOption | null {
  const model = groups
    .flatMap((group) => group.models)
    .find((candidate) => candidate.key === pending.key);
  if (!model || model.isHidden || model.isUnavailable) return null;
  const { options: _catalogOptions, ...selection } = model.selection;
  const options = model.capabilities
    ? buildExplicitProviderOptionSelectionsFromDescriptors(
        getProviderOptionDescriptors({
          caps: model.capabilities,
          selections: pending.selection.options,
        }),
        pending.selection.options,
      )
    : pending.selection.options;
  return {
    ...model,
    selection: {
      ...selection,
      ...(options ? { options } : {}),
    },
  };
}

export function providerSectionIsCollapsed(input: {
  readonly defaultExpanded: boolean;
  readonly hasExpansionOverride: boolean;
}): boolean {
  return input.defaultExpanded ? input.hasExpansionOverride : !input.hasExpansionOverride;
}

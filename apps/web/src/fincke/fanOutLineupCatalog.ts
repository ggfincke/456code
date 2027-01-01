// apps/web/src/fincke/fanOutLineupCatalog.ts
// names, effort & picker options for a lineup's models on one environment
import type { FanOutReadinessContext } from "@456code/client-runtime/fan-out";
import { getDescriptorStringValue, isReasoningSelect } from "@456code/client-runtime/model-traits";
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import type { FanOutLineup, FanOutRole } from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import {
  fanOutResetDeadlines,
  type FanOutModelSource,
  offersFanOutModel,
} from "@456code/shared/fanOut";
import {
  formatModelSlugName,
  getProviderOptionDescriptors,
  resolveSelectableModel,
} from "@456code/shared/model";
import { useGT, useMessages } from "gt-react";

import { getTriggerDisplayModelName } from "../components/chat/providerIconUtils";
import { useNowAfterDeadlines } from "../hooks/useDeadline";
import { useNowMinute } from "../hooks/useNowMinute";
import { useEnvironmentSettings, usePrimarySettings } from "../hooks/useSettings";
import { getAppModelOptionsForInstance, getCustomModelOptionsByInstance } from "../modelSelection";
import { providerInstanceEntriesFor } from "../providerInstances";
import { getProviderModelCapabilities } from "../providerModels";
import { useEnvironmentProvidersIgnoringCheckedAt } from "../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../state/server";
import { formatUpcomingTimestamp } from "../timestampFormat";

export const fanOutRankedModels = (lineup: FanOutLineup, role: FanOutRole) =>
  role === "workers" ? lineup.workers : lineup[role].models;

export function useFanOutLineupCatalog(
  environmentId: EnvironmentId,
  /** Applies that project's provider switches. */
  projectId: ProjectId | null = null,
) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, projectId);

  // `now: 0` counts a spent allowance until the provider reports a fresh one, and keeps render pure.
  const source = { providers, settings, projectId, now: 0 };

  const describe = (selection: ModelSelection) => {
    const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
    // a saved selection may hold an alias; the picker lists canonical slugs
    const slug =
      (entry && resolveSelectableModel(entry.driverKind, selection.model, entry.models)) ??
      selection.model;
    const options = entry
      ? getAppModelOptionsForInstance(settings, entry, slug, { keepHiddenSelection: true })
      : [];
    const listed = options.find((candidate) => candidate.slug === slug);
    const offered = offersFanOutModel(selection, source);
    const reasoning = entry
      ? getProviderOptionDescriptors({
          caps: getProviderModelCapabilities(
            entry.models,
            slug,
            entry.driverKind,
            settings.planModeEnabled,
          ),
          selections: selection.options,
        }).find(isReasoningSelect)
      : undefined;
    const model = listed
      ? getTriggerDisplayModelName(listed, entry?.driverKind)
      : formatModelSlugName(slug);
    const level = getDescriptorStringValue(reasoning ?? null, selection);
    const effort = reasoning?.options.find((choice) => choice.id === level)?.label.toLowerCase();
    const withEffort = effort ? `${model} ${effort}` : model;
    return {
      entry,
      slug,
      offered,
      shortName: model,
      name: offered ? model : gt`${{ model }} (unavailable)`,
      nameWithEffort: offered ? withEffort : gt`${{ model }} (unavailable)`,
      options,
      option: listed ?? { slug, name: formatModelSlugName(slug), isCustom: false },
    };
  };

  /** Every pickable model, with the shown one kept in the list even when it is not offered. */
  const optionsShowing = (selection: ModelSelection | null) => {
    const byInstance = new Map(getCustomModelOptionsByInstance(settings, providers));
    if (!selection) return byInstance;
    const { slug, offered, options, option } = describe(selection);
    const shown = offered ? option : { ...option, isUnavailable: true };
    return byInstance.set(
      selection.instanceId,
      options.includes(option)
        ? options.map((candidate) => (candidate.slug === slug ? shown : candidate))
        : [...options, shown],
    );
  };

  return { entries, planModeEnabled: settings.planModeEnabled, source, describe, optionsShowing };
}

export type FanOutLineupCatalog = ReturnType<typeof useFanOutLineupCatalog>;

/**
 * A lineup's providers as of now. It looks again the moment a model's limits reset, and each
 * minute so that "tomorrow" stays right.
 */
export function useFanOutReadinessSource(
  lineup: Pick<FanOutLineup, "workers" | "crossCheck" | "finalReview">,
  source: Omit<FanOutModelSource, "now">,
): Pick<FanOutReadinessContext, "source" | "formatReset"> {
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const afterReset = useNowAfterDeadlines(fanOutResetDeadlines(lineup, source.providers));
  const now = Math.max(afterReset, Date.parse(`${useNowMinute()}:00Z`));
  return {
    source: { ...source, now },
    formatReset: (at) =>
      formatUpcomingTimestamp(new Date(at).toISOString(), timestampFormat, now, undefined, m),
  };
}

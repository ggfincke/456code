// apps/mobile/src/fincke/fanOutModels.ts
// names & menu entries for the models in a fan-out lineup
import { getProviderClient } from "@t3tools/client-runtime/provider-clients";
import type { ModelSelection, ProjectId, ServerConfig } from "@t3tools/contracts";
import { offersFanOutModel, sameFanOutModel } from "@t3tools/shared/fanOut";
import { formatModelSlugName } from "@t3tools/shared/model";
import type { MenuAction } from "@react-native-menu/menu";

import {
  buildModelOptions,
  findSelectedModel,
  groupByProvider,
  type ModelOption,
} from "../lib/modelOptions";
import { buildConsultationModelOptions, resolveConsultationEffortControl } from "./consultation";

export interface FanOutModelView {
  /** Null when this environment has no such model; its lineup entry stays. */
  readonly option: ModelOption | null;
  readonly name: string;
  readonly effort: ReturnType<typeof resolveConsultationEffortControl>;
  readonly driver: string;
  readonly iconUrl: string | undefined;
  readonly unavailable: boolean;
}

export function fanOutModelView(
  config: ServerConfig | null,
  selection: ModelSelection,
  projectId: ProjectId | null,
): FanOutModelView {
  const provider = config?.providers.find(
    (candidate) => candidate.instanceId === selection.instanceId,
  );
  const slug = findSelectedModel(provider, selection.model)?.slug ?? selection.model;
  const option =
    buildModelOptions(config, null, undefined, projectId, true).find(
      (candidate) =>
        candidate.selection.instanceId === selection.instanceId && candidate.slug === slug,
    ) ?? null;
  return {
    option,
    name: option?.shortName ?? option?.label ?? formatModelSlugName(slug),
    effort: option && resolveConsultationEffortControl(option, selection),
    driver:
      provider?.driver ??
      config?.settings?.providerInstances[selection.instanceId]?.driver ??
      selection.instanceId,
    iconUrl: provider?.iconUrl,
    unavailable:
      config !== null &&
      !offersFanOutModel(selection, {
        providers: config.providers,
        settings: config.settings,
        projectId,
        now: 0,
      }),
  };
}

/** Every model the environment offers this project, except those a role already ranks. */
export function fanOutModelOptions(
  config: ServerConfig | null,
  projectId: ProjectId | null,
  except: readonly ModelSelection[] = [],
): ReadonlyArray<ModelOption> {
  return buildConsultationModelOptions(config, null, projectId).filter(
    (option) =>
      !option.providerUpdateRequired?.updateRequiredModels?.some(
        (gated) => gated.slug === option.slug,
      ) && !except.some((selection) => sameFanOutModel(selection, option.selection)),
  );
}

export function fanOutModelMenu(
  options: ReadonlyArray<ModelOption>,
  selected: ModelOption | null,
  moreProviders: string,
): MenuAction[] {
  const primary: MenuAction[] = [];
  const more: MenuAction[] = [];
  for (const group of groupByProvider(options)) {
    const entries =
      getProviderClient(group.models[0]?.providerDriver)?.featured === false ? more : primary;
    entries.push({
      id: group.providerKey,
      title: group.providerLabel,
      subactions: group.models.map((option) => ({
        id: option.key,
        title: option.label,
        state: option.key === selected?.key ? "on" : "off",
      })),
    });
  }
  return more.length > 0
    ? [...primary, { id: "more", title: moreProviders, subactions: more }]
    : primary;
}

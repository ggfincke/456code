// apps/mobile/src/fincke/consultation.ts
// gating, model resolution, effort helpers, and sheet submission bridge for /consult and /debate
import {
  consultationLeadHasMcp,
  sameParticipant,
  type ConsultationMode,
} from "@456code/client-runtime/consultation";
import {
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@456code/client-runtime/model-traits";
import type { ThreadStructure } from "@456code/client-runtime/state/models";
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import type { ProviderOptionChoice, ProviderOptionDescriptor } from "@456code/contracts/model";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { OrchestrationV2AppThreadLineage } from "@456code/contracts/orchestrationV2";
import type { ServerConfig } from "@456code/contracts/server";
import {
  buildExplicitProviderOptionSelectionsFromDescriptors,
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
  getProviderOptionDescriptors,
} from "@456code/shared/model";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";
import { buildModelOptions, serverConfigForCwd, type ModelOption } from "../lib/modelOptions";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../lib/providerOptions";
import type { useThreadSelection } from "../state/use-thread-selection";

type ThreadSelection = ReturnType<typeof useThreadSelection>;

export type ConsultationPickerMode = Exclude<ConsultationMode, "continue">;

export type ConsultationSheetParams = {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly cwd: string | null;
  readonly lead: ModelSelection;
  readonly mode: ConsultationPickerMode;
  readonly submitKey: string;
  readonly explicitParticipants?: ReadonlyArray<ModelSelection>;
  readonly hasExplicitMentions?: boolean;
  readonly unresolvedCount?: number;
};

function leadHasMcp(
  serverConfig: ServerConfig,
  selection: ModelSelection | null | undefined,
  projection?: Pick<ThreadStructure, "providerSessions"> | null,
) {
  const instanceId = selection?.instanceId;
  const driver =
    instanceId &&
    (serverConfig.providers.find((candidate) => candidate.instanceId === instanceId)?.driver ??
      serverConfig.settings?.providerInstances[instanceId]?.driver);
  return consultationLeadHasMcp({ instanceId, driver, projection });
}

export function canLeadConsultation(
  serverConfig: ServerConfig | null | undefined,
  selection: ModelSelection | null | undefined,
  projection?: Pick<ThreadStructure, "providerSessions"> | null,
) {
  return (
    serverConfig?.environment.capabilities.consultations === true &&
    leadHasMcp(serverConfig, selection, projection)
  );
}

/** Whether `$fan-out` starts a run here; otherwise it is sent as typed. */
export function canLeadFanOut(
  serverConfig: ServerConfig | null | undefined,
  selection: ModelSelection | null | undefined,
  thread?: {
    readonly lineage: OrchestrationV2AppThreadLineage;
    readonly projection: Pick<ThreadStructure, "providerSessions"> | null | undefined;
  },
): serverConfig is ServerConfig {
  return (
    serverConfig?.environment.capabilities.fanOut === true &&
    thread?.lineage.relationshipToParent !== "subagent" &&
    leadHasMcp(serverConfig, selection, thread?.projection)
  );
}

export function consultationUnavailableReason(
  input: {
    readonly thread: ThreadSelection["selectedThread"];
    readonly threadCreation: ThreadSelection["selectedThreadCreation"];
    readonly serverConfig: ServerConfig | null | undefined;
    readonly modelSelection: ModelSelection | null | undefined;
    readonly projection: Pick<ThreadStructure, "providerSessions"> | null | undefined;
  },
  resolve: MessageResolver = mSource,
): string | null {
  if (!input.thread || !input.serverConfig) {
    return resolve(msg("Consultations are not ready yet. Try again in a moment."));
  }
  if (input.threadCreation !== null) {
    return resolve(msg("Consultations start after the first message."));
  }
  if (input.serverConfig.environment.capabilities.consultations !== true) {
    return resolve(
      msg`Update this environment's ${{ product: "456code" }} server to use consultations.`,
    );
  }
  if (input.thread.lineage.relationshipToParent === "subagent") {
    return resolve(msg("Subagent threads cannot run consultations."));
  }
  if (!canLeadConsultation(input.serverConfig, input.modelSelection, input.projection)) {
    return resolve(
      msg(
        "This model does not support MCP tools required for consultations. Switch to another model.",
      ),
    );
  }
  return null;
}

function isUsableConsultationOption(
  option: ModelOption,
  blockedProviders: ReadonlySet<string>,
): boolean {
  if (option.isUnavailable || blockedProviders.has(option.selection.instanceId)) return false;
  if (
    option.providerSubProviders?.some(
      (subProvider) =>
        subProvider.name === option.subtitle && subProvider.unavailableReason !== undefined,
    )
  ) {
    return false;
  }
  return true;
}

function blockedConsultationProviderIds(
  serverConfig: ServerConfig | null | undefined,
): ReadonlySet<string> {
  return new Set(
    (serverConfig?.providers ?? [])
      .filter(
        (provider) =>
          provider.status === "error" ||
          provider.status === "disabled" ||
          provider.availability === "unavailable",
      )
      .map((provider) => provider.instanceId),
  );
}

export function buildConsultationModelOptions(
  serverConfig: ServerConfig | null | undefined,
  cwd: string | null,
  projectId: ProjectId | null,
): ReadonlyArray<ModelOption> {
  if (!serverConfig) return [];
  const scopedConfig = serverConfigForCwd(serverConfig, cwd);
  const blocked = blockedConsultationProviderIds(scopedConfig);
  return buildModelOptions(scopedConfig, null, undefined, projectId).filter(
    (option) => !option.isHidden && isUsableConsultationOption(option, blocked),
  );
}

function normalizeParticipantOptions(
  selection: ModelSelection,
  option: ModelOption,
): ModelSelection {
  if (!selection.options?.length) {
    return { instanceId: option.selection.instanceId, model: option.selection.model };
  }
  if (!option.capabilities) {
    return {
      instanceId: option.selection.instanceId,
      model: option.selection.model,
      options: selection.options,
    };
  }
  const normalized = buildExplicitProviderOptionSelectionsFromDescriptors(
    getProviderOptionDescriptors({
      caps: option.capabilities,
      selections: selection.options,
    }),
    selection.options,
  );
  return normalized && normalized.length > 0
    ? {
        instanceId: option.selection.instanceId,
        model: option.selection.model,
        options: normalized,
      }
    : { instanceId: option.selection.instanceId, model: option.selection.model };
}

export function resolveConsultationParticipants(
  mentions: ReadonlyArray<ModelSelection>,
  serverConfig: ServerConfig | null | undefined,
  cwd: string | null,
  projectId: ProjectId | null,
): {
  readonly resolved: ModelSelection[];
  readonly unresolved: ModelSelection[];
} {
  if (mentions.length === 0) return { resolved: [], unresolved: [] };
  const scopedConfig = serverConfigForCwd(serverConfig, cwd);
  const blocked = blockedConsultationProviderIds(scopedConfig);
  const allOptions = buildModelOptions(scopedConfig, null, undefined, projectId, true).filter(
    (option) => isUsableConsultationOption(option, blocked),
  );
  const resolved: ModelSelection[] = [];
  const unresolved: ModelSelection[] = [];
  for (const mention of mentions) {
    const provider = scopedConfig?.providers.find(
      (candidate) => candidate.instanceId === mention.instanceId,
    );
    const aliasedSlug = provider?.models.find((model) =>
      model.aliases?.includes(mention.model),
    )?.slug;
    const match = allOptions.find(
      (option) =>
        option.selection.instanceId === mention.instanceId &&
        (option.selection.model === mention.model ||
          option.slug === mention.model ||
          (aliasedSlug !== undefined && option.slug === aliasedSlug)),
    );
    if (!match) {
      unresolved.push(mention);
      continue;
    }
    const normalized = normalizeParticipantOptions(mention, match);
    if (!resolved.some((existing) => sameParticipant(existing, normalized))) {
      resolved.push(normalized);
    }
  }
  return { resolved, unresolved };
}

export function filterSavedConsultationModels(
  saved: ReadonlyArray<ModelSelection> | undefined,
  offered: ReadonlyArray<ModelOption>,
): ModelSelection[] {
  if (!saved?.length) return [];
  const result: ModelSelection[] = [];
  for (const item of saved) {
    const match = offered.find(
      (option) =>
        sameParticipant(option.selection, item) ||
        (option.selection.instanceId === item.instanceId && option.slug === item.model),
    );
    if (!match) continue;
    const normalized = normalizeParticipantOptions(item, match);
    if (!result.some((existing) => sameParticipant(existing, normalized))) {
      result.push(normalized);
    }
  }
  return result;
}

export interface ConsultationEffortControl {
  readonly descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>;
  readonly choices: ReadonlyArray<ProviderOptionChoice>;
  readonly currentValue: string | null;
  readonly currentLabel: string;
}

export function resolveConsultationEffortControl(
  option: ModelOption,
  selection: ModelSelection,
): ConsultationEffortControl | null {
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: option.capabilities,
    selections: selection.options,
  });
  const descriptor = descriptors.find(isReasoningSelect);
  if (!descriptor) return null;
  const choices = selectableProviderOptionChoices(descriptor);
  if (choices.length < 2) return null;
  const rawValue = getProviderOptionCurrentValue(descriptor, selection);
  const currentValue =
    typeof rawValue === "string"
      ? rawValue
      : (choices.find((choice) => choice.isDefault)?.id ?? choices[0]?.id ?? null);
  const currentLabel =
    getProviderOptionCurrentLabel(descriptor, selection) ??
    choices.find((choice) => choice.id === currentValue)?.label ??
    descriptor.label;
  return { descriptors, descriptor, choices, currentValue, currentLabel };
}

export function withConsultationParticipantEffort(
  option: ModelOption,
  selection: ModelSelection,
  choiceId: string,
): ModelSelection {
  const control = resolveConsultationEffortControl(option, selection);
  if (!control) return selection;
  const nextOptions = applyProviderOptionSelection(control.descriptors, {
    id: control.descriptor.id,
    value: choiceId,
  });
  if (!nextOptions) return selection;
  return nextOptions.length > 0
    ? { instanceId: selection.instanceId, model: selection.model, options: nextOptions }
    : { instanceId: selection.instanceId, model: selection.model };
}

export type ConsultationSubmitter = (
  participants: ReadonlyArray<ModelSelection>,
) => Promise<boolean>;

// keeps navigation route params serializable while invoking the mounted thread's send path
const pendingSubmitters = new Map<string, ConsultationSubmitter>();

export function registerConsultationSubmitter(
  key: string,
  submitter: ConsultationSubmitter,
): () => void {
  pendingSubmitters.set(key, submitter);
  return () => {
    if (pendingSubmitters.get(key) === submitter) {
      pendingSubmitters.delete(key);
    }
  };
}

export async function submitPendingConsultation(
  key: string,
  participants: ReadonlyArray<ModelSelection>,
): Promise<boolean> {
  const submitter = pendingSubmitters.get(key);
  if (!submitter) return false;
  return submitter(participants);
}

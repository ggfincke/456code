// apps/mobile/src/features/threads/thread-settings-options.ts
// resolves supported native runtime and reasoning choices

import {
  managedRuntimeModeDenial,
  providerRuntimeModeLimitMessage,
} from "@456code/client-runtime/contract-labels";
import {
  getDescriptorStringValue,
  getPromptControlledTraits,
  isReasoningControl,
  selectableProviderOptionChoices,
} from "@456code/client-runtime/model-traits";
import type { ManagedPolicySummary } from "@456code/contracts/managedPolicy";
import type { ProviderOptionDescriptor } from "@456code/contracts/model";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { compatibleRuntimeMode, type RuntimeMode } from "@456code/contracts/providerPolicy";
import type { ProviderRuntimeModeLimit } from "@456code/contracts/server";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export const RUNTIME_MODE_CHOICES: ReadonlyArray<{
  readonly mode: RuntimeMode;
  readonly label: string;
  readonly description: string;
}> = [
  {
    mode: "approval-required",
    label: msg("Supervised"),
    description: msg("Ask before commands and file changes."),
  },
  {
    mode: "auto-accept-edits",
    label: msg("Auto-accept edits"),
    description: msg("Auto-approve edits, ask before other actions."),
  },
  {
    mode: "auto",
    label: msg("Auto"),
    description: msg("Supported providers approve routine actions; others still ask."),
  },
  {
    mode: "full-access",
    label: msg("Full access"),
    description: msg("Allow commands and edits without prompts."),
  },
];

export function runtimeModeChoicesForSupportedModes(
  supportedRuntimeModes: ReadonlyArray<RuntimeMode> | undefined,
) {
  return supportedRuntimeModes && supportedRuntimeModes.length > 0
    ? RUNTIME_MODE_CHOICES.filter((choice) => supportedRuntimeModes.includes(choice.mode))
    : RUNTIME_MODE_CHOICES;
}

export type RuntimeModeChoice = (typeof RUNTIME_MODE_CHOICES)[number] & {
  /** Set when a managed policy caps modes below this one, or the provider cannot run it here. */
  readonly disabledReason?: string;
};

/**
 * Marks modes above a managed runtime ceiling. A control acting on several environments is
 * managed when any of them is, so the first target that refuses a mode supplies its reason.
 */
export function withManagedRuntimeModeLimits(
  choices: ReadonlyArray<RuntimeModeChoice>,
  policies: ReadonlyArray<ManagedPolicySummary | undefined>,
  resolve: MessageResolver = mSource,
): ReadonlyArray<RuntimeModeChoice> {
  return choices.map((choice) => {
    const reason = policies
      .map((policy) => managedRuntimeModeDenial(policy, choice.mode, resolve))
      .find((denial) => denial !== undefined);
    return reason === undefined ? choice : { ...choice, disabledReason: reason };
  });
}

/**
 * Marks modes the provider cannot run in the thread's folder. They stay listed, and a thread
 * already in one keeps it, with the reason in place of the description.
 */
export function withProviderRuntimeModeLimits(
  choices: ReadonlyArray<RuntimeModeChoice>,
  limits: ReadonlyArray<ProviderRuntimeModeLimit> | undefined,
  resolve: MessageResolver = mSource,
): ReadonlyArray<RuntimeModeChoice> {
  if (limits === undefined || limits.length === 0) return choices;
  return choices.map((choice) => {
    if (choice.disabledReason !== undefined) return choice;
    const reason = providerRuntimeModeLimitMessage(limits, choice.mode, resolve);
    return reason === undefined ? choice : { ...choice, disabledReason: reason };
  });
}

/**
 * A cross-check applies permissions only to the fork. Ordinary choices apply immediately,
 * so they must also suit the current model if the staged pick is cancelled.
 */
export function runtimeModeChoicesForPick(
  staged: ReadonlyArray<RuntimeModeChoice>,
  applied: ReadonlyArray<RuntimeModeChoice>,
  target: "thread" | "fork",
): ReadonlyArray<RuntimeModeChoice> {
  if (target === "fork") return staged;
  return staged.flatMap((choice) => {
    const appliedChoice = applied.find((entry) => entry.mode === choice.mode);
    if (!appliedChoice) return [];
    return choice.disabledReason === undefined && appliedChoice.disabledReason !== undefined
      ? [{ ...choice, disabledReason: appliedChoice.disabledReason }]
      : [choice];
  });
}

/**
 * A new thread's mode: the draft's choice unless the managed ceiling refuses it, then the
 * default, which the server already reads back at or below the ceiling.
 */
export function resolveNewThreadRuntimeMode(
  draftMode: RuntimeMode | undefined,
  defaultMode: RuntimeMode,
  policy: ManagedPolicySummary | undefined,
): RuntimeMode {
  return draftMode !== undefined && managedRuntimeModeDenial(policy, draftMode) === undefined
    ? draftMode
    : defaultMode;
}

export function compatibleRuntimeModeForChoices(
  runtimeMode: RuntimeMode,
  choices: ReadonlyArray<{ readonly mode: RuntimeMode }>,
): RuntimeMode {
  return compatibleRuntimeMode(
    runtimeMode,
    choices.map((choice) => choice.mode),
  );
}

export { selectableProviderOptionChoices as selectableChoices } from "@456code/client-runtime/model-traits";

export function resolveEffortSlider(input: {
  readonly descriptor: ProviderOptionDescriptor | undefined;
  readonly modelAvailable: boolean;
  readonly selection: ModelSelection | null;
  readonly reportedSelection: ModelSelection | null;
  readonly promptTraits: ReturnType<typeof getPromptControlledTraits>;
}) {
  const descriptor = input.descriptor;
  if (
    !input.modelAvailable ||
    descriptor?.type !== "select" ||
    !isReasoningControl(descriptor) ||
    descriptor.options.length < 2
  )
    return null;
  const choices = selectableProviderOptionChoices(descriptor);
  const isPrimary = descriptor.id === input.promptTraits.primarySelectDescriptor?.id;
  const currentValue =
    isPrimary && input.promptTraits.ultrathinkPromptControlled
      ? "ultrathink"
      : getDescriptorStringValue(descriptor, input.selection, input.reportedSelection);
  const defaultIndex = Math.max(
    0,
    choices.findIndex((choice) => choice.isDefault),
  );
  const selectedIndex = choices.findIndex((choice) => choice.id === currentValue);
  return {
    choices,
    currentValue,
    currentIndex: selectedIndex < 0 ? defaultIndex : selectedIndex,
    defaultIndex,
    locked: isPrimary && input.promptTraits.ultrathinkInBodyText,
  };
}

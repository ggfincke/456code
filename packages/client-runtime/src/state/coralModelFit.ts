// packages/client-runtime/src/state/coralModelFit.ts
// checks whether an idle Coral thread demonstrably exceeds a targeted smaller model or profile window
import { CORAL_CONTEXT_PROFILE_CONFIG_ID, CORAL_OPTION_AUTO_VALUE } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  ServerProvider,
  ServerProviderModelCoral,
  ServerProviderModelCoralProfile,
} from "@t3tools/contracts/server";
import { msg, type M } from "gt-i18n";

import type { ThreadStructure } from "./models.ts";

const CORAL_PROFILE_VALUES: ReadonlySet<string> = new Set<ServerProviderModelCoralProfile>([
  "safe",
  "default",
  "aggressive",
]);

const BUSY_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

export interface CoralModelFitMismatch {
  readonly promptTokens: number;
  readonly targetWindow: number;
  readonly currentWindow: number;
  readonly currentModel: string;
  readonly targetModel: string;
  readonly targetProfile: ServerProviderModelCoralProfile | null;
}

export interface CoralModelFitCheckInput {
  readonly provider: ServerProvider | null | undefined;
  readonly cwd?: string | null | undefined;
  readonly projection:
    | Pick<ThreadStructure, "thread" | "providerThreads" | "runs">
    | null
    | undefined;
  readonly currentSelection?: ModelSelection | null | undefined;
  readonly targetSelection: ModelSelection;
  readonly isIdle?: boolean | undefined;
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function readRequestedCoralProfile(
  options: ModelSelection["options"],
): ServerProviderModelCoralProfile | null | "invalid" {
  const profileOption = options?.find((option) => option.id === CORAL_CONTEXT_PROFILE_CONFIG_ID);
  if (profileOption === undefined) return null;
  if (typeof profileOption.value !== "string") return "invalid";
  const trimmed = profileOption.value.trim();
  if (trimmed.length === 0 || trimmed === CORAL_OPTION_AUTO_VALUE) return null;
  if (!CORAL_PROFILE_VALUES.has(trimmed)) return "invalid";
  return trimmed as ServerProviderModelCoralProfile;
}

function isCoralCatalogFresh(provider: ServerProvider, cwd: string | null | undefined): boolean {
  if (
    provider.driver !== "coral" ||
    !provider.enabled ||
    provider.status !== "ready" ||
    provider.availability === "unavailable" ||
    provider.modelsRetained === true
  ) {
    return false;
  }
  if (provider.workspaceSnapshots !== undefined) {
    if (
      cwd &&
      provider.workspaceSnapshots.some(
        (snapshot) => snapshot.cwd === cwd && snapshot.modelsPending === true,
      )
    ) {
      return false;
    }
    if (
      provider.workspaceSnapshots.some(
        (snapshot) => snapshot.models === provider.models && snapshot.modelsPending === true,
      )
    ) {
      return false;
    }
  }
  return true;
}

function resolveTargetCoralWindow(input: {
  readonly coral: ServerProviderModelCoral;
  readonly options: ModelSelection["options"];
  readonly currentModel: string;
  readonly targetModel: string;
  readonly currentProfile: string | undefined;
}): {
  readonly targetWindow: number;
  readonly targetProfile: ServerProviderModelCoralProfile | null;
} | null {
  const requestedProfile = readRequestedCoralProfile(input.options);
  if (requestedProfile === "invalid") return null;

  if (requestedProfile === null) {
    return isPositiveSafeInt(input.coral.window)
      ? { targetWindow: input.coral.window, targetProfile: null }
      : null;
  }

  if (
    input.targetModel === input.currentModel &&
    input.currentProfile !== undefined &&
    input.currentProfile === requestedProfile
  ) {
    return null;
  }

  if (input.coral.profiles !== undefined && !input.coral.profiles.includes(requestedProfile)) {
    return null;
  }

  // Only exact structured profile windows are trusted; never parse option display text.
  const profileWindows = input.coral.profileWindows;
  if (profileWindows === undefined || !Object.hasOwn(profileWindows, requestedProfile)) {
    return null;
  }
  const profileWindow = profileWindows[requestedProfile];
  return isPositiveSafeInt(profileWindow)
    ? { targetWindow: profileWindow, targetProfile: requestedProfile }
    : null;
}

export function getCoralModelFitMismatch(
  input: CoralModelFitCheckInput,
): CoralModelFitMismatch | null {
  if (input.isIdle === false) return null;

  const { provider, projection, targetSelection } = input;
  if (
    !provider ||
    provider.instanceId !== targetSelection.instanceId ||
    !isCoralCatalogFresh(provider, input.cwd)
  ) {
    return null;
  }

  if (!projection || projection.thread.activeProviderThreadId === null) {
    return null;
  }
  if (projection.runs.some((run) => BUSY_RUN_STATUSES.has(run.status))) {
    return null;
  }

  const activeProviderThread = projection.providerThreads.find(
    (thread) => thread.id === projection.thread.activeProviderThreadId,
  );
  if (
    !activeProviderThread ||
    activeProviderThread.driver !== "coral" ||
    activeProviderThread.providerInstanceId !== targetSelection.instanceId ||
    activeProviderThread.status !== "idle"
  ) {
    return null;
  }

  const coralUsage = activeProviderThread.contextUsage?.coral;
  const currentModel = coralUsage?.model.trim();
  const budget = coralUsage?.budget;
  if (
    !currentModel ||
    !budget ||
    // a turn that never settled leaves an older budget behind
    coralUsage.turn !== undefined ||
    !isPositiveSafeInt(budget.promptTokens) ||
    !isPositiveSafeInt(budget.contextWindow)
  ) {
    return null;
  }

  const targetModel = targetSelection.model.trim();
  if (!targetModel) return null;

  const catalogModel = provider.models.find((candidate) => candidate.slug === targetModel);
  if (!catalogModel?.coral) return null;

  if (catalogModel.subProvider !== undefined) {
    const subProvider = provider.subProviders?.find(
      (candidate) => candidate.name === catalogModel.subProvider,
    );
    if (subProvider?.stale === true || subProvider?.unavailableReason !== undefined) {
      return null;
    }
  }

  if (
    catalogModel.coral.stale === true ||
    catalogModel.coral.provenance === "stale" ||
    catalogModel.coral.provenance === "unavailable"
  ) {
    return null;
  }

  const resolved = resolveTargetCoralWindow({
    coral: catalogModel.coral,
    options: targetSelection.options,
    currentModel,
    targetModel,
    currentProfile: coralUsage?.profile?.trim() || undefined,
  });
  if (resolved === null) return null;

  // Staying on the same model and auto profile does not trigger a window shrink on the live session.
  const previousProfile = readRequestedCoralProfile(
    input.currentSelection?.options ?? projection.thread.modelSelection.options,
  );
  if (
    targetModel === currentModel &&
    resolved.targetProfile === null &&
    (previousProfile === null || previousProfile === "invalid")
  ) {
    return null;
  }

  // Never block equal/larger windows or uncertain prompt fits; server stays authoritative.
  if (resolved.targetWindow >= budget.contextWindow) return null;
  if (budget.promptTokens <= resolved.targetWindow) return null;

  return {
    promptTokens: budget.promptTokens,
    targetWindow: resolved.targetWindow,
    currentWindow: budget.contextWindow,
    currentModel,
    targetModel,
    targetProfile: resolved.targetProfile,
  };
}

export function formatCoralModelFitWarning(
  mismatch: CoralModelFitMismatch,
  resolve: M,
  locale: string,
): {
  readonly title: string;
  readonly description: string;
} {
  const promptTokens = mismatch.promptTokens.toLocaleString(locale);
  const targetWindow = mismatch.targetWindow.toLocaleString(locale);
  const title =
    mismatch.targetProfile !== null && mismatch.targetModel === mismatch.currentModel
      ? resolve(msg("Context profile is too small for this conversation"))
      : resolve(msg("Model context window is too small"));
  const description = resolve(
    msg`Current conversation uses about ${{ promptTokens }} tokens, which exceeds ${{ targetWindow }}. Compact this conversation on ${{ currentModel: mismatch.currentModel }} first (Compact now or /compact), then retry.`,
  );
  return { title, description };
}

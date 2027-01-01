// packages/client-runtime/src/scheduledTaskPermissions.ts
// permission defaults for scheduled tasks that launch a thread

import type { ProjectId } from "@456code/contracts/baseSchemas";
import {
  type ManagedPolicySummary,
  managedRuntimeModeDenial,
} from "@456code/contracts/managedPolicy";
import { isRuntimeModeAbove, RuntimeMode } from "@456code/contracts/providerPolicy";
import type { ProviderRuntimeModeLimit } from "@456code/contracts/server";
import type { ServerSettings } from "@456code/contracts/settings";
import { resolveProjectSettings } from "@456code/shared/projectSettings";

/** A saved mode survives edits. A new task can step down, but only a person can step it up. */
export function scheduledTaskPermissions(input: {
  readonly settings: ServerSettings;
  readonly projectId: ProjectId | null;
  readonly managedPolicy?: ManagedPolicySummary | undefined;
  readonly supportedRuntimeModes?: readonly RuntimeMode[] | undefined;
  readonly limits?: readonly ProviderRuntimeModeLimit[] | undefined;
  readonly choice?: RuntimeMode | null | undefined;
  readonly savedMode?: RuntimeMode | undefined;
}) {
  const supported = input.supportedRuntimeModes;
  const modes = RuntimeMode.literals.filter(
    (mode) => !supported?.length || supported.includes(mode),
  );
  const allowed = modes.filter(
    (mode) =>
      managedRuntimeModeDenial(input.managedPolicy, mode) === undefined &&
      !input.limits?.some((limit) => limit.mode === mode),
  );
  const requested =
    input.choice ??
    input.savedMode ??
    resolveProjectSettings(input.settings, input.projectId).settings.defaultRuntimeMode;
  const mode =
    input.savedMode !== undefined
      ? requested
      : (allowed.findLast((candidate) => !isRuntimeModeAbove(candidate, requested)) ?? requested);
  return { mode, modes, allowed };
}

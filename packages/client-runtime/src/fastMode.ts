// packages/client-runtime/src/fastMode.ts
// what the fast mode toggle asked for vs. what the provider says it is running
import type {
  OrchestrationV2ReportedFastMode,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
} from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

type FastModeDescriptor = Extract<ProviderOptionDescriptor, { type: "boolean" }>;

/** `pending` is asked for and not yet answered; the provider decides when the next turn runs. */
export type FastModeStatus = "off" | "pending" | "on" | "cooldown" | "unavailable";

function findFastModeDescriptor(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
): FastModeDescriptor | null {
  return (
    descriptors.find(
      (descriptor): descriptor is FastModeDescriptor =>
        descriptor.id === "fastMode" && descriptor.type === "boolean",
    ) ?? null
  );
}

export function resolveFastModeStatus(
  descriptor: FastModeDescriptor,
  reported: OrchestrationV2ReportedFastMode | null | undefined,
): FastModeStatus {
  if (descriptor.currentValue !== true) return "off";
  if (!reported) return descriptor.reportsState ? "pending" : "on";
  if (reported.state === "on" || reported.state === "cooldown") return reported.state;
  return reported.disabledReason === undefined ? "pending" : "unavailable";
}

/** Why a requested fast mode is not running, or null when there is nothing to explain. */
export function formatFastModeStatus(
  status: FastModeStatus,
  reported: OrchestrationV2ReportedFastMode | null | undefined,
  resolve: MFunctionType = mFallback,
): string | null {
  switch (status) {
    case "off":
    case "on":
      return null;
    case "pending":
      return resolve(msg("Fast mode will be requested with your next message"));
    case "cooldown":
      return resolve(msg("Fast mode is cooling down, running at standard speed"));
    case "unavailable":
      break;
  }
  switch (reported?.disabledReason) {
    case "extra_usage_disabled":
      return resolve(msg("Fast mode unavailable: usage credits are off"));
    case "free":
      return resolve(msg("Fast mode unavailable: needs a paid plan"));
    case "preference":
      return resolve(msg("Fast mode unavailable: turned off for your organization"));
    case "model_not_allowed":
      return resolve(msg("Fast mode unavailable: this model is not allowed"));
    case "network_error":
      return resolve(msg("Fast mode unavailable: could not check your account"));
    case "not_first_party":
      return resolve(msg("Fast mode unavailable with this provider"));
    case "disabled_by_env":
      return resolve(msg("Fast mode is turned off by an environment variable"));
    default:
      return resolve(msg("Fast mode unavailable"));
  }
}

/** A message that is only `/fast`, `/fast on` or `/fast off`; a bare one flips the toggle. */
export function parseFastModeCommand(text: string): "toggle" | "on" | "off" | null {
  const match = /^\/fast(?:\s+(on|off))?$/i.exec(text.trim());
  if (!match) return null;
  const argument = match[1]?.toLowerCase();
  return argument === "on" || argument === "off" ? argument : "toggle";
}

/** The toggle value a `/fast` command asks for, or null when the model has no fast toggle. */
export function resolveFastModeCommand(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  command: "toggle" | "on" | "off",
): boolean | null {
  const fastMode = findFastModeDescriptor(descriptors);
  if (!fastMode) return null;
  return command === "toggle" ? fastMode.currentValue !== true : command === "on";
}

export function withFastMode(
  options: ReadonlyArray<ProviderOptionSelection> | null | undefined,
  value: boolean,
): ReadonlyArray<ProviderOptionSelection> {
  return [
    ...(options ?? []).filter((option) => option.id !== "fastMode"),
    { id: "fastMode", value },
  ];
}

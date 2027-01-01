// packages/client-runtime/src/fanOutReadiness.ts
// says which of a lineup's models can run now, why the others cannot & what fixes that
import type { FanOutLineup, FanOutRole } from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import {
  fanOutModelBlock,
  type FanOutModelBlock,
  type FanOutModelSource,
  nextFanOutModel,
  sameFanOutModel,
  workingFanOutModels,
} from "@456code/shared/fanOut";
import { msg } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  isProviderCheckPending,
  resolveProviderInstanceDisplayName,
} from "./state/providerInstanceDisplay.ts";

/** Who does a role's work right now. */
export type FanOutStaffing =
  /** The checked workers that can run, or a review's first model. */
  | { readonly kind: "chosen"; readonly models: readonly ModelSelection[] }
  /** None of those can run, so the first backup that can takes over. */
  | { readonly kind: "backup"; readonly model: ModelSelection }
  | { readonly kind: "none" };

const chosenModels = (lineup: FanOutLineup, role: FanOutRole) =>
  role === "workers" ? workingFanOutModels(lineup) : lineup[role].models.slice(0, 1);

const rankedModels = (lineup: FanOutLineup, role: FanOutRole) =>
  role === "workers" ? lineup.workers : lineup[role].models;

export function fanOutStaffing(
  lineup: FanOutLineup,
  role: FanOutRole,
  source: FanOutModelSource,
): FanOutStaffing {
  const models = chosenModels(lineup, role).filter(
    (selection) => nextFanOutModel([selection], source) !== null,
  );
  if (models.length > 0) return { kind: "chosen", models };
  const model = nextFanOutModel(rankedModels(lineup, role), source);
  return model === null ? { kind: "none" } : { kind: "backup", model };
}

export interface FanOutReadinessContext {
  /** `now` must be the real time, or a limit that has reset still counts. */
  readonly source: FanOutModelSource;
  /** The model's name alone, without an "(unavailable)" note. */
  readonly nameOf: (selection: ModelSelection) => string;
  /** A reset time (epoch ms) as the client shows times, such as "tomorrow at 9:00 AM". */
  readonly formatReset: (at: number) => string;
}

export interface FanOutModelProblem {
  readonly kind: FanOutModelBlock["kind"] | "checking";
  /** Two or three words, for a badge. */
  readonly label: string;
  readonly reason: string;
  /** Null while the provider's state is still unknown. */
  readonly remedy: string | null;
  /** Where the remedy is, when settings have it. A null `instanceId` means the whole list. */
  readonly settings: { readonly instanceId: ProviderInstanceId | null } | null;
  /** Epoch ms; set only for a limit with a known reset. */
  readonly resetsAt: number | null;
}

/** Why a model cannot run right now and what fixes it, or null when it can. */
export function fanOutModelProblem(
  selection: ModelSelection,
  { source, formatReset }: Pick<FanOutReadinessContext, "source" | "formatReset">,
  resolve: M,
): FanOutModelProblem | null {
  const block = fanOutModelBlock(selection, source);
  if (block === null) return null;
  const snapshot = source.providers.find((entry) => entry.instanceId === selection.instanceId);
  const provider = snapshot ? resolveProviderInstanceDisplayName(snapshot) : selection.instanceId;
  const base = {
    kind: block.kind,
    settings: { instanceId: selection.instanceId },
    resetsAt: null,
  };
  switch (block.kind) {
    case "providers_unknown":
      return {
        ...base,
        label: resolve(msg({ context: "a provider's state is not known yet" })`Checking`),
        reason: resolve(msg("This environment hasn't reported its providers yet.")),
        remedy: null,
        settings: null,
      };
    case "provider_missing":
      return {
        ...base,
        label: resolve(msg("No provider")),
        reason: resolve(msg("This environment doesn't have the provider this model came from.")),
        remedy: resolve(msg("Add the provider, or choose another model.")),
        settings: { instanceId: null },
      };
    case "provider_off":
      return {
        ...base,
        label: resolve(msg("Provider off")),
        reason: block.project
          ? resolve(msg`${{ provider }} is turned off for this project.`)
          : resolve(msg`${{ provider }} is turned off on this environment.`),
        remedy: block.project
          ? resolve(msg("Turn it on for this project, or choose another model."))
          : resolve(msg("Turn it on, or choose another model.")),
      };
    case "provider_unavailable":
      return {
        ...base,
        label: resolve(msg({ context: "model cannot be used" })`Unavailable`),
        reason:
          snapshot?.unavailableReason ??
          snapshot?.message ??
          resolve(msg`${{ provider }} isn't available on this environment.`),
        remedy: resolve(msg("Check the provider, or choose another model.")),
      };
    case "not_installed":
      // A provider that is still being checked reads as not installed.
      return snapshot && snapshot.driver !== "acpRegistry" && isProviderCheckPending(snapshot)
        ? {
            ...base,
            kind: "checking",
            label: resolve(msg({ context: "a provider's state is not known yet" })`Checking`),
            reason: resolve(msg`456code is still checking ${{ provider }}.`),
            remedy: null,
            settings: null,
          }
        : {
            ...base,
            label: resolve(msg("Not installed")),
            reason: resolve(msg`${{ provider }} isn't installed on this environment.`),
            remedy: resolve(msg("Install it, or choose another model.")),
          };
    case "signed_out":
      return {
        ...base,
        label: resolve(msg("Signed out")),
        reason: resolve(msg`${{ provider }} is signed out.`),
        remedy: resolve(msg("Sign in, or choose another model.")),
      };
    case "update_required":
      return {
        ...base,
        label: resolve(msg("Update needed")),
        reason: resolve(
          msg`This model needs ${{ provider }} ${{ version: block.minVersion }} or newer.`,
        ),
        remedy: resolve(msg("Update the provider, or choose another model.")),
      };
    case "model_missing":
      return {
        ...base,
        label: resolve(msg("Not offered")),
        reason: resolve(msg`${{ provider }} doesn't list this model right now.`),
        remedy: resolve(msg("Check the provider's models, or choose another model.")),
      };
    case "out_of_usage":
      return {
        ...base,
        label: resolve(msg("Out of usage")),
        reason:
          block.resetsAt === null
            ? resolve(msg`${{ provider }} is out of usage for this model and gives no reset time.`)
            : resolve(
                msg`${{ provider }} is out of usage for this model. Resets ${{ time: formatReset(block.resetsAt) }}.`,
              ),
        remedy:
          block.resetsAt === null
            ? resolve(msg("It can run again once the provider reports more usage."))
            : resolve(msg("It can run again then, with no change here.")),
        settings: null,
        resetsAt: block.resetsAt,
      };
  }
}

/** One model's part in its role. A review that is off reads as it would when turned on. */
export interface FanOutModelReadiness {
  readonly selection: ModelSelection;
  /** `active` does the role's work now. `blocked` was chosen for it but cannot run. */
  readonly state: "active" | "backup" | "blocked";
  /** "Backup" or "Taking over", or null for a chosen model. */
  readonly place: string | null;
  readonly problem: FanOutModelProblem | null;
  /** The problem changes who runs, so it reads as a warning. An idle backup's does not. */
  readonly urgent: boolean;
}

export interface FanOutRoleReadiness {
  readonly role: FanOutRole;
  /** `unknown` until the environment reports its providers. */
  readonly staffing: FanOutStaffing["kind"] | "off" | "empty" | "unknown";
  /** How the list is used. Null where there is nothing to order. */
  readonly rule: string | null;
  /** What is different from the user's pick right now, or null when it runs as picked. */
  readonly notice: { readonly tone: "info" | "warning"; readonly text: string } | null;
  /** In the lineup's own order. */
  readonly models: readonly FanOutModelReadiness[];
}

function roleRule(
  role: FanOutRole,
  models: readonly ModelSelection[],
  sharing: boolean,
  resolve: M,
): string | null {
  if (role === "workers" && sharing) {
    return resolve(
      msg(
        "Checked models share the units. Unchecked models are backups, used in order when no checked model can run.",
      ),
    );
  }
  return models.length > 1
    ? resolve(msg("The first model runs. The others take over in order when it can't."))
    : null;
}

function roleNotice(
  role: FanOutRole,
  staffing: FanOutStaffing,
  chosen: readonly ModelSelection[],
  nameOf: FanOutReadinessContext["nameOf"],
  resolve: M,
): FanOutRoleReadiness["notice"] {
  const named = (models: readonly ModelSelection[]) => models.map(nameOf).join(", ");
  switch (staffing.kind) {
    case "chosen":
      return staffing.models.length === chosen.length
        ? null
        : {
            tone: "info",
            text: resolve(
              msg`Not every checked model can run right now. Units go to: ${{ models: named(staffing.models) }}.`,
            ),
          };
    case "backup":
      return {
        tone: "warning",
        text:
          role === "workers" && chosen.length > 1
            ? resolve(
                msg`No checked model can run right now, so ${{ model: nameOf(staffing.model) }} takes over.`,
              )
            : resolve(
                msg`${{ chosen: named(chosen) }} can't run right now, so ${{ model: nameOf(staffing.model) }} takes over.`,
              ),
      };
    case "none":
      return {
        tone: "warning",
        text:
          role === "workers"
            ? resolve(msg("No worker can run right now, backups included. Units would not start."))
            : role === "crossCheck"
              ? resolve(msg("No model here can run right now. Units would go unchecked."))
              : resolve(msg("No model here can run right now. The final review would not run.")),
      };
  }
}

/** One role of a lineup as it stands now, in words every client shares. */
export function fanOutRoleReadiness(
  input: FanOutReadinessContext & {
    readonly lineup: FanOutLineup;
    /** The server lets workers share the units. Without it only the first runs. */
    readonly sharing: boolean;
  },
  role: FanOutRole,
  resolve: M,
): FanOutRoleReadiness {
  const { source, nameOf, sharing } = input;
  const { sharing: _ignored, ...alone } = input.lineup;
  const lineup = sharing ? input.lineup : alone;
  const ranked = rankedModels(lineup, role);
  const chosen = chosenModels(lineup, role);
  const on = role === "workers" || lineup[role].enabled;
  const known = source.providers.length > 0;
  const current = fanOutStaffing(lineup, role, source);
  const staffing = !on ? "off" : ranked.length === 0 ? "empty" : known ? current.kind : "unknown";
  const takesOver = (selection: ModelSelection) =>
    on && current.kind === "backup" && sameFanOutModel(current.model, selection);
  return {
    role,
    staffing,
    rule: on ? roleRule(role, ranked, sharing, resolve) : null,
    notice:
      staffing === "empty"
        ? {
            tone: "warning",
            text:
              role === "workers"
                ? resolve(msg("Add a model to do the work."))
                : resolve(msg("Add a model, or turn this off.")),
          }
        : staffing === "off" || staffing === "unknown"
          ? null
          : roleNotice(role, current, chosen, nameOf, resolve),
    models: ranked.map((selection, index): FanOutModelReadiness => {
      const problem = fanOutModelProblem(selection, input, resolve);
      const isChosen = index < chosen.length;
      const urgent = on && problem?.remedy != null && (isChosen || current.kind === "none");
      const shared = { selection, problem, urgent };
      if (isChosen) return { ...shared, state: problem ? "blocked" : "active", place: null };
      return takesOver(selection)
        ? {
            ...shared,
            state: "active",
            place: resolve(msg({ context: "a backup model is doing the work now" })`Taking over`),
          }
        : {
            ...shared,
            state: "backup",
            place: resolve(
              msg({ context: "a model that takes over when another cannot run" })`Backup`,
            ),
          };
    }),
  };
}

import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";

import { serverEnvironment } from "./server";
import { usePrimaryEnvironmentId } from "./environments";

const EMPTY_MANAGED_POLICY_ATOM = Atom.make<ManagedPolicySummary | undefined>(undefined).pipe(
  Atom.withLabel("web-managed-policy:empty"),
);

const managedPolicyAtomFamily = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get): ManagedPolicySummary | undefined =>
      get(serverEnvironment.configValueAtom(environmentId))?.managedPolicy,
  ).pipe(Atom.withLabel(`web-managed-policy:${environmentId}`)),
);

/** The policy an environment's administrator applies, or undefined when it is unmanaged. */
export function useManagedPolicy(
  environmentId: EnvironmentId | null | undefined,
): ManagedPolicySummary | undefined {
  return useAtomValue(
    environmentId == null ? EMPTY_MANAGED_POLICY_ATOM : managedPolicyAtomFamily(environmentId),
  );
}

export function usePrimaryManagedPolicy(): ManagedPolicySummary | undefined {
  return useManagedPolicy(usePrimaryEnvironmentId());
}

/**
 * Why a control acting on several environments is unavailable: the first denial any target's
 * policy gives, since one refusing target refuses the whole action.
 */
export function firstManagedDenial(
  policies: Iterable<ManagedPolicySummary | undefined>,
  deny: (policy: ManagedPolicySummary | undefined) => string | undefined,
): string | undefined {
  for (const policy of policies) {
    const denial = deny(policy);
    if (denial !== undefined) return denial;
  }
  return undefined;
}

export interface ManagedInstanceLocks {
  /** Keys inside the instance's `config` users cannot change. */
  readonly configKeys: ReadonlySet<string>;
  /** Environment variables users cannot edit, rename, or remove. */
  readonly environmentNames: ReadonlySet<string>;
  /** Under a runtime-mode ceiling every variable is the administrator's, not only named ones. */
  readonly wholeEnvironment: boolean;
  readonly reason: string;
}

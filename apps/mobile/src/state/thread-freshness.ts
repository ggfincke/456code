import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "./atom-registry";
import { environmentPresentations } from "./presentation";
import { environmentThreadDetails, unconfirmedEnvironmentAtom } from "./threads";

/** Connected, and the socket has answered since the app came back. */
const environmentIsCurrentAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(environmentPresentations.connectionPhaseAtom(environmentId)) === "connected" &&
      !get(unconfirmedEnvironmentAtom(environmentId)),
  ).pipe(Atom.withLabel(`mobile-environment-is-current:${environmentId}`)),
);
const NEVER_CURRENT_ATOM = Atom.make(false).pipe(Atom.withLabel("mobile-is-current:empty"));
const NO_STATUS_ATOM = Atom.make(null).pipe(Atom.withLabel("mobile-thread-status:none"));

export function useEnvironmentIsCurrent(environmentId: EnvironmentId | null): boolean {
  return useAtomValue(
    environmentId === null ? NEVER_CURRENT_ATOM : environmentIsCurrentAtom(environmentId),
  );
}

/** False while the thread on screen is cached, syncing, or offline, so its live state may be over. */
export function useThreadIsCurrent(ref: ScopedThreadRef | null): boolean {
  const environmentCurrent = useEnvironmentIsCurrent(ref?.environmentId ?? null);
  const status = useAtomValue(
    ref === null ? NO_STATUS_ATOM : environmentThreadDetails.statusAtom(ref),
  );
  return environmentCurrent && status === "live";
}

export function readThreadIsCurrent(ref: ScopedThreadRef): boolean {
  return (
    appAtomRegistry.get(environmentIsCurrentAtom(ref.environmentId)) &&
    appAtomRegistry.get(environmentThreadDetails.statusAtom(ref)) === "live"
  );
}

import { useAtomValue } from "@effect/atom-react";
import { environmentSymbol } from "@456code/client-runtime/machine-symbols";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";

import { environmentPresentations } from "./environments.ts";

/** The machine icon of an environment, for every menu that lists environments. */
export function useEnvironmentSymbol() {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  return (environmentId: EnvironmentId) => environmentSymbol(presentations, environmentId);
}

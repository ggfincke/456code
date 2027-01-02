/**
 * At most one instance per id takes new sessions. A replaced one may stay open beside it until its
 * running turns finish.
 */
import type {
  ProviderInstanceConfigMap,
  ProviderInstanceId,
} from "@456code/contracts/providerInstance";
import type { SecretReference } from "@456code/contracts/secretReference";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

export interface ProviderInstanceRegistryMutatorShape {
  readonly reconcile: (configMap: ProviderInstanceConfigMap) => Effect.Effect<void>;
  /** Re-reads the secrets of every instance, or one, and rebuilds those whose secrets changed. */
  readonly reloadSecrets: (instanceId?: ProviderInstanceId) => Effect.Effect<void>;
  /** Rebuilds these live instances from their current configuration and the host environment. */
  readonly rebuild: (instanceIds: ReadonlyArray<ProviderInstanceId>) => Effect.Effect<void>;
  /**
   * Rebuilds the instances that read `reference` with `value`, keeping the other secrets a live
   * instance holds, and returns them. A parked instance reads its other secrets from the resolver.
   */
  readonly applySecret: (
    reference: SecretReference,
    value: string,
  ) => Effect.Effect<ReadonlyArray<ProviderInstanceId>>;
  /**
   * Starts with the current value. Lists each instance with sessions still on the launch settings
   * a save replaced, and how many threads are running a turn on them, which can be none.
   */
  readonly finishing: Stream.Stream<ReadonlyMap<ProviderInstanceId, number>>;
  /** Stops the sessions `finishing` lists for this instance, along with their running turns. */
  readonly stopFinishing: (instanceId: ProviderInstanceId) => Effect.Effect<void>;
}

export class ProviderInstanceRegistryMutator extends Context.Service<
  ProviderInstanceRegistryMutator,
  ProviderInstanceRegistryMutatorShape
>()("t3/provider/ProviderInstanceRegistryMutator") {}

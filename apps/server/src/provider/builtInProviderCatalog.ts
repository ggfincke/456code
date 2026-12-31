import type { ProviderDriverKind, ProviderInstanceId } from "@456code/contracts/providerInstance";
import type { ServerProvider } from "@456code/contracts/server";
import type * as Stream from "effect/Stream";
import type { ManagedServerProvider } from "@456code/provider-core/server/snapshot";

export type ProviderSnapshotSource = {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly getSnapshot: ManagedServerProvider["getSnapshot"];
  readonly refresh: ManagedServerProvider["refresh"];
  readonly streamChanges: Stream.Stream<ServerProvider>;
};

// apps/web/src/fincke/coralSendPolicy.ts
// keeps coral sends within its one-turn-at-a-time boundary

import type { ProviderDriverKind } from "@456code/contracts/providerInstance";

export function canSendToProvider(
  provider: ProviderDriverKind | undefined,
  phase: "connecting" | "running" | "ready" | "disconnected",
): boolean {
  return provider !== "coral" || phase === "ready";
}

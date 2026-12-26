// tests/apps/web/components/ChatView.logic.test.ts
// protects shared coral send eligibility

import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";
import { canSendToProvider } from "../../../../apps/web/src/fincke/coralSendPolicy";

it("uses the same ready-only boundary for manual sends and queue steering", () => {
  for (const phase of ["running", "connecting", "disconnected"] as const) {
    expect(canSendToProvider(ProviderDriverKind.make("coral"), phase)).toBe(false);
  }
  expect(canSendToProvider(ProviderDriverKind.make("coral"), "ready")).toBe(true);
  expect(canSendToProvider(ProviderDriverKind.make("codex"), "running")).toBe(true);
});

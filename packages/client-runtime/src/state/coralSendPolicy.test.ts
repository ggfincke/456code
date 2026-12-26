// packages/client-runtime/src/state/coralSendPolicy.test.ts
// protects per-target composer preflight

import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";
import { prepareComposerTargets } from "./coralSendPolicy.ts";

const targets = Object.freeze([
  Object.freeze({
    provider: ProviderDriverKind.make("codex"),
    interactionMode: "plan" as const,
    model: "codex-model",
  }),
  Object.freeze({
    provider: ProviderDriverKind.make("coral"),
    interactionMode: "plan" as const,
    model: "coral-model",
  }),
]);

it("normalizes only Coral without modifying the requested batch", () => {
  const result = prepareComposerTargets(targets, "full-access", 0, "Hello");
  expect(result.refusal).toBeNull();
  expect(result.targets).toEqual([
    { ...targets[0], runtimeMode: "full-access" },
    { ...targets[1], runtimeMode: "full-access", interactionMode: "default" },
  ]);
  expect(targets[1]!.interactionMode).toBe("plan");
});

it("rejects the entire attachment batch before returning dispatch targets", () => {
  const result = prepareComposerTargets(targets, "full-access", 1, "Hello");
  expect(result.refusal).toBe("attachments_unsupported");
  expect(result.targets).toBeNull();
  expect(prepareComposerTargets([targets[0]!], "full-access", 1, "Hello").targets).toEqual([
    { ...targets[0], runtimeMode: "full-access" },
  ]);
});

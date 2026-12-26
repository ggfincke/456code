// packages/client-runtime/src/consultation.test.ts
// check what reaches the lead when a panel is sent or resumed
import { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { projectComposerContextForProvider } from "@t3tools/shared/composerContextReferences";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import {
  consultationMessage,
  parseConsultationCommand,
  toggleParticipant,
} from "./consultation.ts";

const encodeContext = Schema.encodeSync(OrchestrationMessageContext);
const decodeContext = Schema.decodeSync(OrchestrationMessageContext);

it("keeps exact provider pairs and independent effort through message storage", () => {
  const command = parseConsultationCommand(
    "/consult model:a/lead model:b/one model:b/two model:c/org/one model:b/one Compare these",
  )!;
  expect(command.note).toBe("Compare these");
  expect(command.participants.map((p) => [p.instanceId, p.model])).toEqual([
    ["a", "lead"],
    ["b", "one"],
    ["b", "two"],
    ["c", "org/one"],
  ]);
  const participants = command.participants.map((p, index) => ({
    ...p,
    options: [{ id: "effort", value: index === 1 ? "low" : "high" }],
  }));
  expect(toggleParticipant(participants, participants[1]!)).toEqual([
    participants[0],
    participants[2],
    participants[3],
  ]);
  const message = consultationMessage({ ...command, participants, requestId: "first" });
  const { records } = decodeContext(encodeContext(message.context));
  const request = projectComposerContextForProvider({ text: message.text, records });
  expect(request).toContain(JSON.stringify(participants));
  expect(request).toContain("Compare these");
  expect(request).toContain('"requestId":"consultation_first"');
});

it("resolves unique pasted names but leaves ambiguous choices for the picker", () => {
  const catalog = [
    {
      instanceId: ProviderInstanceId.make("agy"),
      models: [{ name: "Gemini 4 Neon", slug: "gemini-4-neon" }],
    },
    {
      instanceId: ProviderInstanceId.make("claude"),
      models: [
        { name: "Claude Opus 5.5", slug: "opus" },
        { name: "Claude Fable", slug: "fable" },
      ],
    },
  ];
  const command = parseConsultationCommand("/debate @neon @opus consider @team", catalog)!;
  expect(command.participants.map((p) => p.model)).toEqual(["gemini-4-neon", "opus"]);
  expect(command.note).toBe("consider @team");
  expect(parseConsultationCommand("/consult @claude @gone", catalog)?.unresolved).toEqual([
    "@claude",
    "@gone",
  ]);
});

it("continues only the existing debate without offering a new panel", () => {
  const command = parseConsultationCommand("/debate continue account for latency")!;
  expect(command).toEqual({ mode: "continue", note: "account for latency", participants: [] });
  const message = consultationMessage({ ...command, requestId: "second" });
  const request = projectComposerContextForProvider({
    text: message.text,
    records: message.context.records,
  });
  expect(request).toContain('"mode":"continue"');
  expect(request).not.toContain('"participants"');
  expect(request).toContain("account for latency");
  expect(parseConsultationCommand("/debate continued support")?.mode).toBe("debate");
  expect(parseConsultationCommand("/consultation")).toBeNull();
});

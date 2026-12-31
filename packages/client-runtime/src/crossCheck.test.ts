// packages/client-runtime/src/crossCheck.test.ts
// a cross-check reaches the model as its prompt, & a failed start leaves no empty fork
import { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { ProviderInstanceId } from "@456code/contracts/providerInstance";
import { projectComposerContextForProvider } from "@456code/shared/composerContextReferences";
import { isSlashCommand, parseCrossCheckCommand } from "@456code/shared/composerTrigger";
import { createModelCapabilities } from "@456code/shared/model";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";

import { carryCrossCheckEffort, crossCheckMessage, runCrossCheckFork } from "./crossCheck.ts";

const source = {
  environmentId: EnvironmentId.make("furnace"),
  threadId: ThreadId.make("thread-1"),
  title: "Audit the gate",
  model: "GPT-6.2-Astra",
};

it("sends the prompt as the request, never as a provider slash command", () => {
  const note = parseCrossCheckCommand("/crosscheck is this overkill?")!.note;
  const message = crossCheckMessage({ ...source, note });
  // A slash command would reach the provider raw and hold the fork's history back.
  expect(isSlashCommand({ text: message.text, attachments: [] })).toBe(false);

  const sent = projectComposerContextForProvider({
    text: message.text,
    records: message.context.records,
  });
  expect(sent).toMatch(/^Cross-check this session\. GPT-6\.2-Astra did the work above/);
  expect(sent).toContain('t3_thread_read({"threadId":"thread-1","environmentId":"furnace"})');
  expect(sent.endsWith("Focus: is this overkill?")).toBe(true);
  expect(sent).not.toContain("t3_context");
});

it("keeps the note's own context beside the cross-check", () => {
  const mention = {
    version: 1,
    kind: "mention",
    contextId: "mention_1",
    label: "audit.md",
    path: "dev-docs/audit.md",
  } as const;
  const message = crossCheckMessage({
    ...source,
    note: "[audit.md](t3-context://v1/mention/mention_1)",
    context: { version: 1, records: [mention as never] },
  });
  const sent = projectComposerContextForProvider({
    text: message.text,
    records: message.context.records,
  });
  expect(sent).toContain("Focus: [Mention: audit.md; ref=mention_1]");
  expect(sent).toContain("path: dev-docs/audit.md");
  expect(sent).not.toContain('kind="crosscheck"');
});

const success = AsyncResult.success(undefined);
const failure = AsyncResult.fail(new Error("refused"));

it.each([
  { step: "fork", discards: false, steps: { fork: failure } },
  { step: "reach", discards: true, steps: { reach: null } },
  { step: "permissions", discards: true, steps: { permissions: failure } },
  { step: "send", discards: true, steps: { send: failure } },
])("discards an unused fork when $step fails", async ({ step, discards, steps }) => {
  const discard = vi.fn();
  const send = vi.fn(async () => steps.send ?? success);
  const outcome = await runCrossCheckFork("full-access", {
    fork: async () => steps.fork ?? success,
    awaitFork: async () => (steps.reach === null ? null : "approval-required"),
    setRuntimeMode: async () => steps.permissions ?? success,
    send,
    discard,
  });
  expect(outcome).toMatchObject({ status: "failed", step });
  expect(discard).toHaveBeenCalledTimes(discards ? 1 : 0);
  expect(send).toHaveBeenCalledTimes(step === "send" ? 1 : 0);
});

const effortModel = (id: string, levels: ReadonlyArray<string>) => ({
  instanceId: ProviderInstanceId.make("codex"),
  model: id,
  capabilities: createModelCapabilities({
    optionDescriptors: [
      {
        id,
        label: "Effort",
        type: "select",
        options: levels.map((level) => ({
          id: level,
          label: level,
          isDefault: level === "medium",
        })),
      },
    ],
  }),
});

it("carries the shown effort only to a model that has that level", () => {
  const from = {
    ...effortModel("effort", ["medium", "high"]),
    options: [{ id: "effort", value: "high" }],
  };
  expect(carryCrossCheckEffort(from, effortModel("reasoningEffort", ["medium", "high"]))).toEqual([
    { id: "reasoningEffort", value: "high" },
  ]);
  expect(carryCrossCheckEffort(from, effortModel("variant", ["low", "medium"]))).toBeUndefined();
});

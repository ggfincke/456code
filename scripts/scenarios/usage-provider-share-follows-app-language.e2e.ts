import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect } from "e2e";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

const encodeMessage = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

test(
  "A provider's token share follows the Usage page language",
  WEB,
  async ({ t3, app, screen }) => {
    await t3.project("usage-demo");
    await runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const timestamp = DateTime.formatIso(yield* DateTime.now);
        const sessionDir = path.join(T3_HOME, "opencode-history");
        const codexHome = path.join(T3_HOME, "usage-codex");
        const codexSessions = path.join(codexHome, "sessions");
        const jsonLines = (entries: readonly unknown[]) =>
          entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n";

        const messages = path.join(sessionDir, "storage", "message", "demo");
        yield* fs.makeDirectory(messages, { recursive: true });
        yield* fs.makeDirectory(codexSessions, { recursive: true });
        yield* fs.writeFileString(
          path.join(messages, "reply.json"),
          yield* encodeMessage({
            role: "assistant",
            sessionID: "demo",
            modelID: "fixture-model",
            providerID: "anthropic",
            time: { created: DateTime.toEpochMillis(yield* DateTime.now) },
            tokens: { input: 100 },
            cost: 0.02,
          }),
        );
        yield* fs.writeFileString(
          path.join(codexSessions, "rollout.jsonl"),
          jsonLines([
            { type: "session_meta", timestamp, payload: { id: "demo" } },
            { type: "turn_context", timestamp, payload: { model: "gpt-6.2-sol" } },
            {
              type: "event_msg",
              timestamp,
              payload: {
                type: "token_count",
                info: { last_token_usage: { input_tokens: 700, output_tokens: 0 } },
              },
            },
          ]),
        );
        const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
        const binaryPath = path.join(T3_HOME, "bin", "no-model");
        yield* client["server.updateSettings"]({
          patch: {},
          providerInstanceMutation: {
            operation: "upsert",
            instanceId: ProviderInstanceId.make("opencode"),
            instance: {
              driver: ProviderDriverKind.make("opencode"),
              enabled: true,
              usageAccess: "allowed",
              config: { binaryPath },
              environment: [{ name: "OPENCODE_DATA_DIR", value: sessionDir, sensitive: false }],
            },
          },
        });
        yield* client["server.updateSettings"]({
          patch: {},
          providerInstanceMutation: {
            operation: "upsert",
            instanceId: ProviderInstanceId.make("usage-codex"),
            instance: {
              driver: ProviderDriverKind.make("codex"),
              enabled: true,
              usageAccess: "allowed",
              config: { setupMode: "existing", binaryPath, homePath: codexHome },
            },
          },
        });
      }).pipe(Effect.scoped),
    );
    await t3.open("/settings/general");
    await screen.getByLabel("Language", { exact: true }).tap();
    await screen.getByText("Français", { exact: true }).tap();
    await screen.getByLabel("Langue", { exact: true }).waitFor();
    await t3.open("/usage");
    const usage = screen.getByRole("dialog", "Utilisation");
    await usage.getByRole("button", "Tokens", { exact: true }).tap();
    const share = usage.getByText(/^12[.,]5\s?% des tokens · 0,02\s?\$/);
    await share.waitFor();
    await app.screenshot("provider-token-share-in-french");
    await expect(share).toHaveText(/^12,5\s% des tokens · 0,02\s?\$/);
  },
);

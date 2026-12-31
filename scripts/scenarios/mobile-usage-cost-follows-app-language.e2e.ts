import { ProviderDriverKind, ProviderInstanceId } from "@456code/contracts/providerInstance";
import { expect } from "e2e";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { MOBILE, MOBILE_T3_HOME } from "../e2e.config.ts";
import { IOS, test } from "./t3-mobile.ts";
import { rpcClient, runPromise } from "./t3.ts";

const encodeMessage = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

test("Mobile Usage formats costs in German", IOS, async ({ t3, app, screen, device }) => {
  await t3.project("demo");
  await runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const sessionDir = path.join(MOBILE_T3_HOME, "opencode-history");

      const messages = path.join(sessionDir, "storage", "message", "demo");
      yield* fs.makeDirectory(messages, { recursive: true });

      yield* fs.writeFileString(
        path.join(messages, "reply.json"),
        yield* encodeMessage({
          role: "assistant",
          sessionID: "demo",
          modelID: "claude-sonnet-4-5",
          providerID: "anthropic",
          time: { created: DateTime.toEpochMillis(yield* DateTime.now) },
          tokens: { input: 42 },
          cost: 0.02,
        }),
      );
      const client = yield* rpcClient(MOBILE_T3_HOME, `http://127.0.0.1:${MOBILE.serverPort}`);
      yield* client["server.updateSettings"]({
        patch: {},
        providerInstanceMutation: {
          operation: "upsert",
          instanceId: ProviderInstanceId.make("opencode"),
          instance: {
            driver: ProviderDriverKind.make("opencode"),
            enabled: true,
            usageAccess: "allowed",
            config: { binaryPath: path.join(MOBILE_T3_HOME, "bin", "no-model") },
            environment: [{ name: "OPENCODE_DATA_DIR", value: sessionDir, sensitive: false }],
          },
        },
      });
    }).pipe(Effect.scoped),
  );

  await app.clearState().catch(() => {});
  await t3.open();
  await screen.getByText("demo", { exact: false }).first().waitFor({ timeout: 120_000 });
  await device.openLink("t3code-dev://settings/language", { app: "com.t3tools.t3code.dev" });
  await device.alert("accept").catch(() => {});
  await screen.getByLabel("Deutsch", { exact: true }).tap();
  await screen.getByText("Sprache", { exact: true }).first().waitFor();
  await device.openLink("t3code-dev://settings/usage?tab=usage", { app: "com.t3tools.t3code.dev" });
  await device.alert("accept").catch(() => {});
  const cost = screen.getByText(/^(?:\$0\.02|0,02\s?\$)\*$/);
  await cost.waitFor();
  await app.screenshot("german-usage-cost");
  await expect(cost).toHaveText(/^0,02\s?\$\*$/);
});

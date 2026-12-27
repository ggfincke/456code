import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Layer from "effect/Layer";
// apps/server/src/provider/Layers/CoralProvider.test.ts
// checks coral compatibility and model discovery

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { CoralSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { mergeProviderSnapshot } from "../ProviderRegistry.ts";
import {
  checkCoralProviderStatus,
  coralProviderModelsFromSessionSetup,
  overlayCoralSessionModels,
  probeCoralProviderStatus,
  pruneCoralSessionModels,
} from "./CoralProvider.ts";

const decodeSettings = Schema.decodeUnknownEffect(CoralSettings);
const encodeLiteral = Schema.encodeSync(Schema.fromJsonString(Schema.String));

const fixture = Effect.fn("coral.probe.fixture")(function* (mode = "ready") {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "coral-probe-" });
  const entry = path.join(dir, "agent.cjs");
  const log = path.join(dir, "requests");
  const pid = path.join(dir, "pid");
  yield* fs.writeFileString(log, "");
  yield* fs.writeFileString(
    entry,
    `
const fs = require('node:fs');
fs.writeFileSync(${encodeLiteral(pid)}, String(process.pid));
const mode = ${encodeLiteral(mode)};
if (process.argv[2] === 'models') {
  if (mode !== 'hosted') process.exit(1);
  console.log(JSON.stringify({models: [
    {name: 'local:model'},
    {name: 'anthropic/claude-opus-5-5'},
    {name: 'openai/gpt-6.1-sol'}
  ]}));
  process.exit(0);
}
if (mode === 'old') { console.log('Usage: coral [options]'); process.exit(0); }
require('node:readline').createInterface({input: process.stdin}).on('line', line => {
  const request = JSON.parse(line);
  fs.appendFileSync(${encodeLiteral(log)}, request.method + '\\n');
  if (mode === 'hang') return;
  console.log(JSON.stringify({jsonrpc:'2.0', id:request.id, result:{protocolVersion: mode === 'protocol' ? 99 : 1,
    agentInfo: {name: 'coral', version: 'fixture'},
    agentCapabilities: {sessionCapabilities: mode === 'no-resume' ? {} : {resume:{}}},
    authMethods: mode === 'auth' ? [{id:'required', name:'Required'}] : []}}));
}).on('close', () => process.exit(0));
`,
  );
  const binary = path.join(dir, "coral");
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  yield* fs.writeFileString(
    binary,
    `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(entry)} "$@"\n`,
  );
  yield* fs.chmod(binary, 0o755);
  const requests: string[] = [];
  let response = Response.json({
    models: [{ name: "local:model" }, { name: "model with spaces" }],
  });
  const client = HttpClient.make((request) => {
    requests.push(`${request.method} ${request.url}`);
    return Effect.succeed(HttpClientResponse.fromWeb(request, response));
  });
  const settings = yield* decodeSettings({
    enabled: true,
    binaryPath: binary,
    ollamaHost: "http://ollama.test/proxy",
  });
  return {
    settings,
    requests,
    setResponse: (value: Response) => {
      response = value;
    },
    check: (previous?: Parameters<typeof checkCoralProviderStatus>[2]) =>
      checkCoralProviderStatus(settings, process.env, previous).pipe(
        Effect.provideService(HttpClient.HttpClient, client),
      ),
    log: fs.readFileString(log),
    pid: fs.readFileString(pid),
  };
});

it.effect(
  "discovers exact models through metadata only and retains them after a failed refresh",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      const ready = yield* f.check();
      expect(ready.status).toBe("ready");
      expect(ready.models.map((model) => model.slug)).toEqual(["local:model", "model with spaces"]);
      expect(yield* f.log).toBe("initialize\n");
      expect(f.requests).toEqual(["GET http://ollama.test/proxy/api/tags"]);
      const pid = Number(yield* f.pid);
      expect(() => process.kill(pid, 0)).toThrow();
      f.setResponse(new Response("unavailable", { status: 503 }));
      const failed = yield* f.check(ready.models);
      expect(failed.status).toBe("error");
      expect(failed.models).toEqual(
        ready.models.map((model) => ({ ...model, coral: { ...model.coral, stale: true } })),
      );
      f.setResponse(Response.json({ models: [] }));
      const empty = yield* f.check(ready.models);
      expect(empty.status).toBe("error");
      expect(empty.models).toEqual([]);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      TestClock.withLive,
    ),
);

it.effect(
  "rejects non-ACP, incompatible resume/protocol, and required-auth agents without creating sessions",
  () =>
    Effect.gen(function* () {
      for (const mode of ["old", "no-resume", "protocol", "auth"]) {
        const f = yield* fixture(mode);
        expect((yield* f.check()).status).toBe("error");
        expect(yield* f.log).not.toContain("session/");
        expect(yield* f.log).not.toContain("authenticate");
        expect(f.requests).toEqual([]);
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      TestClock.withLive,
    ),
);

it.effect("discovers configured hosted models before creating a Coral session", () =>
  Effect.gen(function* () {
    const f = yield* fixture("hosted");
    const ready = yield* f.check();
    expect(ready.status).toBe("ready");
    expect(ready.models.map((model) => model.slug)).toEqual([
      "local:model",
      "anthropic/claude-opus-5-5",
      "openai/gpt-6.1-sol",
    ]);
    expect(f.requests).toEqual([]);
    expect(yield* f.log).toBe("initialize\n");
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    TestClock.withLive,
  ),
);

it.effect("groups hosted vendor models and leaves local models ungrouped", () =>
  Effect.gen(function* () {
    const f = yield* fixture("hosted");
    const ready = yield* f.check();
    expect(ready.models.map((model) => model.subProvider)).toEqual([
      undefined,
      "Anthropic",
      "OpenAI",
    ]);
    expect(ready.subProviders).toEqual([{ name: "Anthropic" }, { name: "OpenAI" }]);

    const sessionModels = coralProviderModelsFromSessionSetup({
      configOptions: [
        {
          id: "model",
          name: "Model",
          type: "select",
          currentValue: "qwen3.8:27b",
          options: [
            { value: "qwen3.8:27b", name: "qwen3.8:27b" },
            { value: "orcarouter/Qwen3.8-27B", name: "orcarouter/Qwen3.8-27B" },
            { value: "anthropic/claude-fable-5-2", name: "anthropic/claude-fable-5-2" },
          ],
        },
      ],
    });
    const overlaid = overlayCoralSessionModels(ready, sessionModels);
    expect(overlaid.models.map((model) => [model.slug, model.name, model.subProvider])).toEqual([
      ["local:model", "local:model", undefined],
      ["qwen3.8:27b", "qwen3.8:27b", undefined],
      ["orcarouter/Qwen3.8-27B", "orcarouter/Qwen3.8-27B", undefined],
      ["anthropic/claude-opus-5-5", "claude-opus-5-5", "Anthropic"],
      ["openai/gpt-6.1-sol", "gpt-6.1-sol", "OpenAI"],
      ["anthropic/claude-fable-5-2", "claude-fable-5-2", "Anthropic"],
    ]);
    expect(overlaid.subProviders).toEqual(ready.subProviders);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    TestClock.withLive,
  ),
);

it.effect("times out an unresponsive probe and releases its process", () =>
  Effect.gen(function* () {
    const f = yield* fixture("hang");
    const result = yield* f.check();
    expect(result.status).toBe("error");
    expect(result.message).toContain("timed out");
    expect(f.requests).toEqual([]);
    const pid = Number(yield* f.pid);
    expect(() => process.kill(pid, 0)).toThrow();
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    TestClock.withLive,
  ),
);

const makeCliFixture = Effect.fn("coral.cli.fixture")(function* (scriptBody: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "coral-cli-" });
  const entry = path.join(dir, "agent.cjs");
  const argsLog = path.join(dir, "models-args.jsonl");
  yield* fs.writeFileString(argsLog, "");
  yield* fs.writeFileString(
    entry,
    `
const fs = require('node:fs');
const argsLog = ${encodeLiteral(argsLog)};
if (process.argv[2] === 'models') {
  fs.appendFileSync(argsLog, JSON.stringify(process.argv.slice(2)) + '\\n');
  ${scriptBody}
  process.exit(0);
}
require('node:readline').createInterface({input: process.stdin}).on('line', line => {
  const request = JSON.parse(line);
  console.log(JSON.stringify({jsonrpc:'2.0', id:request.id, result:{protocolVersion: 1,
    agentInfo: {name: 'coral', version: '2.0.0'},
    agentCapabilities: {sessionCapabilities: {resume:{}}},
    authMethods: []}}));
}).on('close', () => process.exit(0));
`,
  );
  const binary = path.join(dir, "coral");
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  yield* fs.writeFileString(
    binary,
    `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(entry)} "$@"\n`,
  );
  yield* fs.chmod(binary, 0o755);
  const client = HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(request, new Response("unexpected", { status: 500 })),
    ),
  );
  const settings = yield* decodeSettings({
    enabled: true,
    binaryPath: binary,
    ollamaHost: "http://ollama.test/proxy",
  });
  return {
    settings,
    readModelCalls: () =>
      fs.readFileString(argsLog).pipe(
        Effect.map((text) =>
          text
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line) as string[]),
        ),
      ),
    probe: (
      previous?: Parameters<typeof probeCoralProviderStatus>[2],
      options?: Parameters<typeof probeCoralProviderStatus>[3],
    ) =>
      probeCoralProviderStatus(settings, process.env, previous, options).pipe(
        Effect.provideService(HttpClient.HttpClient, client),
      ),
  };
});

it.effect(
  "fetches bounded --details with cwd, selected priority, and profileWindows even when healthy /api/ps sets loaded",
  () =>
    Effect.gen(function* () {
      const f = yield* makeCliFixture(`
        const args = process.argv.slice(2);
        const detailsIdx = args.indexOf('--details');
        if (detailsIdx === -1) {
          const models = Array.from({ length: 18 }, (_, i) => ({
            name: 'local-' + i + ':latest',
            digest: 'digest-' + i,
            loaded: i === 0,
            ...(i === 0 ? { loadedWindow: 65536, vramBytes: 18000000000 } : {}),
          }));
          console.log(JSON.stringify({
            preferredModel: 'local-0:latest',
            backends: { ollama: true, openai: false, anthropic: false },
            models,
          }));
        } else {
          const requested = args.slice(detailsIdx + 1);
          const models = requested.map((name) =>
            name === 'local-17:latest'
              ? {
                  name,
                  digest: 'digest-17',
                  window: 65536,
                  native: 262144,
                  provenance: 'measured',
                  loaded: false,
                  profiles: ['safe', 'default', 'aggressive'],
                  profileWindows: { safe: 32768, default: 65536, aggressive: 98304 },
                  thinking: ['true', 'false', 'xhigh'],
                }
              : {
                  name,
                  digest: name === 'local-0:latest' ? 'digest-0' : undefined,
                  window: 32768,
                  native: 131072,
                  provenance: 'estimated',
                  loaded: name === 'local-0:latest',
                  ...(name === 'local-0:latest' ? { loadedWindow: 65536, vramBytes: 18000000000 } : {}),
                },
          );
          console.log(JSON.stringify({
            backends: { ollama: true, openai: false, anthropic: false },
            models,
          }));
        }
      `);

      const probed = yield* f.probe([], {
        prioritizedModels: ["local-17:latest"],
        cwd: "/workspace/demo",
      });
      expect(probed.supportsDetails).toBe(true);
      expect(probed.snapshot.status).toBe("ready");
      expect(probed.snapshot.models).toHaveLength(18);

      const calls = yield* f.readModelCalls();
      expect(calls).toHaveLength(3);
      expect(calls[1]?.slice(0, 7)).toEqual([
        "models",
        "--json",
        "--host",
        "http://ollama.test/proxy",
        "--cwd",
        "/workspace/demo",
        "--details",
      ]);
      // selected model is prioritized first in batch 1, followed by loaded/preferred model
      expect(calls[1]?.slice(7, 9)).toEqual(["local-17:latest", "local-0:latest"]);
      expect(calls[1]?.slice(7)).toHaveLength(16);
      expect(calls[2]?.slice(7)).toHaveLength(2);

      const selected = probed.snapshot.models.find((model) => model.slug === "local-17:latest");
      expect(selected?.coral?.provenance).toBe("measured");
      expect(selected?.coral?.window).toBe(65536);
      expect(selected?.coral?.profileWindows).toEqual({
        safe: 32768,
        default: 65536,
        aggressive: 98304,
      });
      const thinkingDescriptor = selected?.capabilities?.optionDescriptors?.find(
        (descriptor) => descriptor.id === "coral.thinking",
      );
      expect(thinkingDescriptor?.type === "select" ? thinkingDescriptor.options : []).toEqual(
        expect.arrayContaining([
          { id: "auto", label: "Auto", isDefault: true },
          { id: "xhigh", label: "Extra High" },
        ]),
      );
      const profileDescriptor = selected?.capabilities?.optionDescriptors?.find(
        (descriptor) => descriptor.id === "coral.contextProfile",
      );
      expect(profileDescriptor?.type === "select" ? profileDescriptor.options : []).toEqual([
        { id: "auto", label: "Auto", isDefault: true },
        { id: "safe", label: "Safe (33k)" },
        { id: "default", label: "Default (66k)" },
        { id: "aggressive", label: "Aggressive (98k)" },
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      TestClock.withLive,
    ),
);

it.effect(
  "distinguishes stale vs unavailable backends, clears Ollama residency on outage, and never auto-selects hosted models",
  () =>
    Effect.gen(function* () {
      const f = yield* makeCliFixture(`
        const args = process.argv.slice(2);
        const phase = process.env.TEST_PHASE;
        const detailsIdx = args.indexOf('--details');
        if (phase === 'initial') {
          if (detailsIdx === -1) {
            console.log(JSON.stringify({
              preferredModel: 'local:a',
              backends: { ollama: true, openai: true, anthropic: true },
              models: [
                { name: 'local:a', digest: 'd-a', loaded: true, loadedWindow: 65536, vramBytes: 12000000000 },
                { name: 'local:broken', digest: 'd-b', loaded: false },
                { name: 'anthropic/claude-sonnet-4-6', effort: { default: 'high', levels: ['low', 'high'] } },
                { name: 'openai/gpt-5.4', effort: { default: 'high', levels: ['high'] } },
              ],
            }));
          } else {
            console.log(JSON.stringify({
              backends: { ollama: true, openai: false, anthropic: false },
              models: [
                { name: 'local:a', digest: 'd-a', window: 65536, provenance: 'measured', loaded: true, loadedWindow: 65536, vramBytes: 12000000000 },
                { name: 'local:broken', digest: 'd-b', provenance: 'unavailable', reason: 'inspect failed', loaded: false },
              ],
            }));
          }
        } else {
          // Ollama & OpenAI fail while Anthropic stays healthy
          console.log(JSON.stringify({
            backends: { ollama: false, openai: false, anthropic: true },
            models: [
              { name: 'anthropic/claude-sonnet-4-6', effort: { default: 'high', levels: ['low', 'high'] } },
            ],
          }));
        }
      `);

      const initial = yield* probeCoralProviderStatus(
        f.settings,
        { ...process.env, TEST_PHASE: "initial" },
        [],
      ).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(request, new Response("unexpected", { status: 500 })),
            ),
          ),
        ),
      );
      const broken = initial.snapshot.models.find((model) => model.slug === "local:broken");
      expect(broken?.coral?.provenance).toBe("unavailable");
      expect(broken?.coral?.stale).toBeUndefined();

      const partialOutage = yield* probeCoralProviderStatus(
        f.settings,
        { ...process.env, TEST_PHASE: "outage" },
        initial.snapshot.models,
      ).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(request, new Response("unexpected", { status: 500 })),
            ),
          ),
        ),
      );
      expect(partialOutage.snapshot.status).toBe("ready");
      const staleLocal = partialOutage.snapshot.models.find((model) => model.slug === "local:a");
      expect(staleLocal?.coral?.stale).toBe(true);
      expect(staleLocal?.coral?.loaded).toBeUndefined();
      expect(staleLocal?.coral?.loadedWindow).toBeUndefined();
      expect(staleLocal?.coral?.vramBytes).toBeUndefined();
      const anthropic = partialOutage.snapshot.models.find(
        (model) => model.slug === "anthropic/claude-sonnet-4-6",
      );
      expect(anthropic?.coral?.stale).toBeUndefined();
      expect(anthropic?.isDefault).toBeUndefined();
      expect(partialOutage.snapshot.subProviders).toEqual([
        { name: "Anthropic" },
        { name: "OpenAI", stale: true },
      ]);

      // even with no retained local models, a hosted-only catalog never promotes a hosted default
      const hostedOnly = yield* probeCoralProviderStatus(
        f.settings,
        { ...process.env, TEST_PHASE: "outage" },
        [],
      ).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(request, new Response("unexpected", { status: 500 })),
            ),
          ),
        ),
      );
      expect(hostedOnly.snapshot.models.map((model) => [model.slug, model.isDefault])).toEqual([
        ["anthropic/claude-sonnet-4-6", undefined],
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      TestClock.withLive,
    ),
);

it.effect(
  "reconciles authoritative empty catalogs, prunes removed session models, and never restores capabilities across digest changes",
  () =>
    Effect.gen(function* () {
      const f = yield* makeCliFixture(`
        const args = process.argv.slice(2);
        const phase = process.env.TEST_PHASE;
        const detailsIdx = args.indexOf('--details');
        if (phase === 'v1') {
          if (detailsIdx === -1) {
            console.log(JSON.stringify({
              preferredModel: 'qwen:latest',
              backends: { ollama: true, openai: true, anthropic: true },
              models: [{ name: 'qwen:latest', digest: 'digest-v1', loaded: false }],
            }));
          } else {
            console.log(JSON.stringify({
              backends: { ollama: true, openai: false, anthropic: false },
              models: [{
                name: 'qwen:latest',
                digest: 'digest-v1',
                window: 65536,
                provenance: 'measured',
                profiles: ['safe', 'default'],
                profileWindows: { safe: 32768, default: 65536 },
                thinking: ['true', 'false'],
              }],
            }));
          }
        } else if (phase === 'v2') {
          if (detailsIdx === -1) {
            console.log(JSON.stringify({
              preferredModel: 'qwen:latest',
              backends: { ollama: true, openai: true, anthropic: true },
              models: [{ name: 'qwen:latest', digest: 'digest-v2', loaded: false }],
            }));
          } else {
            console.log(JSON.stringify({
              backends: { ollama: true, openai: false, anthropic: false },
              models: [{
                name: 'qwen:latest',
                digest: 'digest-v2',
                window: 32768,
                provenance: 'estimated',
              }],
            }));
          }
        } else {
          console.log(JSON.stringify({
            backends: { ollama: true, openai: true, anthropic: true },
            models: [],
          }));
        }
      `);

      const httpClient = HttpClient.make((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(request, new Response("unexpected", { status: 500 })),
        ),
      );
      const stamp = (
        draft: Parameters<typeof overlayCoralSessionModels>[0] &
          Omit<ServerProvider, "instanceId" | "driver">,
      ): ServerProvider => ({
        ...draft,
        instanceId: ProviderInstanceId.make("coral"),
        driver: ProviderDriverKind.make("coral"),
      });

      const v1 = yield* probeCoralProviderStatus(
        f.settings,
        { ...process.env, TEST_PHASE: "v1" },
        [],
      ).pipe(Effect.provideService(HttpClient.HttpClient, httpClient));
      const v1Provider = stamp(v1.snapshot);
      expect(v1Provider.models[0]?.capabilities?.optionDescriptors?.length).toBe(2);

      // digest change drops prior thinking/profile capabilities in both overlay and ProviderRegistry merge
      const v2 = yield* probeCoralProviderStatus(
        f.settings,
        { ...process.env, TEST_PHASE: "v2" },
        v1.snapshot.models,
      ).pipe(Effect.provideService(HttpClient.HttpClient, httpClient));
      const overlaidV2 = overlayCoralSessionModels(v2.snapshot, v1.snapshot.models);
      expect(overlaidV2.models[0]?.capabilities?.optionDescriptors).toEqual([]);
      const mergedV2 = mergeProviderSnapshot(v1Provider, stamp(overlaidV2));
      expect(mergedV2.models[0]?.coral?.digest).toBe("digest-v2");
      expect(mergedV2.models[0]?.capabilities?.optionDescriptors).toEqual([]);

      // authoritative backends prune confirmed removals from session additions while keeping non-authoritative ones
      const sessionModels = coralProviderModelsFromSessionSetup({
        configOptions: [
          {
            id: "model",
            name: "Model",
            type: "select",
            currentValue: "removed:latest",
            options: [
              { value: "removed:latest", name: "removed:latest" },
              { value: "anthropic/claude-opus-4-6", name: "anthropic/claude-opus-4-6" },
            ],
          },
        ],
      });
      expect(
        pruneCoralSessionModels(sessionModels, new Set(["ollama"])).map((model) => model.slug),
      ).toEqual(["anthropic/claude-opus-4-6"]);
      expect(
        pruneCoralSessionModels(sessionModels, new Set(["ollama", "openai", "anthropic"])),
      ).toEqual([]);

      // authoritative empty catalog stays empty through ProviderRegistry.mergeProviderSnapshot
      const empty = yield* probeCoralProviderStatus(
        f.settings,
        { ...process.env, TEST_PHASE: "empty" },
        v2.snapshot.models,
      ).pipe(Effect.provideService(HttpClient.HttpClient, httpClient));
      expect(empty.snapshot.status).toBe("error");
      expect(empty.snapshot.models).toEqual([]);
      const mergedEmpty = mergeProviderSnapshot(mergedV2, stamp(empty.snapshot));
      expect(mergedEmpty.models).toEqual([]);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      TestClock.withLive,
    ),
);

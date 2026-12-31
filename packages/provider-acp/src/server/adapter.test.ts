import { describe, expect, it } from "vite-plus/test";

import { McpServerName } from "@456code/contracts/agentTools";
import { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { ProviderInstanceId } from "@456code/contracts/providerInstance";
import type { ThreadTokenUsageSnapshot } from "@456code/contracts/providerRuntime";

import { acpCarriedCoralUsage, acpMcpContext, acpUnnamedTextEndsInsideCode } from "./adapter.ts";

describe("acpMcpContext", () => {
  it("reaches gateway-routed servers over the stdio bridge when the agent takes no HTTP", () => {
    const endpoint = "http://127.0.0.1:3773/mcp";
    const context = acpMcpContext(
      {
        environmentId: EnvironmentId.make("environment"),
        threadId: ThreadId.make("thread"),
        providerSessionId: "session",
        providerInstanceId: ProviderInstanceId.make("fx"),
        endpoint,
        authorizationHeader: "Bearer session",
        browserToolsAvailable: false,
        tools: {
          servers: [
            {
              name: McpServerName.make("notes"),
              transport: {
                type: "http",
                url: `${endpoint}/up/notes`,
                headers: [{ name: "Authorization", value: "Bearer session", sensitive: true }],
              },
            },
          ],
          disabledSkills: [],
          fingerprint: "",
        },
      },
      { command: "/usr/bin/t3", entrypoint: undefined },
      true,
      undefined,
      undefined,
    );
    const bridged = context.servers.find((server) => server.name === "notes");
    expect(bridged).toMatchObject({
      command: "/usr/bin/t3",
      env: expect.arrayContaining([
        { name: "T3_ACP_MCP_ENDPOINT", value: `${endpoint}/up/notes` },
        { name: "T3_ACP_MCP_AUTHORIZATION", value: "Bearer session" },
      ]),
    });
    // An agent that takes HTTP gets the gateway address directly.
    expect(context.httpServers.find((server) => server.name === "notes")).toMatchObject({
      type: "http",
      url: `${endpoint}/up/notes`,
    });
  });
});

describe("acpCarriedCoralUsage", () => {
  const budget = {
    contextWindow: 32_768,
    promptLimit: 24_000,
    promptTokens: 10_000,
    responseReserve: 8_768,
    history: 6_000,
    instructions: 3_000,
    other: 1_000,
  };
  const session = { version: 1, generation: "gen-1", model: "qwen3.8:27b" } as const;
  const idle: ThreadTokenUsageSnapshot = {
    usedTokens: 10_000,
    maxTokens: 32_768,
    coral: {
      ...session,
      revision: 1,
      budget,
      profile: "local",
      lastReply: { inputTokens: 9_000, outputTokens: 50 },
    },
  };
  const midTurn: ThreadTokenUsageSnapshot = {
    usedTokens: 11_000,
    maxTokens: 32_768,
    coral: {
      ...session,
      revision: 2,
      turn: { inputTokens: 500, outputTokens: 20, partial: false, cachePartial: false },
    },
  };

  it("keeps the last budget and reply through a mid-turn update", () => {
    expect(acpCarriedCoralUsage(midTurn, idle).coral).toEqual({
      ...midTurn.coral,
      budget,
      profile: "local",
      lastReply: idle.coral?.lastReply,
    });
  });

  it("does not carry a budget the update no longer matches", () => {
    const coral = midTurn.coral!;
    for (const usage of [
      { ...midTurn, coral: { ...coral, generation: "gen-2" } },
      { ...midTurn, coral: { ...coral, model: "muse" } },
      { ...midTurn, maxTokens: 16_384 },
    ]) {
      expect(acpCarriedCoralUsage(usage, idle).coral).not.toHaveProperty("budget");
    }
    // a compaction drops the previous snapshot
    expect(acpCarriedCoralUsage(midTurn, undefined)).toBe(midTurn);
  });
});

describe("acpUnnamedTextEndsInsideCode", () => {
  it("treats closed code and plain text as safe to split", () => {
    expect(acpUnnamedTextEndsInsideCode("Let me check `config.json`.")).toBe(false);
    expect(acpUnnamedTextEndsInsideCode("Use \\`escaped\\` ticks.")).toBe(false);
    expect(acpUnnamedTextEndsInsideCode("Here is the script:\n```bash\necho ok\n```\n")).toBe(
      false,
    );
    expect(acpUnnamedTextEndsInsideCode("I'll search **/*.ts for usages.")).toBe(false);
    expect(acpUnnamedTextEndsInsideCode("Checking")).toBe(false);
    expect(acpUnnamedTextEndsInsideCode("")).toBe(false);
  });
});

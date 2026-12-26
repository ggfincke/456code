import {
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurn,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { CoralSessionInsights } from "@t3tools/contracts/providerRuntime";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  computeCoralProviderThreadTotals,
  createOrchestrationV2TurnItemVisibility,
  isOrchestrationV2TurnItemVisible,
  isStaleCoralContextUsage,
  looksLikeInterimNarration,
  mergeCoralProviderThreadUpdate,
} from "./orchestrationV2Timeline.ts";

const runId = RunId.make("run:timeline-visibility");
const nodeId = NodeId.make("node:timeline-visibility");
const otherRunId = RunId.make("run:timeline-visibility:other");
const otherNodeId = NodeId.make("node:timeline-visibility:other");
type VisibilityInput = Parameters<typeof createOrchestrationV2TurnItemVisibility>[0];

const ordinaryStatuses = [
  "preparing",
  "starting",
  "running",
  "waiting",
  "completed",
  "interrupted",
  "failed",
] as const;

describe.each([
  ["point", isOrchestrationV2TurnItemVisible],
  [
    "indexed",
    (input: Parameters<typeof isOrchestrationV2TurnItemVisible>[0]) =>
      createOrchestrationV2TurnItemVisibility(input)(input.item),
  ],
] as const)("%s timeline visibility", (_, isVisible) => {
  it("hides unpaired interruption results from superseded attempts", () => {
    expect(
      isVisible({
        item: { type: "run_interrupt_result", runId, nodeId },
        runs: [{ id: runId, status: "running" }],
        attempts: [{ runId, rootNodeId: nodeId, status: "superseded" }],
        items: [{ type: "run_interrupt_result", runId, nodeId }],
      }),
    ).toBe(false);
  });

  it.each([
    { status: "running", visible: true },
    { status: "rolled_back", visible: false },
  ] as const)(
    "keeps paired superseded results unless the run is rolled back ($status)",
    ({ status, visible }) => {
      expect(
        isVisible({
          item: { type: "run_interrupt_result", runId, nodeId },
          runs: [{ id: runId, status }],
          attempts: [{ runId, rootNodeId: nodeId, status: "superseded" }],
          items: [
            { type: "run_interrupt_request", runId, nodeId },
            { type: "run_interrupt_result", runId, nodeId },
          ],
        }),
      ).toBe(visible);
    },
  );

  it("keeps interruption results from terminal attempts without a request", () => {
    expect(
      isVisible({
        item: { type: "run_interrupt_result", runId, nodeId },
        runs: [{ id: runId, status: "interrupted" }],
        attempts: [{ runId, rootNodeId: nodeId, status: "interrupted" }],
        items: [{ type: "run_interrupt_result", runId, nodeId }],
      }),
    ).toBe(true);
  });

  it.each<{
    status: VisibilityInput["runs"][number]["status"];
    startedAt?: string;
    hidden: string[];
  }>([
    ...ordinaryStatuses.map((status) => ({ status, hidden: [] })),
    { status: "queued", hidden: ["queued"] },
    { status: "cancelled", hidden: ["queued"] },
    { status: "cancelled", startedAt: "2026-11-23T06:11:54.535Z", hidden: [] },
    {
      status: "rolled_back",
      hidden: ["queued", "start", "steer", "promoted", "legacy", "assistant", "request", "result"],
    },
  ])(
    "keeps the correct transcript rows for $status runs (started $startedAt)",
    ({ status, startedAt, hidden }) => {
      const rows = [
        { id: "queued", type: "user_message", inputIntent: "queued_turn", runId, nodeId },
        { id: "start", type: "user_message", inputIntent: "turn_start", runId, nodeId },
        { id: "steer", type: "user_message", inputIntent: "steer", runId, nodeId },
        {
          id: "promoted",
          type: "user_message",
          inputIntent: "promoted_queued_to_steer",
          runId,
          nodeId,
        },
        { id: "legacy", type: "user_message", runId, nodeId },
        { id: "assistant", type: "assistant_message", inputIntent: "queued_turn", runId, nodeId },
        { id: "request", type: "run_interrupt_request", runId, nodeId },
        { id: "result", type: "run_interrupt_result", runId, nodeId },
        { id: "null", type: "user_message", inputIntent: "queued_turn", runId: null, nodeId },
        {
          id: "missing",
          type: "user_message",
          inputIntent: "queued_turn",
          runId: otherRunId,
          nodeId,
        },
      ] satisfies ReadonlyArray<VisibilityInput["items"][number] & { id: string }>;
      const input = {
        runs: [
          {
            id: runId,
            status,
            ...(startedAt === undefined ? {} : { startedAt: DateTime.makeUnsafe(startedAt) }),
          },
        ],
        attempts: [],
        items: rows,
      } satisfies VisibilityInput;
      expect(rows.filter((item) => isVisible({ ...input, item })).map((item) => item.id)).toEqual(
        [
          "queued",
          "start",
          "steer",
          "promoted",
          "legacy",
          "assistant",
          "request",
          "result",
          "null",
          "missing",
        ].filter((id) => !hidden.some((hiddenId) => hiddenId === id)),
      );
    },
  );

  it.each([
    { name: "unpaired", runId, nodeId, requests: [], visible: false },
    { name: "other run", runId: otherRunId, nodeId, requests: [], visible: true },
    {
      name: "unknown root",
      runId,
      nodeId: NodeId.make("node:unknown"),
      requests: [],
      visible: true,
    },
    { name: "other request", runId, nodeId, requests: [otherRunId], visible: false },
    { name: "paired request", runId, nodeId, requests: [runId], visible: true },
  ] satisfies ReadonlyArray<{
    name: string;
    runId: VisibilityInput["items"][number]["runId"];
    nodeId: VisibilityInput["items"][number]["nodeId"];
    requests: VisibilityInput["items"][number]["runId"][];
    visible: boolean;
  }>)("matches superseded roots and requests for $name results", (row) => {
    const item = { type: "run_interrupt_result", runId: row.runId, nodeId: row.nodeId } as const;
    const requests = row.requests.map((requestRunId) => ({
      type: "run_interrupt_request" as const,
      runId: requestRunId,
      nodeId: otherNodeId,
    }));
    for (const items of [
      [...requests, item],
      [item, ...requests],
    ]) {
      expect(
        isVisible({
          item,
          runs: [],
          attempts: [
            { runId, rootNodeId: nodeId, status: "superseded" },
            { runId, rootNodeId: otherNodeId, status: "superseded" },
          ],
          items,
        }),
      ).toBe(row.visible);
    }
  });
});

describe("looksLikeInterimNarration", () => {
  it.each([
    ["Let me check the changed files.", true],
    ["I'm still running the build.", true],
    ["Let me know if you want changes.", false],
    ["Let me summarise: the build passes.", false],
    ["No files were changed.", false],
  ])("%j is narration: %s", (text, expected) => {
    expect(looksLikeInterimNarration(text)).toBe(expected);
  });
});

const coralThreadId = ProviderThreadId.make("provider-thread:coral:main");
const otherProviderThreadId = ProviderThreadId.make("provider-thread:coral:other");
const appThreadId = ThreadId.make("thread:coral:main");
const coralInstanceId = ProviderInstanceId.make("coral");
const coralTimestamp = DateTime.makeUnsafe("2026-12-23T12:00:00.000Z");

function makeCoralThread(
  overrides: Partial<OrchestrationV2ProviderThread> = {},
): OrchestrationV2ProviderThread {
  return {
    id: coralThreadId,
    driver: ProviderDriverKind.make("coral"),
    providerInstanceId: coralInstanceId,
    providerSessionId: null,
    appThreadId,
    ownerNodeId: null,
    nativeThreadRef: null,
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 1,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    contextUsage: null,
    nativeMetadata: null,
    goal: null,
    createdAt: coralTimestamp,
    updatedAt: coralTimestamp,
    ...overrides,
  };
}

function makeCoralTurn(
  id: string,
  ordinal: number,
  overrides: Partial<OrchestrationV2ProviderTurn> = {},
): OrchestrationV2ProviderTurn {
  return {
    id: ProviderTurnId.make(id),
    providerThreadId: coralThreadId,
    nodeId,
    runAttemptId: null,
    nativeTurnRef: null,
    ordinal,
    status: "completed",
    startedAt: coralTimestamp,
    completedAt: coralTimestamp,
    ...overrides,
  };
}

function makeCoralContextUsage(
  generation: string,
  revision: number,
  overrides: Partial<CoralSessionInsights> = {},
) {
  return {
    usedTokens: 1_000,
    coral: {
      version: 1 as const,
      generation,
      revision,
      model: "gemma4:31b-mlx",
      ...overrides,
    },
  };
}

describe("coral provider thread totals", () => {
  it("deduplicates repeated turn ids and preserves prior usage when a duplicate omits it", () => {
    const turn1 = makeCoralTurn("turn-1", 1, {
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "complete",
        hasSubagents: false,
        inputTokens: 400,
        outputTokens: 100,
        cachedInputTokens: 250,
      },
    });
    const turn1WithoutUsage = makeCoralTurn("turn-1", 1);
    const turn2Initial = makeCoralTurn("turn-2", 2, {
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "complete",
        hasSubagents: false,
        inputTokens: 100,
        outputTokens: 20,
        cachedInputTokens: 50,
      },
    });
    const turn2Updated = makeCoralTurn("turn-2", 2, {
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "complete",
        hasSubagents: false,
        inputTokens: 300,
        outputTokens: 60,
        cachedInputTokens: 150,
      },
    });

    expect(
      computeCoralProviderThreadTotals(coralThreadId, [
        turn1,
        turn1WithoutUsage,
        turn2Initial,
        turn2Updated,
      ]),
    ).toEqual({
      inputTokens: 700,
      outputTokens: 160,
      cachedInputTokens: 400,
      partial: false,
      cachePartial: false,
    });
  });

  it("ignores other threads, unsettled turns, local commands, and empty dropped prompts", () => {
    const turns = [
      makeCoralTurn("other-thread", 1, {
        providerThreadId: otherProviderThreadId,
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          hasSubagents: false,
          inputTokens: 999,
          outputTokens: 999,
          cachedInputTokens: 999,
        },
      }),
      makeCoralTurn("running", 2, {
        status: "running",
        completedAt: null,
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          hasSubagents: false,
          inputTokens: 500,
          outputTokens: 50,
          cachedInputTokens: 100,
        },
      }),
      makeCoralTurn("local-cmd", 3, {
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          hasSubagents: false,
          localCommand: true,
          inputTokens: 200,
          outputTokens: 20,
          cachedInputTokens: 50,
        },
      }),
      makeCoralTurn("dropped-empty", 4, { promptDropped: true }),
    ];

    expect(computeCoralProviderThreadTotals(coralThreadId, turns)).toBeUndefined();

    const droppedWithUsage = makeCoralTurn("dropped-measured", 5, {
      promptDropped: true,
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "complete",
        hasSubagents: false,
        inputTokens: 120,
        outputTokens: 30,
        cachedInputTokens: 40,
      },
    });
    expect(computeCoralProviderThreadTotals(coralThreadId, [...turns, droppedWithUsage])).toEqual({
      inputTokens: 120,
      outputTokens: 30,
      cachedInputTokens: 40,
      partial: false,
      cachePartial: false,
    });
  });

  it("tracks incomplete measurements and missing cache separately", () => {
    const unmeasuredSettled = makeCoralTurn("unmeasured", 1, { status: "failed" });
    expect(computeCoralProviderThreadTotals(coralThreadId, [unmeasuredSettled])).toEqual({
      partial: true,
      cachePartial: true,
    });

    const completeTurn = makeCoralTurn("complete", 1, {
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "complete",
        hasSubagents: false,
        inputTokens: 500,
        outputTokens: 80,
        cachedInputTokens: 300,
      },
    });
    const missingCacheTurn = makeCoralTurn("missing-cache", 2, {
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "complete",
        hasSubagents: false,
        inputTokens: 200,
        outputTokens: 40,
      },
    });
    expect(
      computeCoralProviderThreadTotals(coralThreadId, [completeTurn, missingCacheTurn]),
    ).toEqual({
      inputTokens: 700,
      outputTokens: 120,
      cachedInputTokens: 300,
      partial: false,
      cachePartial: true,
    });

    const partialTurn = makeCoralTurn("partial", 3, {
      status: "interrupted",
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "partial",
        hasSubagents: false,
        inputTokens: 150,
      },
    });
    expect(computeCoralProviderThreadTotals(coralThreadId, [completeTurn, partialTurn])).toEqual({
      inputTokens: 650,
      outputTokens: 80,
      cachedInputTokens: 300,
      partial: true,
      cachePartial: true,
    });
  });

  it("rejects stale context usage revisions within a generation and preserves coralTotals", () => {
    const rev3 = makeCoralContextUsage("gen-1", 3);
    const rev2 = makeCoralContextUsage("gen-1", 2);
    const rev3Same = makeCoralContextUsage("gen-1", 3);
    const nextGenRev1 = makeCoralContextUsage("gen-2", 1);

    expect(isStaleCoralContextUsage(rev3, rev2)).toBe(true);
    expect(isStaleCoralContextUsage(rev3, rev3Same)).toBe(false);
    expect(isStaleCoralContextUsage(rev3, nextGenRev1)).toBe(false);

    const previous = makeCoralThread({
      contextUsage: rev3,
      coralTotals: {
        inputTokens: 500,
        outputTokens: 100,
        cachedInputTokens: 250,
        partial: false,
        cachePartial: false,
      },
    });

    const mergedStale = mergeCoralProviderThreadUpdate(
      previous,
      makeCoralThread({ contextUsage: rev2 }),
    );
    expect(mergedStale.contextUsage).toBe(rev3);
    expect(mergedStale.coralTotals).toEqual(previous.coralTotals);

    const freshTotals = {
      inputTokens: 900,
      outputTokens: 180,
      cachedInputTokens: 450,
      partial: false,
      cachePartial: false,
    };
    const mergedNewGen = mergeCoralProviderThreadUpdate(
      previous,
      makeCoralThread({ contextUsage: nextGenRev1, coralTotals: freshTotals }),
    );
    expect(mergedNewGen.contextUsage).toBe(nextGenRev1);
    expect(mergedNewGen.coralTotals).toEqual(freshTotals);

    const subagentPrev = makeCoralThread({
      ownerNodeId: nodeId,
      contextUsage: rev3,
      coralTotals: previous.coralTotals,
    });
    const mergedSubagent = mergeCoralProviderThreadUpdate(
      subagentPrev,
      makeCoralThread({ ownerNodeId: nodeId, contextUsage: rev2 }),
    );
    expect(mergedSubagent.contextUsage).toBe(rev3);
    expect(mergedSubagent.coralTotals).toBeUndefined();
  });
});

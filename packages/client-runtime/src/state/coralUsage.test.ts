import { ProviderThreadId } from "@456code/contracts/baseSchemas";
import type { CoralSessionInsights } from "@456code/contracts/providerRuntime";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveCoralLastReply,
  deriveCoralLivePhase,
  deriveCoralPromptSpace,
  deriveCoralSessionTotals,
  EMPTY_CORAL_DRAFT_INPUT,
  estimateCoralUnsentAdditions,
  type CoralLivePhaseInput,
  type CoralProviderThreadLike,
} from "./coralUsage.ts";

const providerThreadId = ProviderThreadId.make("provider-thread:coral");
const defaultModel = "gemma4:31b-mlx";

function makeCoralInsights(overrides: Partial<CoralSessionInsights> = {}): CoralSessionInsights {
  return {
    version: 1,
    generation: "gen-1",
    revision: 1,
    model: defaultModel,
    budget: {
      contextWindow: 32_768,
      promptLimit: 24_000,
      promptTokens: 10_000,
      responseReserve: 8_768,
      history: 6_000,
      instructions: 3_000,
      other: 1_000,
    },
    native: 131_072,
    profile: "local",
    capSource: "memory_budget",
    ...overrides,
  };
}

function makeProviderThread(
  overrides: {
    readonly coral?: CoralSessionInsights | null;
    readonly coralTotals?: CoralProviderThreadLike["coralTotals"];
  } = {},
): CoralProviderThreadLike {
  const coral = overrides.coral === undefined ? makeCoralInsights() : overrides.coral;
  return {
    id: providerThreadId,
    contextUsage: coral === null ? null : { usedTokens: 10_000, coral },
    ...(overrides.coralTotals === undefined ? {} : { coralTotals: overrides.coralTotals }),
  };
}

function makeLivePhaseInput(overrides: Partial<CoralLivePhaseInput> = {}): CoralLivePhaseInput {
  return {
    fresh: true,
    isWorking: false,
    isSendBusy: false,
    isCompacting: false,
    isPreparingWorktree: false,
    hasPendingApproval: false,
    hasPendingUserInput: false,
    activeRunStatus: null,
    activeRunTurnEnded: false,
    providerStartingPhase: null,
    providerSessionStatus: null,
    activeRunItems: [],
    ...overrides,
  };
}

describe("estimateCoralUnsentAdditions", () => {
  it("tracks empty drafts and unknown vs known zero wrapper bytes", () => {
    expect(
      estimateCoralUnsentAdditions({
        baseDraft: EMPTY_CORAL_DRAFT_INPUT,
        wrapperBytes: 0,
      }),
    ).toEqual({
      draftTokens: 0,
      wrapperTokens: 0,
      totalTokens: 0,
      exclusions: {
        volatileInputs: true,
        unknownWrapper: false,
        pendingAttachmentCount: 0,
        hasContextRecords: false,
      },
    });

    expect(
      estimateCoralUnsentAdditions({
        baseDraft: { prompt: "", attachmentCount: 2, hasContextRecords: true },
      }),
    ).toEqual({
      draftTokens: 0,
      wrapperTokens: 0,
      totalTokens: 0,
      exclusions: {
        volatileInputs: true,
        unknownWrapper: true,
        pendingAttachmentCount: 2,
        hasContextRecords: true,
      },
    });

    expect(
      estimateCoralUnsentAdditions({
        baseDraft: EMPTY_CORAL_DRAFT_INPUT,
        wrapperBytes: -4,
      }).exclusions.unknownWrapper,
    ).toBe(true);
  });

  it.each([
    { name: "JSON-escaped quotes and newlines", prompt: '\n"', expectedTokens: 1 },
    { name: "4-byte emoji", prompt: "😀", expectedTokens: 1 },
    { name: "3-byte CJK characters", prompt: "日本語", expectedTokens: 3 },
    { name: "mixed multibyte and JSON escapes", prompt: '😀\n"\\', expectedTokens: 3 },
  ] as const)("counts UTF-8 serialized bytes for $name", ({ prompt, expectedTokens }) => {
    const result = estimateCoralUnsentAdditions({
      baseDraft: { prompt, attachmentCount: 0, hasContextRecords: false },
      wrapperBytes: 0,
    });
    expect(result.draftTokens).toBe(expectedTokens);
    expect(result.wrapperTokens).toBe(0);
    expect(result.totalTokens).toBe(expectedTokens);
  });

  it("shares the 4-byte ceiling bucket between wrapper and draft without double-counting", () => {
    const sharedBucket = estimateCoralUnsentAdditions({
      baseDraft: { prompt: "a", attachmentCount: 0, hasContextRecords: false },
      wrapperBytes: 1,
    });
    expect(sharedBucket.wrapperTokens).toBe(1);
    expect(sharedBucket.draftTokens).toBe(0);
    expect(sharedBucket.totalTokens).toBe(1);

    const crossingBucket = estimateCoralUnsentAdditions({
      baseDraft: { prompt: "hello", attachmentCount: 1, hasContextRecords: true },
      wrapperBytes: 8,
    });
    expect(crossingBucket.wrapperTokens).toBe(2);
    expect(crossingBucket.draftTokens).toBe(2);
    expect(crossingBucket.totalTokens).toBe(4);
    expect(crossingBucket.exclusions).toEqual({
      volatileInputs: true,
      unknownWrapper: false,
      pendingAttachmentCount: 1,
      hasContextRecords: true,
    });
  });
});

describe("deriveCoralPromptSpace", () => {
  const zeroUnsent = estimateCoralUnsentAdditions({
    baseDraft: EMPTY_CORAL_DRAFT_INPUT,
    wrapperBytes: 0,
  });

  it.each([
    {
      name: "unstarted when no provider thread or prior activity exists",
      providerThread: null,
      hasPriorActivity: false,
      selectedModel: defaultModel,
      expectedStatus: "unstarted",
      expectedModel: null,
    },
    {
      name: "legacy_fallback when thread exists without coral insights",
      providerThread: makeProviderThread({ coral: null }),
      hasPriorActivity: false,
      selectedModel: defaultModel,
      expectedStatus: "legacy_fallback",
      expectedModel: null,
    },
    {
      name: "legacy_fallback when prior activity exists without provider thread",
      providerThread: null,
      hasPriorActivity: true,
      selectedModel: defaultModel,
      expectedStatus: "legacy_fallback",
      expectedModel: null,
    },
    {
      name: "model_mismatch when selected model differs from reported model",
      providerThread: makeProviderThread(),
      hasPriorActivity: true,
      selectedModel: "qwen3.6:35b-a3b-coding-mxfp8",
      expectedStatus: "model_mismatch",
      expectedModel: defaultModel,
    },
    {
      name: "budget_unavailable when coral insights omit budget",
      providerThread: makeProviderThread({
        coral: { version: 1, generation: "gen-1", revision: 1, model: defaultModel },
      }),
      hasPriorActivity: true,
      selectedModel: defaultModel,
      expectedStatus: "budget_unavailable",
      expectedModel: defaultModel,
    },
  ] as const)(
    "returns $expectedStatus ($name)",
    ({ providerThread, hasPriorActivity, selectedModel, expectedStatus, expectedModel }) => {
      const state = deriveCoralPromptSpace({
        replying: false,
        fresh: true,
        providerThread,
        selectedModel,
        hasPriorActivity,
        unsent: zeroUnsent,
      });
      expect(state.status).toBe(expectedStatus);
      expect(state.budget).toBeNull();
      expect(state.reportedModel).toBe(expectedModel);
    },
  );

  it.each([
    {
      name: "normal headroom",
      promptTokens: 1_000,
      unsentTokens: 500,
      remaining: 8_500,
      overage: 0,
      usedPercent: 15,
      tone: null,
    },
    {
      name: "warning at 20% remaining",
      promptTokens: 7_500,
      unsentTokens: 500,
      remaining: 2_000,
      overage: 0,
      usedPercent: 80,
      tone: "warning",
    },
    {
      name: "error at 10% remaining",
      promptTokens: 8_500,
      unsentTokens: 500,
      remaining: 1_000,
      overage: 0,
      usedPercent: 90,
      tone: "error",
    },
    {
      name: "overage clamps remaining to zero and percent to 100",
      promptTokens: 9_800,
      unsentTokens: 500,
      remaining: 0,
      overage: 300,
      usedPercent: 100,
      tone: "error",
    },
  ] as const)(
    "computes ready budget and tone for $name",
    ({ promptTokens, unsentTokens, remaining, overage, usedPercent, tone }) => {
      const providerThread = makeProviderThread({
        coral: makeCoralInsights({
          budget: {
            contextWindow: 16_000,
            promptLimit: 10_000,
            promptTokens,
            responseReserve: 6_000,
            history: 600,
            instructions: 300,
            other: 100,
          },
        }),
      });
      const state = deriveCoralPromptSpace({
        replying: false,
        fresh: true,
        providerThread,
        selectedModel: defaultModel,
        hasPriorActivity: true,
        unsent: {
          ...zeroUnsent,
          draftTokens: unsentTokens,
          totalTokens: unsentTokens,
        },
      });
      expect(state.status).toBe("ready");
      expect(state.budget).toMatchObject({
        savedPromptTokens: promptTokens,
        estimatedPromptTokens: promptTokens + unsentTokens,
        remainingTokens: remaining,
        overageTokens: overage,
        usedPercent,
        tone,
        nativeMaxTokens: 131_072,
        capSource: "memory_budget",
        profile: "local",
      });
    },
  );
});

describe("deriveCoralLastReply", () => {
  it("computes generation and prefill rates when cache split is present", () => {
    const providerThread = makeProviderThread({
      coral: makeCoralInsights({
        lastReply: {
          inputTokens: 1_000,
          cachedInputTokens: 600,
          outputTokens: 200,
          promptEvalMs: 2_000,
          evalMs: 4_000,
          loadMs: 120,
          firstTokenMs: 350,
          elapsedMs: 6_120,
        },
      }),
    });

    expect(deriveCoralLastReply(providerThread, defaultModel)).toEqual({
      inputTokens: 1_000,
      outputTokens: 200,
      cachedInputTokens: 600,
      generationTokPerSec: 50,
      prefillTokPerSec: 200,
      promptEvalMs: 2_000,
      evalMs: 4_000,
      loadMs: 120,
      firstTokenMs: 350,
      firstThinkingMs: null,
      firstContentMs: null,
      elapsedMs: 6_120,
    });
  });

  it("omits prefill speed when cachedInputTokens is missing or invalid", () => {
    const missingCache = makeProviderThread({
      coral: makeCoralInsights({
        lastReply: {
          inputTokens: 1_000,
          outputTokens: 100,
          promptEvalMs: 1_000,
          evalMs: 2_000,
        },
      }),
    });
    expect(deriveCoralLastReply(missingCache, defaultModel)).toMatchObject({
      cachedInputTokens: null,
      generationTokPerSec: 50,
      prefillTokPerSec: null,
    });

    const overCached = makeProviderThread({
      coral: makeCoralInsights({
        lastReply: {
          inputTokens: 100,
          cachedInputTokens: 150,
          outputTokens: 50,
          promptEvalMs: 500,
          evalMs: 1_000,
        },
      }),
    });
    expect(deriveCoralLastReply(overCached, defaultModel)?.prefillTokPerSec).toBeNull();
  });

  it("falls back to the latest model-matching turn reply when thread model mismatches", () => {
    const providerThread = makeProviderThread({
      coral: makeCoralInsights({
        model: "other-model",
        lastReply: { inputTokens: 999, outputTokens: 99 },
      }),
    });

    const metrics = deriveCoralLastReply(providerThread, defaultModel, [
      {
        model: defaultModel,
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          hasSubagents: false,
          inputTokens: 400,
          outputTokens: 80,
          coralReply: { inputTokens: 400, cachedInputTokens: 100, outputTokens: 80, evalMs: 1_000 },
        },
      },
      {
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          hasSubagents: false,
          inputTokens: 500,
          outputTokens: 90,
          models: ["other-model"],
          coralReply: { inputTokens: 500, outputTokens: 90 },
        },
      },
    ]);

    expect(metrics).toMatchObject({
      inputTokens: 400,
      cachedInputTokens: 100,
      outputTokens: 80,
      generationTokPerSec: 80,
    });
    expect(deriveCoralLastReply(providerThread, "unseen-model", [])).toBeNull();
  });
});

describe("deriveCoralSessionTotals", () => {
  it("uses authoritative coralTotals and suppresses cacheHitRatio when partial or cachePartial", () => {
    const complete = deriveCoralSessionTotals({
      providerThread: makeProviderThread({
        coralTotals: {
          inputTokens: 1_000,
          outputTokens: 250,
          cachedInputTokens: 750,
          partial: false,
          cachePartial: false,
        },
      }),
      providerTurns: [],
    });
    expect(complete).toEqual({
      inputTokens: 1_000,
      outputTokens: 250,
      cachedInputTokens: 750,
      inputPartial: false,
      outputPartial: false,
      cachePartial: false,
      cacheHitRatio: 0.75,
      source: "coral_totals",
    });

    const missingCache = deriveCoralSessionTotals({
      providerThread: makeProviderThread({
        coralTotals: {
          inputTokens: 1_000,
          outputTokens: 250,
          partial: false,
          cachePartial: true,
        },
      }),
      providerTurns: [],
    });
    expect(missingCache).toMatchObject({
      inputTokens: 1_000,
      outputTokens: 250,
      cachedInputTokens: null,
      inputPartial: false,
      outputPartial: false,
      cachePartial: true,
      cacheHitRatio: null,
      source: "coral_totals",
    });
  });

  it("falls back to legacy turns and separates missing cache from partial token counts", () => {
    expect(deriveCoralSessionTotals({ providerThread: null, providerTurns: [] })).toEqual({
      inputTokens: null,
      outputTokens: null,
      cachedInputTokens: null,
      inputPartial: false,
      outputPartial: false,
      cachePartial: false,
      cacheHitRatio: null,
      source: "none",
    });

    const missingCacheOnly = deriveCoralSessionTotals({
      providerThread: makeProviderThread(),
      providerTurns: [
        {
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            hasSubagents: false,
            inputTokens: 500,
            outputTokens: 100,
            cachedInputTokens: 200,
          },
        },
        {
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            hasSubagents: false,
            inputTokens: 300,
            outputTokens: 50,
          },
        },
      ],
    });
    expect(missingCacheOnly).toEqual({
      inputTokens: 800,
      outputTokens: 150,
      cachedInputTokens: 200,
      inputPartial: false,
      outputPartial: false,
      cachePartial: true,
      cacheHitRatio: null,
      source: "legacy_turns",
    });

    const partialTurn = deriveCoralSessionTotals({
      providerThread: makeProviderThread(),
      providerTurns: [
        {
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "partial",
            hasSubagents: false,
            inputTokens: 400,
          },
        },
      ],
    });
    expect(partialTurn).toMatchObject({
      inputTokens: 400,
      outputTokens: null,
      cachedInputTokens: null,
      inputPartial: true,
      outputPartial: true,
      cachePartial: true,
      cacheHitRatio: null,
      source: "legacy_turns",
    });
  });
});

describe("deriveCoralLivePhase", () => {
  it.each([
    { name: "idle thread", overrides: {}, expected: null },
    {
      name: "approval beats user input even when inactive",
      overrides: { hasPendingApproval: true, hasPendingUserInput: true },
      expected: "awaiting_approval",
    },
    {
      name: "user input beats active work",
      overrides: { hasPendingUserInput: true, isWorking: true, activeRunStatus: "running" },
      expected: "awaiting_input",
    },
    {
      name: "compaction item beats tools and streaming",
      overrides: {
        isWorking: true,
        activeRunStatus: "running",
        activeRunItems: [
          { type: "compaction", status: "running", ordinal: 1 },
          { type: "command_execution", status: "running", ordinal: 2 },
          { type: "assistant_message", status: "running", ordinal: 3, streaming: true },
        ],
      },
      expected: "compacting",
    },
    {
      name: "worktree preparation",
      overrides: { isPreparingWorktree: true },
      expected: "preparing",
    },
    {
      name: "active tool beats streaming text",
      overrides: {
        isWorking: true,
        activeRunStatus: "running",
        activeRunItems: [
          { type: "assistant_message", status: "running", ordinal: 1, streaming: true },
          { type: "file_search", status: "pending", ordinal: 2 },
        ],
      },
      expected: "running_tool",
    },
    {
      name: "latest streaming ordinal picks generating over earlier reasoning",
      overrides: {
        isWorking: true,
        activeRunStatus: "running",
        activeRunItems: [
          { type: "reasoning", status: "running", ordinal: 1, streaming: true },
          { type: "assistant_message", status: "running", ordinal: 2, streaming: true },
        ],
      },
      expected: "generating",
    },
    {
      name: "latest streaming ordinal picks thinking when reasoning is newest",
      overrides: {
        isWorking: true,
        activeRunStatus: "running",
        activeRunItems: [
          { type: "assistant_message", status: "completed", ordinal: 1, streaming: false },
          { type: "reasoning", status: "running", ordinal: 2, streaming: true },
        ],
      },
      expected: "thinking",
    },
    {
      name: "explicit model loading phase",
      overrides: {
        isWorking: true,
        activeRunStatus: "starting",
        providerStartingPhase: "Loading_Model",
      },
      expected: "loading",
    },
    {
      name: "generic starting phase falls back to preparing",
      overrides: {
        isWorking: true,
        activeRunStatus: "starting",
        providerStartingPhase: "spawning",
      },
      expected: "preparing",
    },
    {
      name: "running before first streamed item waits for model",
      overrides: { isWorking: true, activeRunStatus: "running", activeRunTurnEnded: false },
      expected: "waiting_for_model",
    },
    {
      name: "running after turn ended settles as working",
      overrides: { isWorking: true, activeRunStatus: "running", activeRunTurnEnded: true },
      expected: "working",
    },
  ] as ReadonlyArray<{
    readonly name: string;
    readonly overrides: Partial<CoralLivePhaseInput>;
    readonly expected: ReturnType<typeof deriveCoralLivePhase>;
  }>)("$name -> $expected", ({ overrides, expected }) => {
    expect(deriveCoralLivePhase(makeLivePhaseInput(overrides))).toBe(expected);
  });

  it("shows no activity and no budget for a running thread that is only cached", () => {
    expect(
      deriveCoralLivePhase(
        makeLivePhaseInput({ fresh: false, isWorking: true, activeRunStatus: "running" }),
      ),
    ).toBeNull();
    expect(
      deriveCoralPromptSpace({
        fresh: false,
        replying: false,
        providerThread: makeProviderThread(),
        selectedModel: defaultModel,
        hasPriorActivity: true,
        unsent: estimateCoralUnsentAdditions({ baseDraft: EMPTY_CORAL_DRAFT_INPUT }),
      }),
    ).toMatchObject({ status: "not_current", budget: null });
  });

  it("keeps the budget from before a reply only while that reply runs", () => {
    const midTurn = {
      fresh: true,
      providerThread: makeProviderThread({
        coral: makeCoralInsights({
          turn: { inputTokens: 500, outputTokens: 20, partial: false, cachePartial: false },
        }),
      }),
      selectedModel: defaultModel,
      hasPriorActivity: true,
      unsent: estimateCoralUnsentAdditions({ baseDraft: EMPTY_CORAL_DRAFT_INPUT }),
    };
    expect(deriveCoralPromptSpace({ ...midTurn, replying: true })).toMatchObject({
      status: "ready",
      beforeReply: true,
      budget: { savedPromptTokens: 10_000 },
    });
    expect(deriveCoralPromptSpace({ ...midTurn, replying: false })).toMatchObject({
      status: "budget_unavailable",
      budget: null,
    });
  });
});

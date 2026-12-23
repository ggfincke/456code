// packages/client-runtime/src/state/coralUsage.ts
// shared coral prompt-space estimator, live phase derivation, and session metrics
import type {
  OrchestrationV2ProviderSession,
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurn,
  OrchestrationV2RunStatus,
  CoralSessionInsights,
  ThreadTokenUsageSnapshot,
} from "@t3tools/contracts";

import type { ThreadStructureTurnItem } from "./models.ts";

const CORAL_BYTES_PER_TOKEN = 4;

const EMPTY_USER_MESSAGE_JSON = '{"role":"user","content":""}';
const textEncoder = new TextEncoder();

function utf8ByteLength(value: string): number {
  return textEncoder.encode(value).byteLength;
}

const EMPTY_USER_MESSAGE_BYTES = utf8ByteLength(EMPTY_USER_MESSAGE_JSON);
const EMPTY_USER_MESSAGE_TOKENS = Math.ceil(EMPTY_USER_MESSAGE_BYTES / CORAL_BYTES_PER_TOKEN);

type CoralUsageBudget = NonNullable<CoralSessionInsights["budget"]>;
type CoralUsageLastReply = NonNullable<CoralSessionInsights["lastReply"]>;

export interface CoralSessionTotals {
  readonly inputTokens?: number | undefined;
  readonly outputTokens?: number | undefined;
  readonly cachedInputTokens?: number | undefined;
  readonly partial: boolean;
  readonly cachePartial: boolean;
}

export interface CoralProviderThreadLike {
  readonly id: OrchestrationV2ProviderThread["id"];
  readonly status?: OrchestrationV2ProviderThread["status"] | undefined;
  readonly contextUsage?: ThreadTokenUsageSnapshot | null | undefined;
  readonly coralTotals?: CoralSessionTotals | null | undefined;
  readonly updatedAt?: OrchestrationV2ProviderThread["updatedAt"] | undefined;
}

export interface CoralDraftEstimateInput {
  readonly prompt: string;
  readonly attachmentCount: number;
  readonly hasContextRecords: boolean;
}

export const EMPTY_CORAL_DRAFT_INPUT: CoralDraftEstimateInput = {
  prompt: "",
  attachmentCount: 0,
  hasContextRecords: false,
};

export interface CoralEstimateExclusions {
  readonly volatileInputs: boolean;
  readonly unknownWrapper: boolean;
  readonly pendingAttachmentCount: number;
  readonly hasContextRecords: boolean;
}

export interface CoralUnsentEstimate {
  readonly draftTokens: number;
  readonly wrapperTokens: number;
  readonly totalTokens: number;
  readonly exclusions: CoralEstimateExclusions;
}

export type CoralPromptSpaceStatus =
  | "ready"
  | "unstarted"
  | "legacy_fallback"
  | "model_mismatch"
  | "budget_unavailable";

export type CoralUsageTone = "error" | "warning" | null;

export interface CoralResolvedBudget {
  readonly promptLimit: number;
  readonly savedPromptTokens: number;
  readonly responseReserve: number;
  readonly contextWindow: number;
  readonly historyTokens: number;
  readonly instructionsTokens: number;
  readonly otherTokens: number;
  readonly estimatedPromptTokens: number;
  readonly remainingTokens: number;
  readonly overageTokens: number;
  readonly usedPercent: number | null;
  readonly tone: CoralUsageTone;
  readonly nativeMaxTokens: number | null;
  readonly capSource: string | null;
  readonly profile: string | null;
}

export interface CoralPromptSpaceState {
  readonly status: CoralPromptSpaceStatus;
  readonly budget: CoralResolvedBudget | null;
  readonly unsent: CoralUnsentEstimate;
  readonly reportedModel: string | null;
}

export interface CoralLastReplyMetrics {
  readonly thinkingOmitted?: boolean;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cachedInputTokens: number | null;
  readonly generationTokPerSec: number | null;
  readonly prefillTokPerSec: number | null;
  readonly promptEvalMs: number | null;
  readonly evalMs: number | null;
  readonly loadMs: number | null;
  readonly firstTokenMs: number | null;
  readonly firstThinkingMs: number | null;
  readonly firstContentMs: number | null;
  readonly elapsedMs: number | null;
}

export interface CoralResolvedSessionTotals {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cachedInputTokens: number | null;
  readonly inputPartial: boolean;
  readonly outputPartial: boolean;
  readonly cachePartial: boolean;
  readonly cacheHitRatio: number | null;
  readonly source: "coral_totals" | "legacy_turns" | "none";
}

export type CoralLivePhase =
  | "awaiting_approval"
  | "awaiting_input"
  | "compacting"
  | "preparing"
  | "running_tool"
  | "generating"
  | "thinking"
  | "loading"
  | "waiting_for_model"
  | "working";

export interface CoralLivePhaseTurnItem {
  readonly type: ThreadStructureTurnItem["type"];
  readonly status: ThreadStructureTurnItem["status"];
  readonly ordinal: number;
  readonly streaming?: boolean | undefined;
}

export interface CoralLivePhaseInput {
  readonly isWorking: boolean;
  readonly isSendBusy: boolean;
  readonly isCompacting: boolean;
  readonly isPreparingWorktree: boolean;
  readonly hasPendingApproval: boolean;
  readonly hasPendingUserInput: boolean;
  readonly activeRunStatus: OrchestrationV2RunStatus | null;
  readonly activeRunTurnEnded: boolean;
  readonly providerStartingPhase: string | null;
  readonly providerSessionStatus: OrchestrationV2ProviderSession["status"] | null;
  readonly activeRunItems: ReadonlyArray<CoralLivePhaseTurnItem>;
}

export interface CoralModelHeading {
  readonly shortName: string;
  readonly fullName: string;
}

const ACTIVE_TOOL_ITEM_TYPES = new Set<ThreadStructureTurnItem["type"]>([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
  "subagent",
]);

const ACTIVE_ITEM_STATUSES = new Set<ThreadStructureTurnItem["status"]>([
  "pending",
  "running",
  "waiting",
]);

function finiteNonNegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function finitePositive(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function trimmedNonEmpty(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isCoralHostedModel(model: string | null | undefined): boolean {
  const normalized = trimmedNonEmpty(model);
  if (normalized === null) return false;
  return normalized.startsWith("anthropic/") || normalized.startsWith("openai/");
}

function coralModelMatchesSelected(
  reportedModel: string | null | undefined,
  selectedModel: string | null | undefined,
): boolean {
  const reported = trimmedNonEmpty(reportedModel);
  const selected = trimmedNonEmpty(selectedModel);
  if (reported === null) return false;
  if (selected === null) return true;
  return reported === selected;
}

// shortens long ollama tags like `orcarouter/Qwen4-35B-A3B-abliterated:latest` to `Qwen4`
export function formatCoralModelHeading(
  model: string | null | undefined,
  catalogDisplayName?: string | null,
): CoralModelHeading | null {
  const fullName = trimmedNonEmpty(model);
  if (fullName === null) return null;
  const display = trimmedNonEmpty(catalogDisplayName);
  if (display !== null && display !== fullName) {
    return { shortName: display, fullName };
  }
  const withoutNamespace = fullName.includes("/")
    ? fullName.slice(fullName.lastIndexOf("/") + 1)
    : fullName;
  const withoutTag = withoutNamespace.includes(":")
    ? withoutNamespace.slice(0, withoutNamespace.indexOf(":"))
    : withoutNamespace;
  const shortened = withoutTag.replace(/-\d+(?:\.\d+)?[bBmM](?:[-_].*)?$/u, "").trim();
  return {
    shortName: shortened.length > 0 ? shortened : withoutTag || fullName,
    fullName,
  };
}

export function coralServingRoute(
  model: string | null | undefined,
  reportedRoute?: string | null,
): { readonly kind: "anthropic" | "openai" | "reported" | "unknown"; readonly label?: string } {
  const normalized = trimmedNonEmpty(model);
  if (normalized?.startsWith("anthropic/")) return { kind: "anthropic" };
  if (normalized?.startsWith("openai/")) return { kind: "openai" };
  const route = trimmedNonEmpty(reportedRoute);
  if (route !== null) return { kind: "reported", label: route };
  return { kind: "unknown" };
}

// positive serialized UTF-8 delta over coral's empty user message frame w/ 4-byte rounding
function estimateCoralUserMessageDeltaTokens(text: string, wrapperBytes = 0): number {
  const safeWrapperBytes = finiteNonNegative(wrapperBytes) ?? 0;
  if (text.length === 0 && safeWrapperBytes === 0) return 0;
  const serializedBytes =
    utf8ByteLength(JSON.stringify({ role: "user", content: text })) + safeWrapperBytes;
  return Math.max(
    0,
    Math.ceil(serializedBytes / CORAL_BYTES_PER_TOKEN) - EMPTY_USER_MESSAGE_TOKENS,
  );
}

// the base composer excludes dispatched runs and separate queued-message edits
export function estimateCoralUnsentAdditions(input: {
  readonly baseDraft: CoralDraftEstimateInput;
  readonly wrapperBytes?: number | undefined;
}): CoralUnsentEstimate {
  const wrapperBytes = finiteNonNegative(input.wrapperBytes);
  const wrapperTokens = estimateCoralUserMessageDeltaTokens("", wrapperBytes ?? 0);
  const totalTokens = estimateCoralUserMessageDeltaTokens(
    input.baseDraft.prompt,
    wrapperBytes ?? 0,
  );
  return {
    draftTokens: totalTokens - wrapperTokens,
    wrapperTokens,
    totalTokens,
    exclusions: {
      volatileInputs: true,
      unknownWrapper: wrapperBytes === null,
      pendingAttachmentCount: input.baseDraft.attachmentCount,
      hasContextRecords: input.baseDraft.hasContextRecords,
    },
  };
}

function resolveBudgetObject(budget: CoralUsageBudget | undefined): CoralUsageBudget | null {
  if (budget === undefined) return null;
  const promptLimit = finiteNonNegative(budget.promptLimit);
  const promptTokens = finiteNonNegative(budget.promptTokens);
  const responseReserve = finiteNonNegative(budget.responseReserve);
  const contextWindow = finiteNonNegative(budget.contextWindow);
  const history = finiteNonNegative(budget.history);
  const instructions = finiteNonNegative(budget.instructions);
  const other = finiteNonNegative(budget.other);
  if (
    promptLimit === null ||
    promptTokens === null ||
    responseReserve === null ||
    contextWindow === null ||
    history === null ||
    instructions === null ||
    other === null ||
    (promptLimit === 0 && contextWindow === 0)
  ) {
    return null;
  }
  return {
    promptLimit,
    promptTokens,
    responseReserve,
    contextWindow,
    history,
    instructions,
    other,
  };
}

function promptSpaceTone(
  promptLimit: number,
  remainingTokens: number,
  overageTokens: number,
): CoralUsageTone {
  if (overageTokens > 0) return "error";
  if (promptLimit <= 0) return null;
  if (remainingTokens <= promptLimit * 0.1) return "error";
  if (remainingTokens <= promptLimit * 0.2) return "warning";
  return null;
}

export function deriveCoralPromptSpace(input: {
  readonly providerThread: CoralProviderThreadLike | null | undefined;
  readonly selectedModel: string | null | undefined;
  readonly hasPriorActivity: boolean;
  readonly unsent: CoralUnsentEstimate;
}): CoralPromptSpaceState {
  const coral = input.providerThread?.contextUsage?.coral ?? null;
  const reportedModel = trimmedNonEmpty(coral?.model);

  if (coral === null) {
    return {
      status:
        input.providerThread != null || input.hasPriorActivity ? "legacy_fallback" : "unstarted",
      budget: null,
      unsent: input.unsent,
      reportedModel: null,
    };
  }

  if (!coralModelMatchesSelected(reportedModel, input.selectedModel)) {
    return {
      status: "model_mismatch",
      budget: null,
      unsent: input.unsent,
      reportedModel,
    };
  }

  const validBudget = resolveBudgetObject(coral.budget);
  if (validBudget === null) {
    return {
      status: "budget_unavailable",
      budget: null,
      unsent: input.unsent,
      reportedModel,
    };
  }

  const estimatedPromptTokens = validBudget.promptTokens + input.unsent.totalTokens;
  const rawRemaining = validBudget.promptLimit - estimatedPromptTokens;
  const remainingTokens = Math.max(0, rawRemaining);
  const overageTokens = Math.max(0, -rawRemaining);
  const usedPercent =
    validBudget.promptLimit > 0
      ? Math.min(100, (estimatedPromptTokens / validBudget.promptLimit) * 100)
      : null;

  return {
    status: "ready",
    budget: {
      promptLimit: validBudget.promptLimit,
      savedPromptTokens: validBudget.promptTokens,
      responseReserve: validBudget.responseReserve,
      contextWindow: validBudget.contextWindow,
      historyTokens: validBudget.history,
      instructionsTokens: validBudget.instructions,
      otherTokens: validBudget.other,
      estimatedPromptTokens,
      remainingTokens,
      overageTokens,
      usedPercent,
      tone: promptSpaceTone(validBudget.promptLimit, remainingTokens, overageTokens),
      nativeMaxTokens: finitePositive(coral.native),
      capSource: trimmedNonEmpty(coral.capSource),
      profile: trimmedNonEmpty(coral.profile),
    },
    unsent: input.unsent,
    reportedModel,
  };
}

export function deriveCoralLastReply(
  providerThread: CoralProviderThreadLike | null | undefined,
  selectedModel: string | null | undefined,
  providerTurns: ReadonlyArray<
    Pick<OrchestrationV2ProviderTurn, "model" | "turnTokenUsage"> & {
      readonly turnTokenUsage?:
        | (OrchestrationV2ProviderTurn["turnTokenUsage"] & {
            readonly coralReply?: CoralUsageLastReply | undefined;
          })
        | undefined;
    }
  > = [],
): CoralLastReplyMetrics | null {
  const coral = providerThread?.contextUsage?.coral;
  let reply: CoralUsageLastReply | null = null;
  if (coral?.lastReply && coralModelMatchesSelected(coral.model, selectedModel)) {
    reply = coral.lastReply;
  } else {
    for (let index = providerTurns.length - 1; index >= 0; index -= 1) {
      const turn = providerTurns[index];
      const candidate = turn?.turnTokenUsage?.coralReply;
      if (!candidate) continue;
      const turnModel = turn.model ?? turn.turnTokenUsage?.models?.at(-1) ?? null;
      if (turnModel !== null && !coralModelMatchesSelected(turnModel, selectedModel)) {
        continue;
      }
      reply = candidate;
      break;
    }
  }
  if (reply === null) return null;
  const inputTokens = finiteNonNegative(reply.inputTokens);
  const outputTokens = finiteNonNegative(reply.outputTokens);
  const cachedInputTokens = finiteNonNegative(reply.cachedInputTokens);
  const promptEvalMs = finiteNonNegative(reply.promptEvalMs);
  const evalMs = finiteNonNegative(reply.evalMs);
  const loadMs = finiteNonNegative(reply.loadMs);
  const firstTokenMs = finiteNonNegative(reply.firstTokenMs);
  const firstThinkingMs = finiteNonNegative(reply.firstThinkingMs);
  const firstContentMs = finiteNonNegative(reply.firstContentMs);
  const elapsedMs = finiteNonNegative(reply.elapsedMs);

  const generationTokPerSec =
    outputTokens !== null && outputTokens > 0 && evalMs !== null && evalMs > 0
      ? outputTokens / (evalMs / 1_000)
      : null;

  // divide uncached input by prompt evaluation seconds only when cache split is known and valid
  const uncachedInputTokens =
    inputTokens !== null && cachedInputTokens !== null && cachedInputTokens <= inputTokens
      ? inputTokens - cachedInputTokens
      : null;
  const prefillTokPerSec =
    uncachedInputTokens !== null &&
    uncachedInputTokens > 0 &&
    promptEvalMs !== null &&
    promptEvalMs > 0
      ? uncachedInputTokens / (promptEvalMs / 1_000)
      : null;

  if (
    inputTokens === null &&
    outputTokens === null &&
    cachedInputTokens === null &&
    promptEvalMs === null &&
    evalMs === null &&
    loadMs === null &&
    firstTokenMs === null &&
    firstThinkingMs === null &&
    firstContentMs === null &&
    elapsedMs === null
  ) {
    return null;
  }

  return {
    inputTokens,
    outputTokens,
    cachedInputTokens,
    generationTokPerSec,
    prefillTokPerSec,
    ...(reply.thinkingOmitted ? { thinkingOmitted: true } : {}),
    promptEvalMs,
    evalMs,
    loadMs,
    firstTokenMs,
    firstThinkingMs,
    firstContentMs,
    elapsedMs,
  };
}

export function deriveCoralSessionTotals(input: {
  readonly providerThread: CoralProviderThreadLike | null | undefined;
  readonly providerTurns: ReadonlyArray<{
    readonly turnTokenUsage?:
      | (OrchestrationV2ProviderTurn["turnTokenUsage"] & {
          readonly cachePartial?: boolean | undefined;
        })
      | undefined;
  }>;
}): CoralResolvedSessionTotals {
  const coralTotals = input.providerThread?.coralTotals ?? null;
  if (coralTotals !== null) {
    const inputTokens = finiteNonNegative(coralTotals.inputTokens);
    const outputTokens = finiteNonNegative(coralTotals.outputTokens);
    const cachedInputTokens = finiteNonNegative(coralTotals.cachedInputTokens);
    const inputPartial = coralTotals.partial;
    const outputPartial = coralTotals.partial;
    const cachePartial = coralTotals.partial || coralTotals.cachePartial;
    const cacheHitRatio =
      !inputPartial &&
      !cachePartial &&
      inputTokens !== null &&
      inputTokens > 0 &&
      cachedInputTokens !== null &&
      cachedInputTokens <= inputTokens
        ? cachedInputTokens / inputTokens
        : null;
    return {
      inputTokens,
      outputTokens,
      cachedInputTokens,
      inputPartial,
      outputPartial,
      cachePartial,
      cacheHitRatio,
      source: "coral_totals",
    };
  }

  if (input.providerTurns.length === 0) {
    return {
      inputTokens: null,
      outputTokens: null,
      cachedInputTokens: null,
      inputPartial: false,
      outputPartial: false,
      cachePartial: false,
      cacheHitRatio: null,
      source: "none",
    };
  }

  let inputSum = 0;
  let inputAvailable = 0;
  let outputSum = 0;
  let outputAvailable = 0;
  let cachedSum = 0;
  let cachedAvailable = 0;
  let inputPartial = false;
  let outputPartial = false;
  let cachePartial = false;

  for (const turn of input.providerTurns) {
    const usage = turn.turnTokenUsage;
    const complete = usage?.usageStatus === "complete";
    const turnInput = finiteNonNegative(usage?.inputTokens);
    const turnOutput = finiteNonNegative(usage?.outputTokens);
    const turnCached = finiteNonNegative(usage?.cachedInputTokens);

    if (turnInput !== null) {
      inputSum += turnInput;
      inputAvailable += 1;
    }
    if (turnInput === null || !complete) inputPartial = true;

    if (turnOutput !== null) {
      outputSum += turnOutput;
      outputAvailable += 1;
    }
    if (turnOutput === null || !complete) outputPartial = true;

    if (turnCached !== null) {
      cachedSum += turnCached;
      cachedAvailable += 1;
    }
    if (turnCached === null || !complete || usage?.cachePartial === true) cachePartial = true;
  }

  const inputTokens = inputAvailable > 0 ? inputSum : null;
  const outputTokens = outputAvailable > 0 ? outputSum : null;
  const cachedInputTokens = cachedAvailable > 0 ? cachedSum : null;
  const cacheHitRatio =
    !inputPartial &&
    !cachePartial &&
    inputTokens !== null &&
    inputTokens > 0 &&
    cachedInputTokens !== null &&
    cachedInputTokens <= inputTokens
      ? cachedInputTokens / inputTokens
      : null;

  return {
    inputTokens,
    outputTokens,
    cachedInputTokens,
    inputPartial,
    outputPartial,
    cachePartial,
    cacheHitRatio,
    source: "legacy_turns",
  };
}

// awaiting input takes precedence over inference; only report loading when confirmed
export function deriveCoralLivePhase(input: CoralLivePhaseInput): CoralLivePhase | null {
  if (input.hasPendingApproval) return "awaiting_approval";
  if (input.hasPendingUserInput) return "awaiting_input";

  const active =
    input.isWorking ||
    input.isSendBusy ||
    input.isCompacting ||
    input.isPreparingWorktree ||
    input.activeRunStatus === "preparing" ||
    input.activeRunStatus === "starting" ||
    input.activeRunStatus === "running" ||
    input.activeRunStatus === "waiting";
  if (!active) return null;

  const hasActiveCompactionItem = input.activeRunItems.some(
    (item) => item.type === "compaction" && ACTIVE_ITEM_STATUSES.has(item.status),
  );
  if (input.isCompacting || hasActiveCompactionItem) return "compacting";

  if (input.isPreparingWorktree || input.activeRunStatus === "preparing") return "preparing";

  const hasActiveTool = input.activeRunItems.some(
    (item) => ACTIVE_TOOL_ITEM_TYPES.has(item.type) && ACTIVE_ITEM_STATUSES.has(item.status),
  );
  if (hasActiveTool) return "running_tool";

  let latestStreaming: CoralLivePhase | null = null;
  let latestOrdinal = -1;
  for (const item of input.activeRunItems) {
    const isLive = item.streaming === true || item.status === "running";
    if (!isLive) continue;
    if (item.type === "assistant_message" || item.type === "proposed_plan") {
      if (item.ordinal >= latestOrdinal) {
        latestOrdinal = item.ordinal;
        latestStreaming = "generating";
      }
    } else if (item.type === "reasoning") {
      if (item.ordinal >= latestOrdinal) {
        latestOrdinal = item.ordinal;
        latestStreaming = "thinking";
      }
    }
  }
  if (latestStreaming !== null) return latestStreaming;

  const startPhase = trimmedNonEmpty(input.providerStartingPhase)?.toLowerCase() ?? null;
  if (
    startPhase === "loading" ||
    startPhase === "loading_model" ||
    startPhase === "model_loading"
  ) {
    return "loading";
  }

  if (
    input.activeRunStatus === "starting" ||
    input.providerSessionStatus === "starting" ||
    startPhase !== null
  ) {
    return "preparing";
  }

  if (!input.activeRunTurnEnded && (input.activeRunStatus === "running" || input.isSendBusy)) {
    return "waiting_for_model";
  }

  return "working";
}

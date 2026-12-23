import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

const TrimmedNonEmptyStringSchema = TrimmedNonEmptyString;

const RuntimeTurnState = Schema.Literals(["completed", "failed", "interrupted", "cancelled"]);
export type RuntimeTurnState = typeof RuntimeTurnState.Type;

const RuntimeItemStatus = Schema.Literals(["inProgress", "completed", "failed", "declined"]);
export type RuntimeItemStatus = typeof RuntimeItemStatus.Type;

const TOOL_LIFECYCLE_ITEM_TYPES = [
  "command_execution",
  "file_change",
  "mcp_tool_call",
  "dynamic_tool_call",
  "collab_agent_tool_call",
  "web_search",
  "image_view",
] as const;

export const ToolLifecycleItemType = Schema.Literals(TOOL_LIFECYCLE_ITEM_TYPES);
export type ToolLifecycleItemType = typeof ToolLifecycleItemType.Type;

export function isToolLifecycleItemType(value: string): value is ToolLifecycleItemType {
  return TOOL_LIFECYCLE_ITEM_TYPES.includes(value as ToolLifecycleItemType);
}

const OptionalMeasurement = Schema.optional(
  Schema.Number.check(Schema.isFinite(), Schema.isGreaterThanOrEqualTo(0)),
);
const CoralReply = Schema.Struct({
  thinkingOmitted: Schema.optional(Schema.Literal(true)),
  inputTokens: Schema.optional(NonNegativeInt),
  outputTokens: Schema.optional(NonNegativeInt),
  cachedInputTokens: Schema.optional(NonNegativeInt),
  evalMs: OptionalMeasurement,
  promptEvalMs: OptionalMeasurement,
  loadMs: OptionalMeasurement,
  firstTokenMs: OptionalMeasurement,
  firstThinkingMs: OptionalMeasurement,
  firstContentMs: OptionalMeasurement,
  elapsedMs: OptionalMeasurement,
});

const CoralChanges = Schema.optional(
  Schema.Array(
    Schema.Struct({
      kind: Schema.Literals([
        "pruned",
        "summarized",
        "trimmed",
        "cancelled",
        "failed",
        "unchanged",
        "stale",
      ]),
      sequence: PositiveInt,
      cause: Schema.Literals([
        "manual",
        "automatic",
        "message_limit",
        "summary_failed",
        "hard_fit",
        "in_turn",
      ]),
      before: Schema.optional(NonNegativeInt),
      after: Schema.optional(NonNegativeInt),
      results: Schema.optional(NonNegativeInt),
      reasoning: Schema.optional(NonNegativeInt),
      removed: Schema.optional(NonNegativeInt),
    }),
  ).check(Schema.isMaxLength(32)),
);

export const CoralSessionInsights = Schema.Struct({
  version: Schema.Literal(1),
  canCompact: Schema.optional(Schema.Boolean),
  changes: CoralChanges,
  generation: TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(96)),
  revision: PositiveInt,
  model: TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(512)),
  budget: Schema.optional(
    Schema.Struct({
      contextWindow: PositiveInt,
      promptLimit: NonNegativeInt,
      promptTokens: NonNegativeInt,
      responseReserve: NonNegativeInt,
      history: NonNegativeInt,
      instructions: NonNegativeInt,
      other: NonNegativeInt,
    }),
  ),
  native: Schema.optional(PositiveInt),
  profile: Schema.optional(TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(48))),
  servingRoute: Schema.optional(TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(64))),
  capSource: Schema.optional(TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(256))),
  lastReply: Schema.optional(CoralReply),
  answerRevision: Schema.optional(PositiveInt),
  wrapperBytes: Schema.optional(NonNegativeInt),
  turn: Schema.optional(
    Schema.Struct({
      inputTokens: Schema.optional(NonNegativeInt),
      outputTokens: Schema.optional(NonNegativeInt),
      cachedInputTokens: Schema.optional(NonNegativeInt),
      cacheCreationTokens: Schema.optional(NonNegativeInt),
      partial: Schema.Boolean,
      costUsd: OptionalMeasurement,
      cachePartial: Schema.Boolean,
    }),
  ),
});
export type CoralSessionInsights = typeof CoralSessionInsights.Type;

export const ThreadTokenUsageSnapshot = Schema.Struct({
  coral: Schema.optional(CoralSessionInsights),
  usedTokens: NonNegativeInt,
  totalProcessedTokens: Schema.optional(NonNegativeInt),
  maxTokens: Schema.optional(PositiveInt),
  inputTokens: Schema.optional(NonNegativeInt),
  cachedInputTokens: Schema.optional(NonNegativeInt),
  outputTokens: Schema.optional(NonNegativeInt),
  reasoningOutputTokens: Schema.optional(NonNegativeInt),
  lastUsedTokens: Schema.optional(NonNegativeInt),
  lastInputTokens: Schema.optional(NonNegativeInt),
  lastCachedInputTokens: Schema.optional(NonNegativeInt),
  lastOutputTokens: Schema.optional(NonNegativeInt),
  lastReasoningOutputTokens: Schema.optional(NonNegativeInt),
  toolUses: Schema.optional(NonNegativeInt),
  durationMs: Schema.optional(NonNegativeInt),
  compactsAutomatically: Schema.optional(Schema.Boolean),
  autoCompactThreshold: Schema.optional(PositiveInt),
  cost: Schema.optional(
    Schema.Struct({
      amount: Schema.Number.check(Schema.isFinite()),
      currency: TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(32)),
    }),
  ),
});
export type ThreadTokenUsageSnapshot = typeof ThreadTokenUsageSnapshot.Type;

// Input includes cache reads/writes; output includes the optional reasoningTokens subset.
const TurnTokenUsageCommonFields = {
  coralReply: Schema.optional(CoralReply),
  coralChanges: CoralChanges,
  coralCostUsd: OptionalMeasurement,
  cachePartial: Schema.optional(Schema.Boolean),
  usageScope: Schema.Literal("main_agent"),
  cachedInputTokens: Schema.optional(NonNegativeInt),
  cacheCreationTokens: Schema.optional(NonNegativeInt),
  reasoningTokens: Schema.optional(NonNegativeInt),
  hasSubagents: Schema.Boolean,
  // Native model ids the provider reported for the main agent's work. Absent means unknown.
  models: Schema.optional(Schema.Array(TrimmedNonEmptyStringSchema)),
  // The provider ran a local command; its counters describe that result, not model work.
  localCommand: Schema.optional(Schema.Boolean),
  // Provider-ledger counts beyond the main agent, such as native subagents and compaction.
  otherUsage: Schema.optional(
    Schema.Struct({ inputTokens: NonNegativeInt, outputTokens: NonNegativeInt }),
  ),
};
export const TurnTokenUsage = Schema.Union([
  Schema.Struct({
    ...TurnTokenUsageCommonFields,
    usageStatus: Schema.Literal("complete"),
    inputTokens: NonNegativeInt,
    outputTokens: NonNegativeInt,
  }),
  Schema.Struct({
    ...TurnTokenUsageCommonFields,
    usageStatus: Schema.Literals(["partial", "unavailable"]),
    inputTokens: Schema.optional(NonNegativeInt),
    outputTokens: Schema.optional(NonNegativeInt),
  }),
]);
export type TurnTokenUsage = typeof TurnTokenUsage.Type;

export const ToolActivitySurface = Schema.Literals(["browser", "computer"]);
export type ToolActivitySurface = typeof ToolActivitySurface.Type;

export const ToolActivityNativeAppReference = Schema.Union([
  Schema.TaggedStruct("app-id", {
    appId: TrimmedNonEmptyStringSchema.check(
      Schema.isMaxLength(512),
      Schema.isPattern(/^[A-Za-z0-9._-]+$/u),
    ),
  }),
  Schema.TaggedStruct("display-name", {
    displayName: TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(160)),
  }),
]);
export type ToolActivityNativeAppReference = typeof ToolActivityNativeAppReference.Type;

export const ToolActivityIcon = Schema.Union([
  Schema.TaggedStruct("website", {
    pageUrl: TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(4096)),
    faviconUrl: Schema.optional(TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(4096))),
    faviconUrlDark: Schema.optional(TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(4096))),
  }),
  Schema.TaggedStruct("native-app", {
    app: ToolActivityNativeAppReference,
  }),
  Schema.TaggedStruct("themed-logo", {
    logoUrl: TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(4096)),
    logoUrlDark: Schema.optional(TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(4096))),
  }),
]);
export type ToolActivityIcon = typeof ToolActivityIcon.Type;

export const ToolActivitySource = Schema.Struct({
  key: TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(512)),
  name: TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(160)),
  kind: Schema.Literals(["browser", "computer", "integration"]),
  icon: Schema.optional(ToolActivityIcon),
});
export type ToolActivitySource = typeof ToolActivitySource.Type;

const UserInputQuestionOption = Schema.Struct({
  label: TrimmedNonEmptyStringSchema,
  description: Schema.String,
  value: Schema.optional(Schema.String),
});

export const UserInputQuestion = Schema.Struct({
  id: TrimmedNonEmptyStringSchema,
  header: TrimmedNonEmptyStringSchema,
  question: TrimmedNonEmptyStringSchema,
  options: Schema.Array(UserInputQuestionOption),
  allowCustomAnswer: Schema.optional(Schema.Boolean),
  initialAnswer: Schema.optional(Schema.String),
  multiSelect: Schema.optional(Schema.Boolean).pipe(
    Schema.withConstructorDefault(Effect.succeed(false)),
  ),
});
export type UserInputQuestion = typeof UserInputQuestion.Type;

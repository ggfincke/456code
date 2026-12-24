// packages/contracts/src/fanOut.ts
// a fan-out's model lineup and the live state of its units
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  MessageId,
  NodeId,
  NonNegativeInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

/** How wide and deep a run goes inside the job. It never widens the job or changes model effort. */
export const FanOutAggression = Schema.Literals(["light", "normal", "aggressive", "max"]);
export type FanOutAggression = typeof FanOutAggression.Type;
export const FAN_OUT_AGGRESSION_LEVELS = FanOutAggression.literals;

export const FanOutRole = Schema.Literals(["workers", "crossCheck", "finalReview"]);
export type FanOutRole = typeof FanOutRole.Type;

export const FAN_OUT_RANKED_LIMIT = 8;

/** Ranked models: the first runs, and the rest take over in order when it is out of usage. */
const FanOutRankedModels = Schema.Array(ModelSelection).check(
  Schema.isMaxLength(FAN_OUT_RANKED_LIMIT),
);

export const FanOutReviewStage = Schema.Struct({
  enabled: Schema.Boolean,
  models: FanOutRankedModels,
});
export type FanOutReviewStage = typeof FanOutReviewStage.Type;

export const FanOutLineup = Schema.Struct({
  aggression: FanOutAggression,
  workers: FanOutRankedModels,
  crossCheck: FanOutReviewStage,
  finalReview: FanOutReviewStage,
  /** Always hold the split for the user's OK. Off still holds it for the reasons below. */
  reviewSplit: Schema.Boolean,
});
export type FanOutLineup = typeof FanOutLineup.Type;

const pick = (
  instanceId: string,
  model: string,
  option: string,
  value: string,
): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
  options: [{ id: option, value }],
});
const NEON_HIGH = pick("antigravity", "gemini-4-neon", "thought_level", "high");
const ASTRA_HIGH = pick("codex", "gpt-6.3-astra", "reasoningEffort", "high");
const OPUS_HIGH = pick("claudeAgent", "claude-opus-5-6", "effort", "high");

/** Models this machine does not offer are skipped, so the list is safe on any host. */
export const DEFAULT_FAN_OUT_LINEUP: FanOutLineup = {
  aggression: "normal",
  workers: [NEON_HIGH, OPUS_HIGH, ASTRA_HIGH],
  crossCheck: { enabled: true, models: [ASTRA_HIGH, OPUS_HIGH] },
  finalReview: {
    enabled: false,
    models: [
      pick("claudeAgent", "claude-fable-5-2", "effort", "high"),
      pick("claudeAgent", "claude-opus-5-6", "effort", "xhigh"),
    ],
  },
  reviewSplit: false,
};

const encodeLineup = Schema.encodeSync(FanOutLineup);
export const FanOutLineupSetting = FanOutLineup.pipe(
  Schema.withDecodingDefault(Effect.succeed(encodeLineup(DEFAULT_FAN_OUT_LINEUP))),
);

export const FanOutUnitKind = Schema.Literals(["work", "check", "final"]);
export type FanOutUnitKind = typeof FanOutUnitKind.Type;

/**
 * `waiting` units have no child yet, so their model can still change. `refused` holds one unit
 * until the user sends it to the next model. `unchecked` is a check no ranked model could run.
 */
export const FanOutUnitStatus = Schema.Literals([
  "waiting",
  "running",
  "completed",
  "failed",
  "refused",
  "out_of_usage",
  "unchecked",
  "cancelled",
]);
export type FanOutUnitStatus = typeof FanOutUnitStatus.Type;

/** A model that stopped before the unit finished, oldest first. */
export const FanOutHandoff = Schema.Struct({
  from: ModelSelection,
  reason: Schema.Literals(["out_of_usage", "refused", "failed"]),
});
export type FanOutHandoff = typeof FanOutHandoff.Type;

/** What the lead found a finished check worth, so reviews that never pay off are visible. */
export const FanOutReviewOutcome = Schema.Struct({
  confirmed: NonNegativeInt,
  fixed: NonNegativeInt,
});
export type FanOutReviewOutcome = typeof FanOutReviewOutcome.Type;

export const FanOutUnitView = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: FanOutUnitKind,
  title: Schema.String,
  status: FanOutUnitStatus,
  selection: ModelSelection,
  handoffs: Schema.Array(FanOutHandoff),
  /** Work units a check covers; empty for work. */
  covers: Schema.Array(TrimmedNonEmptyString),
  /** A check run by a model that also did some of the work, since no other was usable. */
  sameModel: Schema.Boolean,
  taskId: Schema.NullOr(NodeId),
  childThreadId: Schema.NullOr(ThreadId),
  waitingOn: Schema.NullOr(Schema.Literals(["approval", "question"])),
  error: Schema.NullOr(Schema.String),
  outcome: Schema.NullOr(FanOutReviewOutcome),
});
export type FanOutUnitView = typeof FanOutUnitView.Type;

/** Why a run holds for the user's OK. */
export const FanOutHoldReason = Schema.Literals([
  "review_requested",
  "unclear_split",
  "unapproved_audit",
  "branch_per_unit",
  "growing",
]);
export type FanOutHoldReason = typeof FanOutHoldReason.Type;

export const FanOutRunStatus = Schema.Literals(["held", "running", "settled", "stopped"]);
export type FanOutRunStatus = typeof FanOutRunStatus.Type;

export const FanOutRunView = Schema.Struct({
  requestId: Schema.String,
  /** The user message the run answers; clients show the launch card under it. */
  messageId: Schema.NullOr(MessageId),
  status: FanOutRunStatus,
  hold: Schema.NullOr(FanOutHoldReason),
  lineup: FanOutLineup,
  /** Work units at launch; the run holds as `growing` once it passes double this. */
  launchedUnits: NonNegativeInt,
  units: Schema.Array(FanOutUnitView),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type FanOutRunView = typeof FanOutRunView.Type;

export const FanOutThreadState = Schema.Struct({
  /** The lineup this thread's last fan-out used, or null before its first. */
  lastLineup: Schema.NullOr(FanOutLineup),
  runs: Schema.Array(FanOutRunView),
});
export type FanOutThreadState = typeof FanOutThreadState.Type;

export const FanOutSubscribeInput = Schema.Struct({ threadId: ThreadId });
export type FanOutSubscribeInput = typeof FanOutSubscribeInput.Type;

export const FanOutAction = Schema.Union([
  /** Launches a held run, or lets a growing one go on. */
  Schema.Struct({ type: Schema.Literal("start") }),
  /** Cancels every unfinished unit and ends the run. */
  Schema.Struct({ type: Schema.Literal("stop") }),
  /**
   * Drops the units a held run waits for the user's OK on. Units approved before them, running or
   * still queued, keep their place and the run goes on; with none of those, it ends here.
   */
  Schema.Struct({ type: Schema.Literal("discard") }),
  /** Only a waiting unit; one already running keeps its model. */
  Schema.Struct({
    type: Schema.Literal("set-model"),
    unitId: TrimmedNonEmptyString,
    selection: ModelSelection,
  }),
  /** Hands a refused, failed or out-of-usage unit to its next ranked model. */
  Schema.Struct({ type: Schema.Literal("next-model"), unitId: TrimmedNonEmptyString }),
]);
export type FanOutAction = typeof FanOutAction.Type;

export const FanOutUpdateInput = Schema.Struct({
  threadId: ThreadId,
  requestId: TrimmedNonEmptyString,
  action: FanOutAction,
});
export type FanOutUpdateInput = typeof FanOutUpdateInput.Type;

export class FanOutError extends Schema.TaggedError<FanOutError>()("FanOutError", {
  reason: Schema.Literals(["not_found", "not_allowed", "no_model", "failed"]),
  message: Schema.String,
}) {}

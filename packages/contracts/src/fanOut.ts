// packages/contracts/src/fanOut.ts
// a fan-out's model lineup, how deep its job goes, and the live state of both
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  MessageId,
  NodeId,
  NonNegativeInt,
  PositiveInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

const Investigation = Schema.Literals(["quick", "normal", "thorough"]);
const Testing = Schema.Literals(["none", "targeted", "thorough"]);
const TestTiming = Schema.Literals(["as-needed", "end", "before-push"]);

/** How much a job reads and tests, and when it tests. Model effort and fan-out size are separate. */
export const DepthPolicy = Schema.Struct({
  investigation: Investigation,
  testing: Testing,
  timing: TestTiming,
});
export type DepthPolicy = typeof DepthPolicy.Type;

export const DEFAULT_DEPTH_POLICY: DepthPolicy = {
  investigation: "normal",
  testing: "targeted",
  timing: "end",
};

/** Settings files hold only the fields that differ from the default, so each fills in on its own. */
export const DepthPolicySetting = Schema.Struct({
  investigation: Investigation.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_DEPTH_POLICY.investigation)),
  ),
  testing: Testing.pipe(Schema.withDecodingDefault(Effect.succeed(DEFAULT_DEPTH_POLICY.testing))),
  timing: TestTiming.pipe(Schema.withDecodingDefault(Effect.succeed(DEFAULT_DEPTH_POLICY.timing))),
}).pipe(Schema.withDecodingDefault(Effect.succeed({})));

/** The depth a user message was sent with. */
export const DepthSelection = Schema.Struct({
  policy: DepthPolicy,
  /** The message is not part of the thread's current job. */
  outsideJob: Schema.optionalKey(Schema.Boolean),
  jobId: Schema.optionalKey(TrimmedNonEmptyString),
});
export type DepthSelection = typeof DepthSelection.Type;

/** One implementation job and its testing, across every fan-out that works on it. */
export const WorkJobView = Schema.Struct({
  id: TrimmedNonEmptyString,
  policy: DepthPolicy,
  /** `requested` is the user's Test now, which the lead has not started yet. */
  status: Schema.Literals(["pending", "requested", "checking", "failed", "complete", "stopped"]),
  /** Accepted work goes on, and nothing new is added. */
  finishing: Schema.Boolean,
  requestIds: Schema.Array(Schema.String),
  checks: Schema.optional(Schema.Array(Schema.String)),
  /** The test run the lead reports back on. */
  attemptId: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
});
export type WorkJobView = typeof WorkJobView.Type;

/** How finely a run splits the job and how many units run at once. It adds no checks or passes. */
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

/** Checks only units marked risky, finished units in groups, or each unit alone. */
export const FanOutCrossCheckMode = Schema.Literals(["risky", "batched", "each"]);
export type FanOutCrossCheckMode = typeof FanOutCrossCheckMode.Type;

export const FanOutCrossCheckStage = Schema.Struct({
  ...FanOutReviewStage.fields,
  /** Absent in older lineups: an enabled stage is `batched`. */
  mode: Schema.optionalKey(FanOutCrossCheckMode),
});
export type FanOutCrossCheckStage = typeof FanOutCrossCheckStage.Type;

/** `mostly_first` gives the first working model twice as many units as each other one. */
export const FanOutSplit = Schema.Literals(["even", "mostly_first"]);
export type FanOutSplit = typeof FanOutSplit.Type;

export const FAN_OUT_WEIGHT_LIMIT = 100;
export const FanOutWeights = Schema.Array(
  PositiveInt.check(Schema.isLessThanOrEqualTo(FAN_OUT_WEIGHT_LIMIT)),
).check(Schema.isMinLength(2), Schema.isMaxLength(FAN_OUT_RANKED_LIMIT));

/** The first `count` workers share the units. The rest are backups, in order. */
export const FanOutSharing = Schema.Struct({
  count: PositiveInt.check(Schema.isLessThanOrEqualTo(FAN_OUT_RANKED_LIMIT)),
  split: FanOutSplit,
  /** Relative shares in working order. Earlier readers fall back to the preset. */
  weights: Schema.optionalKey(FanOutWeights),
}).check(
  Schema.makeFilter(
    ({ count, split, weights }) =>
      !weights ||
      (split === "even" && weights.length === count) ||
      "Supply one custom weight per working model instead of a Mostly split.",
  ),
);
export type FanOutSharing = typeof FanOutSharing.Type;

export const FanOutLineup = Schema.Struct({
  aggression: FanOutAggression,
  workers: FanOutRankedModels,
  /** Absent in older lineups: the first worker does every unit. */
  sharing: Schema.optionalKey(FanOutSharing),
  crossCheck: FanOutCrossCheckStage,
  finalReview: FanOutReviewStage,
  /** Always hold the split for the user's OK. Off still holds it for the reasons below. */
  reviewSplit: Schema.Boolean,
});
export type FanOutLineup = typeof FanOutLineup.Type;

/** The part of a lineup a machine remembers. The rest always comes from Settings. */
export const FanOutModelSet = Schema.Struct({
  workers: FanOutRankedModels,
  sharing: FanOutSharing,
  crossCheck: FanOutRankedModels,
  finalReview: FanOutRankedModels,
});
export type FanOutModelSet = typeof FanOutModelSet.Type;

export const FAN_OUT_RECENT_LIMIT = 5;

export const FanOutModels = Schema.Struct({
  /** The set the last fan-out was sent with, or null when Settings decides again. */
  last: Schema.NullOr(FanOutModelSet),
  /** Distinct sets, newest first. */
  recent: Schema.Array(FanOutModelSet),
});
export type FanOutModels = typeof FanOutModels.Type;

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
  aggression: "aggressive",
  workers: [NEON_HIGH, OPUS_HIGH, ASTRA_HIGH],
  crossCheck: { enabled: false, models: [ASTRA_HIGH, OPUS_HIGH] },
  finalReview: {
    enabled: true,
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
  /** On a lane: the work unit it gives another model's own read-only take on. */
  laneOf: Schema.optionalKey(TrimmedNonEmptyString),
  /** Someone picked this unit's model, so a new split leaves it alone. */
  pinned: Schema.optionalKey(Schema.Boolean),
  /** Added under a hold the user has not lifted. The approved units go on without it. */
  awaitsOk: Schema.optionalKey(Schema.Boolean),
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

/** `held` means some units wait for the user's OK. The ones approved before them go on. */
export const FanOutRunStatus = Schema.Literals(["held", "running", "settled", "stopped"]);
export type FanOutRunStatus = typeof FanOutRunStatus.Type;

export const FanOutRunView = Schema.Struct({
  requestId: Schema.String,
  /** The job this run is one wave of. Absent on older runs. */
  jobId: Schema.optionalKey(TrimmedNonEmptyString),
  /** The user asked it to finish: accepted units go on, and no new ones are added. */
  finishing: Schema.optionalKey(Schema.Boolean),
  depth: Schema.optionalKey(DepthPolicy),
  /** The user message the run answers; clients show the launch card under it. */
  messageId: Schema.NullOr(MessageId),
  status: FanOutRunStatus,
  hold: Schema.NullOr(FanOutHoldReason),
  /** Started while Plan was on, so its units only ever read. Absent on every run that can build. */
  research: Schema.optionalKey(Schema.Boolean),
  /** Approved units found Plan on when their turn came. Start turns Plan off and launches them. */
  pausedByPlan: Schema.optionalKey(Schema.Boolean),
  lineup: FanOutLineup,
  /** Work units at launch; units that take the run past double this wait as `growing`. */
  launchedUnits: NonNegativeInt,
  units: Schema.Array(FanOutUnitView),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type FanOutRunView = typeof FanOutRunView.Type;

export const FanOutThreadState = Schema.Struct({
  /** The lineup this thread's last fan-out used. Only older clients read it. */
  lastLineup: Schema.NullOr(FanOutLineup),
  runs: Schema.Array(FanOutRunView),
  /** The thread's current job, which can outlive its runs. */
  job: Schema.optionalKey(WorkJobView),
});
export type FanOutThreadState = typeof FanOutThreadState.Type;

export const FanOutSubscribeInput = Schema.Struct({ threadId: ThreadId });
export type FanOutSubscribeInput = typeof FanOutSubscribeInput.Type;

export const FanOutAction = Schema.Union([
  /** Launches the units a run holds. Where they build and Plan is on, turns Plan off first. */
  Schema.Struct({ type: Schema.Literal("start") }),
  /** Cancels every unfinished unit and ends the run. */
  Schema.Struct({ type: Schema.Literal("stop") }),
  /** Finishes accepted units and adds no new ones. Needs the `workDepth` capability. */
  Schema.Struct({ type: Schema.Literal("finish") }),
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
  /** Has another model give its own read-only take on a work unit. */
  Schema.Struct({
    type: Schema.Literal("add-lane"),
    unitId: TrimmedNonEmptyString,
    selection: ModelSelection,
  }),
  /** Drops a lane that has not finished; `unitId` is the lane's own id. */
  Schema.Struct({ type: Schema.Literal("remove-lane"), unitId: TrimmedNonEmptyString }),
  /** Deals the units still waiting again. A null `mostly` splits them evenly. */
  Schema.Struct({
    type: Schema.Literal("set-split"),
    mostly: Schema.NullOr(ModelSelection),
    weights: Schema.optionalKey(FanOutWeights),
  }),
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

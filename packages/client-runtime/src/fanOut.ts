// packages/client-runtime/src/fanOut.ts
// the fan-out chip & launch card logic every client shares, so web & iPhone say the same thing
import {
  type DepthPolicy,
  FAN_OUT_RANKED_LIMIT,
  FAN_OUT_WEIGHT_LIMIT,
  type FanOutAggression,
  type FanOutCrossCheckMode,
  type FanOutHoldReason,
  type FanOutLineup,
  type FanOutModelSet,
  type FanOutRole,
  type FanOutRunView,
  type FanOutThreadState,
  type FanOutUnitStatus,
  type FanOutUnitView,
} from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { fanOutMessage } from "@456code/shared/composerContextReferences";
import {
  backupFanOutModels,
  type FanOutModelSource,
  mostlyFanOutModel,
  nextFanOutModel,
  offersFanOutModel,
  sameFanOutModel,
  withFanOutModelSet,
  withFanOutSplit,
  workingFanOutModels,
} from "@456code/shared/fanOut";
import { formatModelSlugName } from "@456code/shared/model";
import { msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  type FanOutReadinessContext,
  fanOutModelProblem,
  fanOutStaffing,
} from "./fanOutReadiness.ts";
import { buildPlanImplementationPrompt } from "./proposedPlan.ts";

export { takeFanOutCommand } from "@456code/shared/composerContextReferences";
export {
  type FanOutModelProblem,
  type FanOutModelReadiness,
  type FanOutReadinessContext,
  fanOutRoleReadiness,
  type FanOutRoleReadiness,
} from "./fanOutReadiness.ts";

/** What the chip opens with: this draft's edits, else Settings with the last models sent. */
export function resolveFanOutLineup(input: {
  readonly edited: FanOutLineup | null | undefined;
  /** Null where nothing was sent yet, or Settings changed its models since. */
  readonly last: FanOutModelSet | null | undefined;
  readonly settings: FanOutLineup;
}): FanOutLineup {
  if (input.edited) return input.edited;
  return input.last ? withFanOutModelSet(input.settings, input.last) : input.settings;
}

/** Keep the draft and the sent message in sync with the receiving host's split support. */
export function fanOutLineupFor(
  lineup: FanOutLineup,
  sharing: boolean,
  weights: boolean,
): FanOutLineup {
  if (sharing)
    return withFanOutSplit(
      lineup,
      mostlyFanOutModel(lineup),
      weights ? lineup.sharing?.weights : undefined,
    );
  const { sharing: _sharing, ...firstWorks } = lineup;
  return firstWorks;
}

/** One worker alone is the default, and Settings only counts it as that without `sharing`. */
export function fanOutLineupForSettings(lineup: FanOutLineup): FanOutLineup {
  if (workingFanOutModels(lineup).length > 1) return lineup;
  const { sharing: _alone, ...rest } = lineup;
  return rest;
}

type FanOutReviewRole = Exclude<FanOutRole, "workers">;

const includesModel = (models: readonly ModelSelection[], selection: ModelSelection) =>
  models.some((other) => sameFanOutModel(other, selection));

/** The custom weights that match Even, or the older split that gives one model twice the units. */
export const presetFanOutWeights = (
  models: readonly ModelSelection[],
  mostly: ModelSelection | null,
): readonly number[] =>
  models.map((model) => (mostly !== null && sameFanOutModel(model, mostly) ? 2 : 1));

export function fanOutWeightRows(weights: readonly number[]) {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight, index) => ({
    weight,
    percent: Math.round((100 * weight) / total),
    decrease: weight > 1 ? weights.with(index, weight - 1) : null,
    increase: weight < FAN_OUT_WEIGHT_LIMIT ? weights.with(index, weight + 1) : null,
  }));
}

/** Workers in two groups, the working ones first. The one with most of the units leads them. */
function withWorkers(
  lineup: FanOutLineup,
  working: readonly ModelSelection[],
  backups: readonly ModelSelection[],
): FanOutLineup {
  const mostly = mostlyFanOutModel(lineup);
  const previous = workingFanOutModels(lineup);
  const weights = lineup.sharing?.weights;
  const [first, ...rest] = backups;
  const used = working.length === 0 && first !== undefined ? [first] : working;
  return withFanOutSplit(
    {
      ...lineup,
      workers: [...used, ...(used === working ? backups : rest)],
      sharing: { count: Math.max(used.length, 1), split: "even" },
    },
    mostly,
    weights &&
      used.map(
        (worker) => weights[previous.findIndex((other) => sameFanOutModel(worker, other))] ?? 1,
      ),
  );
}

/** Sets a role's models in a new order. A worker that was not in the list starts out working. */
export function withRankedModels(
  lineup: FanOutLineup,
  role: FanOutRole,
  models: readonly ModelSelection[],
): FanOutLineup {
  const ranked = models.slice(0, FAN_OUT_RANKED_LIMIT);
  if (role !== "workers") return { ...lineup, [role]: { ...lineup[role], models: ranked } };
  const before = workingFanOutModels(lineup);
  const works = (selection: ModelSelection) =>
    includesModel(before, selection) || !includesModel(lineup.workers, selection);
  return withWorkers(
    lineup,
    ranked.filter(works),
    ranked.filter((selection) => !works(selection)),
  );
}

/** Puts one model in another's place, working or backup as that one was. */
export function withReplacedModel(
  lineup: FanOutLineup,
  role: FanOutRole,
  from: ModelSelection,
  to: ModelSelection,
): FanOutLineup {
  const models = role === "workers" ? lineup.workers : lineup[role].models;
  if (!sameFanOutModel(from, to) && includesModel(models, to)) return lineup;
  const next = models.map((selection) => (sameFanOutModel(selection, from) ? to : selection));
  return role === "workers"
    ? { ...lineup, workers: next }
    : { ...lineup, [role]: { ...lineup[role], models: next } };
}

/** The last working model cannot be unchecked: someone has to do the units. */
export const canUncheckFanOutWorker = (lineup: FanOutLineup) =>
  workingFanOutModels(lineup).length > 1;

/** Checks a worker, last among the working ones, or makes it the first backup. */
export function withFanOutWorker(
  lineup: FanOutLineup,
  selection: ModelSelection,
  works: boolean,
): FanOutLineup {
  const working = workingFanOutModels(lineup);
  if (includesModel(working, selection) === works) return lineup;
  if (!works && !canUncheckFanOutWorker(lineup)) return lineup;
  const worker = lineup.workers.find((other) => sameFanOutModel(other, selection));
  if (worker === undefined) return lineup;
  const others = (models: readonly ModelSelection[]) =>
    models.filter((other) => !sameFanOutModel(other, worker));
  const backups = others(lineup.workers.slice(working.length));
  return works
    ? withWorkers(lineup, [...working, worker], backups)
    : withWorkers(lineup, others(working), [worker, ...backups]);
}

/** The models that would share the units right now, else the first choice, so the chip can say it is missing. */
export function fanOutWorkingNow(
  lineup: FanOutLineup,
  source: FanOutModelSource,
): readonly ModelSelection[] {
  const staffing = fanOutStaffing(lineup, "workers", source);
  switch (staffing.kind) {
    case "chosen":
      return staffing.models;
    case "backup":
      return [staffing.model];
    case "none":
      return workingFanOutModels(lineup).slice(0, 1);
  }
}

/** The model a review would run on right now, else its first choice. */
export function fanOutReviewModel(
  lineup: FanOutLineup,
  role: FanOutReviewRole,
  source: FanOutModelSource,
): ModelSelection | undefined {
  const { models } = lineup[role];
  return nextFanOutModel(models, source) ?? models[0];
}

export { fanOutLineupProblem } from "@456code/shared/fanOut";

/** The first choice for checks also shares the work. */
export function fanOutChecksOwnWork(lineup: FanOutLineup): boolean {
  const { enabled, models } = lineup.crossCheck;
  return enabled && workingFanOutModels(lineup).some((worker) => worker.model === models[0]?.model);
}

export { fanOutMessage };

/**
 * Implements a plan with a fan-out. Sending it approves the plan, its split and the models, so
 * nothing waits for a Start.
 */
export const fanOutPlanMessage = ({
  planMarkdown,
  lineup,
  ...request
}: Omit<Parameters<typeof fanOutMessage>[0], "note"> & { readonly planMarkdown: string }) =>
  fanOutMessage({
    ...request,
    note: buildPlanImplementationPrompt(planMarkdown),
    lineup: { ...lineup, reviewSplit: false },
  });

/** Oldest first. A turn can start more than one run, and each gets its own card. */
export const fanOutRunsForMessage = (
  state: Pick<FanOutThreadState, "runs"> | null | undefined,
  messageId: string,
): readonly FanOutRunView[] =>
  (state?.runs ?? [])
    .filter((run) => run.messageId === messageId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

/** Each pending decision belongs to one run, even when its message is outside the loaded page. */
export function fanOutApprovals(state: FanOutThreadState | null) {
  return (state?.runs ?? [])
    .filter(canDiscardFanOut)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function fanOutApproval(run: FanOutRunView, planOn: boolean, resolve: M) {
  // A new lane can need approval even when its parent already started.
  const units = run.units.filter((unit) => unit.awaitsOk === true);
  const count = fanOutRunTitle({ units }, resolve);
  return {
    title: resolve(msg`Fan-out · ${{ count }}`),
    reason: fanOutStartLabel(run, planOn, resolve),
    units: units.map(({ id, title, selection }) => ({
      id,
      title,
      model: formatModelSlugName(selection.model),
    })),
  };
}

const hasRunningUnit = (run: FanOutRunView) => run.units.some((unit) => unit.status === "running");

/** Drops only the units waiting for this OK. Everything approved before them goes on. */
const canDiscardFanOut = (run: FanOutRunView) => run.status === "held";

/** Start launches the units waiting for an OK, and the ones that found Plan on. */
export const canStartFanOut = (run: FanOutRunView) =>
  run.status === "held" || (run.pausedByPlan === true && run.status === "running");

/** Stopping again retries a child that did not stop. It ends the run for good, so always ask. */
export const canStopFanOut = (run: FanOutRunView) =>
  run.status === "running" ||
  hasRunningUnit(run) ||
  (run.status === "stopped" && run.units.some((unit) => unit.status === "waiting"));

export interface FanOutProgress {
  readonly done: number;
  readonly running: number;
  readonly waiting: number;
}

export function fanOutProgress(units: readonly FanOutUnitView[]): FanOutProgress {
  const count = (...statuses: FanOutUnitStatus[]) =>
    units.filter((unit) => statuses.includes(unit.status)).length;
  return {
    done: count("completed"),
    running: count("running"),
    waiting: count("waiting"),
  };
}

export const canChangeFanOutModel = (run: FanOutRunView, unit: FanOutUnitView) =>
  unit.status === "waiting" && run.status !== "stopped";

/** The models of a unit's lanes, or for a lane, of its unit and other lanes. Removed ones are free. */
export function fanOutModelsBeside(
  run: Pick<FanOutRunView, "units">,
  unit: Pick<FanOutUnitView, "id" | "laneOf">,
): readonly string[] {
  const target = unit.laneOf ?? unit.id;
  return run.units
    .filter(
      (other) =>
        other.id !== unit.id &&
        (other.id === target || (other.laneOf === target && other.status !== "cancelled")),
    )
    .map((other) => other.selection.model);
}

const rankedFor = (run: FanOutRunView, unit: FanOutUnitView) => {
  if (unit.kind === "check") return run.lineup.crossCheck.models;
  if (unit.kind === "final") return run.lineup.finalReview.models;
  if (unit.laneOf === undefined) return run.lineup.workers;
  const taken = fanOutModelsBeside(run, unit);
  return run.lineup.workers.filter(({ model }) => !taken.includes(model));
};

/** The lineup's workers here that neither the unit nor its lanes use, also what a lane can change to. */
export function fanOutOtherWorkers(
  run: FanOutRunView,
  unit: FanOutUnitView,
  source: FanOutModelSource,
): readonly ModelSelection[] {
  const taken = [unit.selection.model, ...fanOutModelsBeside(run, unit)];
  return run.lineup.workers.filter(
    (worker) => !taken.includes(worker.model) && offersFanOutModel(worker, source),
  );
}

/** The workers that could still give their own take on a unit; none once it finished. */
export function fanOutLaneModels(
  run: FanOutRunView,
  unit: FanOutUnitView,
  source: FanOutModelSource,
): readonly ModelSelection[] {
  if (
    run.status === "stopped" ||
    unit.kind !== "work" ||
    unit.laneOf !== undefined ||
    (unit.status !== "waiting" && unit.status !== "running")
  )
    return [];
  return fanOutOtherWorkers(run, unit, source);
}

export const canRemoveFanOutLane = (run: FanOutRunView, unit: FanOutUnitView) =>
  unit.laneOf !== undefined &&
  run.status !== "stopped" &&
  (unit.status === "waiting" || unit.status === "running");

/** The units a new split would deal again: waiting, with no model picked or tried yet. */
const splitUnits = (run: FanOutRunView) =>
  run.units.filter(
    (unit) =>
      unit.kind === "work" &&
      unit.laneOf === undefined &&
      unit.status === "waiting" &&
      unit.pinned !== true &&
      unit.handoffs.length === 0,
  );

/** What the card's split can lean on: the working models offered here, & the one it leans on now. */
export function fanOutSplitModels(
  run: FanOutRunView,
  source: FanOutModelSource,
): readonly ModelSelection[] {
  const working = workingFanOutModels(run.lineup);
  // custom weights are positional, even when a model is temporarily unavailable
  if (run.lineup.sharing?.weights) return working;
  const mostly = mostlyFanOutModel(run.lineup);
  return working.filter(
    (worker) =>
      (mostly !== null && sameFanOutModel(worker, mostly)) || offersFanOutModel(worker, source),
  );
}

/** How many waiting units the card can split another way, or 0 when there is no choice to make. */
export const fanOutSplittable = (
  run: FanOutRunView,
  splitModels: readonly ModelSelection[],
): number => (run.status === "stopped" || splitModels.length < 2 ? 0 : splitUnits(run).length);

/** Units in the card's order: each work unit, its lanes under it, then the reviews. */
export function fanOutUnitRows(units: readonly FanOutUnitView[]): readonly FanOutUnitView[] {
  const lanes = units.filter((unit) => unit.laneOf !== undefined);
  if (lanes.length === 0) return units;
  return units.flatMap((unit) =>
    unit.laneOf === undefined ? [unit, ...lanes.filter((lane) => lane.laneOf === unit.id)] : [],
  );
}

/** Recent sets by who works. Sets that read alike there also name the other models that differ. */
export function fanOutRecentRows(
  recent: readonly FanOutModelSet[],
  nameOf: (selection: ModelSelection) => string,
  resolve: M,
): readonly { readonly set: FanOutModelSet; readonly label: string; readonly detail: string }[] {
  const named = (models: readonly ModelSelection[], separator: string) =>
    models.map(nameOf).join(separator);
  const rows = recent.map((set) => {
    const models = named(workingFanOutModels(set), " + ");
    return {
      set,
      label: set.sharing.weights
        ? `${models} · ${set.sharing.weights.join(":")}`
        : mostlyFanOutModel(set) === null
          ? models
          : resolve(msg`Mostly ${{ models }}`),
      backups: named(backupFanOutModels(set), ", "),
      crossCheck: named(set.crossCheck, ", "),
      finalReview: named(set.finalReview, ", "),
    };
  });
  return rows.map((row) => {
    const alike = rows.filter((other) => other !== row && other.label === row.label);
    const differs = (role: "backups" | "crossCheck" | "finalReview") =>
      row[role] !== "" && alike.some((other) => other[role] !== row[role]);
    const detail = [
      differs("backups") ? resolve(msg`Backups: ${{ models: row.backups }}`) : null,
      differs("crossCheck") ? resolve(msg`Cross-check: ${{ models: row.crossCheck }}`) : null,
      differs("finalReview") ? resolve(msg`Final review: ${{ models: row.finalReview }}`) : null,
    ];
    return {
      set: row.set,
      label: row.label,
      detail: detail.filter((part) => part !== null).join(" · "),
    };
  });
}

/** How many units and lanes each model has, most first, for the card's header. */
export function fanOutModelCounts(
  run: Pick<FanOutRunView, "units">,
): readonly { readonly selection: ModelSelection; readonly count: number }[] {
  const counts: { selection: ModelSelection; count: number }[] = [];
  for (const { kind, selection } of run.units) {
    if (kind !== "work") continue;
    const entry = counts.find((other) => sameFanOutModel(other.selection, selection));
    if (entry === undefined) counts.push({ selection, count: 1 });
    else entry.count += 1;
  }
  return counts.sort((a, b) => b.count - a.count);
}

/** A model whose usage is back can run again; one that refused or failed cannot. */
export const canSendFanOutUnitOn = (run: FanOutRunView, unit: FanOutUnitView) =>
  run.status !== "stopped" &&
  (unit.status === "out_of_usage" ||
    (run.jobId !== undefined &&
      (unit.status === "unchecked" || (unit.status === "cancelled" && unit.kind === "final"))) ||
    ((unit.status === "refused" || unit.status === "failed") &&
      rankedFor(run, unit).some(
        (model) =>
          !sameFanOutModel(model, unit.selection) &&
          !unit.handoffs.some(
            (handoff) => handoff.reason !== "out_of_usage" && sameFanOutModel(handoff.from, model),
          ),
      )));

/**
 * What usage and availability mean for a unit that waits or ran out, or null. It only knows what
 * providers report, so it never says that a model is free to take the unit.
 */
export function fanOutUnitNotice(
  run: FanOutRunView,
  unit: FanOutUnitView,
  context: FanOutReadinessContext,
  resolve: M,
): string | null {
  if (run.status === "stopped") return null;
  const { source, nameOf, formatReset } = context;
  if (unit.status === "waiting") {
    const problem = fanOutModelProblem(unit.selection, context, resolve);
    // No remedy means the provider's state is still unknown.
    if (problem === null || problem.remedy === null) return null;
    const tried = unit.handoffs.map((handoff) => handoff.from);
    return nextFanOutModel(rankedFor(run, unit), source, tried) === null
      ? resolve(
          msg`${{ reason: problem.reason }} No other model in the lineup can take this right now. It won't run if that hasn't changed when its turn comes.`,
        )
      : resolve(
          msg`${{ reason: problem.reason }} Another model in the lineup takes this if that hasn't changed when its turn comes.`,
        );
  }
  if (unit.status !== "out_of_usage" && unit.status !== "unchecked") return null;
  if (!canSendFanOutUnitOn(run, unit)) return null;
  const left = rankedFor(run, unit).filter(
    (model) =>
      !unit.handoffs.some(
        (handoff) => handoff.reason !== "out_of_usage" && sameFanOutModel(handoff.from, model),
      ),
  );
  if (nextFanOutModel(left, source) !== null) return null;
  const [first] = left
    .flatMap((selection) => {
      const at = fanOutModelProblem(selection, context, resolve)?.resetsAt ?? null;
      return at === null ? [] : [{ selection, at }];
    })
    .sort((a, b) => a.at - b.at);
  return first === undefined
    ? null
    : resolve(
        msg`${{ model: nameOf(first.selection) }} gets usage back first. Resets ${{ time: formatReset(first.at) }}. You can send this on then.`,
      );
}

export function fanOutAggressionLabel(level: FanOutAggression, resolve: M): string {
  switch (level) {
    case "light":
      return resolve(msg({ context: "fan-out aggression level" })`Light`);
    case "normal":
      return resolve(msg({ context: "fan-out aggression level" })`Normal`);
    case "aggressive":
      return resolve(msg({ context: "fan-out aggression level" })`Aggressive`);
    case "max":
      return resolve(msg({ context: "fan-out aggression level" })`Max`);
  }
}

export function fanOutAggressionHint(level: FanOutAggression, resolve: M): string {
  switch (level) {
    case "light":
      return resolve(msg("A few big units"));
    case "normal":
      return resolve(msg("One unit per real piece of work"));
    case "aggressive":
      return resolve(msg("Small units, and the next piece starts as others finish"));
    case "max":
      return resolve(msg("The smallest units that stand alone, with the most at once"));
  }
}

export function crossCheckLabel(mode: "off" | FanOutCrossCheckMode, resolve: M): string {
  switch (mode) {
    case "off":
      return resolve(msg({ context: "which fan-out units get a cross-check" })`Off`);
    case "risky":
      return resolve(msg({ context: "which fan-out units get a cross-check" })`Risky only`);
    case "batched":
      return resolve(msg({ context: "which fan-out units get a cross-check" })`Batched`);
    case "each":
      return resolve(msg({ context: "which fan-out units get a cross-check" })`Every unit`);
  }
}

export function depthLabel(level: DepthPolicy["investigation"], resolve: M): string {
  switch (level) {
    case "quick":
      return resolve(msg({ context: "how much an agent investigates" })`Quick`);
    case "normal":
      return resolve(msg({ context: "how much an agent investigates" })`Normal`);
    case "thorough":
      return resolve(msg({ context: "how much an agent investigates" })`Thorough`);
  }
}

export function testingLabel(level: DepthPolicy["testing"], resolve: M): string {
  switch (level) {
    case "none":
      return resolve(msg({ context: "how much an agent tests" })`None`);
    case "targeted":
      return resolve(msg({ context: "how much an agent tests" })`Targeted`);
    case "thorough":
      return resolve(msg({ context: "how much an agent tests" })`Thorough`);
  }
}

export function timingLabel(level: DepthPolicy["timing"], resolve: M): string {
  switch (level) {
    case "as-needed":
      return resolve(msg({ context: "when an agent tests" })`As needed`);
    case "end":
      return resolve(msg({ context: "when an agent tests" })`At the end`);
    case "before-push":
      return resolve(msg({ context: "when an agent tests" })`Before push/PR`);
  }
}

/** What one field of the policy means. Timing says nothing while testing is off. */
export function depthHint(policy: DepthPolicy, field: keyof DepthPolicy, resolve: M): string {
  if (field === "investigation") {
    switch (policy.investigation) {
      case "quick":
        return resolve(msg("Reads what the task directly touches"));
      case "normal":
        return resolve(msg("Also reads the code that depends on it"));
      case "thorough":
        return resolve(msg("Also traces callers, edge cases and everything the task affects"));
    }
  }
  if (field === "testing") {
    switch (policy.testing) {
      case "none":
        return resolve(msg("Skip optional tests. Required checks still apply."));
      case "targeted":
        return resolve(msg("Tests only what the changes affect"));
      case "thorough":
        return resolve(msg("Also tests nearby code and failure cases"));
    }
  }
  if (policy.testing === "none") return resolve(msg("Testing is off"));
  switch (policy.timing) {
    case "as-needed":
      return resolve(msg("Small tests during the work when they help, the rest at the end"));
    case "end":
      return resolve(msg("Once the whole job is done"));
    case "before-push":
      return resolve(msg("Once the job is done and you authorize a push or PR"));
  }
}

export function fanOutRoleLabel(role: FanOutRole, resolve: M): string {
  switch (role) {
    case "workers":
      return resolve(msg("Workers"));
    case "crossCheck":
      return resolve(msg("Cross-check"));
    case "finalReview":
      return resolve(msg("Final review"));
  }
}

export function fanOutUnitStatusLabel(unit: FanOutUnitView, resolve: M): string {
  if (unit.waitingOn === "approval") return resolve(msg("Needs approval"));
  if (unit.waitingOn === "question") return resolve(msg("Has a question"));
  if (unit.awaitsOk === true) return resolve(msg("Needs your OK"));
  switch (unit.status) {
    case "waiting":
      return unit.kind === "work"
        ? resolve(msg({ context: "fan-out unit status" })`Waiting`)
        : resolve(msg("After work"));
    case "running":
      return resolve(msg({ context: "fan-out unit status" })`Running`);
    case "completed":
      return resolve(msg({ context: "fan-out unit status" })`Done`);
    case "failed":
      return resolve(msg({ context: "fan-out unit status" })`Failed`);
    case "refused":
      return resolve(msg({ context: "fan-out unit status" })`Refused`);
    case "out_of_usage":
      return resolve(msg("Out of usage"));
    case "unchecked":
      return resolve(msg({ context: "fan-out unit status" })`Unchecked`);
    case "cancelled":
      return resolve(msg({ context: "fan-out unit status" })`Stopped`);
  }
}

function fanOutHoldLabel(reason: FanOutHoldReason, resolve: M): string {
  switch (reason) {
    case "review_requested":
      return resolve(msg("Waiting for your OK"));
    case "unclear_split":
      return resolve(msg("Waiting for your OK: the split could go another way"));
    case "unapproved_audit":
      return resolve(msg("Waiting for your OK: this acts on an audit you haven't approved"));
    case "branch_per_unit":
      return resolve(msg("Waiting for your OK: this opens a branch or PR per unit"));
    case "growing":
      return resolve(msg("This fan-out grew to more than twice its approved size"));
  }
}

/** What the card's Start is for, or null when nothing waits for the user. */
export function fanOutStartLabel(run: FanOutRunView, planOn: boolean, resolve: M): string | null {
  if (!canStartFanOut(run)) return null;
  if (run.status === "held") {
    const reason = fanOutHoldLabel(run.hold ?? "review_requested", resolve);
    return planOn && run.research !== true
      ? resolve(msg`${{ reason }}. Start turns Plan off.`)
      : reason;
  }
  return planOn
    ? resolve(msg("Paused because Plan is on. Start turns it off."))
    : resolve(msg("Paused because Plan was on"));
}

/** Says so on the card when a check shares its model with the work, or null. */
export function fanOutSameModelLabel(unit: FanOutUnitView, resolve: M): string | null {
  return unit.sameModel ? resolve(msg("Same model as the work, fresh agent")) : null;
}

/** Says on the card that a row is another model's own take, or null. */
export function fanOutLaneLabel(unit: FanOutUnitView, resolve: M): string | null {
  return unit.laneOf === undefined ? null : resolve(msg("Own take, reads only"));
}

/** Agents in a run by what they do. `retries` counts the times a unit moved to another model. */
export function fanOutCounts(run: Pick<FanOutRunView, "units">) {
  const lanes = run.units.filter((unit) => unit.laneOf !== undefined).length;
  const workers = run.units.filter((unit) => unit.kind === "work").length - lanes;
  return {
    workers,
    reviews: run.units.length - workers - lanes,
    lanes,
    retries: run.units.reduce((sum, unit) => sum + unit.handoffs.length, 0),
  };
}

/** `6 units + 2 lanes + 1 review` */
export function fanOutRunTitle(run: Pick<FanOutRunView, "units">, resolve: M): string {
  const { workers: units, lanes, reviews } = fanOutCounts(run);
  if (lanes === 0 && reviews === 0) {
    return resolve(
      msg`${plural({ units }, { one: part`${{ units }} unit`, other: part`${{ units }} units` })}`,
    );
  }
  if (lanes === 0) {
    return resolve(
      msg`${plural({ units }, { one: part`${{ units }} unit`, other: part`${{ units }} units` })} + ${plural({ reviews }, { one: part`${{ reviews }} review`, other: part`${{ reviews }} reviews` })}`,
    );
  }
  if (reviews === 0) {
    return resolve(
      msg`${plural({ units }, { one: part`${{ units }} unit`, other: part`${{ units }} units` })} + ${plural({ lanes }, { one: part`${{ lanes }} lane`, other: part`${{ lanes }} lanes` })}`,
    );
  }
  return resolve(
    msg`${plural({ units }, { one: part`${{ units }} unit`, other: part`${{ units }} units` })} + ${plural({ lanes }, { one: part`${{ lanes }} lane`, other: part`${{ lanes }} lanes` })} + ${plural({ reviews }, { one: part`${{ reviews }} review`, other: part`${{ reviews }} reviews` })}`,
  );
}

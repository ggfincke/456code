// packages/client-runtime/src/fanOut.ts
// the fan-out chip & launch card logic every client shares, so web & iPhone say the same thing
import {
  FAN_OUT_RANKED_LIMIT,
  type FanOutAggression,
  type FanOutContextRecord,
  type FanOutHoldReason,
  type FanOutLineup,
  type FanOutRole,
  type FanOutRunView,
  type FanOutThreadState,
  type FanOutUnitStatus,
  type FanOutUnitView,
  type ModelSelection,
  type OrchestrationMessageContext,
} from "@t3tools/contracts";
import {
  formatComposerContextReference,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import {
  type FanOutModelSource,
  nextFanOutChecker,
  nextFanOutModel,
  sameFanOutModel,
} from "@t3tools/shared/fanOut";
import { msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";

export { takeFanOutCommand } from "@t3tools/shared/composerContextReferences";

/** What the chip opens with: this draft's edits, else the thread's last run, else the setting. */
export function resolveFanOutLineup(input: {
  readonly edited: FanOutLineup | null | undefined;
  readonly thread: Pick<FanOutThreadState, "lastLineup"> | null | undefined;
  readonly settings: FanOutLineup;
}): FanOutLineup {
  return input.edited ?? input.thread?.lastLineup ?? input.settings;
}

/** Puts a model first in a role and keeps the others behind it as its swaps. */
export function withPrimaryModel(
  lineup: FanOutLineup,
  role: FanOutRole,
  selection: ModelSelection,
): FanOutLineup {
  const ranked = role === "workers" ? lineup.workers : lineup[role].models;
  return withRankedModels(lineup, role, [
    selection,
    ...ranked.filter((other) => !sameFanOutModel(other, selection)),
  ]);
}

export function withRankedModels(
  lineup: FanOutLineup,
  role: FanOutRole,
  models: readonly ModelSelection[],
): FanOutLineup {
  const ranked = models.slice(0, FAN_OUT_RANKED_LIMIT);
  return role === "workers"
    ? { ...lineup, workers: ranked }
    : { ...lineup, [role]: { ...lineup[role], models: ranked } };
}

/** The model a stage would run on right now, else its first choice, so the chip can say it is missing. */
export function fanOutStageModel(
  lineup: FanOutLineup,
  role: FanOutRole,
  source: FanOutModelSource,
): ModelSelection | undefined {
  const worker = nextFanOutModel(lineup.workers, source) ?? lineup.workers[0];
  if (role === "workers") return worker;
  const { models } = lineup[role];
  return nextFanOutChecker(models, source, worker ? [worker] : [])?.selection ?? models[0];
}

/** A lineup that cannot start: no worker, or a review stage that is on with no model. */
export function fanOutLineupProblem(lineup: FanOutLineup): FanOutRole | null {
  if (lineup.workers.length === 0) return "workers";
  if (lineup.crossCheck.enabled && lineup.crossCheck.models.length === 0) return "crossCheck";
  if (lineup.finalReview.enabled && lineup.finalReview.models.length === 0) return "finalReview";
  return null;
}

/** Every ranked checker is the workers' own model, so a fresh agent on it does the check. */
export function fanOutChecksOwnWork(lineup: FanOutLineup): boolean {
  const [worker] = lineup.workers;
  return (
    lineup.crossCheck.enabled &&
    worker !== undefined &&
    lineup.crossCheck.models.length > 0 &&
    lineup.crossCheck.models.every((model) => model.model === worker.model)
  );
}

/** The outgoing message: the chip leads, since only a leading chip starts a run. */
export function fanOutMessage(input: {
  /** The draft after `takeFanOutCommand`. */
  readonly note: string;
  readonly lineup: FanOutLineup;
  readonly requestId: string;
  readonly context?: OrchestrationMessageContext | undefined;
}): { text: string; context: OrchestrationMessageContext } {
  const record: FanOutContextRecord = {
    version: 1,
    kind: "fanout",
    contextId: toKindScopedComposerContextId("fanout", input.requestId),
    label: "$fan-out",
    lineup: input.lineup,
  };
  return {
    text: `${formatComposerContextReference(record)} ${input.note}`.trim(),
    context: { version: 1, ...input.context, records: [record, ...(input.context?.records ?? [])] },
  };
}

/** Oldest first. A turn can start more than one run, and each gets its own card. */
export const fanOutRunsForMessage = (
  state: Pick<FanOutThreadState, "runs"> | null | undefined,
  messageId: string,
): readonly FanOutRunView[] =>
  (state?.runs ?? [])
    .filter((run) => run.messageId === messageId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

const hasRunningUnit = (run: FanOutRunView) => run.units.some((unit) => unit.status === "running");

/** Drops only the units waiting for this OK. Everything approved before them goes on. */
export const canDiscardFanOut = (run: FanOutRunView) => run.status === "held";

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

const rankedFor = (run: FanOutRunView, unit: FanOutUnitView) =>
  unit.kind === "work"
    ? run.lineup.workers
    : unit.kind === "check"
      ? run.lineup.crossCheck.models
      : run.lineup.finalReview.models;

/** A model whose usage is back can run again; one that refused or failed cannot. */
export const canSendFanOutUnitOn = (run: FanOutRunView, unit: FanOutUnitView) =>
  run.status !== "stopped" &&
  (unit.status === "out_of_usage" ||
    ((unit.status === "refused" || unit.status === "failed") &&
      rankedFor(run, unit).some(
        (model) =>
          !sameFanOutModel(model, unit.selection) &&
          !unit.handoffs.some(
            (handoff) => handoff.reason !== "out_of_usage" && sameFanOutModel(handoff.from, model),
          ),
      )));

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
      return resolve(msg("The main parts, in a few big units"));
    case "normal":
      return resolve(msg("Every part of the job, one pass"));
    case "aggressive":
      return resolve(msg("Wider: edge cases and nearby code, small units, a second pass"));
    case "max":
      return resolve(msg("Every angle, until a pass finds nothing new"));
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

export function fanOutHoldLabel(reason: FanOutHoldReason, resolve: M): string {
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
      return resolve(msg("Waiting for your OK: this grew past double its first split"));
  }
}

/** Says so on the card when a check shares its model with the work, or null. */
export function fanOutSameModelLabel(unit: FanOutUnitView, resolve: M): string | null {
  return unit.sameModel ? resolve(msg("Same model as the work, fresh agent")) : null;
}

/** `6 units + 1 review` */
export function fanOutRunTitle(run: Pick<FanOutRunView, "units">, resolve: M): string {
  const units = run.units.filter((unit) => unit.kind === "work").length;
  const reviews = run.units.length - units;
  const work = msg`${plural({ units }, { one: part`${{ units }} unit`, other: part`${{ units }} units` })}`;
  return reviews === 0
    ? resolve(work)
    : resolve(
        msg`${plural({ units }, { one: part`${{ units }} unit`, other: part`${{ units }} units` })} + ${plural({ reviews }, { one: part`${{ reviews }} review`, other: part`${{ reviews }} reviews` })}`,
      );
}

// packages/shared/src/fanOut.ts
// fan-out rules shared by the server & every client: levels, model order, the lead's prompt
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  ComposerContextRecord,
  FanOutContextRecord,
} from "@t3tools/contracts/composerContext";
import type { FanOutAggression, FanOutLineup, FanOutModelSet } from "@t3tools/contracts/fanOut";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { isProviderAvailable, type ServerProvider } from "@t3tools/contracts/server";
import {
  resolveProjectProviderInstanceEnabled,
  type ServerSettings,
} from "@t3tools/contracts/settings";

import { PLAN_IMPLEMENTATION_PROMPT_PREFIX } from "./planImplementation.ts";
import { exhaustedUsageWindow } from "./usageLimits.ts";

interface FanOutLevel {
  /** Units running at once; the rest wait, where their model can still change. */
  readonly concurrency: number;
  /** Which finished work gets a cross-check, and how it is grouped. `batched` is fives as they finish. */
  readonly checks: "risky" | "batched" | "each" | "each-and-together";
  /** What the lead is told about splitting and covering the job. */
  readonly guidance: string;
}

export const FAN_OUT_LEVELS: Record<FanOutAggression, FanOutLevel> = {
  light: {
    concurrency: 4,
    checks: "risky",
    guidance:
      "Light: cover the main parts and the obvious problems. A few big units, one pass. Mark only units where a mistake is costly as risky. Add units later only if the user asks.",
  },
  normal: {
    concurrency: 8,
    checks: "batched",
    guidance:
      "Normal: cover every part of the job, on each surface it names or clearly includes. One unit per real chunk of work, one pass, then fixes. Add units later only if the user asks.",
  },
  aggressive: {
    concurrency: 16,
    checks: "each",
    guidance:
      "Aggressive: go wide inside the job. Also cover the code behind it, edge cases and the same problem in its neighbors. Small, specific units. As units finish, add the next independent piece and anything thin or missed, without waiting for the rest.",
  },
  max: {
    concurrency: 24,
    checks: "each-and-together",
    guidance:
      "Max: cover every angle of the job, such as speed, accessibility, sync and old data. Smallest useful units. A lane can help on a really hard one; most need none. As units finish, add the next independent piece without waiting for the rest, and keep adding passes until one finds nothing new.",
  },
};

/** Units that take a run past this multiple of the launched ones wait for the user's OK. */
export const FAN_OUT_GROWTH_LIMIT = 2;

export interface FanOutModelSource {
  readonly providers: readonly ServerProvider[];
  readonly settings?: ServerSettings | undefined;
  readonly projectId?: ProjectId | null | undefined;
  readonly now: number;
}

export const sameFanOutModel = (a: ModelSelection, b: ModelSelection) =>
  a.instanceId === b.instanceId && a.model === b.model;

type FanOutWorkers = Pick<FanOutLineup, "workers" | "sharing">;

/** The workers that share the units. */
export const workingFanOutModels = ({ workers, sharing }: FanOutWorkers) =>
  workers.slice(0, sharing?.count ?? 1);

/** The workers that only take over, in order, when none of the working ones can. */
export const backupFanOutModels = ({ workers, sharing }: FanOutWorkers) =>
  workers.slice(sharing?.count ?? 1);

/** The working model that gets twice as many units as each other one, or null on an even split. */
export const mostlyFanOutModel = (lineup: FanOutWorkers): ModelSelection | null =>
  lineup.sharing?.split === "mostly_first" && workingFanOutModels(lineup).length > 1
    ? (lineup.workers[0] ?? null)
    : null;

/** Splits the units evenly, or mostly to one of the working models. */
export function withFanOutSplit(lineup: FanOutLineup, mostly: ModelSelection | null): FanOutLineup {
  const working = workingFanOutModels(lineup);
  const first =
    mostly === null || working.length < 2
      ? undefined
      : working.find((selection) => sameFanOutModel(selection, mostly));
  return {
    ...lineup,
    workers:
      first === undefined
        ? lineup.workers
        : [first, ...lineup.workers.filter((other) => !sameFanOutModel(other, first))],
    sharing: {
      count: Math.max(working.length, 1),
      split: first === undefined ? "even" : "mostly_first",
    },
  };
}

/**
 * Who does the next unit: the usable working model furthest below its share of the units already
 * `dealt`, else the first usable backup.
 */
export function dealFanOutWorker(
  lineup: FanOutWorkers,
  dealt: readonly ModelSelection[],
  usable: (selection: ModelSelection) => boolean,
): ModelSelection | null {
  const mostly = mostlyFanOutModel(lineup);
  const able = workingFanOutModels(lineup)
    .filter(usable)
    .map((selection) => ({
      selection,
      weight: mostly !== null && sameFanOutModel(selection, mostly) ? 2 : 1,
      count: dealt.filter((other) => sameFanOutModel(other, selection)).length,
    }));
  const weights = able.reduce((sum, { weight }) => sum + weight, 0);
  const next = able.reduce((sum, { count }) => sum + count, 1);
  // Whole numbers, so equal shares tie exactly and the lineup's own order decides.
  const owed = ({ weight, count }: (typeof able)[number]) => weight * next - count * weights;
  const [first, ...others] = able;
  if (first === undefined) return backupFanOutModels(lineup).find(usable) ?? null;
  return others.reduce((best, other) => (owed(other) > owed(best) ? other : best), first).selection;
}

/** The models and split a machine remembers from a sent lineup. */
export const fanOutModelSet = (lineup: FanOutLineup): FanOutModelSet => ({
  workers: lineup.workers,
  sharing: {
    count: Math.max(workingFanOutModels(lineup).length, 1),
    split: mostlyFanOutModel(lineup) === null ? "even" : "mostly_first",
  },
  crossCheck: lineup.crossCheck.models,
  finalReview: lineup.finalReview.models,
});

/** A lineup with a remembered set's models. Its level and switches stay its own. */
export const withFanOutModelSet = (lineup: FanOutLineup, set: FanOutModelSet): FanOutLineup => ({
  ...lineup,
  workers: set.workers,
  sharing: set.sharing,
  crossCheck: { ...lineup.crossCheck, models: set.crossCheck },
  finalReview: { ...lineup.finalReview, models: set.finalReview },
});

/** Whether a provider offers this model here; says nothing about usage. */
export function offersFanOutModel(selection: ModelSelection, source: FanOutModelSource): boolean {
  const provider = source.providers.find((entry) => entry.instanceId === selection.instanceId);
  return (
    provider !== undefined &&
    provider.enabled &&
    provider.installed &&
    provider.auth.status !== "unauthenticated" &&
    isProviderAvailable(provider) &&
    provider.models.some(
      (model) =>
        model.slug === selection.model || model.aliases?.includes(selection.model) === true,
    ) &&
    (source.settings === undefined ||
      resolveProjectProviderInstanceEnabled(
        source.settings,
        source.projectId ?? null,
        selection.instanceId,
      ))
  );
}

/**
 * The first ranked model that is offered here, has usage left and is not in `except`. `except`
 * holds the models already tried, or for a check, the models that did the work.
 */
export function nextFanOutModel(
  ranked: readonly ModelSelection[],
  source: FanOutModelSource,
  except: readonly ModelSelection[] = [],
): ModelSelection | null {
  return (
    ranked.find(
      (selection) =>
        !except.some((other) => sameFanOutModel(other, selection)) &&
        offersFanOutModel(selection, source) &&
        exhaustedUsageWindow(
          source.providers.find((entry) => entry.instanceId === selection.instanceId),
          source.now,
          selection.model,
        ) === undefined,
    ) ?? null
  );
}

/**
 * Who checks work done by `workers`: the first usable ranked model that did none of it, else the
 * first usable one, in a fresh agent and marked `sameModel`. A second account is the same model.
 */
export function nextFanOutChecker(
  ranked: readonly ModelSelection[],
  source: FanOutModelSource,
  workers: readonly ModelSelection[],
  tried: readonly ModelSelection[] = [],
): { readonly selection: ModelSelection; readonly sameModel: boolean } | null {
  const didWork = (selection: ModelSelection) =>
    workers.some((worker) => worker.model === selection.model);
  const other = nextFanOutModel(
    ranked.filter((selection) => !didWork(selection)),
    source,
    tried,
  );
  if (other !== null) return { selection: other, sameModel: false };
  const same = nextFanOutModel(ranked, source, tried);
  return same === null ? null : { selection: same, sameModel: true };
}

export function isFanOutContextRecord(
  record: ComposerContextRecord | undefined,
): record is FanOutContextRecord {
  return record?.kind === "fanout" && "lineup" in record;
}

const rankedNames = (models: readonly ModelSelection[]) =>
  models.map((selection) => selection.model).join(", then ") || "none";

function describeWorkers(lineup: FanOutLineup): string {
  const working = workingFanOutModels(lineup);
  const names = working.map((selection) => selection.model).join(", ") || "none";
  const mostly = mostlyFanOutModel(lineup);
  if (working.length < 2) return `Worker: ${names}.`;
  return mostly === null
    ? `Workers, sharing the units evenly: ${names}.`
    : `Workers, sharing the units with twice as many for ${mostly.model}: ${names}.`;
}

/** What the lineup means for a run, in words a lead can act on. */
export function describeFanOutLineup(lineup: FanOutLineup): string {
  const backups = backupFanOutModels(lineup);
  return [
    describeWorkers(lineup),
    ...(backups.length === 0 ? [] : [`Backups when out of usage: ${rankedNames(backups)}.`]),
    lineup.crossCheck.enabled
      ? `Cross-check: ${rankedNames(lineup.crossCheck.models)}.`
      : "Cross-check: off.",
    lineup.finalReview.enabled
      ? `Final review: ${rankedNames(lineup.finalReview.models)}.`
      : "Final review: off.",
  ].join(" ");
}

const LEVEL_RULE =
  "The level sets how much ground to cover inside the job. It never widens the job: report related problems outside it and leave them alone. For fixes and builds, cover more of what the change could affect, not more changes. Use as many units as the job needs.";
const UNIT_RULE =
  "Each unit owns disjoint files and gets a self-contained brief: goal, exact paths, limits, how to verify, what to return. Workers never commit, push or start other agents. If the user asked for commits, branches or PRs, you make them after their OK. Keep coupled work in one unit.";
const MODEL_RULE =
  'Leave `model` out: 456code deals the units to the workers, moves one on when its model runs out of usage, and starts the reviews. Only when the user ties some of the work to a worker, as in "Opus on the UI", keep that work in its own units and set their `model`. If they want work done by a model that is not a worker in the lineup, ask them before you start anything.';
const LANE_RULE =
  "When the user wants more than one model's opinion on a unit, add a lane: another lineup model's own read-only take, reported beside the unit's result and never merged with it.";
const ONE_UNIT_RULE = "If the job is one unit, do it yourself and say so.";
const WORKTREE_RULE =
  'Use isolation "worktree" only if the user asked for worktrees or a PR per unit.';
const HOLD_RULE =
  "Set hold, on start and on add, when the split is a real judgment call, when units would change things based on an audit the user has not approved, or when they would open a branch or PR per unit.";
const PLAN_RULE =
  "While Plan is on, units only read, so fan out the research for the plan, not the build. If the user asked for the build to be fanned out, end the plan with its build units and the files each owns.";
const APPROVED_RULE =
  "The user approved this plan, its split and these models by sending it. If the plan lists build units, use those; otherwise split it yourself. State the split in one line per unit and start at once, without `hold`.";
const REPORT_RULE =
  "If the user asked for changes, fix what is real. If they asked for an audit, review or ideas, report it and change nothing until they say so.";

/**
 * The same rules for a run asked for in plain words, whose lead never got `fanOutRequest`. It
 * reads them after launching, too late to do a one-unit job itself.
 */
export const fanOutRules = (aggression: FanOutAggression): string =>
  [
    FAN_OUT_LEVELS[aggression].guidance,
    LEVEL_RULE,
    UNIT_RULE,
    MODEL_RULE,
    LANE_RULE,
    WORKTREE_RULE,
    HOLD_RULE,
    REPORT_RULE,
  ].join(" ");

/** What the lead's provider gets in place of a leading fan-out chip. */
export function fanOutRequest(record: FanOutContextRecord, note: string): string {
  const { lineup, contextId: requestId } = record;
  const approved = note.trimStart().startsWith(PLAN_IMPLEMENTATION_PROMPT_PREFIX);
  return [
    note.trim() || "Fan out the work we have been discussing.",
    `The user asked for a fan-out. Split the job above into independent units and run them with the fan_out tool. Call it with ${JSON.stringify({ mode: "start", requestId })} plus your units. Use tool search if necessary. If it is unavailable, explain and stop.`,
    FAN_OUT_LEVELS[lineup.aggression].guidance,
    LEVEL_RULE,
    `The user's lineup: ${describeFanOutLineup(lineup)} ${MODEL_RULE} ${LANE_RULE} Do not launch reviewers yourself or use other agent tools for this.`,
    `${UNIT_RULE} ${ONE_UNIT_RULE} ${WORKTREE_RULE}`,
    approved ? APPROVED_RULE : `State the split in one line per unit, then start. ${HOLD_RULE}`,
    ...(approved ? [] : [PLAN_RULE]),
    REPORT_RULE,
    "Follow the tool's next instruction. While units run, end your turn. Never poll. Do not trust reports: check the diffs and each finding yourself, run the project's checks once at the end, and report results per unit with anything that failed, was refused or went unchecked.",
  ].join("\n\n");
}

// packages/shared/src/fanOut.ts
// fan-out rules shared by the server & every client: levels, model order, the lead's prompt
import type { ProjectId } from "@456code/contracts/baseSchemas";
import type {
  ComposerContextRecord,
  FanOutContextRecord,
} from "@456code/contracts/composerContext";
import type {
  DepthPolicy,
  DepthSelection,
  FanOutAggression,
  FanOutLineup,
  FanOutModelSet,
  FanOutRole,
} from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { isProviderAvailable, type ServerProvider } from "@456code/contracts/server";
import {
  resolveProjectProviderInstanceEnabled,
  type ServerSettings,
} from "@456code/contracts/settings";

import { PLAN_IMPLEMENTATION_PROMPT_PREFIX } from "./planImplementation.ts";
import { exhaustedUsageWindow } from "./usageLimits.ts";

interface FanOutLevel {
  /** Units running at once; the rest wait, where their model can still change. */
  readonly concurrency: number;
  /** The lead may add the next independent unit unasked while others still work. */
  readonly addsUnasked: boolean;
  /** What the lead is told about splitting the job. */
  readonly guidance: string;
}

export const FAN_OUT_LEVELS: Record<FanOutAggression, FanOutLevel> = {
  light: {
    concurrency: 4,
    addsUnasked: false,
    guidance:
      "Light: a few big units. Add units later only for steps the job still has, or if the user asks.",
  },
  normal: {
    concurrency: 8,
    addsUnasked: false,
    guidance:
      "Normal: one unit per real chunk of work. Add units later only for steps the job still has, or if the user asks.",
  },
  aggressive: {
    concurrency: 16,
    addsUnasked: true,
    guidance:
      "Aggressive: small, specific units. As units finish, add the next independent piece of the job without waiting for the rest.",
  },
  max: {
    concurrency: 24,
    addsUnasked: true,
    guidance:
      "Max: the smallest units that still stand alone. As units finish, add the next independent piece of the job without waiting for the rest.",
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

/** A lineup that cannot start: no worker, or a review stage that is on with no model. */
export function fanOutLineupProblem(lineup: FanOutLineup): FanOutRole | null {
  if (lineup.workers.length === 0) return "workers";
  if (lineup.crossCheck.enabled && lineup.crossCheck.models.length === 0) return "crossCheck";
  if (lineup.finalReview.enabled && lineup.finalReview.models.length === 0) return "finalReview";
  return null;
}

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

/** The Mostly preset moves its model first. Custom weights stay in working order. */
export function withFanOutSplit(
  lineup: FanOutLineup,
  mostly: ModelSelection | null,
  weights?: readonly number[],
): FanOutLineup {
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
      ...(first === undefined && weights?.length === working.length && working.length > 1
        ? { weights }
        : {}),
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
    .map((selection, index) => ({
      selection,
      weight:
        lineup.sharing?.weights?.[index] ??
        (mostly !== null && sameFanOutModel(selection, mostly) ? 2 : 1),
      count: dealt.filter((other) => sameFanOutModel(other, selection)).length,
    }))
    .filter(({ selection }) => usable(selection));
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
    ...(lineup.sharing?.weights ? { weights: lineup.sharing.weights } : {}),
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

/** Why a model cannot run here right now. */
export type FanOutModelBlock =
  | { readonly kind: "providers_unknown" }
  | { readonly kind: "provider_missing" }
  /** `project` is set when only this project turned the provider off. */
  | { readonly kind: "provider_off"; readonly project: boolean }
  | { readonly kind: "provider_unavailable" }
  | { readonly kind: "not_installed" }
  | { readonly kind: "signed_out" }
  | { readonly kind: "update_required"; readonly minVersion: string }
  | { readonly kind: "model_missing" }
  /** `resetsAt` is epoch ms, or null when the provider gives no time. */
  | { readonly kind: "out_of_usage"; readonly resetsAt: number | null };

const providerFor = (selection: ModelSelection, providers: readonly ServerProvider[]) =>
  providers.find((entry) => entry.instanceId === selection.instanceId);

function offerBlock(
  selection: ModelSelection,
  { providers, settings, projectId = null }: FanOutModelSource,
): FanOutModelBlock | null {
  const provider = providerFor(selection, providers);
  if (provider === undefined) {
    return { kind: providers.length === 0 ? "providers_unknown" : "provider_missing" };
  }
  const enabledFor = (project: ProjectId | null) =>
    settings === undefined ||
    resolveProjectProviderInstanceEnabled(settings, project, selection.instanceId);
  if (!isProviderAvailable(provider)) return { kind: "provider_unavailable" };
  if (!enabledFor(projectId)) return { kind: "provider_off", project: enabledFor(null) };
  if (!provider.enabled) return { kind: "provider_off", project: false };
  if (!provider.installed) return { kind: "not_installed" };
  if (provider.auth.status === "unauthenticated") return { kind: "signed_out" };
  const offered = provider.models.some(
    (model) => model.slug === selection.model || model.aliases?.includes(selection.model) === true,
  );
  if (offered) return null;
  const gated = provider.updateRequiredModels?.find((model) => model.slug === selection.model);
  return gated === undefined
    ? { kind: "model_missing" }
    : { kind: "update_required", minVersion: gated.minVersion };
}

/** Whether a provider offers this model here; says nothing about usage. */
export const offersFanOutModel = (selection: ModelSelection, source: FanOutModelSource): boolean =>
  offerBlock(selection, source) === null;

/**
 * When every limit on this model has reset, or null when one of them gives no time. Each pass
 * looks again from the reset it found, since a longer window can outlast a shorter one.
 */
function usageBackAt(
  provider: ServerProvider | undefined,
  model: string,
  now: number,
): number | null {
  let at = now;
  for (;;) {
    const window = exhaustedUsageWindow(provider, at, model);
    if (window === undefined) return at;
    const resetsAt = Date.parse(window.resetsAt ?? "");
    if (!Number.isFinite(resetsAt)) return null;
    at = resetsAt;
  }
}

/** Why `nextFanOutModel` would skip this model, or null when it would take it. */
export function fanOutModelBlock(
  selection: ModelSelection,
  source: FanOutModelSource,
): FanOutModelBlock | null {
  const block = offerBlock(selection, source);
  if (block !== null) return block;
  const provider = providerFor(selection, source.providers);
  return exhaustedUsageWindow(provider, source.now, selection.model) === undefined
    ? null
    : { kind: "out_of_usage", resetsAt: usageBackAt(provider, selection.model, source.now) };
}

/**
 * The times (epoch ms) a lineup's models get usage back, some maybe past. They need no clock, so
 * a client can wait for the next one and only then read `now` again.
 */
export function fanOutResetDeadlines(
  {
    workers,
    crossCheck,
    finalReview,
  }: Pick<FanOutLineup, "workers" | "crossCheck" | "finalReview">,
  providers: readonly ServerProvider[],
): readonly number[] {
  const times = [...workers, ...crossCheck.models, ...finalReview.models].map((selection) =>
    usageBackAt(providerFor(selection, providers), selection.model, 0),
  );
  return [...new Set(times)].flatMap((at) => (at === null || at === 0 ? [] : [at]));
}

/**
 * The first ranked model that is offered here, has usage left and is not in `except`. `except`
 * holds the models already tried on this unit.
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

export function isFanOutContextRecord(
  record: ComposerContextRecord | undefined,
): record is FanOutContextRecord {
  return record?.kind === "fanout" && "lineup" in record;
}

/** Which finished units get a cross-check. Lineups from before the choice batch them. */
export const fanOutCrossCheck = ({ crossCheck }: Pick<FanOutLineup, "crossCheck">) =>
  crossCheck.enabled ? (crossCheck.mode ?? "batched") : "off";

const CROSS_CHECKS = {
  risky: "Cross-check, risky units only",
  batched: "Cross-check, in batches",
  each: "Cross-check, every unit",
} as const;

const rankedNames = (models: readonly ModelSelection[]) =>
  models.map((selection) => selection.model).join(", then ") || "none";

function describeWorkers(lineup: FanOutLineup): string {
  const working = workingFanOutModels(lineup);
  const names = working.map((selection) => selection.model).join(", ") || "none";
  const mostly = mostlyFanOutModel(lineup);
  if (lineup.sharing?.weights)
    return `Workers, sharing units ${lineup.sharing.weights.join(":")} in order: ${names}.`;
  if (working.length < 2) return `Worker: ${names}.`;
  return mostly === null
    ? `Workers, sharing the units evenly: ${names}.`
    : `Workers, sharing the units with twice as many for ${mostly.model}: ${names}.`;
}

/** What the lineup means for a run, in words a lead can act on. */
export function describeFanOutLineup(lineup: FanOutLineup): string {
  const backups = backupFanOutModels(lineup);
  const crossCheck = fanOutCrossCheck(lineup);
  return [
    describeWorkers(lineup),
    ...(backups.length === 0 ? [] : [`Backups when out of usage: ${rankedNames(backups)}.`]),
    crossCheck === "off"
      ? "Cross-check: off."
      : `${CROSS_CHECKS[crossCheck]}: ${rankedNames(lineup.crossCheck.models)}.`,
    lineup.finalReview.enabled
      ? `Final review: ${rankedNames(lineup.finalReview.models)}.`
      : "Final review: off.",
  ].join(" ");
}

const LEVEL_RULE =
  "The level sets only how finely to split and how many units run at once. It never widens the job or adds review or test passes: report related problems outside it and leave them alone. Use as many units as the job needs.";
const UNIT_RULE =
  "Each unit owns disjoint files and gets a self-contained brief: goal, exact paths, limits, what to return. 456code tells it which checks it may run, so name tests only if the user asked for them. Workers never commit, push or start other agents. If the user asked for commits, branches or PRs, you make them after their OK. Give shared integration points to the lead or one designated owner. Start independent features together.";
const RISKY_RULE = "Mark units where a mistake is costly as `risky`: only those get a cross-check.";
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
const JOB_RULE =
  "A wave of units that settles is not the end of the job. An approved plan ends once all its steps are integrated; open-ended work ends when the user says so. Until then, fan out the steps that are left with mode 'add' and defer the final review and the tests. Each comes once, for the whole job: integrate, final review, fixes, then the tests the user's depth settings ask for.";
const REPORT_RULE =
  "If the user asked for changes, fix what is real. If they asked for an audit, review or ideas, report it and change nothing until they say so.";

/**
 * The same rules for a run asked for in plain words, whose lead never got `fanOutRequest`. It
 * reads them after launching, too late to do a one-unit job itself.
 */
export const fanOutRules = (lineup: FanOutLineup): string =>
  [
    FAN_OUT_LEVELS[lineup.aggression].guidance,
    LEVEL_RULE,
    UNIT_RULE,
    ...(fanOutCrossCheck(lineup) === "risky" ? [RISKY_RULE] : []),
    MODEL_RULE,
    LANE_RULE,
    WORKTREE_RULE,
    HOLD_RULE,
    JOB_RULE,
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
    [
      UNIT_RULE,
      ...(fanOutCrossCheck(lineup) === "risky" ? [RISKY_RULE] : []),
      ONE_UNIT_RULE,
      WORKTREE_RULE,
    ].join(" "),
    approved ? APPROVED_RULE : `State the split in one line per unit, then start. ${HOLD_RULE}`,
    ...(approved ? [] : [PLAN_RULE]),
    JOB_RULE,
    REPORT_RULE,
    "Follow the tool's next instruction. While units run, end your turn. Never poll. Do not trust reports: check the diffs and each finding yourself, and report results per unit with anything that failed, was refused or went unchecked.",
  ].join("\n\n");
}

const STATIC_CHECKS = "formatting, lint and type checks scoped to what changed";

const INVESTIGATION: Record<DepthPolicy["investigation"], string> = {
  quick: "Investigation, quick: read only what the task directly touches.",
  normal: "Investigation, normal: read the code involved and what depends on it.",
  thorough:
    "Investigation, thorough: also trace callers, edge cases and every surface the task affects before you decide. This never widens the task.",
};

const TESTING: Record<DepthPolicy["testing"], string> = {
  none: `Testing, none: run only ${STATIC_CHECKS}. No tests, builds or runtime checks. Say the work is untested.`,
  targeted: "Testing, targeted: check only what the changes affect.",
  thorough:
    "Testing, thorough: check what the changes affect, its neighbors and its failure paths.",
};

const TIMING: Record<DepthPolicy["timing"], string> = {
  "as-needed":
    "Timing, as needed: a narrow test is fine mid-work when its answer changes what you do next. Leave the rest until the whole job is done.",
  end: `Timing, at the end: until the whole job is done, run only ${STATIC_CHECKS}. Defer tests, builds and runtime checks.`,
  "before-push": `Timing, before push: run only ${STATIC_CHECKS}, even once the job is done. Defer tests, builds and runtime checks until the user authorizes a push or PR. Surface any early push conflict. This never authorizes publication.`,
};

const DEPTH_LIMITS =
  "These settings never authorize writing tests, whole suites, paid evals, browsers, devices or publishing, and never skip a check the project or a hook requires. What the user says in words wins.";

export const investigationGuidance = (policy: DepthPolicy): string =>
  INVESTIGATION[policy.investigation];

/** How a fan-out unit looks into its task and what it may run, since it never sees the setting. */
export const unitDepthGuidance = (policy: DepthPolicy): string =>
  [
    investigationGuidance(policy),
    `The lead coordinates testing (${policy.testing}, ${policy.timing}).`,
    policy.testing !== "none" && policy.timing === "as-needed"
      ? `Run ${STATIC_CHECKS}, and a narrow test when its answer changes what you do next. No whole suites or builds.`
      : `Run only ${STATIC_CHECKS}. No tests, builds or runtime checks.`,
    "Honor mandatory repository checks. Write tests only if the user requested or approved them. Report affected surfaces, risks and suggested checks to the lead.",
  ].join(" ");

function jobGuidance({ policy, outsideJob }: DepthSelection): string {
  const verify =
    policy.testing === "none"
      ? "Once the whole job is done, call 'finish'."
      : `${policy.timing === "before-push" ? "Once integrated and the user authorizes a push or PR" : "Once the whole job is done"}, call 'begin' with the \`checks\` you will run${policy.timing === "before-push" ? " and pushAuthorized:true" : ""}, run them only on a new claim, then report 'pass' or 'fail' with its \`attemptId\` and a \`summary\`. After a fail, fix what is real, then begin again.`;
  return [
    `When you implement or verify something, track it with the work_job tool; skip it for chat, questions, planning and read-only work. Call 'status' first and use the job it returns.`,
    ...(policy.testing === "none"
      ? []
      : [
          "Call 'defer' with every check still owed when that list changes. Use the project's passing-result cache when it covers the same inputs, including uncommitted changes.",
        ]),
    "An approved plan is done once all its steps are integrated. Open-ended work is done when the user says so. A finished step, turn or fan-out is not the end.",
    verify,
    "If the user asks to test now, at the next safe pause begin with `checkpoint: true` and carry on with the job after. If they drop the job, call 'stop'.",
    ...(outsideJob === true
      ? [
          "The user sent this message as separate work: leave the thread's other job and the checks it owes alone.",
        ]
      : []),
  ].join(" ");
}

/** The user's depth settings for one message, in words its agent can act on. */
export function depthGuidance(selection: DepthSelection): string {
  const { policy } = selection;
  return [
    `The user's depth settings. ${investigationGuidance(policy)} ${TESTING[policy.testing]}${policy.testing === "none" ? "" : ` ${TIMING[policy.timing]}`} ${DEPTH_LIMITS}`,
    jobGuidance(selection),
  ].join("\n\n");
}

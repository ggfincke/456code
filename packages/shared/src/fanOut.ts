// packages/shared/src/fanOut.ts
// fan-out rules shared by the server & every client: levels, model order, the lead's prompt
import {
  type ComposerContextRecord,
  type FanOutAggression,
  type FanOutContextRecord,
  type FanOutLineup,
  isProviderAvailable,
  type ModelSelection,
  type ProjectId,
  resolveProjectProviderInstanceEnabled,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";

import { exhaustedUsageWindow } from "./usageLimits.ts";

interface FanOutLevel {
  /** Units running at once; the rest wait, where their model can still change. */
  readonly concurrency: number;
  /** Which finished work gets a cross-check, and how it is grouped. */
  readonly checks: "risky" | "batched" | "each" | "each-and-together";
  /** What the lead is told about splitting and covering the job. */
  readonly guidance: string;
}

export const FAN_OUT_LEVELS: Record<FanOutAggression, FanOutLevel> = {
  light: {
    concurrency: 4,
    checks: "risky",
    guidance:
      "Light: cover the main parts and the obvious problems. A few big units, one pass. Mark only units where a mistake is costly as risky.",
  },
  normal: {
    concurrency: 8,
    checks: "batched",
    guidance:
      "Normal: cover every part of the job, on each surface it names or clearly includes. One unit per real chunk of work, one pass, then fixes.",
  },
  aggressive: {
    concurrency: 16,
    checks: "each",
    guidance:
      "Aggressive: go wide inside the job. Also cover the code behind it, edge cases and the same problem in its neighbors. Small, specific units. After the first pass, add units for anything thin or missed.",
  },
  max: {
    concurrency: 24,
    checks: "each-and-together",
    guidance:
      "Max: cover every angle of the job, such as speed, accessibility, sync and old data. Smallest useful units, with a second independent unit on the hard ones where units only read. Keep adding passes until one finds nothing new.",
  },
};

/** Past this multiple of the launched units, a run holds for the user instead of growing on. */
export const FAN_OUT_GROWTH_LIMIT = 2;

export interface FanOutModelSource {
  readonly providers: readonly ServerProvider[];
  readonly settings?: ServerSettings | undefined;
  readonly projectId?: ProjectId | null | undefined;
  readonly now: number;
}

export const sameFanOutModel = (a: ModelSelection, b: ModelSelection) =>
  a.instanceId === b.instanceId && a.model === b.model;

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

/** What the lineup means for a run, in words a lead can act on. */
export function describeFanOutLineup(lineup: FanOutLineup): string {
  return [
    `Workers: ${rankedNames(lineup.workers)}.`,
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
const ONE_UNIT_RULE = "If the job is one unit, do it yourself and say so.";
const WORKTREE_RULE =
  'Use isolation "worktree" only if the user asked for worktrees or a PR per unit.';
const HOLD_RULE =
  "Set hold, on start and on add, when the split is a real judgment call, when units would change things based on an audit the user has not approved, or when they would open a branch or PR per unit.";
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
    WORKTREE_RULE,
    HOLD_RULE,
    REPORT_RULE,
  ].join(" ");

/** What the lead's provider gets in place of a leading fan-out chip. */
export function fanOutRequest(record: FanOutContextRecord, note: string): string {
  const { lineup, contextId: requestId } = record;
  return [
    note.trim() || "Fan out the work we have been discussing.",
    `The user asked for a fan-out. Split the job above into independent units and run them with the fan_out tool. Call it with ${JSON.stringify({ mode: "start", requestId })} plus your units. Use tool search if necessary. If it is unavailable, explain and stop.`,
    FAN_OUT_LEVELS[lineup.aggression].guidance,
    LEVEL_RULE,
    `456code picks each unit's model from the user's lineup, swaps one that runs out of usage, and starts the reviews. ${describeFanOutLineup(lineup)} Do not choose models, launch reviewers yourself or use other agent tools for this.`,
    `${UNIT_RULE} ${ONE_UNIT_RULE} ${WORKTREE_RULE}`,
    `State the split in one line per unit, then start. ${HOLD_RULE}`,
    REPORT_RULE,
    "Follow the tool's next instruction. While units run, end your turn. Never poll. Do not trust reports: check the diffs and each finding yourself, run the project's checks once at the end, and report results per unit with anything that failed, was refused or went unchecked.",
  ].join("\n\n");
}

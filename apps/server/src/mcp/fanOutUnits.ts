// apps/server/src/mcp/fanOutUnits.ts
// decides a fan-out unit's model, how it ended & which checks a run still owes

import type {
  FanOutHandoff,
  FanOutLineup,
  FanOutRunView,
  FanOutThreadState,
  FanOutUnitView,
} from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { OrchestrationV2ProviderFailure } from "@456code/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import type { ServerProvider } from "@456code/contracts/server";
import {
  DECLINED_APPROVAL_EMPTY_CHILD_RESULT_MESSAGE,
  isEmptySubagentResult,
} from "@456code/provider-core/server/subagentProjection";
import {
  dealFanOutWorker,
  FAN_OUT_GROWTH_LIMIT,
  fanOutCrossCheck,
  type FanOutModelSource,
  nextFanOutModel,
  sameFanOutModel,
  withFanOutSplit,
  workingFanOutModels,
} from "@456code/shared/fanOut";
import { exhaustedUsageWindow, windowLimitsModel } from "@456code/shared/usageLimits";

import type { FanOutRun, FanOutUnit } from "../persistence/FanOutRuns.ts";

const STORED_REPORT_MAX = 8_000;
const ERROR_MAX = 300;
const BATCHED_CHECK_UNITS = 5;
/** Room for the job's other runs in a final review, beside its brief and its own run's units. */
const OTHER_WORK_MAX = 25_000;
const OTHER_WORK_TEXT_MAX = 4_000;
// Coral only words a hosted model's 429. Its ordinary threads show that as the error it is; here
// the next model can take over.
const CORAL_LIMIT = /\b(?:Anthropic|OpenAI|Google) rate limit\b.*\(429\)/u;

export const clip = (text: string, max: number, note = "") =>
  text.length <= max ? text : `${text.slice(0, max)}\n[... cut at ${max} characters${note}]`;

// Codex's own codes for a request its safety checks stopped, the stop reason every ACP agent
// uses, and the content filters OpenCode, OpenAI and Google report.
const REFUSAL_CODES = new Set([
  "refusal",
  "cyberPolicy",
  "bioPolicy",
  "misalignmentPolicyViolation",
  "content_filter",
  "content-filter",
  "provider.content-filter",
  "ContentFilterError",
  "PROHIBITED_CONTENT",
]);
const REFUSAL_MESSAGE =
  /flagged for possible (?:cybersecurity|biological) risk|reason: content_filter|PROHIBITED_CONTENT|safeguards flagged (?:this|your) message|safety measures that flagged this message|appears to violate (?:our|the) usage policy|Claude declined this request|OpenAI model refused this request|OpenAI content filter stopped this response/iu;
// Claude Code ends a refused turn as completed, with its own notice as the reply. A report that
// quotes one further down is work about refusals, not a refusal.
const REFUSAL_REPLY =
  /^.{0,120}?(?:safeguards flagged this message|can't respond to (?:this|your last) message with |can't help with this\. Start a new session|unable to respond to this request, which appears to violate our usage policy)/iu;
const REFUSAL_REPLY_MAX = 2_000;

/** True when a provider or its safety layer declined the work, rather than failing at it. */
function isRefusal(failure: OrchestrationV2ProviderFailure | null, reply: string | null): boolean {
  if (failure !== null) {
    return (
      (failure.code !== null && REFUSAL_CODES.has(failure.code)) ||
      REFUSAL_MESSAGE.test(failure.message)
    );
  }
  return reply !== null && reply.length <= REFUSAL_REPLY_MAX && REFUSAL_REPLY.test(reply);
}

interface UnitEnd {
  readonly status: "completed" | "failed" | "cancelled" | "interrupted";
  readonly text: string | null;
  /** The failed run's own error, when it has one. */
  readonly failure: OrchestrationV2ProviderFailure | null;
}

/** A unit whose child ended. A quota stop is read first: Antigravity reports one as a refusal. */
export function settledUnit(unit: FanOutUnit, end: UnitEnd): FanOutUnit {
  const settled: FanOutUnit = {
    ...unit,
    waitingOn: null,
    started: true,
    rejections: 0,
    childStop: "none",
  };
  if (end.status === "cancelled" || end.status === "interrupted") {
    return {
      ...settled,
      status: "cancelled",
      error: end.status === "interrupted" ? "Interrupted." : "Stopped.",
    };
  }
  const text = end.text?.trim() || null;
  if (end.status === "failed") {
    const message = clip(end.failure?.message ?? text ?? "The unit failed.", ERROR_MAX);
    if (end.failure?.class === "usage_limit" || CORAL_LIMIT.test(end.failure?.message ?? "")) {
      return { ...settled, status: "out_of_usage", error: message };
    }
    return {
      ...settled,
      status: isRefusal(end.failure, null) ? "refused" : "failed",
      error: message,
    };
  }
  if (isRefusal(null, text)) {
    return { ...settled, status: "refused", error: clip(text ?? "", ERROR_MAX) };
  }
  if (text === null || isEmptySubagentResult(text)) {
    const declined = text?.endsWith(DECLINED_APPROVAL_EMPTY_CHILD_RESULT_MESSAGE) === true;
    // Work can be done without a word about it; a review or a lane is nothing but its text.
    return unit.kind === "work" && !isLane(unit) && !declined
      ? { ...settled, status: "completed", error: null }
      : {
          ...settled,
          status: "failed",
          error: declined
            ? "An approval was declined and it returned no report."
            : "Finished without a report.",
        };
  }
  return {
    ...settled,
    status: "completed",
    error: null,
    report: clip(text, STORED_REPORT_MAX, "; the rest is in its thread"),
    reported: false,
  };
}

export const isUnsettled = (unit: Pick<FanOutUnitView, "status">) =>
  unit.status === "waiting" || unit.status === "running";
/** Another model's own read-only take on a work unit. No check or review covers it. */
export const isLane = (unit: Pick<FanOutUnitView, "laneOf">) => unit.laneOf !== undefined;
/** The units that do the job, which leaves out reviews and lanes. */
export const workUnits = (run: FanOutRun) =>
  run.units.filter((unit) => unit.kind === "work" && !isLane(unit));

/** Never had an agent, so dropping or replacing it loses nothing. */
export const neverLaunched = (unit: FanOutUnit) =>
  unit.kind === "work" &&
  unit.status !== "running" &&
  unit.taskId === null &&
  unit.worked.length === 0;

/** A child the run is done with, but that could still resume by itself at a usage reset. */
export const isUnstopped = (unit: FanOutUnit) =>
  unit.status === "out_of_usage" && unit.childStop !== "done";

/** Waits for the user's OK, so the lead or the user can still replace or drop it. */
export const isHeldBack = (unit: FanOutUnit) => unit.awaitsOk && neverLaunched(unit);

/** Approved and ready, so it starts as soon as its job has a free slot. */
export const isStartable = (run: FanOutRun, unit: FanOutUnit) =>
  run.status !== "stopped" && unit.status === "waiting" && !unit.awaitsOk;

/** Distinct work first, then other takes on it, then reviews of what finished. */
export const launchRank = (unit: FanOutUnit) => (unit.kind !== "work" ? 2 : isLane(unit) ? 1 : 0);

/** The same id and brief in a later run is the same work again, not more of it. */
const workKey = ({ id, task }: Pick<FanOutUnit, "id" | "task">) => JSON.stringify([id, task]);

/**
 * How much distinct work a job's runs hold, with what is being `added`. Units that declined did
 * nothing, so their replacements are not growth, and neither is work nobody approved or started.
 */
export const countedWork = (
  runs: ReadonlyArray<FanOutRun>,
  added: ReadonlyArray<Pick<FanOutUnit, "id" | "task">> = [],
): number =>
  new Set(
    [
      ...runs
        .flatMap(workUnits)
        .filter(
          (unit) =>
            unit.status !== "refused" &&
            !isHeldBack(unit) &&
            !(unit.status === "cancelled" && neverLaunched(unit)),
        ),
      ...added,
    ].map(workKey),
  ).size;

/**
 * The size growth is measured against, or null before the job launched anything. It only moves
 * when the user presses Start. Older runs kept it as `launchedUnits`.
 */
const growthBase = (runs: ReadonlyArray<FanOutRun>): number | null => {
  const bases = runs.flatMap(
    (run) => run.growthBase ?? (run.jobId === undefined ? run.launchedUnits : []),
  );
  return bases.length === 0 ? null : Math.max(...bases);
};
export const hasLaunched = (runs: ReadonlyArray<FanOutRun>) => growthBase(runs) !== null;

/** Whether `added` takes a job past double what the user first got or last approved. */
export const outgrows = (
  runs: ReadonlyArray<FanOutRun>,
  added: ReadonlyArray<Pick<FanOutUnit, "id" | "task">>,
): boolean => {
  const base = growthBase(runs);
  return base !== null && countedWork(runs, added) > base * FAN_OUT_GROWTH_LIMIT;
};

/** Changes the project, so it cannot run while Plan is on. Reviews and lanes only read. */
export const isBuildUnit = (run: FanOutRun, unit: FanOutUnit) =>
  run.research !== true && unit.kind === "work" && !isLane(unit);

/** The run with the status its units add up to. A hold lasts as long as a unit waits under it. */
export const withStatus = (run: FanOutRun): FanOutRun => {
  if (run.status === "stopped") return run;
  if (run.units.some(isHeldBack)) return { ...run, status: "held" };
  return { ...run, status: run.units.some(isUnsettled) ? "running" : "settled", hold: null };
};

const rankedModels = (lineup: FanOutLineup, kind: FanOutUnit["kind"]) =>
  kind === "work"
    ? lineup.workers
    : kind === "check"
      ? lineup.crossCheck.models
      : lineup.finalReview.models;

/**
 * The models on the same work as this unit: its lanes, or for a lane, its unit and other lanes. A
 * removed lane does not count.
 */
export const modelsBeside = (
  run: Pick<FanOutRun, "units">,
  unit: Pick<FanOutUnit, "id" | "laneOf">,
): ReadonlyArray<string> => {
  const target = unit.laneOf ?? unit.id;
  return run.units
    .filter(
      (other) =>
        other.id !== unit.id &&
        (other.id === target || (other.laneOf === target && other.status !== "cancelled")),
    )
    .map(unitModel);
};

/** The models that can run a unit, in order. A lane never repeats a model already on its unit. */
const rankedFor = (run: FanOutRun, unit: FanOutUnit) => {
  const ranked = rankedModels(run.lineup, unit.kind);
  if (!isLane(unit)) return ranked;
  const beside = modelsBeside(run, unit);
  return ranked.filter(({ model }) => !beside.includes(model));
};

/** Every model that worked on a unit, whether or not it finished. */
const modelsUsed = (unit: FanOutUnit): ReadonlyArray<ModelSelection> => [
  unit.selection,
  ...unit.worked.map((handoff) => handoff.from),
  ...(unit.executedModel === null ? [] : [{ ...unit.selection, model: unit.executedModel }]),
];

/** For a review, the models that did the work it covers. */
const coveredModels = (run: FanOutRun, unit: FanOutUnit): ReadonlyArray<string> =>
  unit.kind === "work"
    ? []
    : [
        ...run.units
          .filter((other) => unit.covers.includes(other.id))
          .flatMap(modelsUsed)
          .map(({ model }) => model),
        ...(unit.otherWorkModels ?? []),
      ];

/** Whether a review on this model would share it with the work. Always false for work. */
export const sharesWorkModel = (run: FanOutRun, unit: FanOutUnit, selection: ModelSelection) =>
  coveredModels(run, unit).includes(selection.model);

/**
 * What the user can still send a refused or failed unit to: a model it never had, one that only
 * ran out of usage on it, or nothing.
 */
export const modelLeft = (run: FanOutRun, unit: FanOutUnit): "untried" | "out_of_usage" | null => {
  const left = rankedFor(run, unit)
    .filter((model) => !sameFanOutModel(model, unit.selection))
    .map((model) => unit.handoffs.filter((handoff) => sameFanOutModel(handoff.from, model)));
  if (left.some((handoffs) => handoffs.length === 0)) return "untried";
  return left.some((handoffs) => handoffs.every(({ reason }) => reason === "out_of_usage"))
    ? "out_of_usage"
    : null;
};

/** What a pick depends on, with the accounts (null) and models the launch queue is holding. */
export interface FanOutSource extends FanOutModelSource {
  readonly blocked: ReadonlyArray<readonly [ProviderInstanceId, string | null]>;
}

const appliesTo = (model: string | null, selection: ModelSelection) =>
  model === null || model === selection.model;
const providerOf = (source: FanOutModelSource, selection: ModelSelection) =>
  source.providers.find((provider) => provider.instanceId === selection.instanceId);

/** Whether a child on this model would only wait or fail for want of usage. */
export function isOutOfUsage(
  run: FanOutRun,
  selection: ModelSelection,
  source: FanOutSource,
): boolean {
  const provider = providerOf(source, selection);
  // A usage report can lag the unit that hit the limit; one newer than that decides instead.
  const trusted = (at: string) =>
    !(Date.parse(provider?.usageLimits?.checkedAt ?? "") > Date.parse(at));
  return (
    source.blocked.some(
      ([instanceId, model]) => instanceId === selection.instanceId && appliesTo(model, selection),
    ) ||
    run.exhausted.some(
      (entry) =>
        entry.instanceId === selection.instanceId &&
        appliesTo(entry.model, selection) &&
        trusted(entry.at),
    ) ||
    exhaustedUsageWindow(provider, source.now, selection.model) !== undefined
  );
}

// These meter models apart, or front several services; elsewhere an unexplained limit is the
// account's.
const PER_MODEL_USAGE = new Set(["antigravity", "opencode", "coral", "acpRegistry"]);

/** Remembers what a unit found out of usage: its account where that is known, else its model. */
export function withExhausted(
  run: FanOutRun,
  selection: ModelSelection,
  source: FanOutSource,
  at: string,
): FanOutRun {
  const { instanceId } = selection;
  const held = source.blocked.filter(([id]) => id === instanceId);
  const provider = providerOf(source, selection);
  const window = exhaustedUsageWindow(provider, source.now, selection.model);
  const wholeAccount =
    held.some(([, model]) => model === null) ||
    (!held.some(([, model]) => model === selection.model) &&
      !PER_MODEL_USAGE.has(provider?.driver ?? "") &&
      (window === undefined || windowLimitsModel(window, null)));
  const model = wholeAccount ? null : selection.model;
  return {
    ...run,
    exhausted: [
      ...run.exhausted.filter(
        (entry) => entry.instanceId !== instanceId || (model !== null && entry.model !== model),
      ),
      { instanceId, model, at },
    ],
  };
}

// These report no usage, so nothing would ever lift a limit a unit found on them.
const REPORTS_NO_USAGE = new Set(["coral", "acpRegistry"]);

/** Forgets the limits only another try can check, since the user just asked for one. */
export const withoutUnverifiable = (run: FanOutRun, source: FanOutSource): FanOutRun => ({
  ...run,
  exhausted: run.exhausted.filter(
    ({ instanceId }) =>
      !source.providers.some(
        (provider) => provider.instanceId === instanceId && REPORTS_NO_USAGE.has(provider.driver),
      ),
  ),
});

/** The listed model a provider ran in place of the one asked for, such as after a refusal. */
export function replacedModel(
  selection: ModelSelection,
  executed: string | null | undefined,
  providers: ReadonlyArray<ServerProvider>,
): string | null {
  const models = providers.find((entry) => entry.instanceId === selection.instanceId)?.models ?? [];
  const named = (name: string) =>
    models.find((model) => model.slug === name || model.aliases?.includes(name) === true);
  const ran = executed == null ? undefined : named(executed);
  return ran === undefined || ran.slug === named(selection.model)?.slug ? null : ran.slug;
}

/** The model a unit ran on, or will. */
export const unitModel = (unit: FanOutUnit) => unit.executedModel ?? unit.selection.model;

/** Deals a work unit around the ones already `dealt`, off its lanes' models where it can be. */
function dealUnit(
  run: FanOutRun,
  unit: FanOutUnit,
  dealt: ReadonlyArray<FanOutUnit>,
  source: FanOutSource,
): ModelSelection | null {
  const tried = unit.handoffs.map((handoff) => handoff.from);
  const usable = (selection: ModelSelection) =>
    !isOutOfUsage(run, selection, source) && nextFanOutModel([selection], source, tried) !== null;
  const beside = modelsBeside(run, unit);
  const models = dealt.map(({ selection }) => selection);
  return (
    dealFanOutWorker(
      run.lineup,
      models,
      (selection) => usable(selection) && !beside.includes(selection.model),
    ) ?? dealFanOutWorker(run.lineup, models, usable)
  );
}

/** The model a unit should start on now, or null when its ranking has none left. */
export function pickUnitModel(
  run: FanOutRun,
  unit: FanOutUnit,
  source: FanOutSource,
): Pick<FanOutUnit, "selection" | "sameModel"> | null {
  const usable = (selection: ModelSelection) => !isOutOfUsage(run, selection, source);
  const tried = unit.handoffs.map((handoff) => handoff.from);
  const kept = { selection: unit.selection, sameModel: sharesWorkModel(run, unit, unit.selection) };
  // A handoff clears the pin, so a pin is always the user's latest word, whatever ran before.
  if (
    unit.pinned &&
    nextFanOutModel([unit.selection].filter(usable), source) !== null &&
    !(isLane(unit) && modelsBeside(run, unit).includes(unit.selection.model))
  ) {
    return kept;
  }
  if (unit.kind === "work" && !isLane(unit)) {
    // What it was dealt stands, unless that model already failed it or cannot run now.
    const working = workingFanOutModels(run.lineup).filter((selection) =>
      sameFanOutModel(selection, unit.selection),
    );
    if (nextFanOutModel(working.filter(usable), source, tried) !== null) return kept;
    const others = workUnits(run).filter(
      (other) => other.id !== unit.id && other.status !== "cancelled",
    );
    const selection = dealUnit(run, unit, others, source);
    return selection === null ? null : { selection, sameModel: false };
  }
  const selection = nextFanOutModel(rankedFor(run, unit).filter(usable), source, tried);
  return selection === null
    ? null
    : { selection, sameModel: sharesWorkModel(run, unit, selection) };
}

/** The model the lead means by `name`: its id, an alias or the name the user sees. */
export function namedModel(
  models: ReadonlyArray<ModelSelection>,
  name: string,
  source: FanOutSource,
): ModelSelection | undefined {
  const wanted = name.toLowerCase();
  const matches = models.filter((selection) => {
    const listed = providerOf(source, selection)?.models.find(
      (model) =>
        model.slug === selection.model || model.aliases?.includes(selection.model) === true,
    );
    return [selection.model, listed?.slug, listed?.name, ...(listed?.aliases ?? [])].some(
      (known) => known?.toLowerCase() === wanted,
    );
  });
  // Two accounts can offer the same model.
  return nextFanOutModel(matches, source) ?? matches[0];
}

/**
 * Deals the lead's new units, around the ones the run has. Those it tied to a model come first,
 * so the rest even out around them.
 */
export function dealtUnits(
  run: FanOutRun,
  added: ReadonlyArray<FanOutUnit>,
  source: FanOutSource,
): ReadonlyArray<FanOutUnit> {
  const dealt = [
    ...workUnits(run).filter((unit) => unit.status !== "cancelled"),
    ...added.filter((unit) => unit.pinned),
  ];
  return added.map((unit) => {
    if (unit.pinned) return unit;
    const next = { ...unit, selection: dealUnit(run, unit, dealt, source) ?? unit.selection };
    dealt.push(next);
    return next;
  });
}

/**
 * Splits the units still waiting another way, counting only those. A model the user picked for
 * one stays, and so does one a handoff chose.
 */
export function withSplit(
  initial: FanOutRun,
  mostly: ModelSelection | null,
  source: FanOutSource,
  weights?: readonly number[],
): FanOutRun {
  const run = { ...initial, lineup: withFanOutSplit(initial.lineup, mostly, weights) };
  const waiting = workUnits(run).filter((unit) => unit.status === "waiting");
  const moves = waiting.filter((unit) => !unit.pinned && unit.handoffs.length === 0);
  const dealt = waiting.filter((unit) => !moves.includes(unit));
  const next = new Map<string, FanOutUnit>();
  for (const unit of moves) {
    const moved = { ...unit, selection: dealUnit(run, unit, dealt, source) ?? unit.selection };
    dealt.push(moved);
    next.set(unit.id, moved);
  }
  return { ...run, units: run.units.map((unit) => next.get(unit.id) ?? unit) };
}

/** Sends a unit back to waiting so its next model can take over. */
export function handedOn(
  unit: FanOutUnit,
  next: Pick<FanOutUnit, "selection" | "sameModel">,
  reason: FanOutHandoff["reason"],
): FanOutUnit {
  return {
    ...unit,
    status: "waiting",
    selection: next.selection,
    sameModel: next.sameModel,
    pinned: false,
    handoffs: [...unit.handoffs, { from: unit.selection, reason }],
    worked: unit.started ? [...unit.worked, { from: unit.selection, reason }] : unit.worked,
    started: false,
    rejections: 0,
    childStop: "none",
    checkPlanned: false,
    finalPlanned: false,
    taskId: null,
    childThreadId: null,
    link: null,
    executedModel: null,
    waitingOn: null,
    error: null,
    outcome: null,
    report: null,
    reported: false,
  };
}

export function newUnit(
  fields: Pick<FanOutUnit, "id" | "kind" | "title" | "selection"> & Partial<FanOutUnit>,
): FanOutUnit {
  return {
    status: "waiting",
    pinned: false,
    awaitsOk: false,
    handoffs: [],
    covers: [],
    sameModel: false,
    taskId: null,
    childThreadId: null,
    waitingOn: null,
    error: null,
    outcome: null,
    task: "",
    isolation: "shared",
    risky: false,
    attempt: 0,
    started: false,
    worked: [],
    rejections: 0,
    childStop: "none",
    checkPlanned: false,
    link: null,
    executedModel: null,
    worktreePath: null,
    report: null,
    reported: false,
    ...fields,
  };
}

const reviewUnitId = (units: ReadonlyArray<FanOutUnit>, base: string) => {
  let id = base;
  for (let count = 2; units.some((unit) => unit.id === id); count += 1) id = `${base}:${count}`;
  return id;
};

/** Ids the server gives its own units, so the lead's cannot collide with them. */
export const isReservedUnitId = (id: string) => /^(?:check|final|lane)(?::|$)/u.test(id);

/** Another model's own take on `target`. Its brief is built from that unit's when it starts. */
export const newLane = (
  units: ReadonlyArray<FanOutUnit>,
  target: FanOutUnit,
  fields: Pick<FanOutUnit, "selection"> & Partial<FanOutUnit>,
): FanOutUnit =>
  newUnit({
    id: reviewUnitId(units, `lane:${target.id}`),
    kind: "work",
    title: `Own take: ${target.title}`,
    laneOf: target.id,
    ...fields,
  });

/** Adds one review of the given work, first in its ranking for now; its launch picks for real. */
function withReview(
  run: FanOutRun,
  review: Pick<FanOutUnit, "kind" | "title"> & {
    readonly id: string;
    readonly covered: ReadonlyArray<FanOutUnit>;
    readonly task?: string;
    /** Work from the job's other runs, whose briefs and reports `task` already holds. */
    readonly otherWork?: ReadonlyArray<OtherWork>;
  },
): FanOutRun {
  const { otherWork = [] } = review;
  const otherWorkModels = [
    ...new Set(otherWork.flatMap(({ unit }) => modelsUsed(unit)).map(({ model }) => model)),
  ];
  const used = new Set([
    ...review.covered.flatMap(modelsUsed).map((worker) => worker.model),
    ...otherWorkModels,
  ]);
  const ranked = rankedModels(run.lineup, review.kind);
  const selection = ranked[0] ?? (review.covered[0] ?? otherWork[0]?.unit)?.selection;
  if (selection === undefined) return run;
  const covers = [...review.covered.map((unit) => unit.id), ...otherWork.map(({ id }) => id)];
  return {
    ...run,
    units: [
      ...run.units,
      newUnit({
        id: reviewUnitId(run.units, review.id),
        kind: review.kind,
        title: review.title,
        selection,
        sameModel: used.has(selection.model),
        covers,
        task: review.task ?? "",
        ...(otherWorkModels.length === 0 ? {} : { otherWorkModels }),
      }),
    ],
  };
}

interface OtherWork {
  /** Unique in the job: unit ids repeat across its runs. */
  readonly id: string;
  readonly unit: FanOutUnit;
}

const finishedWork = (run: FanOutRun) =>
  workUnits(run).filter((unit) => unit.status === "completed");

function otherWorkText(otherWork: ReadonlyArray<OtherWork>): string {
  const perText = Math.min(
    OTHER_WORK_TEXT_MAX,
    Math.floor(OTHER_WORK_MAX / Math.max(otherWork.length * 2, 1)),
  );
  return clip(
    otherWork
      .map(({ id, unit }) => {
        const place =
          unit.worktreePath === null ? "" : `\nIt worked in its own worktree: ${unit.worktreePath}`;
        return `## ${clip(unit.title, 120)} (${id})${place}\n\nBrief:\n${clip(unit.task, perText)}\n\nReport:\n${clip(unit.report ?? "(none)", perText)}`;
      })
      .join("\n\n"),
    OTHER_WORK_MAX + 10_000,
  );
}

/** Whether the job already got its one final review, on this run or another. */
export const hasFinalReview = (run: FanOutRun): boolean =>
  run.finalReviewed === true || run.units.some((unit) => unit.kind === "final");

/** Whether finished work is still owed the job's final review. Work added after it gets none. */
export const awaitsFinalReview = (run: FanOutRun): boolean =>
  !hasFinalReview(run) && finishedWork(run).length > 0;

/** Adds one final review of everything the job finished, on this run and its `others`. */
export function withFinalReview(
  run: FanOutRun,
  others: ReadonlyArray<FanOutRun>,
  brief: string,
): FanOutRun {
  const otherWork = others.flatMap((other) =>
    finishedWork(other).map((unit) => ({ id: `${other.requestId}/${unit.id}`, unit })),
  );
  return withReview(run, {
    kind: "final",
    id: "final",
    title: "Final review",
    covered: finishedWork(run),
    task:
      otherWork.length === 0
        ? brief
        : `${brief}\n\nOther fan-outs did parts of this same job. Review their work too, and how it all fits together:\n\n${otherWorkText(otherWork)}`,
    otherWork,
  });
}

/** Marks a run, and its finished work, as covered by the final review on another run of the job. */
export const withFinalPlanned = (run: FanOutRun): FanOutRun => {
  const finished = finishedWork(run);
  return {
    ...run,
    finalReviewed: true,
    units: run.units.map((unit) =>
      finished.includes(unit) ? { ...unit, finalPlanned: true } : unit,
    ),
  };
};

/**
 * The run with only its accepted units left to do. What still waited for the user's OK goes, and
 * a run that had nothing else ends, as it does when the user discards it.
 */
export function withFinish(run: FanOutRun): FanOutRun {
  if (run.units.length > 0 && run.units.every(isHeldBack)) {
    return {
      ...run,
      finishing: true,
      status: "settled",
      hold: null,
      pausedByPlan: false,
      units: run.units.map((unit) => ({
        ...unit,
        status: "cancelled",
        awaitsOk: false,
        childStop: "done",
        error: "Not started.",
      })),
    };
  }
  return withStatus({
    ...run,
    finishing: true,
    units: run.units
      .filter((unit) => !isHeldBack(unit))
      .map((unit) => ({ ...unit, awaitsOk: false })),
  });
}

const chunksOf = <A>(items: ReadonlyArray<A>, size: number): ReadonlyArray<ReadonlyArray<A>> =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

const modelKey = (unit: FanOutUnit) =>
  [...new Set(modelsUsed(unit).map(({ model }) => model))].sort().join("\n");

/** Adds the checks the lineup owes for work that finished since the last plan. */
export function withPlannedChecks(run: FanOutRun): FanOutRun {
  const checks = fanOutCrossCheck(run.lineup);
  if (checks === "off") return run;
  const work = workUnits(run);
  // Units still waiting for an OK may never run, so finished work does not wait for them.
  const allSettled = !work.some((unit) => isUnsettled(unit) && !isHeldBack(unit));
  const unplanned = work.filter((unit) => unit.status === "completed" && !unit.checkPlanned);
  const groups =
    checks === "batched"
      ? [...Map.groupBy(unplanned, modelKey).values()]
          .flatMap((units) => chunksOf(units, BATCHED_CHECK_UNITS))
          .filter((units) => allSettled || units.length === BATCHED_CHECK_UNITS)
      : unplanned.filter((unit) => checks !== "risky" || unit.risky).map((unit) => [unit]);
  const due = groups.flat();
  if (due.length === 0) return run;
  let next: FanOutRun = {
    ...run,
    units: run.units.map((unit) => (due.includes(unit) ? { ...unit, checkPlanned: true } : unit)),
  };
  for (const covered of groups) {
    const [first] = covered;
    if (first === undefined) continue;
    next = withReview(next, {
      kind: "check",
      id: checks === "batched" ? "check:batch" : `check:${first.id}`,
      title:
        covered.length === 1
          ? `Check: ${first.title}`
          : `Check: ${first.title} + ${covered.length - 1} more`,
      covered,
    });
  }
  return next;
}

const unitView = (run: FanOutRun, unit: FanOutUnit): FanOutUnitView => ({
  id: unit.id,
  kind: unit.kind,
  title: unit.title,
  // Until its child is really stopped it can still start, so a stopped run keeps its Stop.
  status: run.status === "stopped" && isUnstopped(unit) ? "running" : unit.status,
  selection:
    unit.executedModel === null
      ? unit.selection
      : { instanceId: unit.selection.instanceId, model: unit.executedModel },
  handoffs: unit.handoffs,
  covers: unit.covers,
  ...(unit.laneOf === undefined ? {} : { laneOf: unit.laneOf }),
  ...(unit.pinned ? { pinned: true } : {}),
  ...(isHeldBack(unit) ? { awaitsOk: true } : {}),
  sameModel: unit.sameModel,
  taskId: unit.taskId,
  childThreadId: unit.childThreadId,
  waitingOn: unit.waitingOn,
  error: unit.error,
  outcome: unit.outcome,
});

/** What clients see of a run: no briefs and no reports. */
export const runView = (run: FanOutRun): FanOutRunView => ({
  requestId: run.requestId,
  ...(run.jobId === undefined ? {} : { jobId: run.jobId }),
  ...(run.finishing === true ? { finishing: true } : {}),
  ...(run.depth === undefined ? {} : { depth: run.depth }),
  messageId: run.messageId,
  status: run.status,
  hold: run.hold,
  ...(run.research === true ? { research: true } : {}),
  ...(run.pausedByPlan === true ? { pausedByPlan: true } : {}),
  lineup: run.lineup,
  launchedUnits: run.launchedUnits,
  units: run.units.map((unit) => unitView(run, unit)),
  createdAt: run.createdAt,
  updatedAt: run.updatedAt,
});

/** `runs` is newest first. */
export const threadView = (runs: ReadonlyArray<FanOutRun>): FanOutThreadState => ({
  lastLineup: runs[0]?.lineup ?? null,
  runs: runs.map(runView),
});

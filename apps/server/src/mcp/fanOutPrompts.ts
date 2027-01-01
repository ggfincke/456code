// apps/server/src/mcp/fanOutPrompts.ts
// what a fan-out's units are told & what its lead should do next

import {
  DEFAULT_DEPTH_POLICY,
  type DepthPolicy,
  type FanOutHoldReason,
} from "@456code/contracts/fanOut";
import type {
  OrchestratorMcpFanOutResult,
  OrchestratorMcpFanOutResultUnit,
} from "@456code/contracts/orchestratorMcp";
import {
  describeFanOutLineup,
  FAN_OUT_LEVELS,
  fanOutCrossCheck,
  fanOutRules,
  investigationGuidance,
  unitDepthGuidance,
} from "@456code/shared/fanOut";

import type { FanOutRun, FanOutUnit } from "../persistence/FanOutRuns.ts";
import {
  awaitsFinalReview,
  hasFinalReview,
  clip,
  isHeldBack,
  isLane,
  isUnsettled,
  modelLeft,
  neverLaunched,
  unitModel,
  workUnits,
} from "./fanOutUnits.ts";

/** Reviews quote briefs and reports, and `delegate_task` takes 120k in all. */
const REVIEW_CONTEXT_MAX = 70_000;
const REVIEW_TEXT_MAX = 8_000;
/** Some providers cap inline tool results, so many reports at once each get a smaller share. */
const RESULT_TEXT_MAX = 6_000;
const RESULT_TOTAL_MAX = 30_000;

/** Runs from before the setting follow its default. */
const depthOf = (run: FanOutRun): DepthPolicy => run.depth ?? DEFAULT_DEPTH_POLICY;

const STOPPED_FOR = {
  out_of_usage: "ran out of usage partway",
  refused: "declined this work",
  failed: "failed partway",
} as const;

function handoffNote(unit: FanOutUnit): string {
  // A model that never got to start left nothing behind.
  const last = unit.worked.at(-1);
  if (last === undefined) return "";
  const where =
    unit.isolation === "worktree"
      ? unit.worktreePath === null
        ? " It worked in its own worktree, not this one."
        : ` It worked in its own worktree at ${unit.worktreePath}, not this one. Bring over what is worth keeping.`
      : "";
  return `Another agent started this task and ${STOPPED_FOR[last.reason]}. Its changes may be partial or wrong, and nothing it claimed is verified.${where} Inspect the files and the diff first, keep what is right, fix or finish the rest, and do the whole task below.${unit.isolation === "shared" ? " The diff also holds work by agents on other parts of the job: touch only the files this task owns." : ""}\n\n`;
}

const WORKER_RULES =
  "You are one of several agents working on parts of the same job. Do only this task, and only in the files it gives you: report related problems elsewhere instead of fixing them. Do not commit, push, open pull requests or start other agents, whatever the task above says about them; the agent that gave you this does that. If the task only asks for findings, change nothing.";
const RESEARCH_RULES =
  "Plan is on for the agent that gave you this, so this task is read-only: do not edit files, run tests or builds, or run anything else that changes state. Return what you found, with file, line and the evidence you saw, and say what you could not check. If the task asks for changes, say how you would make them instead.";
const SHARED_CHECKOUT =
  " Other agents are editing this same checkout right now: never run git stash, checkout, restore, reset or clean, and format only the files you own, never the whole repository.";

const REVIEW_RULES =
  "This is a read-only review. Do not edit files, run anything that changes state, commit, or start other agents. Read the actual files and diffs yourself: the briefs say what was asked, and the reports are claims to test, not evidence. Return each problem with its file and line, why it is wrong, and the evidence you saw. Do not run tests or builds: the agent that gave you this runs them later, so work that is only untested is not a problem. Later work may have changed these files since, so judge them as they are now. Leave out style preferences and anything you could not confirm, and say what you could not check. If you find nothing, say so and list what you checked.";

const LANE_RULES =
  "This is read-only. Do not edit files, run tests, builds or anything that changes state, commit, or start other agents, whatever the task says. Another agent has the same task, and its changes may already be in the files, finished or not: do not rely on them or review them, and reach your own answer from the task and the code. If the task asks for findings or ideas, return your own, with file, line and the evidence you saw. If it asks for changes, say how you would do it: the approach, the files and the code that matters, what could go wrong, and how you would check it. Name what you are unsure about. Your answer is read beside the other agent's result, so keep it specific enough to compare.";

function coveredWork(run: FanOutRun, unit: FanOutUnit): string {
  const covered = run.units.filter((other) => unit.covers.includes(other.id));
  const perText = Math.min(
    REVIEW_TEXT_MAX,
    Math.floor(REVIEW_CONTEXT_MAX / Math.max(covered.length * 2, 1)),
  );
  return covered
    .map((other) => {
      const place =
        other.worktreePath === null ? "" : `\nIt worked in its own worktree: ${other.worktreePath}`;
      return `## ${other.title} (${other.id})${place}\n\nBrief:\n${clip(other.task, perText)}\n\nReport:\n${clip(other.report ?? "(none)", perText)}`;
    })
    .join("\n\n");
}

export function unitPrompt(run: FanOutRun, unit: FanOutUnit): string {
  if (isLane(unit)) {
    const target = run.units.find((other) => other.id === unit.laneOf);
    return `Give your own take on the task below.\n\n${LANE_RULES} ${investigationGuidance(depthOf(run))}\n\nThe task:\n\n${target?.task ?? unit.title}`;
  }
  if (unit.kind === "work" && run.research === true)
    return `${unit.task}\n\n${RESEARCH_RULES} ${investigationGuidance(depthOf(run))}`;
  if (unit.kind === "work")
    return `${handoffNote(unit)}${unit.task}\n\n${WORKER_RULES}${unit.isolation === "shared" ? SHARED_CHECKOUT : ""}\n\n${unitDepthGuidance(depthOf(run))}`;
  const reviewRules = `${REVIEW_RULES} ${investigationGuidance(depthOf(run))} The lead owns testing (${depthOf(run).testing}, ${depthOf(run).timing}).`;
  if (unit.kind === "final") {
    return `Review the integrated result of a job that several agents worked on, before it is tested. This is its only final review.\n\n${reviewRules}\n\nWhat was asked, what changed and what to look at hardest:\n${unit.task}\n\nUnits that did the work (the job can hold more, as described above):\n\n${coveredWork(run, unit)}`;
  }
  return `Another agent did the work below. Check that it is correct and complete against its brief.\n\n${reviewRules} Other agents may still be editing files outside this work; ignore those.\n\n${coveredWork(run, unit)}`;
}

/** The chip's own ids are refused when made up, and a lead likes to copy their shape. */
export const NEW_REQUEST_ID = "a new requestId that does not begin with 'fanout_'";

const HOLDS: Record<FanOutHoldReason, string> = {
  review_requested: "their OK on the split",
  unclear_split: "their OK, because the split could go another way",
  unapproved_audit: "their OK, because this acts on an audit they have not approved",
  branch_per_unit: "their OK, because this opens a branch or PR per unit",
  growing: "their OK to go on, because it grew past double its first split",
};

const named = (units: ReadonlyArray<FanOutUnit>) =>
  units.map((unit) => `'${unit.id}' (${unitModel(unit)})`).join(", ");

function problems(run: FanOutRun): ReadonlyArray<string> {
  const withStatus = (status: FanOutUnit["status"]) =>
    run.units.filter((unit) => unit.status === status && !isLane(unit));
  const line = (units: ReadonlyArray<FanOutUnit>, text: string) =>
    units.length === 0 ? [] : [`${named(units)} ${text}`];
  const withLeft = (status: FanOutUnit["status"], left: ReturnType<typeof modelLeft>) =>
    withStatus(status).filter((unit) => modelLeft(run, unit) === left);
  return [
    ...line(
      withLeft("refused", "untried"),
      "declined the work and is paused. Tell the user, who can send it to the next model from the card. Do not retry it, reword it or do it yourself.",
    ),
    ...line(
      withLeft("refused", "out_of_usage"),
      "declined the work and is paused. Tell the user: the other models in the lineup are out of usage, and once one has usage again they can send it on from the card. Do not retry it, reword it or do it yourself.",
    ),
    ...line(
      withLeft("refused", null),
      "declined the work, and no model in the lineup is left to try. Report it as not done. Do not retry it, reword it or do it yourself; the user can ask for a new fan-out with other models.",
    ),
    ...line(
      withStatus("out_of_usage"),
      "ran out of usage with no model left in the lineup. Report it as not done. Once a model has usage again, the user can send it on from the card.",
    ),
    ...line(
      withLeft("failed", "untried"),
      "failed. Report it, or do that work yourself. The user can also send it to the next model from the card.",
    ),
    ...line(
      withLeft("failed", "out_of_usage"),
      "failed, and the other models in the lineup are out of usage. Report it, or do that work yourself. Once a model has usage again, the user can also send it on from the card.",
    ),
    ...line(
      withLeft("failed", null),
      "failed, and no model in the lineup is left to try. Report it, or do that work yourself.",
    ),
    ...line(
      withStatus("unchecked"),
      "went unchecked, because no review model in the lineup was usable. Check that work harder yourself and say so.",
    ),
    ...line(
      run.units.filter((unit) => unit.sameModel && unit.status === "completed"),
      "shared a model with the work it reviewed. A fresh agent did it, but it can miss the same things: check that work harder yourself and say so.",
    ),
    ...line(withStatus("cancelled"), "was stopped. Do not restart it unless the user asks."),
    ...line(
      run.units.filter((unit) => isLane(unit) && !isUnsettled(unit) && unit.status !== "completed"),
      "gave no take. Say so in your report, and do not write that take yourself.",
    ),
  ];
}

const call = (run: FanOutRun, mode: string) =>
  `fan_out with mode '${mode}' and requestId '${run.requestId}'`;

/** Only the lead can tell a refusal worded as a normal report from a report. */
const declinedHint = (run: FanOutRun): ReadonlyArray<string> =>
  run.units.some((unit) => unit.report !== null && !unit.reported)
    ? [
        `If a report declines the work instead of doing it, call ${call(run, "resume")} and name that unit in \`refused\`.`,
      ]
    : [];

/** Told to stop so its next model can take over, and not done stopping. */
const isStopping = (unit: FanOutUnit) => unit.status === "running" && unit.childStop === "done";

/** What unsettled units are owed that no completion announces. */
const openQuestions = (run: FanOutRun): ReadonlyArray<string> => {
  const stopping = run.units.filter(isStopping);
  const unsettled = run.units.filter((unit) => isUnsettled(unit) && !isStopping(unit));
  return [
    ...stopping.map(
      (unit) =>
        `The first agent on '${unit.id}' is still stopping; its next model starts once that has ended.`,
    ),
    ...unsettled.filter((unit) => unit.error !== null).map((unit) => `'${unit.id}': ${unit.error}`),
    ...unsettled
      .filter((unit) => unit.waitingOn !== null)
      .map(
        (unit) =>
          `'${unit.id}' waits on ${unit.waitingOn === "approval" ? "an approval" : "a question"}${unit.link === null ? "" : ` in ${unit.link}`}; the user answers it there.`,
      ),
  ];
};

/** Finished work the final review came too early to see. */
const afterFinalReview = (run: FanOutRun): ReadonlyArray<FanOutUnit> => {
  const covered = new Set(
    run.units.filter((unit) => unit.kind === "final").flatMap((unit) => unit.covers),
  );
  return hasFinalReview(run)
    ? workUnits(run).filter(
        (unit) =>
          unit.status === "completed" && unit.finalPlanned !== true && !covered.has(unit.id),
      )
    : [];
};

/** What the level lets the lead add while other units still work. */
function whileWorking(run: FanOutRun): ReadonlyArray<string> {
  const reviewing = run.units.some((unit) => unit.kind === "final" && isUnsettled(unit));
  return [
    reviewing || run.finishing === true
      ? "The job is being closed, so add no units."
      : FAN_OUT_LEVELS[run.lineup.aggression].addsUnasked
        ? `If what finished opens up the next independent piece of this job, add it now with ${call(run, "add")} instead of waiting for the rest.`
        : "Add units only for steps the job still has, or if the user asks.",
    ...(run.research === true
      ? []
      : [
          reviewing
            ? "Do not run the job's deferred tests until this final review is in and its fixes are done."
            : "Do not start the final review or the job's deferred tests while units work.",
        ]),
    ...(run.research !== true && fanOutCrossCheck(run.lineup) !== "off"
      ? [
          "Integrate ready work now. While a review is pending, leave only the files it covers alone until its report arrives.",
        ]
      : []),
  ];
}

/** Why a unit the user approved is not running, when Plan is the reason. */
const planPause = (run: FanOutRun): ReadonlyArray<string> =>
  run.pausedByPlan === true
    ? [
        `Plan is on, so the units that build are paused. Tell the user in one line that Start on the card turns Plan off and goes on. Do not start them another way, do that work yourself or call ${call(run, "resume")} for them. To research a plan meanwhile, start a new fan-out with ${NEW_REQUEST_ID}.`,
      ]
    : [];

/** Keeps a lead from building with agents that can only read. */
const researchOnly = (run: FanOutRun): ReadonlyArray<string> =>
  run.research === true
    ? [
        `This fan-out was started while Plan was on, so its agents only read. Use what they find in your plan. If the user asked for the build to be fanned out, end the plan with its build units and the files each owns. Never build with this fan-out: a fanned-out build is a new fan-out, once the user has approved the plan.`,
      ]
    : [];

const jobCall = (run: FanOutRun, action: string) =>
  `work_job with action '${action}'${run.jobId === undefined ? "" : ` and jobId '${run.jobId}'`}`;

/** The job's tests, once it is integrated and reviewed. */
function closingTests(run: FanOutRun, reviewOwed: boolean): string {
  const { testing, timing } = depthOf(run);
  const reviewed = reviewOwed ? " once that review is in and its fixes are done," : "";
  if (testing === "none") {
    return `The user turned testing off, so run no tests or builds. Then,${reviewed} say the work is untested and call ${jobCall(run, "finish")}.`;
  }
  const claim = `call ${jobCall(run, "begin")} and the deferred \`checks\`, run them once and only on a new claim, then report 'pass' or 'fail' with its \`attemptId\` and a \`summary\``;
  const unchanged = `If the job changed nothing, skip the tests and call ${jobCall(run, "finish")}. Otherwise,${reviewed}`;
  return timing === "before-push"
    ? `${unchanged} testing waits for permission to push or open a PR: call ${jobCall(run, "defer")} with every check still owed, tell the user what is untested, and end your turn. When they authorize either, surface conflicts with unfinished work. Once integrated, first ${claim} with pushAuthorized:true.`
    : `${unchanged} ${claim}.`;
}

/** What is left once a wave settles: the job's next steps, or its one final review and tests. */
function closingSteps(run: FanOutRun): ReadonlyArray<string> {
  const reviewed = hasFinalReview(run);
  const owed = run.lineup.finalReview.enabled && !reviewed && awaitsFinalReview(run);
  const late = afterFinalReview(run);
  const missed = run.units.some((unit) => unit.kind === "final" && unit.status !== "completed");
  const review = [
    ...(run.lineup.finalReview.enabled || reviewed ? [] : ["The final review is off."]),
    ...(late.length === 0
      ? []
      : [
          `${named(late)} finished after the job's one final review. Check that work yourself and say so.`,
        ]),
  ];
  if (run.research === true) {
    return [
      ...(owed
        ? [
            `If this research is the whole job and not groundwork for a plan, call ${call(run, "final")} and a \`brief\`, once.`,
          ]
        : []),
      ...review,
    ];
  }
  const { testing } = depthOf(run);
  return [
    run.finishing === true
      ? "The user asked to finish this job, so add no units and close it now:"
      : missed
        ? "The final review did not complete. Report it as unreviewed. Do not silently start another round. Address any outstanding failure before verification."
        : reviewed
          ? "The final review was scheduled. Confirm its result, fix real findings and report any work left unreviewed before closing:"
          : `This wave is done, which does not mean the job is. If an approved plan has steps left, add them with ${call(run, "add")}. If the work is open-ended and the user has not said it is done, report and end your turn. Either way hold the final review and the tests${testing === "none" ? "" : `, and call ${jobCall(run, "defer")} with every check still owed`}. Only once the whole job is integrated, close it:`,
    ...(owed
      ? [
          `Call ${call(run, "final")} and a \`brief\` that covers the whole job, earlier fan-outs included, and fix what is real in what it finds. It runs once, before the deferred tests.`,
        ]
      : []),
    ...review,
    closingTests(run, owed),
  ];
}

function nextInstruction(run: FanOutRun, paused: boolean): string {
  if (run.status === "stopped") {
    return !run.units.every(neverLaunched)
      ? "The user stopped this fan-out. Launch nothing more for it, here or another way. Report what finished, what did not and which checks remain unverified. Do not start verification."
      : `The user discarded this split before anything ran. Launch nothing for it. If they ask for another split in a later turn, start it with ${NEW_REQUEST_ID}.`;
  }
  const running = run.units.filter((unit) => unit.status === "running");
  const heldBack = run.units.filter(isHeldBack);
  const goesOn = run.units.some((unit) => isUnsettled(unit) && !isHeldBack(unit));
  if (heldBack.length > 0) {
    const all = heldBack.length === run.units.length;
    const held = `${all ? "This fan-out waits" : `${named(heldBack)} ${heldBack.length === 1 ? "waits" : "wait"}`} for ${HOLDS[run.hold ?? "review_requested"]}. Tell the user that in one line${goesOn ? "" : " and end your turn"}. They start it from the card, which wakes this thread. Do not start it another way. If they ask for a different split, call ${call(run, "start")} again with the full new list of units; never open a second fan-out for it.`;
    return [
      held,
      ...(goesOn
        ? [
            `The other units were approved and go on. Completion wakes this thread; then call ${call(run, "resume")}. Do not poll. End your turn when no other work is left.`,
          ]
        : []),
      ...planPause(run),
      ...researchOnly(run),
      ...openQuestions(run),
      ...declinedHint(run),
      ...problems(run),
    ].join(" ");
  }
  if (run.pausedByPlan === true && running.length === 0) {
    return [
      ...planPause(run),
      "End your turn.",
      ...openQuestions(run),
      ...declinedHint(run),
      ...problems(run),
    ].join(" ");
  }
  if (goesOn) {
    const live = running.some((unit) => unit.error === null && !isStopping(unit));
    const waking = live
      ? "Units are still working. Completion wakes this thread"
      : running.some(isStopping)
        ? "This thread is woken once the agents named below have stopped"
        : null;
    return [
      paused && running.length === 0
        ? "Do not poll. Follow the pause instructions above."
        : waking !== null
          ? `${waking}; then call ${call(run, "resume")}. Do not poll, wait, or call task_status. End your turn when no other work is left.`
          : `${
              running.some((unit) => unit.childStop === "failed")
                ? "An agent out of usage could not be stopped, so its next model cannot start. It may go on once its usage is back, and finishing would wake this thread."
                : "No unit is running, so nothing wakes this thread."
            } Call ${call(run, "resume")} once more. If that changes nothing, tell the user and end your turn.`,
      ...planPause(run),
      ...whileWorking(run),
      ...researchOnly(run),
      ...openQuestions(run),
      ...declinedHint(run),
      ...problems(run),
    ].join(" ");
  }
  const unscored = run.units.filter(
    (unit) => unit.kind !== "work" && unit.status === "completed" && unit.outcome === null,
  );
  const passedOver =
    fanOutCrossCheck(run.lineup) === "risky"
      ? workUnits(run).filter((unit) => unit.status === "completed" && !unit.checkPlanned)
      : [];
  const takes = run.units.filter((unit) => isLane(unit) && unit.status === "completed");
  return [
    run.research === true
      ? "Every unit has settled. Verify before you trust: confirm each finding in the code yourself."
      : "Every unit has settled. Verify before you trust: read the diffs and confirm each finding yourself. Fix what is real if the job asked for changes; if it asked only for a review or an audit, report it instead.",
    ...researchOnly(run),
    ...declinedHint(run),
    ...(unscored.length === 0
      ? []
      : [
          `Then call ${call(run, "resume")} and \`reviews\`, with how many findings were real and how many you fixed (0 if you only report), for ${named(unscored)}.`,
        ]),
    ...(takes.length === 0
      ? []
      : [
          `${named(takes)}: another model's own take on the unit in \`laneOf\`. Report each beside that unit's result, by model, with where they agree and differ. Do not merge them or pick a winner. A mistake one shows in the finished work is a finding: verify it like any other.`,
        ]),
    ...problems(run),
    ...(passedOver.length === 0
      ? []
      : [
          `No cross-check ran on ${named(passedOver)}, since only units marked risky get one. Look at that work yourself and say so.`,
        ]),
    ...(run.units.some((unit) => unit.kind === "work" && unit.worktreePath !== null)
      ? [
          run.branchesApproved
            ? "Units with a `worktreePath` left their changes there uncommitted. The user already approved a branch per unit by starting this split, so commit each on its own branch without asking again. Before any authorized push or PR, resolve pending verification and surface any conflict with unfinished work."
            : "Units with a `worktreePath` left their changes there uncommitted. Only commit, push or open pull requests when authorized. Resolve pending verification before any push or PR.",
        ]
      : []),
    ...closingSteps(run),
    "Report results per unit.",
  ].join(" ");
}

/** The run as the lead sees it. A settled unit's report is in it once; the thread keeps the rest. */
export function runResult(
  run: FanOutRun,
  preface = "",
  paused = false,
): OrchestratorMcpFanOutResult {
  const fresh = run.units.filter((unit) => unit.report !== null && !unit.reported).length;
  const perReport = Math.min(RESULT_TEXT_MAX, Math.floor(RESULT_TOTAL_MAX / Math.max(fresh, 1)));
  return {
    requestId: run.requestId,
    status: run.status,
    next: `${preface}${run.decisions.map((decision) => `${decision} `).join("")}${nextInstruction(run, paused)}`,
    units: run.units.map((unit): OrchestratorMcpFanOutResultUnit => ({
      id: unit.id,
      kind: unit.kind,
      title: unit.title,
      status: unit.status,
      model: unitModel(unit),
      covers: unit.covers,
      ...(unit.laneOf === undefined ? {} : { laneOf: unit.laneOf }),
      ...(unit.link === null ? {} : { link: unit.link }),
      ...(unit.worktreePath === null ? {} : { worktreePath: unit.worktreePath }),
      text:
        unit.report === null || unit.reported
          ? null
          : clip(unit.report, perReport, "; read the rest with t3_thread_read on its link"),
      error: unit.error,
    })),
  };
}

/** A fan-out asked for in plain words never had the chip's message, so the start says it. */
export const levelPreface = (run: FanOutRun): string =>
  `This fan-out runs on the user's lineup: ${describeFanOutLineup(run.lineup)} It follows their level and these rules. ${fanOutRules(run.lineup)} If your split is coarser than the level asks, add the missing units now, before any finishes. `;

export function wakeText(run: FanOutRun, decision: string): string {
  return `${decision} Call ${call(run, "resume")} to carry it out, then follow its next instruction.`;
}

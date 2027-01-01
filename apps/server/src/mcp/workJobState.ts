// apps/server/src/mcp/workJobState.ts
// what one implementation job knows about its testing, and when a test run may start or count

import { ThreadId } from "@456code/contracts/baseSchemas";
import { DepthPolicy, type WorkJobView } from "@456code/contracts/fanOut";
import * as Schema from "effect/Schema";

import type { FanOutRun } from "../persistence/FanOutRuns.ts";
import { isBuildUnit, neverLaunched, workUnits } from "./fanOutUnits.ts";

/** One claim to run checks, kept after it ends so a result can be traced to what it ran on. */
const WorkJobAttempt = Schema.Struct({
  id: Schema.String,
  /** Taken in the middle of the job, so passing does not complete it. */
  checkpoint: Schema.Boolean,
  checks: Schema.Array(Schema.String),
  cwd: Schema.String,
  /** The files it started on. Null where no repository can show a change. */
  fingerprint: Schema.NullOr(Schema.String),
  startedAt: Schema.String,
  endedAt: Schema.NullOr(Schema.String),
  /** Null while it runs. `stale` passed, but on files that changed meanwhile. */
  outcome: Schema.NullOr(Schema.Literals(["passed", "failed", "stale", "abandoned"])),
  /** Why the lead went ahead past a failed unit or an unchanged failure. */
  note: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
});
export type WorkJobAttempt = typeof WorkJobAttempt.Type;

export const WorkJob = Schema.Struct({
  id: Schema.String,
  threadId: ThreadId,
  /** Asked for outside the thread's job, so it is never the one a later message continues. */
  detached: Schema.Boolean,
  policy: DepthPolicy,
  ended: Schema.NullOr(Schema.Literals(["complete", "stopped"])),
  /** What was already counted into this job, so a repeated call finds it again. */
  origins: Schema.Array(Schema.String),
  /** Every check the job owes. It only grows: the last test run covers all of it. */
  checks: Schema.Array(Schema.String),
  /** The user's Test now, until a test run answers it. */
  requestedAt: Schema.NullOr(Schema.String),
  /** When the user last sent work to it, which lifts an earlier Stop on one of its fan-outs. */
  continuedAt: Schema.String,
  attempts: Schema.Array(WorkJobAttempt),
  summary: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type WorkJob = typeof WorkJob.Type;

export const MAX_CHECKS = 100;

/** Both lists without repeats, in the order first named. */
export const mergeChecks = (
  known: ReadonlyArray<string>,
  added: ReadonlyArray<string> = [],
): ReadonlyArray<string> => [
  ...new Set([...known, ...added.map((check) => check.trim().replace(/\s+/gu, " "))]),
];

export const openAttempt = (job: WorkJob): WorkJobAttempt | undefined =>
  job.attempts.findLast((attempt) => attempt.outcome === null);

/** The newest failure with a check that has not passed since. */
export const unresolvedFailure = (job: WorkJob): WorkJobAttempt | undefined =>
  job.attempts.findLast(
    (failed, index) =>
      failed.outcome === "failed" &&
      !failed.checks.every((check) =>
        job.attempts
          .slice(index + 1)
          .some((later) => later.outcome === "passed" && later.checks.includes(check)),
      ),
  );

/** Whether each check's newest result on exactly these files is a pass. */
export const alreadyPassed = (
  job: WorkJob,
  checks: ReadonlyArray<string>,
  fingerprint: string | null,
): boolean => {
  if (fingerprint === null) return false;
  const onTheseFiles = job.attempts.filter(
    (attempt) =>
      attempt.fingerprint === fingerprint &&
      (attempt.outcome === "passed" || attempt.outcome === "failed"),
  );
  return checks.every(
    (check) =>
      onTheseFiles.findLast((attempt) => attempt.checks.includes(check))?.outcome === "passed",
  );
};

const named = (titles: ReadonlyArray<string>) => titles.map((title) => `"${title}"`).join(", ");

/** Why the job's fan-outs are not finished. A hold or a live unit can still change the files. */
export const workGoingOn = (runs: ReadonlyArray<FanOutRun>): string | undefined => {
  const held = runs.filter((run) => run.status === "held");
  if (held.length > 0) {
    return "A fan-out of this job waits for the user's Start. Tell them to start or discard it on its card.";
  }
  const running = runs.flatMap((run) => run.units.filter((unit) => unit.status === "running"));
  if (running.length > 0) return `${named(running.map((unit) => unit.title))} still works.`;
  return runs.some((run) => run.status === "running")
    ? "A fan-out of this job has units left to run."
    : undefined;
};

/** What no explanation gets past: the lead has to wait, or the user has to decide. */
export const refusedClaim = (
  job: WorkJob,
  runs: ReadonlyArray<FanOutRun>,
  checkpoint: boolean,
  pushAuthorized = false,
): string | undefined => {
  const { testing, timing } = job.policy;
  if (job.requestedAt === null && testing === "none") {
    return "The user turned testing off for this job. Call 'finish' and say the work is untested.";
  }
  const stopped = runs.some(
    (run) => run.stoppedAt !== undefined && run.stoppedAt >= job.continuedAt,
  );
  if (stopped) {
    return "The user stopped this job's fan-out. Do not test until they ask you to go on or press Test now.";
  }
  if (checkpoint) {
    const editing = runs.flatMap((run) =>
      run.units.filter(
        (unit) =>
          unit.status === "running" && unit.isolation === "shared" && isBuildUnit(run, unit),
      ),
    );
    return editing.length === 0
      ? undefined
      : `${named(editing.map((unit) => unit.title))} still edits these files. The request is kept: begin once that work ends.`;
  }
  if (job.requestedAt !== null)
    return "Test now is pending. Begin with checkpoint: true at a safe pause.";
  if (timing === "before-push" && !pushAuthorized) {
    return "Leave the checks pending until the user authorizes a push or PR. Then begin with pushAuthorized: true.";
  }
  const goingOn = workGoingOn(runs);
  if (goingOn !== undefined) {
    return `${goingOn} The job's tests run once all of its work is in. Surface any conflict before pushing or opening a PR.`;
  }
  return undefined;
};

/** What the lead may go past once it says in `summary` how it was dealt with. */
export const unexplainedClaim = (
  job: WorkJob,
  runs: ReadonlyArray<FanOutRun>,
  claim: Pick<WorkJobAttempt, "checkpoint" | "checks" | "fingerprint">,
): string | undefined => {
  const unfinished = claim.checkpoint
    ? []
    : runs.flatMap((run) =>
        workUnits(run).filter(
          (unit) =>
            unit.status === "failed" ||
            unit.status === "refused" ||
            unit.status === "out_of_usage" ||
            (unit.status === "cancelled" && !neverLaunched(unit)),
        ),
      );
  if (unfinished.length > 0) {
    return `${named(unfinished.map((unit) => unit.title))} did not finish. Begin again with a \`summary\` that says who did that work since, or that you report it as not done.`;
  }
  const failed = unresolvedFailure(job);
  if (
    failed === undefined ||
    job.requestedAt !== null ||
    !failed.checks.some((check) => claim.checks.includes(check))
  ) {
    return undefined;
  }
  if (claim.fingerprint === null) {
    return "These checks failed last time. Begin again with a `summary` that says what you fixed.";
  }
  return claim.fingerprint === failed.fingerprint
    ? "These checks failed on exactly these files. Fix the cause first, or begin again with a `summary` that says what changed outside them, such as an interrupted run."
    : undefined;
};

const jobStatus = (job: WorkJob): WorkJobView["status"] => {
  if (job.ended !== null) return job.ended;
  if (openAttempt(job) !== undefined) return "checking";
  if (job.requestedAt !== null) return "requested";
  return unresolvedFailure(job) === undefined ? "pending" : "failed";
};

/** Only `runs` tell which fan-outs belong to the job, so without them it shows none. */
export const jobView = (job: WorkJob, runs: ReadonlyArray<FanOutRun> = []): WorkJobView => {
  const attempt = openAttempt(job);
  const checks = attempt?.checks ?? job.checks;
  return {
    id: job.id,
    policy: job.policy,
    status: jobStatus(job),
    finishing: runs.some((run) => run.finishing === true),
    requestIds: runs.map((run) => run.requestId),
    ...(checks.length === 0 ? {} : { checks }),
    ...(attempt === undefined ? {} : { attemptId: attempt.id }),
    ...(job.summary === null ? {} : { summary: job.summary }),
  };
};

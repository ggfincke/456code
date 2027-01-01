// apps/server/src/mcp/WorkJobs.ts
// keeps each implementation job & the lead's reports on its tests; it runs no checks itself

import type { ThreadId } from "@456code/contracts/baseSchemas";
import { type DepthSelection, FanOutError } from "@456code/contracts/fanOut";
import type { WorkJobInput } from "@456code/contracts/orchestratorMcp";
import * as NodeSqliteClient from "@456code/shared/nodeSqliteClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { FanOutRun } from "../persistence/FanOutRuns.ts";
import {
  alreadyPassed,
  jobView,
  MAX_CHECKS,
  mergeChecks,
  openAttempt,
  refusedClaim,
  unexplainedClaim,
  unresolvedFailure,
  WorkJob,
  type WorkJobAttempt,
  workGoingOn,
} from "./workJobState.ts";
import { makeWorkspaceFingerprint } from "./workspaceFingerprint.ts";

const refuse = (message: string) => new FanOutError({ reason: "not_allowed", message });
const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

const JobRow = Schema.Struct({ state: Schema.fromJsonString(WorkJob) });
const JobKey = Schema.Struct({ threadId: Schema.String, key: Schema.String });

const withOutcome = (
  job: WorkJob,
  attempt: WorkJobAttempt,
  end: Pick<WorkJobAttempt, "outcome" | "summary" | "endedAt">,
): WorkJob => ({
  ...job,
  attempts: job.attempts.map((other) => (other.id === attempt.id ? { ...other, ...end } : other)),
  summary: end.summary,
});

/**
 * Each call reads a job, decides and saves it, so the caller holds the thread's lock around every
 * one but `current`. A claimed test run survives a restart as `checking`; only the lead's report
 * or a stop ends it.
 */
export const makeWorkJobs = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const readFingerprint = yield* makeWorkspaceFingerprint;

  const findById = SqlSchema.findOneOption({
    Request: JobKey,
    Result: JobRow,
    execute: ({ threadId, key }) =>
      sql`
        SELECT state_json AS "state" FROM work_jobs
        WHERE thread_id = ${threadId} AND job_id = ${key}
      `,
  });
  const findByOrigin = SqlSchema.findOneOption({
    Request: JobKey,
    Result: JobRow,
    execute: ({ threadId, key }) =>
      sql`
        SELECT state_json AS "state" FROM work_jobs
        WHERE thread_id = ${threadId}
          AND EXISTS (SELECT 1 FROM json_each(state_json, '$.origins') WHERE value = ${key})
        LIMIT 1
      `,
  });
  const findActive = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: JobRow,
    execute: (threadId) =>
      sql`
        SELECT state_json AS "state" FROM work_jobs
        WHERE thread_id = ${threadId}
          AND json_extract(state_json, '$.ended') IS NULL
          AND json_extract(state_json, '$.detached') = 0
        ORDER BY rowid DESC
        LIMIT 1
      `,
  });
  const encodeState = Schema.encodeEffect(Schema.fromJsonString(WorkJob));

  const stored = <E, R>(rows: Effect.Effect<Option.Option<typeof JobRow.Type>, E, R>) =>
    rows.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((row) => Option.getOrUndefined(row)?.state),
      Effect.tapError((error) => Effect.logWarning("reading a job failed", { error })),
      Effect.mapError(
        () => new FanOutError({ reason: "failed", message: "Could not read this thread's job." }),
      ),
    );

  const save = Effect.fn("WorkJobs.save")(function* (job: WorkJob) {
    const saved: WorkJob = { ...job, updatedAt: yield* nowIso };
    yield* encodeState(saved).pipe(
      Effect.flatMap(
        (stateJson) => sql`
          INSERT INTO work_jobs (thread_id, job_id, created_at, updated_at, state_json)
          VALUES (${saved.threadId}, ${saved.id}, ${saved.createdAt}, ${saved.updatedAt},
            ${stateJson})
          ON CONFLICT (thread_id, job_id) DO UPDATE SET
            updated_at = excluded.updated_at, state_json = excluded.state_json
        `,
      ),
      Effect.tapError((error) => Effect.logWarning("saving a job failed", { error })),
      Effect.mapError(
        () => new FanOutError({ reason: "failed", message: "Could not save this thread's job." }),
      ),
    );
    return saved;
  });

  const find = Effect.fn("WorkJobs.find")(function* (threadId: ThreadId, jobId: string) {
    const job = yield* stored(findById({ threadId, key: jobId }));
    return (
      job ??
      (yield* new FanOutError({
        reason: "not_found",
        message: `No job '${jobId}' exists on this thread.`,
      }))
    );
  });

  const fingerprintOf = (cwd: string) =>
    readFingerprint(cwd).pipe(
      Effect.tapError((error) => Effect.logWarning("reading a job's files failed", { error })),
      Effect.mapError(
        () =>
          new FanOutError({
            reason: "failed",
            message:
              "Could not read the working files, so nothing was recorded. Make the same call again once Git is free. If it keeps failing, tell the user.",
          }),
      ),
    );

  /** The job later messages continue. None once it is complete or stopped. */
  const current = Effect.fn("WorkJobs.current")(function* (threadId: ThreadId) {
    const job = yield* stored(findActive(threadId));
    return job === undefined ? undefined : jobView(job);
  });

  /** The job an origin works on, made when there is none. The same origin always gets the same one. */
  const ensure = Effect.fn("WorkJobs.ensure")(function* (
    threadId: ThreadId,
    selection: DepthSelection,
    origin: string,
  ) {
    const known = yield* stored(findByOrigin({ threadId, key: origin }));
    if (known !== undefined) return jobView(known);
    const detached = selection.outsideJob === true;
    const named =
      detached || selection.jobId === undefined
        ? undefined
        : yield* stored(findById({ threadId, key: selection.jobId }));
    // A composer can still name a job that ended meanwhile. That one stays ended.
    const continued = detached
      ? undefined
      : named?.ended === null
        ? named
        : yield* stored(findActive(threadId));
    const now = yield* nowIso;
    return jobView(
      yield* save(
        continued === undefined
          ? {
              id: `job-${SecureRandom.uuidV4Unsafe()}`,
              threadId,
              detached,
              policy: selection.policy,
              ended: null,
              origins: [origin],
              checks: [],
              requestedAt: null,
              continuedAt: now,
              attempts: [],
              summary: null,
              createdAt: now,
              updatedAt: now,
            }
          : {
              ...continued,
              policy: selection.policy,
              origins: [...continued.origins, origin],
              continuedAt: now,
            },
      ),
    );
  });

  /** The user's Test now. It waits for the lead, and a test run already going answers it. */
  const request = Effect.fn("WorkJobs.request")(function* (threadId: ThreadId, jobId: string) {
    const job = yield* find(threadId, jobId);
    if (job.ended !== null)
      return yield* refuse("This job has ended, so there is nothing to test.");
    if (job.requestedAt !== null || openAttempt(job) !== undefined) return jobView(job);
    const now = yield* nowIso;
    return jobView(yield* save({ ...job, requestedAt: now, continuedAt: now }));
  });

  const begin = Effect.fn("WorkJobs.begin")(function* (
    job: WorkJob,
    cwd: string,
    input: WorkJobInput,
    runs: ReadonlyArray<FanOutRun>,
  ) {
    const open = openAttempt(job);
    if (open !== undefined) {
      return yield* refuse(
        `Test run '${open.id}' is already claimed. If it still runs, wait for it. If it was cut off, report 'fail' with that \`attemptId\` and say so, then begin again.`,
      );
    }
    const checkpoint = input.checkpoint === true;
    const refused = refusedClaim(job, runs, checkpoint, input.pushAuthorized);
    if (refused !== undefined) {
      if (
        checkpoint &&
        job.requestedAt === null &&
        job.policy.testing !== "none" &&
        runs.some((run) =>
          run.units.some(
            (unit) =>
              unit.status === "running" &&
              unit.isolation === "shared" &&
              unit.kind === "work" &&
              !unit.laneOf,
          ),
        )
      ) {
        yield* request(job.threadId, job.id);
      }
      return yield* refuse(refused);
    }
    const asked = mergeChecks([], input.checks);
    const checks = checkpoint && asked.length > 0 ? asked : mergeChecks(job.checks, asked);
    if (checks.length === 0) return yield* refuse("Name what you will run in `checks`.");
    if (checks.length > MAX_CHECKS) return yield* refuse("Group these checks into fewer commands.");

    const fingerprint = yield* fingerprintOf(cwd);
    const now = yield* nowIso;
    const unexplained = unexplainedClaim(job, runs, { checkpoint, checks, fingerprint });
    if (unexplained !== undefined && input.summary === undefined) {
      return yield* refuse(unexplained);
    }
    // Someone who pressed Test now wants a run, even on files that passed before.
    if (job.requestedAt === null && alreadyPassed(job, checks, fingerprint)) {
      if (checkpoint) {
        return yield* refuse(
          "These checks already passed on exactly these files. Do not rerun them.",
        );
      }
      return yield* save({
        ...job,
        checks,
        ended: "complete",
        summary: `Nothing to run: every check already passed on exactly these files.${input.summary === undefined ? "" : ` ${input.summary}`}`,
      });
    }
    return yield* save({
      ...job,
      checks: checkpoint ? mergeChecks(job.checks, asked) : checks,
      summary: null,
      attempts: [
        ...job.attempts,
        {
          id: `test-${SecureRandom.uuidV4Unsafe()}`,
          checkpoint,
          checks,
          cwd,
          fingerprint,
          startedAt: now,
          endedAt: null,
          outcome: null,
          note: input.summary ?? null,
          summary: null,
        },
      ],
    });
  });

  const pass = Effect.fn("WorkJobs.pass")(function* (
    job: WorkJob,
    attempt: WorkJobAttempt,
    told: { readonly cwd: string; readonly summary: string },
    runs: ReadonlyArray<FanOutRun>,
  ) {
    const fingerprint = yield* fingerprintOf(told.cwd);
    const endedAt = yield* nowIso;
    if (
      fingerprint !== attempt.fingerprint ||
      told.cwd !== attempt.cwd ||
      runs.some((run) => run.stoppedAt !== undefined && run.stoppedAt >= attempt.startedAt)
    ) {
      return yield* save(
        withOutcome(job, attempt, {
          outcome: "stale",
          endedAt,
          summary: `The files changed or work stopped during verification. This pass does not count: ${told.summary} Report the outstanding checks.`,
        }),
      );
    }
    const summary =
      fingerprint === null
        ? `${told.summary} (456code could not confirm the files stayed the same: no Git repository tracks this folder.)`
        : told.summary;
    const passed = withOutcome(job, attempt, { outcome: "passed", endedAt, summary });
    // Checks or work that came in during the run were not part of it.
    const covered =
      !attempt.checkpoint &&
      job.checks.every((check) => attempt.checks.includes(check)) &&
      workGoingOn(runs) === undefined;
    return yield* save({ ...passed, requestedAt: null, ended: covered ? "complete" : null });
  });

  const report = Effect.fn("WorkJobs.report")(function* (
    job: WorkJob,
    cwd: string,
    input: WorkJobInput & { readonly action: "pass" | "fail" },
    runs: ReadonlyArray<FanOutRun>,
  ) {
    const { action, attemptId, summary } = input;
    const attempt = job.attempts.find(({ id }) => id === attemptId);
    if (attempt === undefined) {
      return yield* refuse(`'${action}' needs the \`attemptId\` that 'begin' returned.`);
    }
    if (attempt.outcome !== null) {
      const repeated =
        action === "fail"
          ? attempt.outcome === "failed"
          : attempt.outcome === "passed" || attempt.outcome === "stale";
      if (repeated) return job;
      return yield* refuse(
        `Test run '${attempt.id}' already ended as ${attempt.outcome}. A new result needs a new 'begin'.`,
      );
    }
    if (summary === undefined) {
      return yield* refuse(`'${action}' needs a \`summary\` of what ran and what it showed.`);
    }
    if (action === "pass") return yield* pass(job, attempt, { cwd, summary }, runs);
    return yield* save({
      ...withOutcome(job, attempt, { outcome: "failed", endedAt: yield* nowIso, summary }),
      checks: mergeChecks(job.checks, attempt.checks),
      requestedAt: null,
    });
  });

  const finish = Effect.fn("WorkJobs.finish")(function* (
    job: WorkJob,
    input: WorkJobInput,
    runs: ReadonlyArray<FanOutRun>,
  ) {
    if (openAttempt(job) !== undefined) {
      return yield* refuse("A test run is claimed. Report 'pass' or 'fail' for it first.");
    }
    if (job.requestedAt !== null) {
      return yield* refuse("The user pressed Test now. Begin that with `checkpoint: true` first.");
    }
    const goingOn = workGoingOn(runs);
    if (goingOn !== undefined) return yield* refuse(goingOn);
    const tests = job.policy.testing !== "none";
    const failed = unresolvedFailure(job) !== undefined;
    if (tests && failed) {
      return yield* refuse(
        "The last checks failed. Fix them and begin again, or call 'stop' if the user gives the tests up.",
      );
    }
    if (input.summary === undefined && (failed || (tests && job.checks.length > 0))) {
      return yield* refuse(
        "This job still owes checks. Begin them, or finish with a `summary` that says why they do not need to run.",
      );
    }
    return yield* save({
      ...job,
      ended: "complete",
      summary: `Closed without a final test run.${input.summary === undefined ? "" : ` ${input.summary}`}`,
    });
  });

  const stop = Effect.fn("WorkJobs.stop")(function* (job: WorkJob, input: WorkJobInput) {
    const summary = input.summary ?? "Stopped.";
    const open = openAttempt(job);
    const closed =
      open === undefined
        ? { ...job, summary }
        : withOutcome(job, open, { outcome: "abandoned", endedAt: yield* nowIso, summary });
    return yield* save({ ...closed, ended: "stopped", requestedAt: null });
  });

  const act = (
    job: WorkJob,
    cwd: string,
    input: WorkJobInput,
    runs: ReadonlyArray<FanOutRun>,
  ): Effect.Effect<WorkJob, FanOutError> => {
    const { action } = input;
    if (action === "status") return Effect.succeed(job);
    // Before the check below: repeating the pass that completed the job is no error.
    if (action === "pass" || action === "fail") return report(job, cwd, { ...input, action }, runs);
    if (job.ended !== null) {
      return job.ended === (action === "stop" ? "stopped" : action === "finish" ? "complete" : null)
        ? Effect.succeed(job)
        : Effect.fail(
            refuse(
              `This job is ${job.ended} and stays that way. The user's next message starts a new one.`,
            ),
          );
    }
    switch (action) {
      case "defer": {
        const checks = mergeChecks(job.checks, input.checks);
        if (input.checks === undefined || input.checks.length === 0) {
          return Effect.fail(refuse("Name what is still owed in `checks`."));
        }
        if (checks.length > MAX_CHECKS) {
          return Effect.fail(refuse("Group these checks into fewer commands."));
        }
        return checks.length === job.checks.length ? Effect.succeed(job) : save({ ...job, checks });
      }
      case "begin":
        return begin(job, cwd, input, runs);
      case "finish":
        return finish(job, input, runs);
      case "stop":
        return stop(job, input);
    }
  };

  /** The lead's `work_job` call, with every fan-out of that job. */
  const manage = Effect.fn("WorkJobs.manage")(function* (
    threadId: ThreadId,
    jobId: string,
    cwd: string,
    input: WorkJobInput,
    runs: ReadonlyArray<FanOutRun>,
  ) {
    return jobView(yield* act(yield* find(threadId, jobId), cwd, input, runs), runs);
  });

  const lookup = Effect.fn("WorkJobs.lookup")(function* (threadId: ThreadId, jobId: string) {
    return jobView(yield* find(threadId, jobId));
  });
  return { current, ensure, request, manage, lookup };
});

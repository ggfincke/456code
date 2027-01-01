// apps/server/src/persistence/FanOutRuns.ts
// stores each fan-out's lineup, units & progress per parent thread

import { MessageId, ThreadId } from "@456code/contracts/baseSchemas";
import { FanOutHandoff, FanOutRunView, FanOutUnitView } from "@456code/contracts/fanOut";
import { ProviderInstanceId } from "@456code/contracts/providerInstance";
import * as NodeSqliteClient from "@456code/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { PersistenceDecodeError, PersistenceSqlError } from "./Errors.ts";

/** One unit as launched and as last read. A running one without a `taskId` is unconfirmed. */
export const FanOutUnit = Schema.Struct({
  ...FanOutUnitView.fields,
  /** The user picked this unit's model, on the card or in their message, so its ranking does not. */
  pinned: Schema.Boolean,
  /** How the lead named that model, when the message tied this work to one. */
  askedModel: Schema.optionalKey(Schema.String),
  /** Added under a hold the user has not lifted yet. */
  awaitsOk: Schema.Boolean,
  /** The lead's brief. Empty for a check, whose brief is built when it starts. */
  task: Schema.String,
  isolation: Schema.Literals(["shared", "worktree"]),
  risky: Schema.Boolean,
  /** Counts launches. Each one has its own delegate receipt, so a retry finds the same child. */
  attempt: Schema.Int,
  /** False until the child's provider began its turn. A launch can wait on a full account. */
  started: Schema.Boolean,
  /** The handoffs whose agent began, so whose changes or reading can be there. */
  worked: Schema.Array(FanOutHandoff),
  /** Launches in a row the server turned down. */
  rejections: Schema.Int,
  /** Whether an ended or unwanted child was stopped for good, so it cannot resume by itself. */
  childStop: Schema.Literals(["none", "done", "failed"]),
  /** A check for this unit exists, so it is not planned twice. */
  checkPlanned: Schema.Boolean,
  /** The job's final review on a later run covers this unit. */
  finalPlanned: Schema.optionalKey(Schema.Boolean),
  /** On a final review: the models behind the work it covers from the job's other runs. */
  otherWorkModels: Schema.optionalKey(Schema.Array(Schema.String)),
  link: Schema.NullOr(Schema.String),
  /** The listed model the provider ran instead of the one asked for. */
  executedModel: Schema.NullOr(Schema.String),
  /** The latest child's own worktree, kept through a handoff so its changes can be found. */
  worktreePath: Schema.NullOr(Schema.String),
  report: Schema.NullOr(Schema.String),
  /** The lead already got `report`. */
  reported: Schema.Boolean,
});
export type FanOutUnit = typeof FanOutUnit.Type;

export const FanOutRun = Schema.Struct({
  ...FanOutRunView.fields,
  parentThreadId: ThreadId,
  units: Schema.Array(FanOutUnit),
  /**
   * What units found out of usage, trusted until the provider reports usage again. A null model
   * is the whole account.
   */
  exhausted: Schema.Array(
    Schema.Struct({
      instanceId: ProviderInstanceId,
      model: Schema.NullOr(Schema.String),
      at: Schema.String,
    }),
  ),
  /** The user pressed Start on a split that opens a branch or pull request per unit. */
  branchesApproved: Schema.Boolean,
  /**
   * The job's work units when this run first launched or the user last pressed Start on it. The
   * job's highest one is what its growth is measured against. Absent while nothing was approved.
   */
  growthBase: Schema.optionalKey(Schema.Int),
  /** Only a user stop sets this. Reporting results later must not renew a stop. */
  stoppedAt: Schema.optionalKey(Schema.String),
  /** Another run of the job holds its one final review. */
  finalReviewed: Schema.optionalKey(Schema.Boolean),
  /** What the user decided on the card since the lead's last call, for its next answer. */
  decisions: Schema.Array(Schema.String),
  /** The message that asks the lead to pick up the user's latest decision. */
  wakeMessageId: Schema.NullOr(MessageId),
});
export type FanOutRun = typeof FanOutRun.Type;

const StateRow = Schema.Struct({ state: Schema.fromJsonString(FanOutRun) });
const RunKey = Schema.Struct({ parentThreadId: ThreadId, requestId: Schema.String });
type RunKey = typeof RunKey.Type;
const LISTED_RUNS = 50;

type FanOutRunRepositoryError = PersistenceSqlError | PersistenceDecodeError;

export class FanOutRunRepository extends Context.Service<
  FanOutRunRepository,
  {
    readonly get: (
      parentThreadId: ThreadId,
      requestId: string,
    ) => Effect.Effect<Option.Option<FanOutRun>, FanOutRunRepositoryError>;
    /** The thread's latest runs, newest first. */
    readonly list: (
      parentThreadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<FanOutRun>, FanOutRunRepositoryError>;
    /** Every run of one of the thread's jobs, in the order they started. */
    readonly listJob: (
      parentThreadId: ThreadId,
      jobId: string,
    ) => Effect.Effect<ReadonlyArray<FanOutRun>, FanOutRunRepositoryError>;
    /** Every run with units that can still be going, on any thread. */
    readonly listRunning: Effect.Effect<ReadonlyArray<RunKey>, FanOutRunRepositoryError>;
    /**
     * Any wave of the active job can need Start. For older standalone runs only the newest
     * counts, since a later split may already have replaced the held one.
     */
    readonly waitsForStart: (
      parentThreadId: ThreadId,
    ) => Effect.Effect<boolean, FanOutRunRepositoryError>;
    readonly put: (run: FanOutRun) => Effect.Effect<void, FanOutRunRepositoryError>;
  }
>()("t3/persistence/FanOutRuns/FanOutRunRepository") {}

const mapError = (operation: string) => (cause: unknown) =>
  Schema.isSchemaError(cause)
    ? PersistenceDecodeError.fromSchemaError("FanOutRun", cause)
    : new PersistenceSqlError({ operation, cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const findOne = SqlSchema.findOneOption({
    Request: Schema.Struct({ parentThreadId: Schema.String, requestId: Schema.String }),
    Result: StateRow,
    execute: ({ parentThreadId, requestId }) =>
      sql`
        SELECT state_json AS "state" FROM fan_out_runs
        WHERE thread_id = ${parentThreadId} AND request_id = ${requestId}
      `,
  });
  const findAll = SqlSchema.findAll({
    Request: Schema.String,
    Result: StateRow,
    execute: (parentThreadId) =>
      sql`
        SELECT state_json AS "state" FROM fan_out_runs
        WHERE thread_id = ${parentThreadId}
        ORDER BY created_at DESC, rowid DESC
        LIMIT ${LISTED_RUNS}
      `,
  });
  const findJob = SqlSchema.findAll({
    Request: Schema.Struct({ parentThreadId: Schema.String, jobId: Schema.String }),
    Result: StateRow,
    execute: ({ parentThreadId, jobId }) =>
      sql`
        SELECT state_json AS "state" FROM fan_out_runs
        WHERE thread_id = ${parentThreadId} AND json_extract(state_json, '$.jobId') = ${jobId}
        ORDER BY created_at, rowid
      `,
  });
  const findRunning = SqlSchema.findAll({
    Request: Schema.Void,
    Result: RunKey,
    execute: () =>
      sql`
        SELECT thread_id AS "parentThreadId", request_id AS "requestId" FROM fan_out_runs
        WHERE json_extract(state_json, '$.status') IN ('running', 'held')
      `,
  });
  const findWaiting = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ requestId: Schema.String }),
    execute: (parentThreadId) =>
      sql`
        SELECT request_id AS "requestId" FROM fan_out_runs
        WHERE thread_id = ${parentThreadId}
          AND (rowid = (
              SELECT rowid FROM fan_out_runs
              WHERE thread_id = ${parentThreadId}
              ORDER BY created_at DESC, rowid DESC
              LIMIT 1
            )
            OR json_extract(state_json, '$.jobId') IN (
              SELECT job_id FROM work_jobs
              WHERE thread_id = ${parentThreadId}
                AND json_extract(state_json, '$.ended') IS NULL
                AND json_extract(state_json, '$.detached') = 0
            ))
          AND (json_extract(state_json, '$.status') = 'held'
            OR (json_extract(state_json, '$.status') = 'running'
              AND json_extract(state_json, '$.pausedByPlan') = 1))
        LIMIT 1
      `,
  });
  const encodeState = Schema.encodeEffect(Schema.fromJsonString(FanOutRun));

  return FanOutRunRepository.of({
    get: Effect.fn("FanOutRunRepository.get")((parentThreadId, requestId) =>
      findOne({ parentThreadId, requestId }).pipe(
        NodeSqliteClient.readOnly,
        Effect.map(Option.map((row) => row.state)),
        Effect.mapError(mapError("getFanOutRun")),
      ),
    ),
    list: Effect.fn("FanOutRunRepository.list")((parentThreadId) =>
      findAll(parentThreadId).pipe(
        NodeSqliteClient.readOnly,
        Effect.map((rows) => rows.map((row) => row.state)),
        Effect.mapError(mapError("listFanOutRuns")),
      ),
    ),
    listJob: Effect.fn("FanOutRunRepository.listJob")((parentThreadId, jobId) =>
      findJob({ parentThreadId, jobId }).pipe(
        NodeSqliteClient.readOnly,
        Effect.map((rows) => rows.map((row) => row.state)),
        Effect.mapError(mapError("listFanOutJob")),
      ),
    ),
    listRunning: findRunning(undefined).pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError(mapError("listRunningFanOutRuns")),
      Effect.withSpan("FanOutRunRepository.listRunning"),
    ),
    waitsForStart: Effect.fn("FanOutRunRepository.waitsForStart")((parentThreadId) =>
      findWaiting(parentThreadId).pipe(
        NodeSqliteClient.readOnly,
        Effect.map(Option.isSome),
        Effect.mapError(mapError("waitsForStart")),
      ),
    ),
    put: Effect.fn("FanOutRunRepository.put")((run) =>
      encodeState(run).pipe(
        Effect.flatMap(
          (stateJson) => sql`
            INSERT INTO fan_out_runs (thread_id, request_id, created_at, updated_at, state_json)
            VALUES (${run.parentThreadId}, ${run.requestId}, ${run.createdAt}, ${run.updatedAt},
              ${stateJson})
            ON CONFLICT (thread_id, request_id) DO UPDATE SET
              updated_at = excluded.updated_at, state_json = excluded.state_json
          `,
        ),
        Effect.asVoid,
        Effect.mapError(mapError("putFanOutRun")),
      ),
    ),
  });
});

export const layer = Layer.effect(FanOutRunRepository, make);

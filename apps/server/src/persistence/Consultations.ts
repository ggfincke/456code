import * as Context from "effect/Context";
import * as NodeSqliteClient from "@456code/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { NodeId, ThreadId } from "@456code/contracts/baseSchemas";
import { ProviderOptionSelection } from "@456code/contracts/model";
import {
  OrchestratorMcpConsultEntryStatus,
  OrchestratorMcpConsultRound,
} from "@456code/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@456code/contracts/providerInstance";

import { PersistenceDecodeError, PersistenceSqlError } from "./Errors.ts";

export const ConsultationParticipant = Schema.Struct({
  label: Schema.String,
  instanceId: ProviderInstanceId,
  model: Schema.String,
  options: Schema.optional(Schema.Array(ProviderOptionSelection)),
});
export type ConsultationParticipant = typeof ConsultationParticipant.Type;

/** One child of one round, as dispatched and as last read. */
export const ConsultationEntry = Schema.Struct({
  ...ConsultationParticipant.fields,
  clientRequestId: Schema.String,
  /** False between recording the intent and `delegate_task` returning. */
  dispatched: Schema.Boolean,
  status: OrchestratorMcpConsultEntryStatus,
  taskId: Schema.NullOr(NodeId),
  childThreadId: Schema.NullOr(ThreadId),
  link: Schema.optional(Schema.String),
  text: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  waitingOn: Schema.optional(Schema.Literals(["approval", "question"])),
});
export type ConsultationEntry = typeof ConsultationEntry.Type;

export const ConsultationRound = Schema.Struct({
  round: OrchestratorMcpConsultRound.fields.round,
  phase: OrchestratorMcpConsultRound.fields.phase,
  evidence: Schema.NullOr(Schema.String),
  entries: Schema.Array(ConsultationEntry),
});
export type ConsultationRound = typeof ConsultationRound.Type;

export const Consultation = Schema.Struct({
  parentThreadId: ThreadId,
  requestId: Schema.String,
  kind: Schema.Literals(["consult", "debate"]),
  continuesRequestId: Schema.NullOr(Schema.String),
  brief: Schema.String,
  panel: Schema.Array(ConsultationParticipant),
  rounds: Schema.Array(ConsultationRound),
  createdAt: Schema.String,
});
export type Consultation = typeof Consultation.Type;

export type ConsultationRepositoryError = PersistenceSqlError | PersistenceDecodeError;

const StateRow = Schema.Struct({ state: Schema.fromJsonString(Consultation) });
const Key = Schema.Struct({ parentThreadId: Schema.String, requestId: Schema.String });

export class ConsultationRepository extends Context.Service<
  ConsultationRepository,
  {
    readonly get: (
      parentThreadId: ThreadId,
      requestId: string,
    ) => Effect.Effect<Option.Option<Consultation>, ConsultationRepositoryError>;
    /** Prefer the last completed debate. Otherwise report why the latest attempt cannot continue. */
    readonly latestDebate: (
      parentThreadId: ThreadId,
    ) => Effect.Effect<Option.Option<Consultation>, ConsultationRepositoryError>;
    readonly put: (
      state: Consultation,
      updatedAt: string,
      completed?: boolean,
    ) => Effect.Effect<void, ConsultationRepositoryError>;
  }
>()("t3/persistence/Consultations/ConsultationRepository") {}

const mapError = (operation: string) => (cause: unknown) =>
  Schema.isSchemaError(cause)
    ? PersistenceDecodeError.fromSchemaError("Consultation", cause)
    : new PersistenceSqlError({ operation, cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const findOne = SqlSchema.findOneOption({
    Request: Key,
    Result: StateRow,
    execute: ({ parentThreadId, requestId }) =>
      sql`
        SELECT state_json AS "state" FROM consultations
        WHERE thread_id = ${parentThreadId} AND request_id = ${requestId}
      `,
  });
  const findLatestDebate = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: StateRow,
    execute: (parentThreadId) =>
      sql`
        SELECT state_json AS "state" FROM consultations
        WHERE thread_id = ${parentThreadId} AND kind = 'debate'
        ORDER BY completed DESC, updated_at DESC, rowid DESC
        LIMIT 1
      `,
  });
  const encodeState = Schema.encodeEffect(Schema.fromJsonString(Consultation));

  return ConsultationRepository.of({
    get: Effect.fn("ConsultationRepository.get")((parentThreadId, requestId) =>
      findOne({ parentThreadId, requestId }).pipe(
        NodeSqliteClient.readOnly,
        Effect.map(Option.map((row) => row.state)),
        Effect.mapError(mapError("getConsultation")),
      ),
    ),
    latestDebate: Effect.fn("ConsultationRepository.latestDebate")((parentThreadId) =>
      findLatestDebate(parentThreadId).pipe(
        NodeSqliteClient.readOnly,
        Effect.map(Option.map((row) => row.state)),
        Effect.mapError(mapError("getLatestDebate")),
      ),
    ),
    put: Effect.fn("ConsultationRepository.put")((state, updatedAt, completed = false) =>
      encodeState(state).pipe(
        Effect.flatMap(
          (stateJson) => sql`
            INSERT INTO consultations
              (thread_id, request_id, kind, created_at, updated_at, completed, state_json)
            VALUES (${state.parentThreadId}, ${state.requestId}, ${state.kind},
              ${state.createdAt}, ${updatedAt}, ${completed ? 1 : 0}, ${stateJson})
            ON CONFLICT (thread_id, request_id) DO UPDATE SET
              updated_at = excluded.updated_at, completed = excluded.completed, state_json = excluded.state_json
          `,
        ),
        Effect.asVoid,
        Effect.mapError(mapError("putConsultation")),
      ),
    ),
  });
});

export const layer = Layer.effect(ConsultationRepository, make);

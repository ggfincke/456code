// apps/server/src/persistence/FanOutModelSets.ts
// remembers the model sets this environment's fan-outs were last sent with

import { MessageId } from "@456code/contracts/baseSchemas";
import { FAN_OUT_RECENT_LIMIT, FanOutModelSet } from "@456code/contracts/fanOut";
import * as NodeSqliteClient from "@456code/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { PersistenceDecodeError, PersistenceSqlError } from "./Errors.ts";

export interface SentFanOutModelSet {
  readonly messageId: MessageId;
  readonly usedAt: string;
  readonly models: FanOutModelSet;
  /** The set Settings had then. Once Settings has another, that one is the newer choice. */
  readonly settings: FanOutModelSet;
}

const SetJson = Schema.fromJsonString(FanOutModelSet);
const SetRow = Schema.Struct({ models: SetJson, settings: SetJson });
type FanOutModelSetRepositoryError = PersistenceSqlError | PersistenceDecodeError;

export class FanOutModelSetRepository extends Context.Service<
  FanOutModelSetRepository,
  {
    /** The latest distinct sets, newest first. */
    readonly list: Effect.Effect<ReadonlyArray<typeof SetRow.Type>, FanOutModelSetRepositoryError>;
    /** Safe to repeat. A message sent again unchanged keeps the settings it was first saved with. */
    readonly record: (
      sent: SentFanOutModelSet,
    ) => Effect.Effect<void, FanOutModelSetRepositoryError>;
    /** Whether that message had a set. */
    readonly forget: (
      messageId: MessageId,
    ) => Effect.Effect<boolean, FanOutModelSetRepositoryError>;
  }
>()("t3/persistence/FanOutModelSets/FanOutModelSetRepository") {}

const mapError = (operation: string) => (cause: unknown) =>
  Schema.isSchemaError(cause)
    ? PersistenceDecodeError.fromSchemaError("FanOutModelSet", cause)
    : new PersistenceSqlError({ operation, cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const findAll = SqlSchema.findAll({
    Request: Schema.Void,
    Result: SetRow,
    execute: () =>
      sql`
        SELECT models_json AS "models", settings_json AS "settings" FROM fan_out_model_sets
        ORDER BY used_at DESC, message_id DESC
      `,
  });
  const encodeSet = Schema.encodeEffect(SetJson);

  return FanOutModelSetRepository.of({
    list: findAll(undefined).pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError(mapError("listFanOutModelSets")),
      Effect.withSpan("FanOutModelSetRepository.list"),
    ),
    record: Effect.fn("FanOutModelSetRepository.record")(
      function* (sent) {
        const models = yield* encodeSet(sent.models);
        const settings = yield* encodeSet(sent.settings);
        yield* sql`
          INSERT INTO fan_out_model_sets (message_id, used_at, models_json, settings_json)
          VALUES (${sent.messageId}, ${sent.usedAt}, ${models}, ${settings})
          ON CONFLICT (message_id) DO UPDATE SET
            models_json = excluded.models_json, settings_json = excluded.settings_json
          WHERE models_json <> excluded.models_json
        `;
        yield* sql`
          DELETE FROM fan_out_model_sets AS old WHERE EXISTS (
            SELECT 1 FROM fan_out_model_sets AS newer
            WHERE newer.models_json = old.models_json
              AND (newer.used_at, newer.message_id) > (old.used_at, old.message_id)
          )
        `;
        yield* sql`
          DELETE FROM fan_out_model_sets WHERE message_id NOT IN (
            SELECT message_id FROM fan_out_model_sets
            ORDER BY used_at DESC, message_id DESC
            LIMIT ${FAN_OUT_RECENT_LIMIT}
          )
        `;
      },
      sql.withTransaction,
      Effect.mapError(mapError("recordFanOutModelSet")),
    ),
    forget: Effect.fn("FanOutModelSetRepository.forget")(
      function* (messageId) {
        const rows = yield* sql`
          DELETE FROM fan_out_model_sets WHERE message_id = ${messageId} RETURNING message_id
        `;
        return rows.length > 0;
      },
      Effect.mapError(mapError("forgetFanOutModelSet")),
    ),
  });
});

export const layer = Layer.effect(FanOutModelSetRepository, make);

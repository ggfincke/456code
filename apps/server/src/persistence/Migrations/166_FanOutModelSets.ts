// apps/server/src/persistence/Migrations/166_FanOutModelSets.ts
// the model sets fan-outs were sent with, one row per message

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS fan_out_model_sets (
      message_id TEXT PRIMARY KEY,
      used_at TEXT NOT NULL,
      models_json TEXT NOT NULL,
      settings_json TEXT NOT NULL
    )
  `;
});

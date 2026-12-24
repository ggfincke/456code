// apps/server/src/persistence/Migrations/165_FanOutRuns.ts
// one row per fan-out a thread ran

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS fan_out_runs (
      thread_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      state_json TEXT NOT NULL,
      PRIMARY KEY (thread_id, request_id)
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS fan_out_runs_thread_created
    ON fan_out_runs (thread_id, created_at)
  `;
});

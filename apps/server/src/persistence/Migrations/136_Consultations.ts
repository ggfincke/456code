import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // One consult or debate per parent thread (`thread_id`) and user invocation; `state_json` holds its rounds.
  yield* sql`
    CREATE TABLE IF NOT EXISTS consultations (
      thread_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed INTEGER NOT NULL,
      state_json TEXT NOT NULL,
      PRIMARY KEY (thread_id, request_id)
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS consultations_latest
    ON consultations (thread_id, kind, completed, updated_at)
  `;
});

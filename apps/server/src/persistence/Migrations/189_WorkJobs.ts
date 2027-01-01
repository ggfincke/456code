// apps/server/src/persistence/Migrations/189_WorkJobs.ts
// one row per implementation job, with the record of its testing

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS work_jobs (
      thread_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      state_json TEXT NOT NULL,
      PRIMARY KEY (thread_id, job_id)
    )
  `;
});

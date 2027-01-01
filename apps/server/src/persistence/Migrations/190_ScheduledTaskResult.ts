// apps/server/src/persistence/Migrations/190_ScheduledTaskResult.ts
// keep the result thread after the outcome watcher releases its pending message

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN last_run_thread_id TEXT`;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN last_gate_skipped_at TEXT`;
  yield* sql`
    UPDATE scheduled_tasks SET last_run_thread_id = pending_outcome_thread_id
    WHERE webhook_token IS NULL AND last_run_status = 'succeeded'
      AND pending_outcome_message_id IS NOT NULL AND pending_outcome_thread_id IS NOT NULL
  `;
});

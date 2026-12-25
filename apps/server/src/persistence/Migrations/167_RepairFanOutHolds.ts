// apps/server/src/persistence/Migrations/167_RepairFanOutHolds.ts
// clears "needs your Start" from threads whose newest fan-out does not wait

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Subagents once copied their parent's hold without a fan-out of their own, and a run left
// behind by a newer one kept its thread flagged. Nothing else would clear either.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE orchestration_v2_projection_threads
    SET payload_json = json_set(payload_json, '$.fanOutHeldAt', json('null'))
    WHERE json_valid(payload_json)
      AND json_type(payload_json, '$.fanOutHeldAt') = 'text'
      AND NOT EXISTS (
        SELECT 1 FROM fan_out_runs AS run
        WHERE run.rowid = (
            SELECT newest.rowid FROM fan_out_runs AS newest
            WHERE newest.thread_id = orchestration_v2_projection_threads.thread_id
            ORDER BY newest.created_at DESC, newest.rowid DESC
            LIMIT 1
          )
          AND (json_extract(run.state_json, '$.status') = 'held'
            OR (json_extract(run.state_json, '$.status') = 'running'
              AND json_extract(run.state_json, '$.pausedByPlan') = 1))
      )
  `;
});

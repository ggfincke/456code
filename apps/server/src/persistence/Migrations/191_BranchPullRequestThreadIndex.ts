// apps/server/src/persistence/Migrations/191_BranchPullRequestThreadIndex.ts
// index threads by branch pull request number for linked-thread lookups

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // listLinkedPullRequestThreads seeks branch-matched threads here instead of scanning every thread.
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_threads_branch_pull_request_idx
    ON orchestration_v2_projection_threads(
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.branchPullRequest.number') END,
      updated_at DESC,
      thread_id ASC
    )
    WHERE deleted_at IS NULL
      AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.branchPullRequest.number') END IS NOT NULL
  `;
});

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // 456code shipped consultations at 136. fold upstream’s index cleanup into the next migration.
  yield* sql`DROP INDEX IF EXISTS orchestration_v2_projection_nodes_parent_idx`;
  yield* sql`DROP INDEX IF EXISTS orchestration_v2_projection_nodes_provider_turn_idx`;
  yield* sql`DROP INDEX IF EXISTS orchestration_v2_projection_turn_items_provider_turn_idx`;

  yield* sql`DROP INDEX IF EXISTS orchestration_v2_effect_outbox_claim_idx`;
  yield* sql`
    CREATE INDEX orchestration_v2_effect_outbox_claim_idx
    ON orchestration_v2_effect_outbox(status, available_at, created_at, effect_id)
  `;
});

// apps/server/src/fincke/flattenedRollouts.test.ts
// verifies flattened subagent rollouts bill their own requests & never their parent's
import type { UsageRecord } from "@t3tools/provider-core/server/usage";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { readFlattenedRollouts } from "./flattenedRollouts.ts";

const PARENT = "019f7734-0356-7e13-9584-333108d7af99";
const CHILD = "019f7750-0ba2-7b02-8ee3-729901f94318";
// created a minute after the child, so its usage is dated by the turn
const TURN_MS = Date.parse("2026-07-18T22:20:22.000Z");
const TURN = `${TURN_MS.toString(16)
  .padStart(12, "0")
  .replace(/^(.{8})/, "$1-")}-7000-8000-000000000000`;
const FLAT = "2026-07-18T22:19:22.559Z";

const usage = (input: number) => ({ input_tokens: input, output_tokens: 10 });
const rollout = (
  id: string,
  parent: string | null,
  totals: readonly number[],
  timestamp: (index: number) => string,
) =>
  [
    { type: "session_meta", payload: { id, forked_from_id: parent, model_provider: "openai" } },
    { type: "turn_context", payload: { model: "gpt-test", turn_id: TURN } },
    ...totals.map((total) => ({
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: { input_tokens: total, output_tokens: total / 10 },
          last_token_usage: usage(100),
        },
      },
    })),
  ].map((line, index) => JSON.stringify({ ...line, timestamp: timestamp(index) }));

it.effect("recovers a flattened child's requests that no ancestor bills", () =>
  Effect.gen(function* () {
    const flat = rollout(CHILD, PARENT, [100, 200, 300, 400], () => FLAT);
    const transcripts: Record<string, readonly string[]> = {
      parent: rollout(PARENT, null, [100, 200], (index) => `2026-07-18T22:18:2${index}.000Z`),
      child: flat,
      copy: flat,
    };
    const files = yield* Effect.promise(() =>
      readFlattenedRollouts(Object.keys(transcripts), async (path, format) => {
        const records: UsageRecord[] = [];
        for (const line of transcripts[path]!) records.push(...format.parseLine(line, undefined));
        return records;
      }),
    );
    expect(files.flat().map(({ sessionId, timestampMs }) => [sessionId, timestampMs])).toEqual([
      [CHILD, TURN_MS],
      [CHILD, TURN_MS],
    ]);
  }),
);

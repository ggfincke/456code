// apps/server/src/orchestration-v2/workJobOrigin.ts
// follow only the run being continued so an unrelated message cannot take over its job

import type { RunId, ThreadId } from "@456code/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@456code/contracts/orchestrationV2";
import * as Effect from "effect/Effect";

import type {
  ProjectionRecordField,
  ProjectionRecordFilter,
  ProjectionRecords,
} from "./ProjectionStore.ts";

type ReadRecords<E> = <K extends ProjectionRecordField>(
  threadId: ThreadId,
  fields: readonly K[],
  filter: ProjectionRecordFilter,
) => Effect.Effect<ProjectionRecords<K>, E>;

export const workJobOrigin = Effect.fn("WorkJob.origin")(function* <E>(
  read: ReadRecords<E>,
  threadId: ThreadId,
  run: OrchestrationV2Run,
) {
  const seen = new Set<RunId>();
  let current: OrchestrationV2Run | undefined = run;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    const { messages }: ProjectionRecords<"messages"> = yield* read(threadId, ["messages"], {
      messageRunIds: [current.id],
      messageRoles: ["user"],
    });
    const sent = messages.findLast((message) => message.context?.depth !== undefined);
    if (sent) return sent;
    const previous: RunId | undefined =
      current.restartContinuationOfRunId ??
      current.usageLimitContinuationOfRunId ??
      current.manualContinuationOfRunId ??
      messages.findLast((message) => message.delegatedCompletion)?.delegatedCompletion?.parentRunId;
    if (!previous) return undefined;
    current = (yield* read(threadId, ["runs"], { runIds: [previous] })).runs[0];
  }
  return undefined;
});

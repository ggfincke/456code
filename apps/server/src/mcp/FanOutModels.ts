// apps/server/src/mcp/FanOutModels.ts
// remembers the models fan-outs were last sent with, for this environment's next one

import {
  FanOutError,
  type FanOutLineup,
  type FanOutModels as FanOutModelsState,
} from "@t3tools/contracts/fanOut";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
} from "@t3tools/contracts/orchestrationV2";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import { fanOutModelSet, isFanOutContextRecord, withFanOutModelSet } from "@t3tools/shared/fanOut";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as FanOutModelSets from "../persistence/FanOutModelSets.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";

export class FanOutModels extends Context.Service<
  FanOutModels,
  {
    /** What a fan-out asked for in plain words runs on: Settings, with the models last sent. */
    readonly lineup: Effect.Effect<FanOutLineup, FanOutError>;
    /** The remembered sets now, then again after every change. */
    readonly subscribe: Stream.Stream<FanOutModelsState, FanOutError>;
  }
>()("t3/mcp/FanOutModels") {}

/** The fan-outs a message asks for. Only a leading chip starts one; a quoted chip is a reference. */
export const fanOutRequestsIn = (
  message: Pick<OrchestrationV2ConversationMessage, "context" | "text">,
) =>
  (message.context?.records ?? []).flatMap((record) =>
    isFanOutContextRecord(record) && message.text.startsWith(formatComposerContextReference(record))
      ? [record]
      : [],
  );

const make = Effect.gen(function* () {
  const repository = yield* FanOutModelSets.FanOutModelSetRepository;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const changes = yield* PubSub.unbounded<void>();

  const read = Effect.gen(function* () {
    const { fanOutLineup } = yield* serverSettings.getSettings;
    if (isManagedSettingPath(serverSettings.managedPolicy, "fanOutLineup")) {
      return { fanOutLineup, models: { last: null, recent: [] } satisfies FanOutModelsState };
    }
    const sets = yield* repository.list;
    const [newest] = sets;
    const models: FanOutModelsState = {
      last:
        newest !== undefined && Equal.equals(newest.settings, fanOutModelSet(fanOutLineup))
          ? newest.models
          : null,
      recent: sets.map((set) => set.models),
    };
    return { fanOutLineup, models };
  }).pipe(
    Effect.mapError(
      (error) =>
        new FanOutError({
          reason: "failed",
          message: `Unable to read the fan-out models: ${error.message}`,
        }),
    ),
    Effect.withSpan("FanOutModels.read"),
  );

  // A queued message is published again when it starts, and an edited one with its new lineup.
  const remember = Effect.fn("FanOutModels.remember")(function* (
    message: OrchestrationV2ConversationMessage,
  ) {
    const [request] = fanOutRequestsIn(message);
    // A client that cannot share units drops the other checked workers, so its set is not a pick.
    if (request?.lineup.sharing === undefined) {
      // A queued message can be edited into one without a fan-out.
      if (yield* repository.forget(message.id)) yield* PubSub.publish(changes, undefined);
      return;
    }
    const { fanOutLineup } = yield* serverSettings.getSettings;
    yield* repository.record({
      messageId: message.id,
      usedAt: DateTime.formatIso(message.createdAt),
      models: fanOutModelSet(request.lineup),
      settings: fanOutModelSet(fanOutLineup),
    });
    yield* PubSub.publish(changes, undefined);
  });

  const onEvent = (event: OrchestrationV2DomainEvent) =>
    event.type === "message.updated" &&
    event.payload.role === "user" &&
    event.payload.createdBy === "user" &&
    event.payload.scheduledTaskId === undefined
      ? remember(event.payload).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("remembering a fan-out's models failed", { cause }),
          ),
        )
      : Effect.void;
  yield* forkParked(
    Stream.runForEach(threads.streamDomainEvents, onEvent).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("fan-out model event stream failed", { cause }),
      ),
    ),
  );

  return FanOutModels.of({
    lineup: Effect.map(read, ({ fanOutLineup, models }) =>
      models.last === null ? fanOutLineup : withFanOutModelSet(fanOutLineup, models.last),
    ),
    subscribe: Stream.unwrap(
      // Subscribed before the first read, so a change during it is not missed.
      Effect.gen(function* () {
        const sent = yield* PubSub.subscribe(changes);
        const settings = yield* serverSettings.subscribeChanges;
        return Stream.concat(
          Stream.succeed(undefined),
          Stream.merge(
            Stream.fromSubscription(sent),
            Stream.map(settings, () => undefined),
          ),
        ).pipe(
          Stream.buffer({ capacity: 1, strategy: "sliding" }),
          Stream.mapEffect(() => read),
          Stream.map(({ models }) => models),
          Stream.changesWith((left, right) => Equal.equals(left, right)),
        );
      }),
    ),
  });
});

export const layer = Layer.effect(FanOutModels, make);

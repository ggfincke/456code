import {
  type PreviewListInput,
  type PreviewListResult,
  PreviewSubagentLookupError,
} from "@456code/contracts/preview";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as PreviewManager from "./Manager.ts";

export class PreviewListService extends Context.Service<
  PreviewListService,
  {
    /** Lists the thread's tabs, plus its direct subagents' tabs when `includeSubagents` is set. */
    readonly list: (
      input: PreviewListInput,
    ) => Effect.Effect<PreviewListResult, PreviewSubagentLookupError>;
  }
>()("t3/preview/PreviewListService") {}

const make = Effect.gen(function* () {
  const manager = yield* PreviewManager.PreviewManager;
  const projections = yield* ProjectionStore.ProjectionStoreV2;

  const list: PreviewListService["Service"]["list"] = Effect.fn("PreviewListService.list")(
    function* (input) {
      if (!input.includeSubagents) return yield* manager.list(input);
      const withTabs = yield* manager.threadIdsWithTabs;
      if (![...withTabs].some((threadId) => threadId !== input.threadId))
        return yield* manager.list(input);

      // A list without the subagents would read as their tabs having closed.
      const subagentIds = yield* projections
        .listDirectSubagentThreadIds(input.threadId)
        .pipe(
          Effect.mapError(
            (cause) => new PreviewSubagentLookupError({ threadId: input.threadId, cause }),
          ),
        );
      // Read tabs after the lookup: clients drop a list older than the events they already have.
      return yield* manager.listThreads(new Set([input.threadId, ...subagentIds]));
    },
  );

  return PreviewListService.of({ list });
});

export const layer = Layer.effect(PreviewListService, make);

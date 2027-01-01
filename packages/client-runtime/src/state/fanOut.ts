// packages/client-runtime/src/state/fanOut.ts
// a thread's live fan-out runs, and the actions the launch card sends
import type { FanOutSubscribeInput } from "@456code/contracts/fanOut";
import { WS_METHODS } from "@456code/contracts/rpc";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { subscribe } from "../rpc/client.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentSubscriptionAtomFamily,
} from "./runtime.ts";

export function createFanOutEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** Subscribe only where the server's `fanOut` capability is on. */
    thread: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "environment-data:fan-out:thread",
      // A failed read on the server must not freeze the card for the rest of the session.
      subscribe: (input: FanOutSubscribeInput) =>
        subscribe(WS_METHODS.subscribeFanOut, input, {
          onExpectedFailure: (cause) =>
            Effect.logWarning("Fan-out updates failed; retrying.", { cause: Cause.pretty(cause) }),
          retryExpectedFailureAfter: "2 seconds",
        }),
      idleTtlMs: 30_000,
    }),
    /** The models this environment's fan-outs were last sent with. Needs `fanOutSharing`. */
    models: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "environment-data:fan-out:models",
      subscribe: (input: Record<never, never>) =>
        subscribe(WS_METHODS.subscribeFanOutModels, input, {
          onExpectedFailure: (cause) =>
            Effect.logWarning("Fan-out model updates failed; retrying.", {
              cause: Cause.pretty(cause),
            }),
          retryExpectedFailureAfter: "2 seconds",
        }),
      idleTtlMs: 30_000,
    }),
    testNow: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:work-job:test-now",
      tag: WS_METHODS.workJobTestNow,
      scheduler: createAtomCommandScheduler(),
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) => JSON.stringify([environmentId, input.threadId]),
      },
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:fan-out:update",
      tag: WS_METHODS.fanOutUpdate,
      scheduler: createAtomCommandScheduler(),
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) => JSON.stringify([environmentId, input.threadId]),
      },
    }),
  };
}

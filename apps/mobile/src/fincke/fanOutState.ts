// apps/mobile/src/fincke/fanOutState.ts
// a thread's live fan-out runs, and the actions its launch card sends
import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@456code/client-runtime/errors";
import { fanOutApprovals, fanOutRunsForMessage } from "@456code/client-runtime/fan-out";
import { createFanOutEnvironmentAtoms } from "@456code/client-runtime/state/fan-out";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import type { EnvironmentId, MessageId, ThreadId } from "@456code/contracts/baseSchemas";
import type {
  FanOutAction,
  FanOutModels,
  FanOutRunView,
  FanOutThreadState,
  WorkJobView,
} from "@456code/contracts/fanOut";
import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import { connectionAtomRuntime } from "../connection/runtime";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { canSetDepth } from "./fanOutSend";

const fanOutEnvironment = createFanOutEnvironmentAtoms(connectionAtomRuntime);

// Every reader of a thread shares its one subscription, which only a capable server gets.
const fanOutThreadAtom = Atom.family((key: string) => {
  const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId];
  return Atom.make((get): FanOutThreadState | null =>
    get(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities.fanOut === true
      ? AsyncResult.getOrElse(
          get(fanOutEnvironment.thread({ environmentId, input: { threadId } })),
          () => null,
        )
      : null,
  ).pipe(Atom.withLabel(`mobile-fan-out:thread:${key}`));
});

// Each update replaces every run, so an equal run keeps its identity and its card stays still.
const fanOutRunAtom = Atom.family((key: string) => {
  const [environmentId, threadId, requestId] = JSON.parse(key) as [EnvironmentId, ThreadId, string];
  const threadKey = JSON.stringify([environmentId, threadId]);
  return Atom.make(
    (get): FanOutRunView | null =>
      get(fanOutThreadAtom(threadKey))?.runs.find((run) => run.requestId === requestId) ?? null,
  ).pipe(Atom.withEquality(Equal.equals), Atom.withLabel(`mobile-fan-out:run:${key}`));
});

const fanOutRequestIdsAtom = Atom.family((key: string) => {
  const [environmentId, threadId, messageId] = JSON.parse(key) as [
    EnvironmentId,
    ThreadId,
    MessageId,
  ];
  const threadKey = JSON.stringify([environmentId, threadId]);
  return Atom.make((get): ReadonlyArray<string> =>
    fanOutRunsForMessage(get(fanOutThreadAtom(threadKey)), messageId).map((run) => run.requestId),
  ).pipe(Atom.withEquality(Equal.equals), Atom.withLabel(`mobile-fan-out:request-ids:${key}`));
});

const NO_MESSAGE_IDS_ATOM = Atom.make<ReadonlyArray<MessageId>>([]).pipe(
  Atom.withLabel("mobile-fan-out:no-message-ids"),
);
const fanOutMessageIdsAtom = Atom.family((threadKey: string) =>
  Atom.make((get): ReadonlyArray<MessageId> =>
    (get(fanOutThreadAtom(threadKey))?.runs ?? []).flatMap((run) => run.messageId ?? []),
  ).pipe(
    Atom.withEquality(Equal.equals),
    Atom.withLabel(`mobile-fan-out:message-ids:${threadKey}`),
  ),
);

const NO_WORK_JOB_ATOM = Atom.make<WorkJobView | null>(null).pipe(
  Atom.withLabel("mobile-fan-out:no-work-job"),
);
const threadWorkJobAtom = Atom.family((threadKey: string) => {
  const [environmentId] = JSON.parse(threadKey) as [EnvironmentId, ThreadId];
  return Atom.make((get): WorkJobView | null | undefined => {
    if (!canSetDepth(get(serverEnvironment.configValueAtom(environmentId)))) return null;
    const state = get(fanOutThreadAtom(threadKey));
    if (state === null) return undefined;
    const { job } = state;
    return job === undefined || job.status === "complete" || job.status === "stopped" ? null : job;
  }).pipe(
    Atom.withEquality<WorkJobView | null | undefined>(Equal.equals),
    Atom.withLabel(`mobile-fan-out:work-job:${threadKey}`),
  );
});

/**
 * The job a thread is still working on: null where there is none, which a new task never has, and
 * undefined until the server has said.
 */
export const activeWorkJobAtom = (environmentId: EnvironmentId, threadId: ThreadId | null) =>
  threadId === null
    ? NO_WORK_JOB_ATOM
    : threadWorkJobAtom(JSON.stringify([environmentId, threadId]));

const NO_MODELS: FanOutModels = { last: null, recent: [] };
const NO_MODELS_ATOM = Atom.make(NO_MODELS).pipe(Atom.withLabel("mobile-fan-out:no-models"));
const fanOutModelsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): FanOutModels =>
    get(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
      .fanOutSharing === true
      ? AsyncResult.getOrElse(
          get(fanOutEnvironment.models({ environmentId, input: {} })),
          () => NO_MODELS,
        )
      : NO_MODELS,
  ).pipe(
    Atom.withEquality<FanOutModels>(Equal.equals),
    Atom.withLabel(`mobile-fan-out:models:${environmentId}`),
  ),
);

/** The models this environment's fan-outs were last sent with. */
export function useFanOutModels(environmentId: EnvironmentId | null): FanOutModels {
  return useAtomValue(environmentId === null ? NO_MODELS_ATOM : fanOutModelsAtom(environmentId));
}

export function useFanOutApprovals(environmentId: EnvironmentId, threadId: ThreadId) {
  return useAtomValue(fanOutThreadAtom(JSON.stringify([environmentId, threadId])), fanOutApprovals);
}

/** Re-renders only when this run changes. */
export function useFanOutRun(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: string,
): FanOutRunView | null {
  return useAtomValue(fanOutRunAtom(JSON.stringify([environmentId, threadId, requestId])));
}

/** The runs a message started, oldest first; re-renders only when one is added or removed. */
export function useFanOutRequestIds(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  messageId: MessageId,
): ReadonlyArray<string> {
  return useAtomValue(fanOutRequestIdsAtom(JSON.stringify([environmentId, threadId, messageId])));
}

/** The messages that own a run; re-renders only when a run is added or removed. */
export function useFanOutMessageIds(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): ReadonlyArray<MessageId> {
  return useAtomValue(
    threadId === null
      ? NO_MESSAGE_IDS_ATOM
      : fanOutMessageIdsAtom(JSON.stringify([environmentId, threadId])),
  );
}

export function useFanOutUpdate(environmentId: EnvironmentId, threadId: ThreadId) {
  const gt = useGT();
  const m = useMessages();
  const allowed = useAtomValue(fanOutEnvironment.update.permissionAtom(environmentId));
  const send = useAtomCommand(fanOutEnvironment.update, { reportFailure: false });
  const update = async (requestId: string, action: FanOutAction) => {
    const result = await send({ environmentId, input: { threadId, requestId, action } });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      gt`Could not update the fan-out`,
      errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt`Try again.`,
    );
  };
  return { allowed, update };
}

/** Asks the lead for a test checkpoint now. The job and its remaining checks go on after it. */
export function useTestNow(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const allowed = useAtomValue(fanOutEnvironment.testNow.permissionAtom(environmentId));
  const send = useAtomCommand(fanOutEnvironment.testNow, { reportFailure: false });
  const testNow = async (threadId: ThreadId, jobId: string) => {
    const result = await send({ environmentId, input: { threadId, jobId } });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      gt`Could not ask for tests`,
      errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt`Try again.`,
    );
  };
  return { allowed, testNow };
}

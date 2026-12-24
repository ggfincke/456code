// apps/mobile/src/fincke/fanOutState.ts
// a thread's live fan-out runs, and the actions its launch card sends
import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { fanOutRunsForMessage } from "@t3tools/client-runtime/fan-out";
import { createFanOutEnvironmentAtoms } from "@t3tools/client-runtime/state/fan-out";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  FanOutAction,
  FanOutLineup,
  FanOutRunView,
  FanOutThreadState,
  MessageId,
  ThreadId,
} from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import { connectionAtomRuntime } from "../connection/runtime";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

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

const NO_LINEUP_ATOM = Atom.make<FanOutLineup | null>(null).pipe(
  Atom.withLabel("mobile-fan-out:no-lineup"),
);
const fanOutLastLineupAtom = Atom.family((threadKey: string) =>
  Atom.make(
    (get): FanOutLineup | null => get(fanOutThreadAtom(threadKey))?.lastLineup ?? null,
  ).pipe(
    Atom.withEquality<FanOutLineup | null>(Equal.equals),
    Atom.withLabel(`mobile-fan-out:last-lineup:${threadKey}`),
  ),
);

/** The thread's last lineup alone, so its reader does not render on every unit update. */
export function useFanOutLastLineup(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): FanOutLineup | null {
  return useAtomValue(
    threadId === null
      ? NO_LINEUP_ATOM
      : fanOutLastLineupAtom(JSON.stringify([environmentId, threadId])),
  );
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

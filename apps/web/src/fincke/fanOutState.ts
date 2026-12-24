// apps/web/src/fincke/fanOutState.ts
// a thread's live fan-out runs, and the actions its launch card sends
import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { createFanOutEnvironmentAtoms } from "@t3tools/client-runtime/state/fan-out";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  FanOutAction,
  FanOutLineup,
  FanOutThreadState,
  ServerConfig,
  ThreadId,
} from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentQueryDataAtom, useEnvironmentQueryData } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

const fanOutEnvironment = createFanOutEnvironmentAtoms(connectionAtomRuntime);

const supportsFanOut = (config: ServerConfig | null) =>
  config?.environment.capabilities.fanOut === true;

/** Null until the thread's runs load, and where the server has no fan-out. */
export function useFanOutThread(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): FanOutThreadState | null {
  const supported = useAtomValue(serverEnvironment.configValueAtom(environmentId), supportsFanOut);
  return useEnvironmentQueryData(
    supported && threadId !== null
      ? fanOutEnvironment.thread({ environmentId, input: { threadId } })
      : null,
  );
}

type ThreadAtom = ReturnType<typeof fanOutEnvironment.thread>;
const NO_LINEUP_ATOM = Atom.make<FanOutLineup | null>(null);
const lastLineupAtoms = new WeakMap<ThreadAtom, Atom.Atom<FanOutLineup | null>>();
function lastLineupAtom(thread: ThreadAtom): Atom.Atom<FanOutLineup | null> {
  let atom = lastLineupAtoms.get(thread);
  if (atom === undefined) {
    atom = Atom.map(environmentQueryDataAtom(thread), (state) => state?.lastLineup ?? null).pipe(
      Atom.withEquality<FanOutLineup | null>(Equal.equals),
    );
    lastLineupAtoms.set(thread, atom);
  }
  return atom;
}

/** The thread's last lineup alone, so its reader does not render on every unit update. */
export function useFanOutLastLineup(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): FanOutLineup | null {
  const supported = useAtomValue(serverEnvironment.configValueAtom(environmentId), supportsFanOut);
  return useAtomValue(
    supported && threadId !== null
      ? lastLineupAtom(fanOutEnvironment.thread({ environmentId, input: { threadId } }))
      : NO_LINEUP_ATOM,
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
    toastManager.add({
      type: "error",
      title: gt`Could not update the fan-out`,
      description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
    });
  };
  return { allowed, update };
}

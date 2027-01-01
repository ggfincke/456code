// apps/web/src/fincke/fanOutState.ts
// a thread's live fan-out runs & job, the actions sent for them & the models last sent
import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@456code/client-runtime/errors";
import { createFanOutEnvironmentAtoms } from "@456code/client-runtime/state/fan-out";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type {
  FanOutAction,
  FanOutModels,
  FanOutThreadState,
  WorkJobView,
} from "@456code/contracts/fanOut";
import type { ServerConfig } from "@456code/contracts/server";
import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQueryData } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

const fanOutEnvironment = createFanOutEnvironmentAtoms(connectionAtomRuntime);

const supportsFanOut = (config: ServerConfig | null) =>
  config?.environment.capabilities.fanOut === true;

const supportsFanOutSharing = (config: ServerConfig | null) =>
  supportsFanOut(config) && config?.environment.capabilities.fanOutSharing === true;

/** Whether workers can share units, units take lanes, and sent models are remembered here. */
export const useFanOutSharing = (environmentId: EnvironmentId): boolean =>
  useAtomValue(serverEnvironment.configValueAtom(environmentId), supportsFanOutSharing);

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

/** The models fan-outs were last sent with here. Null until loaded, and while not `needed`. */
export function useFanOutModels(
  environmentId: EnvironmentId,
  needed: boolean,
): FanOutModels | null {
  const supported = useFanOutSharing(environmentId);
  return useEnvironmentQueryData(
    supported && needed ? fanOutEnvironment.models({ environmentId, input: {} }) : null,
  );
}

const supportsWorkDepth = (config: ServerConfig | null) =>
  supportsFanOut(config) && config?.environment.capabilities.workDepth === true;

/** Whether messages carry a depth, fan-outs belong to jobs, and a run can finish early. */
export const useWorkDepth = (environmentId: EnvironmentId): boolean =>
  useAtomValue(serverEnvironment.configValueAtom(environmentId), supportsWorkDepth);

const supportsWeights = (config: ServerConfig | null) =>
  config?.environment.capabilities.fanOutWeights === true;

export const useFanOutWeights = (environmentId: EnvironmentId): boolean =>
  useAtomValue(serverEnvironment.configValueAtom(environmentId), supportsWeights);

type WorkJobState = WorkJobView | null | undefined;
type FanOutThreadAtom = ReturnType<typeof fanOutEnvironment.thread>;

const NO_WORK_JOB = Atom.make<WorkJobState>(null);
const workJobAtoms = new WeakMap<FanOutThreadAtom, Atom.Atom<WorkJobState>>();

/** Compared by value, so the composer does not render for every unit that moves. */
function workJobAtom(thread: FanOutThreadAtom): Atom.Atom<WorkJobState> {
  let atom = workJobAtoms.get(thread);
  if (atom === undefined) {
    atom = Atom.map(thread, (result): WorkJobState => {
      const state = AsyncResult.getOrElse(result, () => null);
      if (state === null) return undefined;
      const { job } = state;
      return job && job.status !== "complete" && job.status !== "stopped" ? job : null;
    }).pipe(Atom.withEquality<WorkJobState>(Equal.equals));
    workJobAtoms.set(thread, atom);
  }
  return atom;
}

/** The thread's unfinished job. Undefined until it loads, null where there is none. */
export function useWorkJob(environmentId: EnvironmentId, threadId: ThreadId | null): WorkJobState {
  const supported = useWorkDepth(environmentId);
  return useAtomValue(
    supported && threadId !== null
      ? workJobAtom(fanOutEnvironment.thread({ environmentId, input: { threadId } }))
      : NO_WORK_JOB,
  );
}

export function useTestNow(environmentId: EnvironmentId, threadId: ThreadId | null) {
  const gt = useGT();
  const m = useMessages();
  const allowed = useAtomValue(fanOutEnvironment.testNow.permissionAtom(environmentId));
  const send = useAtomCommand(fanOutEnvironment.testNow, { reportFailure: false });
  const testNow = async (jobId: string) => {
    if (threadId === null) return;
    const result = await send({ environmentId, input: { threadId, jobId } });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title: gt`Could not ask for the tests`,
      description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
    });
  };
  return { allowed, testNow };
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

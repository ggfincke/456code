// apps/web/src/fincke/fanOutState.ts
// a thread's live fan-out runs, the actions its launch card sends & the models last sent
import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@456code/client-runtime/errors";
import { createFanOutEnvironmentAtoms } from "@456code/client-runtime/state/fan-out";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { FanOutAction, FanOutModels, FanOutThreadState } from "@456code/contracts/fanOut";
import type { ServerConfig } from "@456code/contracts/server";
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

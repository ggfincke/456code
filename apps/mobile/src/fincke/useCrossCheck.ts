// apps/mobile/src/fincke/useCrossCheck.ts
// the fork-and-send that starts a cross-check on mobile
import {
  crossCheckMessage,
  type CrossCheckPick,
  crossCheckTitle,
  runCrossCheckFork,
} from "@t3tools/client-runtime/cross-check";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg, useGT, useMessages } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { waitForThreadShell } from "../features/threads/threadForkNavigation";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentThreadShells, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";

export type CrossCheckNote = Pick<
  StartThreadTurnInput["message"],
  "text" | "attachments" | "context"
>;

const STEP_FAILURES = {
  fork: msg("Could not fork this thread for a cross-check."),
  reach: msg("The cross-check fork was created, but it did not reach this device."),
  permissions: msg("Could not set the cross-check's permission mode."),
  send: msg("Could not send the cross-check."),
} as const;

export function useStartCrossCheck() {
  const gt = useGT();
  const m = useMessages();
  const fork = useAtomCommand(threadEnvironment.forkFromRun, { reportFailure: false });
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const setRuntimeMode = useAtomCommand(threadEnvironment.setRuntimeMode, {
    reportFailure: false,
  });
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const selectDetail = useSelectWorkspaceDetail();

  return async (
    source: ScopedThreadRef & { readonly title: string; readonly model: string },
    pick: CrossCheckPick,
    note: CrossCheckNote,
  ): Promise<boolean> => {
    const { environmentId } = source;
    const threadId = ThreadId.make(uuidv4());
    const targetRef = scopeThreadRef(environmentId, threadId);
    const message = crossCheckMessage({
      environmentId,
      threadId: source.threadId,
      title: source.title,
      model: source.model,
      note: note.text,
      context: note.context,
    });
    const outcome = await runCrossCheckFork(pick.runtimeMode, {
      fork: () =>
        fork({
          environmentId,
          input: {
            sourceThreadId: pick.run?.sourceThreadId ?? source.threadId,
            targetThreadId: threadId,
            title: crossCheckTitle(source.title),
            creationSource: "mobile",
            ...(pick.run ? { runId: pick.run.runId } : {}),
          },
        }),
      awaitFork: async () =>
        (await waitForThreadShell(targetRef))
          ? (appAtomRegistry.get(environmentThreadShells.threadShellAtom(targetRef))?.runtimeMode ??
            null)
          : null,
      setRuntimeMode: () =>
        setRuntimeMode({
          environmentId,
          input: { threadId, runtimeMode: pick.runtimeMode, createdAt: new Date().toISOString() },
        }),
      // no title seed: the fork keeps its own title instead of one generated from the note
      send: () =>
        startTurn({
          environmentId,
          input: {
            threadId,
            message: {
              messageId: MessageId.make(uuidv4()),
              role: "user",
              attachments: note.attachments,
              ...message,
            },
            modelSelection: pick.modelSelection,
            runtimeMode: pick.runtimeMode,
            interactionMode: "default",
            creationSource: "mobile",
            createdAt: new Date().toISOString(),
          },
        }),
      discard: () => void deleteThread({ environmentId, input: { threadId, onlyIfUnused: true } }),
    });
    if (outcome.status === "failed") {
      if (outcome.failure === null || !isAtomCommandInterrupted(outcome.failure)) {
        const error = outcome.failure && squashAtomCommandFailure(outcome.failure);
        Dialog.alert(
          gt`Cross-check not started`,
          (error ? errorDisplayMessage(error, m) : null) ?? m(STEP_FAILURES[outcome.step]),
        );
      }
      return false;
    }
    selectDetail({ name: "Thread", params: { environmentId, threadId } });
    return true;
  };
}

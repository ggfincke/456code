// apps/web/src/fincke/useCrossCheck.ts
// forks the thread on screen onto a picked model, sends the cross-check & opens the fork
import {
  crossCheckMessage,
  type CrossCheckPick,
  crossCheckTitle,
  runCrossCheckFork,
} from "@456code/client-runtime/cross-check";
import { scopeThreadRef } from "@456code/client-runtime/environment";
import { thrownErrorMessage } from "@456code/client-runtime/errors";
import type { StartThreadTurnInput } from "@456code/client-runtime/operations";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { ServerProvider } from "@456code/contracts/server";
import { useNavigate } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { useRef } from "react";

import { useStableCallback } from "../hooks/useStableCallback";
import { newMessageId, newThreadId } from "../lib/utils";
import { readThreadShell, waitForThreadShell } from "../state/entities";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";

/** The user's note & whatever it references; empty when the response button starts the check. */
export type CrossCheckNote = Pick<
  StartThreadTurnInput["message"],
  "text" | "attachments" | "context"
>;

const EMPTY_NOTE: CrossCheckNote = { text: "", attachments: [] };

const STEP_FAILURES = {
  fork: msg("Could not fork this thread for a cross-check."),
  reach: msg("The cross-check fork was created, but it did not reach this client."),
  permissions: msg("Could not set the cross-check's permission mode."),
  send: msg("Could not send the cross-check."),
} as const;

/** The checked thread's model as people name it, for the prompt & the chip. */
export function crossCheckSourceModel(
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "models">>,
  selection: ModelSelection | undefined,
): string {
  if (!selection) return "Another model";
  return (
    providers
      .find((provider) => provider.instanceId === selection.instanceId)
      ?.models.find((model) => model.slug === selection.model)?.name ?? selection.model
  );
}

/** Resolves false when the check did not start, or another one is still starting. */
export function useCrossCheck(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly title: string;
  readonly model: string;
  readonly onError: (message: string) => void;
}) {
  const m = useMessages();
  const pendingRef = useRef(false);
  const navigate = useNavigate();
  const fork = useAtomCommand(threadEnvironment.forkFromRun, { reportFailure: false });
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const setRuntimeMode = useOrchestrationCommand(threadEnvironment.setRuntimeMode, {
    reportFailure: false,
  });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });

  const run = async (source: ScopedThreadRef, pick: CrossCheckPick, note: CrossCheckNote) => {
    const { environmentId } = source;
    const sourceThreadId = pick.run?.sourceThreadId ?? source.threadId;
    const targetRef = scopeThreadRef(environmentId, newThreadId());
    const threadId = targetRef.threadId;
    const message = crossCheckMessage({
      environmentId,
      threadId: source.threadId,
      title: input.title,
      model: input.model,
      note: note.text,
      context: note.context,
    });
    const outcome = await runCrossCheckFork(pick.runtimeMode, {
      fork: () =>
        fork({
          environmentId,
          input: {
            sourceThreadId,
            targetThreadId: threadId,
            title: crossCheckTitle(input.title),
            ...(pick.run ? { runId: pick.run.runId } : {}),
          },
        }),
      awaitFork: async () =>
        (await waitForThreadShell(targetRef))
          ? (readThreadShell(targetRef)?.runtimeMode ?? null)
          : null,
      setRuntimeMode: () =>
        setRuntimeMode({
          environmentId,
          input: {
            threadId,
            runtimeMode: pick.runtimeMode,
            createdAt: new Date().toISOString(),
          },
        }),
      // no title seed: the fork keeps its own title instead of one generated from the note
      send: () =>
        startTurn({
          environmentId,
          input: {
            threadId,
            message: {
              messageId: newMessageId(),
              role: "user",
              attachments: note.attachments,
              ...message,
            },
            modelSelection: pick.modelSelection,
            runtimeMode: pick.runtimeMode,
            interactionMode: "default",
            createdAt: new Date().toISOString(),
          },
        }),
      discard: () => void deleteThread({ environmentId, input: { threadId, onlyIfUnused: true } }),
    });
    if (outcome.status === "failed") {
      if (outcome.failure === null || !isAtomCommandInterrupted(outcome.failure)) {
        const error = outcome.failure && squashAtomCommandFailure(outcome.failure);
        input.onError(
          (error ? thrownErrorMessage(error, m) : null) ?? m(STEP_FAILURES[outcome.step]),
        );
      }
      return false;
    }
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(targetRef),
    });
    return true;
  };

  const start = async (pick: CrossCheckPick, note: CrossCheckNote = EMPTY_NOTE) => {
    if (!input.threadRef || pendingRef.current) return false;
    pendingRef.current = true;
    return run(input.threadRef, pick, note).finally(() => {
      pendingRef.current = false;
    });
  };
  return { available: input.threadRef !== null, start: useStableCallback(start) };
}

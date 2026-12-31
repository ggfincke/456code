import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { errorDisplayMessage } from "@456code/client-runtime/errors";
import {
  AuthOrchestrationOperateScope,
  EnvironmentAuthorizationError,
} from "@456code/contracts/auth";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { OrchestrationV2DispatchCommandError } from "@456code/contracts/orchestrationV2";
import * as Schema from "effect/Schema";

import { scopedThreadKey } from "../lib/scopedEntities";
import * as Dialog from "../components/ui/Dialog";
import { type M, msg } from "gt-react-native";
import { appAtomRegistry } from "./atom-registry";
import { coralFitWarning, isCoralSelection, withCoralPickOptions } from "./coral-send";
import { environmentProjects } from "./projects";
import { activeComposerDraftKey, getQueuedRunEdit, isQueuedRunEditSaving } from "./queued-run-edit";
import { serverEnvironment } from "./server";
import { readEnvironmentScope } from "./session";
import { readThreadIsCurrent } from "./thread-freshness";
import { environmentThreadDetails, environmentThreadShells, threadEnvironment } from "./threads";
import {
  releaseComposerDraftModelSelection,
  updateComposerDraftSettings,
} from "./use-composer-drafts";

/** The server answered and said no, unlike a save that was cut short or never arrived. */
const isRefusal = Schema.is(
  Schema.Union([OrchestrationV2DispatchCommandError, EnvironmentAuthorizationError]),
);

/** Sets an existing thread's pick on the thread, so any next turn runs on it. */
export function selectThreadModel(
  ref: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly draftKey?: string;
  },
  value: ModelSelection,
  m: M,
): void {
  const threadKey = scopedThreadKey(ref.environmentId, ref.threadId);
  const thread = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(ref.environmentId));
  const coralThread = isCoralSelection(config, value) ? thread : null;
  const projection =
    coralThread === null
      ? undefined
      : appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(ref))?.projection;
  // Its own object, so an older reply for an equal pick cannot release this one.
  const modelSelection = {
    ...(coralThread === null
      ? value
      : withCoralPickOptions(value, {
          modelSelection: coralThread.modelSelection,
          modelSettings: projection?.thread.modelSettings,
        })),
  };
  if (coralThread !== null && readThreadIsCurrent(ref)) {
    const { environmentId, projectId, worktreePath } = coralThread;
    const project = appAtomRegistry.get(
      environmentProjects.projectAtom({ environmentId, projectId }),
    );
    const warning = coralFitWarning(
      {
        config,
        cwd: worktreePath ?? project?.workspaceRoot ?? null,
        projection,
        selection: modelSelection,
      },
      m,
    );
    if (warning !== null) {
      Dialog.alert(warning.title, warning.description);
      return;
    }
  }
  const draftKey = activeComposerDraftKey(
    threadKey,
    ref.draftKey ?? threadKey,
    getQueuedRunEdit(threadKey),
  );
  if (draftKey !== threadKey && isQueuedRunEditSaving(threadKey)) return;
  updateComposerDraftSettings(draftKey, { modelSelection });
  if (draftKey !== threadKey) return;
  // Another instance replaces the live session, which may hold an open question; that pick
  // still waits for a sent message.
  if (
    thread?.modelSelection.instanceId !== modelSelection.instanceId ||
    !readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope)
  ) {
    return;
  }
  void runAtomCommand(
    appAtomRegistry,
    threadEnvironment.setModelSelection,
    { environmentId: ref.environmentId, input: { threadId: ref.threadId, modelSelection } },
    { label: "change model", reportFailure: true, reportDefect: true },
  ).then((result) => {
    // Released on the reply, so a later change from another client shows.
    if (result._tag === "Success") {
      releaseComposerDraftModelSelection(threadKey, modelSelection);
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      // A refused pick left in the draft would go out with the next message.
      if (coralThread !== null && isRefusal(error)) {
        releaseComposerDraftModelSelection(threadKey, modelSelection);
      }
      Dialog.alert(
        m(msg("Could not apply model selection")),
        m(
          msg`This model pick was not saved. ${{ detail: errorDisplayMessage(error, m) ?? m(msg("Try again.")) }}`,
        ),
      );
    }
  });
}

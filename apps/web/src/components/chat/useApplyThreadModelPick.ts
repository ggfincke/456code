import { getLocale, useMessages, msg } from "gt-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";

import { RegistryContext } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useContext } from "react";

import { type ComposerThreadTarget, useComposerDraftStore } from "../../composerDraftStore";
import { environmentProjects } from "../../state/projects";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  formatCoralModelFitWarning,
  getCoralModelFitMismatch,
} from "@t3tools/client-runtime/state/coral-model-fit";

/** Sets an existing thread's composer pick on the thread, so any next turn runs on it. */
export function useApplyThreadModelPick() {
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const setModelSelection = useOrchestrationCommand(threadEnvironment.setModelSelection, {
    label: "change model",
  });
  return async (target: ComposerThreadTarget) => {
    if (typeof target === "string") return;
    const store = useComposerDraftStore.getState();
    const draft = store.draftsByThreadKey[scopedThreadKey(target)];
    if (!draft?.modelSelectionExplicit || !draft.activeProvider) return;
    const pick = draft.modelSelectionByProvider[draft.activeProvider];
    const thread = registry.get(environmentThreadShells.threadShellAtom(target));
    if (!pick || !thread || store.draftThreadsByThreadKey[scopedThreadKey(target)]) return;
    // Another instance replaces the live session, which may hold an open question; that pick
    // still waits for a sent message.
    if (pick.instanceId !== thread.modelSelection.instanceId) return;
    const rawProviders =
      registry.get(serverEnvironment.providersValueAtom(target.environmentId)) ??
      EMPTY_SERVER_PROVIDERS;
    const rawProvider = rawProviders.find((entry) => entry.instanceId === pick.instanceId);
    if (rawProvider?.driver === "coral") {
      const cwd =
        thread.worktreePath ??
        registry
          .get(environmentProjects.projectsAtom)
          .find(
            (project) =>
              project.environmentId === thread.environmentId && project.id === thread.projectId,
          )?.workspaceRoot ??
        null;
      const provider = resolveProvidersForCwd(rawProviders, cwd).find(
        (entry) => entry.instanceId === pick.instanceId,
      );
      const projection = registry.get(environmentThreadDetails.threadAtom(target))?.projection;
      const mismatch = getCoralModelFitMismatch({
        provider,
        cwd,
        projection,
        targetSelection: pick,
      });
      if (mismatch !== null) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            ...formatCoralModelFitWarning(mismatch, m, getLocale()),
          }),
        );
        return;
      }
    }
    const result = await setModelSelection({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, modelSelection: pick },
    });
    if (result._tag === "Success") {
      useComposerDraftStore.getState().releaseModelSelection(target, pick);
    } else if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Could not apply model selection")),
          description: m(
            msg`This model pick was not saved. ${{ detail: thrownErrorMessage(error, m) ?? m(msg("Try again.")) }}`,
          ),
        }),
      );
    }
  };
}

import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ScopedProjectRef } from "@456code/contracts/environment";
import { DEFAULT_SERVER_SETTINGS } from "@456code/contracts/settings";
import { resolveNewThreadEnvMode, resolveProjectSettings } from "@456code/shared/projectSettings";

import type { DraftSessionState } from "../composerDraftStore";
import { readProject, readThreadShells } from "../state/entities";
import { readEnvironment } from "../state/environments";
import { readUnloadedThreadCount } from "../state/olderSettledShelf";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "../state/server";
import { resolveNewDraftStartFromOrigin } from "./chatThreadActions";

/** A just-paired project can appear before its machine's settings do. */
function waitForServerConfig(environmentId: EnvironmentId, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      unsubscribe();
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const unsubscribe = appAtomRegistry.subscribe(environmentServerConfigsAtom, (configs) => {
      if (configs.has(environmentId)) finish();
    });
    signal.addEventListener("abort", finish);
    if (signal.aborted || appAtomRegistry.get(environmentServerConfigsAtom).has(environmentId)) {
      finish();
    }
  });
}

async function newThreadWorkspace(projectRef: ScopedProjectRef, signal: AbortSignal) {
  await waitForServerConfig(projectRef.environmentId, signal);
  const project = readProject(projectRef);
  const serverConfig = readEnvironment(projectRef.environmentId)?.serverConfig;
  const projectSettings = resolveProjectSettings(
    serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
    projectRef.projectId,
  );
  const envMode = resolveNewThreadEnvMode({
    projectSettings,
    workspaceRoot: project?.workspaceRoot ?? null,
    newProjectsRoot: serverConfig?.newProjectsRoot,
    projectHasThreads:
      readThreadShells().some(
        (thread) =>
          thread.environmentId === projectRef.environmentId &&
          thread.projectId === projectRef.projectId,
      ) ||
      readUnloadedThreadCount(
        [{ environmentId: projectRef.environmentId, id: projectRef.projectId }],
        [],
      ) > 0,
  });
  return {
    envMode,
    startFromOrigin: resolveNewDraftStartFromOrigin({
      envMode,
      newWorktreesStartFromOrigin: projectSettings.settings.newWorktreesStartFromOrigin,
    }),
  };
}

/**
 * The workspace for a draft moving to another project or machine: the default a new thread
 * there starts with, unless the user chose one, which carries over.
 */
export async function retargetDraftWorkspace(
  draft: Pick<DraftSessionState, "workspaceExplicit" | "worktreePath">,
  projectRef: ScopedProjectRef,
  signal: AbortSignal,
): Promise<{ envMode?: DraftSessionState["envMode"]; startFromOrigin?: boolean }> {
  return draft.workspaceExplicit || draft.worktreePath !== null
    ? {}
    : newThreadWorkspace(projectRef, signal);
}

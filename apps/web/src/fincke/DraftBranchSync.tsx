// apps/web/src/fincke/DraftBranchSync.tsx
// keeps a draft's recorded branch in step with the checkout it will run in

import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@456code/client-runtime/environment";
import { isScratchProject } from "@456code/client-runtime/state/projects";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { ServerConfig } from "@456code/contracts/server";
import { useEffect, useEffectEvent } from "react";

import {
  persistDraftBranch,
  RUNNING_SOURCE_CONTROL_ACTIONS,
} from "../components/GitActionsControl";
import { resolveLiveThreadBranchUpdate } from "../components/GitActionsControl.logic";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { useProject, useQuietThreadShell } from "../state/entities";
import { useProjectClone } from "../state/projectClones";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useSourceControlActionRunning } from "../state/sourceControlActions";
import { vcsEnvironment } from "../state/vcs";

// undefined until the config loads
const selectScratchWorkspaceRoot = (config: ServerConfig | null) =>
  config === null ? undefined : (config.scratchWorkspaceRoot ?? null);

export function DraftBranchSync(props: {
  gitCwd: string | null;
  threadRef: ScopedThreadRef;
  draftId?: DraftId | undefined;
}) {
  const { gitCwd, threadRef } = props;
  const { environmentId } = threadRef;
  const draftTarget = props.draftId ?? threadRef;
  const draft = useComposerDraftStore((store) => store.getDraftThread(draftTarget));
  const hasServerThread = useQuietThreadShell(threadRef) !== null;
  const projectRef = draft ? scopeProjectRef(draft.environmentId, draft.projectId) : null;
  const project = useProject(projectRef);
  const projectClone = useProjectClone(projectRef);
  const scratchWorkspaceRoot = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    selectScratchWorkspaceRoot,
  );
  const isGitActionRunning = useSourceControlActionRunning(
    { environmentId, cwd: gitCwd },
    RUNNING_SOURCE_CONTROL_ACTIONS,
  );
  // a "No project" folder can sit inside an unrelated repository, & it looks like any other
  // folder until the config & project load
  const ownsCheckout =
    project !== null &&
    scratchWorkspaceRoot !== undefined &&
    !isScratchProject(project, scratchWorkspaceRoot);
  const { data: gitStatus } = useEnvironmentQuery(
    ownsCheckout && gitCwd !== null
      ? vcsEnvironment.status({ environmentId, input: { cwd: gitCwd } })
      : null,
  );
  const isSelectingWorktreeBase = draft?.envMode === "worktree" && draft.worktreePath === null;
  // until a clone finishes, the status names an unborn HEAD the repository may never have
  const isProjectCloning = projectClone !== null && projectClone.phase !== "done";
  const isHeld =
    hasServerThread || isGitActionRunning || isSelectingWorktreeBase || isProjectCloning;
  const draftBranch = draft?.branch ?? null;

  const persistLiveBranch = useEffectEvent((branch: string | null) => {
    if (draft) persistDraftBranch(draftTarget, draft, branch);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists the draft's branch when the live git status subscription reports a different one
  useEffect(() => {
    if (isHeld) return;
    const update = resolveLiveThreadBranchUpdate({ threadBranch: draftBranch, gitStatus });
    if (update) persistLiveBranch(update.branch);
  }, [draftBranch, gitStatus, isHeld]);

  return null;
}

import { isScratchProject } from "@456code/client-runtime/state/projects";
import type { EnvironmentProject } from "@456code/client-runtime/state/shell";
import { DEFAULT_SERVER_SETTINGS } from "@456code/contracts/settings";
import { resolveNewThreadEnvMode, resolveProjectSettings } from "@456code/shared/projectSettings";

import { useEnvironmentServerConfig } from "../../state/entities";
import { useProjectHasThreads } from "../../state/project-has-threads";

/**
 * A project's new-task defaults, resolved from its server's settings. The
 * new-task flow and the home pending-drafts list both read the default
 * workspace mode here, so a draft that never picked one shows what it sends.
 * Every read is a shared per-environment or per-project atom.
 */
export function useNewTaskProjectDefaults(project: EnvironmentProject | null) {
  const serverConfig = useEnvironmentServerConfig(project?.environmentId ?? null);
  const isScratch =
    project !== null && isScratchProject(project, serverConfig?.scratchWorkspaceRoot);
  const projectSettings = resolveProjectSettings(
    serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
    project?.id ?? null,
  );
  const projectHasThreads = useProjectHasThreads(project);
  const defaultWorkspaceMode = isScratch
    ? "local"
    : resolveNewThreadEnvMode({
        projectSettings,
        workspaceRoot: project?.workspaceRoot ?? null,
        newProjectsRoot: serverConfig?.newProjectsRoot,
        projectHasThreads,
      });
  return {
    serverConfig,
    isScratch,
    projectSettings,
    defaultWorkspaceMode,
  };
}

// apps/mobile/src/features/pull-requests/useOpenPullRequestReference.ts
// resolve a pasted URL or a number in the selected project's checkout
import { resolveChangeRequestLinkTarget } from "@456code/client-runtime/change-request-links";
import {
  parsePullRequestReference,
  pullRequestLinkProject,
} from "@456code/client-runtime/pull-request-link-input";
import { parsePullRequestAnchor } from "@456code/shared/pullRequestAnchor";
import { Keyboard } from "react-native";

import { appAtomRegistry } from "../../state/atom-registry";
import { useProjects } from "../../state/entities";
import { environmentServerConfigsAtom } from "../../state/server";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { usePullRequestListControls } from "./usePullRequestListControls";

/** A pull request URL submitted in the list search opens it, as a tap on that link would. */
export function useOpenPullRequestReference() {
  const projects = useProjects();
  const list = usePullRequestListControls();
  const scope = list.controlsFor(list.environmentId);
  const selectDetail = useSelectWorkspaceDetail();
  return (query: string) => {
    const parsed = parsePullRequestReference(query);
    if (parsed === null) return false;
    const selected = projects.find(
      (project) =>
        project.id === scope.projectId && project.environmentId === scope.projectEnvironmentId,
    );
    const reference = /^\d+$/.test(parsed)
      ? (pullRequestLinkProject(selected?.repositoryIdentity)?.webUrl(Number(parsed)) ?? null)
      : parsed;
    if (reference === null) return false;
    const serverConfigs = appAtomRegistry.get(environmentServerConfigsAtom);
    const target = resolveChangeRequestLinkTarget({
      url: reference,
      projects: projects.filter(
        (project) => list.environmentId === null || project.environmentId === list.environmentId,
      ),
      projectId: selected?.id,
      environmentId: selected?.environmentId,
      configLoaded: (environmentId) => serverConfigs.has(environmentId),
      lendHostProject: true,
    });
    if (target === null) return false;
    Keyboard.dismiss();
    selectDetail({
      name: "PullRequest",
      params: {
        environmentId: String(target.project.environmentId),
        projectId: String(target.project.id),
        repository: target.repository,
        number: target.number,
        ...(target.host === undefined ? {} : { host: target.host }),
        ...(parsePullRequestAnchor(reference) === null
          ? {}
          : { navigationUrl: reference, navigationId: Date.now() }),
      },
    });
    return true;
  };
}

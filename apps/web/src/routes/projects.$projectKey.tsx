import { selectProjectGroupingSettings } from "@456code/client-runtime/state/project-grouping";
import { deadlineAfter } from "@456code/client-runtime/clock";
import { Link, Navigate, createFileRoute, redirect } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { GoHomeButton, HostRecoveryPage, HostRecoveryPending } from "../components/HostRecovery";
import { useSettingsProjectGroups } from "../components/settings/useSettingsProjectGroups";
import { Button } from "../components/ui/button";
import { useDeadlinePassed } from "../hooks/useDeadline";
import { getClientSettings } from "../hooks/useSettings";
import { buildSidebarProjectSnapshots } from "../sidebarProjectGrouping";
import { readProjects, useAllEnvironmentShellsBootstrapped } from "../state/entities";
import { readPrimaryEnvironmentId, useEnvironments } from "../state/environments";

const PROJECT_LOOKUP_TIMEOUT_MS = 5_000;

const projectSettingsTarget = (projectKey: string) =>
  ({
    to: "/settings/projects",
    search: { project: projectKey, machine: undefined },
    replace: true,
  }) as const;

function isLoadedProject(projectKey: string): boolean {
  // The sidebars link to the grouped scratch project too, which Settings lists one by one.
  return [false, true].some((groupScratchProjects) =>
    buildSidebarProjectSnapshots({
      projects: readProjects(),
      settings: selectProjectGroupingSettings(getClientSettings()),
      groupScratchProjects,
      primaryEnvironmentId: readPrimaryEnvironmentId(),
      resolveEnvironmentLabel: () => null,
    }).some((group) => group.projectKey === projectKey),
  );
}

export const Route = createFileRoute("/projects/$projectKey")({
  beforeLoad: async ({ context, params }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
    // Redirect before anything renders, so the thread open under Settings stays mounted.
    if (isLoadedProject(params.projectKey)) {
      throw redirect(projectSettingsTarget(params.projectKey));
    }
  },
  component: ProjectLinkRouteView,
});

function ProjectLinkRouteView() {
  const gt = useGT();
  const { projectKey } = Route.useParams();
  const known = useSettingsProjectGroups().some((group) => group.projectKey === projectKey);
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const { environments } = useEnvironments();
  const [deadline] = useState(() => deadlineAfter(PROJECT_LOOKUP_TIMEOUT_MS));
  const timedOut = useDeadlinePassed(deadline);
  if (known) return <Navigate {...projectSettingsTarget(projectKey)} />;
  if (!bootstrapped && !timedOut) {
    return <HostRecoveryPending label={gt`Looking for this project…`} />;
  }
  // Every host counts here, even a laptop that is usually asleep: the link may be about it.
  const unchecked = environments.filter(({ connection }) => connection.phase !== "connected");
  const provenMissing = bootstrapped && unchecked.length === 0;
  return (
    <HostRecoveryPage
      title={provenMissing ? gt`This project is no longer available` : gt`Can't find this project`}
      description={
        provenMissing
          ? gt`None of your hosts has it. It may have been removed, or the link may come from a device that groups projects differently.`
          : gt`It may be on a host that isn't connected. This page opens the project as soon as its host answers.`
      }
      hosts={unchecked}
    >
      <Button
        size="sm"
        render={
          <Link
            to="/settings/projects"
            search={{ project: undefined, machine: undefined }}
            replace
          />
        }
      >
        <T>All projects</T>
      </Button>
      <GoHomeButton />
    </HostRecoveryPage>
  );
}

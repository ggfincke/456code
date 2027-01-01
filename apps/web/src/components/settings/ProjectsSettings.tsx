import { GitSettingsLinks } from "./settings-links";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import { EnvironmentId } from "@456code/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { FolderOpenIcon, FolderPlusIcon, LayersIcon, Trash2Icon } from "lucide-react";

import { openCommandPalette } from "../../commandPaletteBus";
import { useRemoveProjectMembers } from "../../hooks/useRemoveProjectMembers";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentsWithScope } from "../../state/session";
import { PageEmptyState } from "../PageEmptyState";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ProjectActionsSettings } from "./ProjectActionsSettings";
import { ProjectSettingsPanel } from "./ProjectSettingsPanel";
import { scopeProjectSettingsGroup } from "./ProjectSettingsPanel.logic";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import {
  ALL_ENVIRONMENTS_VALUE,
  ALL_PROJECTS_VALUE,
  countProjectDisplayNames,
  projectScopeMenuGroups,
  selectEnvironmentAxis,
  selectProjectAxis,
  settingsScopeProjectMachines,
} from "./settingsScopeAxis";
import { textDirection } from "~/textDirection";

export function ProjectsSettings() {
  const gt = useGT();
  const { search: value, scope, selectScope, groups } = useSettingsScope();
  const hasProjects = projectScopeMenuGroups(groups, value).length > 0;
  const addProject = (
    <Button size="sm" variant="outline" onClick={() => openCommandPalette({ open: "add-project" })}>
      <FolderPlusIcon />
      <T>Add project</T>
    </Button>
  );
  const unavailable =
    scope.kind === "unavailable" ? (
      <SettingsPageContainer>
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-muted-foreground">{scope.message}</p>
          <Button
            variant="outline"
            size="xs"
            onClick={() =>
              selectScope(
                scope.reason === "environment-missing"
                  ? {}
                  : selectProjectAxis(value, ALL_PROJECTS_VALUE),
              )
            }
          >
            <T>All projects</T>
          </Button>
          {value.machine || value.checkout ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => selectScope(selectEnvironmentAxis(value, ALL_ENVIRONMENTS_VALUE))}
            >
              <LayersIcon />
              <T>Show all environments</T>
            </Button>
          ) : null}
        </div>
        <ImportProjectsSection />
      </SettingsPageContainer>
    ) : null;
  // Keep the panel mounted so it can follow members when regrouping changes the project key.
  const projectScope =
    scope.kind === "project" ||
    scope.kind === "checkout" ||
    (scope.kind === "unavailable" &&
      (scope.reason === "project-missing" || scope.reason === "checkout-missing"));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {value.project && projectScope ? (
        <ProjectSettingsPanel
          projectKey={value.project}
          environmentId={value.machine ? EnvironmentId.make(value.machine) : null}
          checkoutKey={value.checkout ?? null}
          unavailable={unavailable}
        />
      ) : unavailable ? (
        unavailable
      ) : (
        <SettingsPageContainer>
          {hasProjects ? (
            <SettingsSection
              title={gt`Your projects`}
              variant="plain"
              headerAction={addProject}
              description={gt`Choose a project to manage its checkouts, actions and Git settings.`}
            >
              <ProjectList />
            </SettingsSection>
          ) : (
            <PageEmptyState
              icon={<FolderOpenIcon />}
              title={gt`No projects here`}
              description={gt`Add a project to manage its checkouts, actions and Git settings.`}
            >
              {addProject}
            </PageEmptyState>
          )}
          <GitSettingsLinks />
          <ProjectActionsSettings />
          <ImportProjectsSection />
        </SettingsPageContainer>
      )}
    </div>
  );
}

function ProjectList() {
  const gt = useGT();
  const { search, groups } = useSettingsScope();
  const { environments } = useEnvironments();
  const names = countProjectDisplayNames(projectScopeMenuGroups(groups, search));
  const removeProjectMembers = useRemoveProjectMembers();
  const editableIds = useEnvironmentsWithScope(
    groups.flatMap((group) => group.memberProjects),
    AuthOrchestrationOperateScope,
  );
  return (
    <SettingsScopeNotice
      inline
      target="project"
      renderProjectAction={(group) => {
        const members = group.memberProjects.filter(
          (member) => search.machine === undefined || member.environmentId === search.machine,
        );
        if (!members.every((member) => editableIds.has(member.environmentId))) return null;
        const scopedGroup = scopeProjectSettingsGroup(group, members);
        const name =
          (names.get(group.displayName) ?? 0) > 1
            ? [
                scopedGroup.displayName,
                ...settingsScopeProjectMachines(scopedGroup, environments),
                scopedGroup.workspaceRoot,
              ].join(" · ")
            : scopedGroup.displayName;
        return (
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-destructive"
                aria-label={gt`Remove ${{ name }}`}
                onClick={() =>
                  void removeProjectMembers(members, scopedGroup, group.memberProjects)
                }
              />
            }
            label={
              members.length < group.memberProjects.length
                ? gt`Remove checkout`
                : gt`Remove project`
            }
          >
            <Trash2Icon />
          </SharedTooltipTrigger>
        );
      }}
    />
  );
}

/** Environment-wide, so it follows each page state's own content. */
function ImportProjectsSection() {
  const gt = useGT();
  const { environment } = useSettingsScope();
  if (!environment) return null;
  const title = gt`Import projects and their threads`;
  return (
    <SettingsSection title={title} hideTitle>
      <SettingsRow
        title={title}
        description={<span dir={textDirection(environment.label)}>{environment.label}</span>}
        control={
          <Button
            size="sm"
            variant="outline"
            render={<Link to="/welcome" hash={`projects:${environment.environmentId}`} />}
          >
            <T context="verb, opens a page">Open</T>
          </Button>
        }
      />
    </SettingsSection>
  );
}

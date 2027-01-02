import { thrownErrorMessage } from "@456code/client-runtime/errors";
import { useComposerMenuState } from "../chat/useComposerMenuState";

import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { SidebarProjectGroupingMode } from "@456code/contracts/settings";
import { useEnvironmentsWithScope } from "../../state/session";
import { useProjectGroupUpdate, type ProjectGroupUpdate } from "../../hooks/useProjectGroupUpdate";
import { useRemoveProjectMembers } from "../../hooks/useRemoveProjectMembers";
import { Navigate, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { Trash2Icon } from "lucide-react";
import { lazy, Suspense, useRef, useState, type ReactNode } from "react";
import { T, useGT, useMessages, plural, part } from "gt-react";

import { persistClientSettingsUpdate, useClientSettings } from "../../hooks/useSettings";
import { derivePhysicalProjectKey } from "@456code/client-runtime/state/project-grouping";
import { SCRATCH_PROJECT_TITLE } from "@456code/client-runtime/state/scratch-project-title";
import {
  PROJECT_GROUPING_MODE_LABELS,
  withProjectGroupingOverride,
  type SidebarProjectGroupMember,
  type SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { refreshProjectFaviconUrl } from "../../state/assets";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import {
  canPickExternalProjectFavicon,
  ProjectFaviconPickerDialog,
} from "./ProjectFaviconPickerDialog";
import { ProjectActionsSettings } from "./ProjectActionsSettings";
import { GitSettingsLinks } from "./settings-links";
import { ProjectRepositoriesSettings } from "./ProjectRepositoriesSettings";
import { ProjectWorktreeLayoutSettings } from "./ProjectWorktreeLayoutSettings";
import {
  defaultProjectIcon,
  hasDefaultProjectIcon,
  projectGroupTitleNeedsUpdate,
  scopeProjectSettingsGroup,
} from "./ProjectSettingsPanel.logic";
import { useSettingsProjectGroups } from "./useSettingsProjectGroups";
import type { ScopedSettingsTarget } from "./scopedSettings";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import {
  ALL_PROJECTS_VALUE,
  selectCheckoutAxis,
  selectProjectAxis,
  settingsScopeEnvironmentLabel,
} from "./settingsScopeAxis";

const ProjectIconPickerDialog = lazy(() =>
  import("./ProjectIconPickerDialog").then((module) => ({
    default: module.ProjectIconPickerDialog,
  })),
);

function isGroupingSelection(value: unknown): value is SidebarProjectGroupingMode | "inherit" {
  return (
    value === "inherit" ||
    value === "repository" ||
    value === "repository_path" ||
    value === "separate"
  );
}

// Grouping overrides are client settings, so they stay editable without project write access.
function CheckoutGroupingSelect({ member }: { member: SidebarProjectGroupMember }) {
  const gt = useGT();
  const m = useMessages();
  const overrideKey = derivePhysicalProjectKey(member);
  const globalMode = useClientSettings((settings) => settings.sidebarProjectGroupingMode);
  const selection = useClientSettings(
    (settings) => settings.sidebarProjectGroupingOverrides?.[overrideKey] ?? "inherit",
  );
  return (
    <Select
      value={selection}
      onValueChange={(value) => {
        if (!isGroupingSelection(value)) return;
        persistClientSettingsUpdate((current) => ({
          ...current,
          sidebarProjectGroupingOverrides: withProjectGroupingOverride(
            current.sidebarProjectGroupingOverrides,
            overrideKey,
            value,
          ),
        })).catch((error) => {
          console.error("Failed to save checkout grouping rule", error);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Could not save grouping rule`,
              description:
                error instanceof Error
                  ? (thrownErrorMessage(error, m) ?? error.message)
                  : gt`An error occurred.`,
            }),
          );
        });
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={gt`Grouping rule for ${{ path: member.workspaceRoot }} on ${{
          environment: member.environmentLabel
            ? `${member.environmentLabel} (${member.environmentId})`
            : member.environmentId,
        }}`}
      >
        <SelectValue>
          {selection === "inherit"
            ? gt`Default (${{ mode: m(PROJECT_GROUPING_MODE_LABELS[globalMode]) }})`
            : m(PROJECT_GROUPING_MODE_LABELS[selection])}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        <SelectItem hideIndicator value="inherit">
          <T>Use global default</T>
        </SelectItem>
        <SelectItem hideIndicator value="repository">
          {m(PROJECT_GROUPING_MODE_LABELS.repository)}
        </SelectItem>
        <SelectItem hideIndicator value="repository_path">
          {m(PROJECT_GROUPING_MODE_LABELS.repository_path)}
        </SelectItem>
        <SelectItem hideIndicator value="separate">
          {m(PROJECT_GROUPING_MODE_LABELS.separate)}
        </SelectItem>
      </SelectPopup>
    </Select>
  );
}

function CheckoutGitDefaults({ target }: { target: ScopedSettingsTarget }) {
  const gt = useGT();
  const { settings, sources } = target;
  const autoPull = settings.defaultAutoPull ? gt`On` : gt`Off`;
  const remote = settings.newWorktreesStartFromOrigin ? gt`On` : gt`Off`;
  return (
    <>
      <span className="block">
        {sources.defaultAutoPull === "project"
          ? gt`Automatic pull · ${{ autoPull }} (project override)`
          : gt`Automatic pull · ${{ autoPull }} (inherited from host)`}
      </span>
      <span className="block">
        {sources.newWorktreesStartFromOrigin === "project"
          ? gt`Start from remote · ${{ remote }} (project override)`
          : gt`Start from remote · ${{ remote }} (inherited from host)`}
      </span>
    </>
  );
}

interface ProjectSelection {
  readonly key: string;
  readonly environmentId: EnvironmentId | null;
  readonly checkoutKey: string | null;
  readonly memberKeys: ReadonlyArray<string>;
}

function sameProjectSelection(a: ProjectSelection | null, b: ProjectSelection): boolean {
  return (
    a !== null &&
    a.key === b.key &&
    a.environmentId === b.environmentId &&
    a.checkoutKey === b.checkoutKey &&
    a.memberKeys.length === b.memberKeys.length &&
    a.memberKeys.every((key, index) => key === b.memberKeys[index])
  );
}

export function ProjectSettingsPanel({
  projectKey,
  environmentId = null,
  checkoutKey = null,
  unavailable,
}: {
  projectKey: string;
  environmentId?: EnvironmentId | null;
  checkoutKey?: string | null;
  unavailable?: ReactNode;
}) {
  const gt = useGT();
  const groups = useSettingsProjectGroups();
  const pathname = useLocation({ select: (location) => location.pathname });

  const selected = groups.find((group) => group.projectKey === projectKey) ?? null;
  const members =
    selected?.memberProjects.filter(
      (member) =>
        (environmentId === null || member.environmentId === environmentId) &&
        (checkoutKey === null || member.physicalProjectKey === checkoutKey),
    ) ?? [];

  // Retain group members so grouping-rule changes can follow the project to its new group.
  const [lastSelection, setLastSelection] = useState<ProjectSelection | null>(null);
  if (selected && members.length > 0) {
    const current: ProjectSelection = {
      key: selected.projectKey,
      environmentId,
      checkoutKey,
      memberKeys: members.map((member) => member.physicalProjectKey),
    };
    if (!sameProjectSelection(lastSelection, current)) setLastSelection(current);
  }

  const successor =
    members.length === 0 &&
    lastSelection?.key === projectKey &&
    lastSelection.environmentId === environmentId &&
    lastSelection.checkoutKey === checkoutKey
      ? groups.find((group) =>
          group.memberProjects.some((member) =>
            lastSelection.memberKeys.includes(member.physicalProjectKey),
          ),
        )
      : undefined;
  if (successor) {
    return (
      <Navigate
        to={pathname}
        search={{
          project: successor.projectKey,
          machine: environmentId ?? undefined,
          checkout: checkoutKey ?? undefined,
        }}
        replace
        hashScrollIntoView={false}
      />
    );
  }

  if ((!selected || members.length === 0) && unavailable != null) return unavailable;

  if (!selected) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
        {groups.length === 0
          ? gt`Add a project from the sidebar to configure it here.`
          : gt`This project is no longer available.`}
      </div>
    );
  }
  if (members.length === 0)
    return (
      <p className="p-8 text-sm text-muted-foreground">
        <T>This checkout is no longer available in the selected project and environment.</T>
      </p>
    );
  const scopedGroup = scopeProjectSettingsGroup(selected, members);
  return (
    <ProjectDetail
      key={`${selected.projectKey}:${environmentId ?? "all"}:${checkoutKey ?? "all"}`}
      group={scopedGroup}
      allMembers={selected.memberProjects}
      hasOtherMembers={members.length < selected.memberProjects.length}
    />
  );
}

function ProjectDetail({
  group,
  allMembers,
  hasOtherMembers,
}: {
  group: SidebarProjectSnapshot;
  /** Pin and archive belong to the whole project, even when one machine is picked. */
  allMembers: ReadonlyArray<SidebarProjectGroupMember>;
  hasOtherMembers: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate({ from: "/settings" });
  const router = useRouter();
  const isViewingGroup = () =>
    router.state.location.pathname === "/settings/projects" &&
    router.state.location.search.project === group.projectKey;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const environmentById = new Map(
    environments.map((environment) => [environment.environmentId, environment]),
  );
  const editableIds = useEnvironmentsWithScope(allMembers, AuthOrchestrationOperateScope);
  const canEditGroup = group.memberProjects.every((member) =>
    editableIds.has(member.environmentId),
  );
  const filePickerProject =
    group.memberProjects.find(
      (member) => environmentById.get(member.environmentId)?.serverConfig != null,
    ) ?? group.memberProjects[0]!;
  const removeProjectMembers = useRemoveProjectMembers();
  const projectNameEditedRef = useRef(false);

  const faviconPath = group.faviconPath ?? null;
  const projectIcon = group.projectIcon ?? null;
  const pickProjectFavicon =
    typeof window !== "undefined" &&
    group.memberProjects.every(
      (member) =>
        member.environmentId === primaryEnvironmentId &&
        canPickExternalProjectFavicon(member.workspaceRoot, navigator.platform),
    )
      ? window.desktopBridge?.pickProjectFavicon
      : undefined;

  const { updateProjectGroup, canOrganizeProjectGroup } = useProjectGroupUpdate();
  const updateAllMembers = (
    input: ProjectGroupUpdate | ((member: SidebarProjectGroupMember) => ProjectGroupUpdate),
    failureTitle: string,
  ) => updateProjectGroup(group.memberProjects, input, failureTitle);
  const canOrganize =
    allMembers.every((member) => editableIds.has(member.environmentId)) &&
    canOrganizeProjectGroup(allMembers);
  const [isOrganizing, setIsOrganizing] = useState(false);
  const organize = async (input: ProjectGroupUpdate, failureTitle: string) => {
    setIsOrganizing(true);
    await updateProjectGroup(allMembers, input, failureTitle);
    setIsOrganizing(false);
  };

  const renameGroup = async (input: HTMLInputElement, wasEdited: boolean) => {
    const title = input.value.trim();
    if (!title) {
      input.value = group.displayName;
      toastManager.add({ type: "warning", title: gt`Project title cannot be empty` });
      return;
    }
    if (!projectGroupTitleNeedsUpdate(group.memberProjects, title, wasEdited)) return;
    await updateAllMembers({ title }, gt`Failed to rename project`);
  };

  const [faviconPickerOpen, setFaviconPickerOpen] = useComposerMenuState(!canEditGroup);
  const [iconPickerOpen, setIconPickerOpen] = useComposerMenuState(!canEditGroup);
  const [isSavingFavicon, setIsSavingFavicon] = useState(false);
  const savingFaviconRef = useRef(false);
  const setProjectIcon = async (input: Parameters<typeof updateAllMembers>[0]) => {
    if (savingFaviconRef.current) return;
    savingFaviconRef.current = true;
    setIsSavingFavicon(true);
    await updateAllMembers(input, gt`Failed to update project icon`);
    for (const member of group.memberProjects) {
      const update = typeof input === "function" ? input(member) : input;
      if (update.faviconPath === undefined || update.projectIcon) continue;
      refreshProjectFaviconUrl({
        environmentId: member.environmentId,
        cwd: member.workspaceRoot,
        faviconPath: update.faviconPath,
      });
    }
    savingFaviconRef.current = false;
    setIsSavingFavicon(false);
  };

  const hasMultipleCheckouts = group.memberProjects.length > 1;
  const canResetScratchTitle =
    group.memberProjects.every((member) => member.isScratch) &&
    group.memberProjects.some((member) => member.title !== SCRATCH_PROJECT_TITLE);

  const removeMembers = async (members: ReadonlyArray<SidebarProjectGroupMember>) => {
    if ((await removeProjectMembers(members, group, allMembers)) && isViewingGroup()) {
      void navigate({
        to: "/settings/projects",
        search: ({ machine }) => ({ project: undefined, machine, checkout: undefined }),
        replace: true,
      });
    }
  };

  const context = useOptionalSettingsScope();
  const checkoutChoices = (
    <SettingsSection
      title={gt`Checkouts`}
      description={gt`Change these defaults under Git below. Grouping rules apply on this device and can move a checkout to another sidebar project.`}
    >
      {group.memberProjects.map((member) => {
        const environment = environmentById.get(member.environmentId);
        const host = environment
          ? settingsScopeEnvironmentLabel(environment, environments)
          : member.environmentId;
        const target = context?.targets.find(
          (entry) => entry.environmentId === member.environmentId && entry.projectId === member.id,
        );
        const repeatedPath = group.memberProjects.some(
          (other) => other !== member && other.workspaceRoot === member.workspaceRoot,
        );
        return (
          <SettingsRow
            key={member.physicalProjectKey}
            title={<bdi className="wrap-anywhere">{host}</bdi>}
            description={
              <span dir="ltr" className="block wrap-anywhere font-mono">
                {member.workspaceRoot}
              </span>
            }
            status={
              target ? (
                <CheckoutGitDefaults target={target} />
              ) : context ? (
                gt`Git settings unavailable`
              ) : null
            }
            control={
              <div className="flex w-full min-w-0 flex-wrap items-center gap-2 @min-[32rem]/settings-row:w-auto">
                <div className="min-w-40 flex-1 @min-[32rem]/settings-row:w-48 @min-[32rem]/settings-row:flex-none">
                  <CheckoutGroupingSelect member={member} />
                </div>
                {hasMultipleCheckouts ? (
                  <>
                    {context ? (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={gt`Select checkout ${{ path: member.workspaceRoot }} on ${{ host }}`}
                        onClick={() =>
                          context.selectScope(selectCheckoutAxis(context.search, member))
                        }
                      >
                        <T context="verb, selects a checkout">Select</T>
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="destructive-outline"
                      disabled={!editableIds.has(member.environmentId)}
                      onClick={() => void removeMembers([member])}
                      aria-label={
                        repeatedPath
                          ? gt`Remove checkout ${{ path: member.workspaceRoot }} on ${{ host }}`
                          : gt`Remove checkout ${{ path: member.workspaceRoot }}`
                      }
                    >
                      {gt({ context: "verb, removes a checkout" })`Remove`}
                    </Button>
                  </>
                ) : null}
              </div>
            }
          />
        );
      })}
    </SettingsSection>
  );

  return (
    <>
      <SettingsPageContainer className="gap-6">
        <SettingsSection
          id="project-overview"
          title={group.displayName}
          headerAction={
            context ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  context.selectScope(selectProjectAxis(context.search, ALL_PROJECTS_VALUE))
                }
              >
                <T>All projects</T>
              </Button>
            ) : null
          }
        >
          {!canEditGroup ? (
            <p className="px-3 py-2 text-sm text-muted-foreground sm:px-4">
              {group.memberProjects.length > 1
                ? gt`Shared settings require permission to change every checkout in this group.`
                : gt`This connection cannot change this project.`}
            </p>
          ) : null}
          <SettingsRow
            title={gt`Name`}
            description={
              hasOtherMembers
                ? gt`Name and icon changes apply only to the selected checkouts. Pin and archive affect the whole project.`
                : gt`The shared name for this project group in the sidebar and thread lists.`
            }
            resetAction={
              canResetScratchTitle ? (
                <SettingResetButton
                  ariaLabel={gt`Reset project name to default`}
                  disabled={!canEditGroup}
                  onClick={() =>
                    void updateAllMembers(
                      { title: SCRATCH_PROJECT_TITLE },
                      gt`Failed to rename project`,
                    )
                  }
                />
              ) : null
            }
            control={
              <Input
                key={`${group.projectKey}:${group.displayName}`}
                size="sm"
                className="w-full sm:w-64"
                aria-label={gt`Project name`}
                disabled={!canEditGroup}
                defaultValue={group.displayName}
                onChange={() => {
                  projectNameEditedRef.current = true;
                }}
                onBlur={(event) => {
                  const wasEdited = projectNameEditedRef.current;
                  projectNameEditedRef.current = false;
                  void renameGroup(event.currentTarget, wasEdited);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Escape" && projectNameEditedRef.current) {
                    event.preventDefault();
                    event.stopPropagation();
                    projectNameEditedRef.current = false;
                    event.currentTarget.value = group.displayName;
                  }
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            }
          />
          <SettingsRow
            title={gt`Project icon`}
            description={
              projectIcon?.kind === "lucide"
                ? `${projectIcon.name} · ${projectIcon.color}`
                : projectIcon?.kind === "monogram"
                  ? `${projectIcon.text} · ${projectIcon.color}`
                  : projectIcon?.kind === "emoji"
                    ? projectIcon.emoji
                    : (faviconPath ?? gt`Automatic`)
            }
            resetAction={
              group.memberProjects.some((member) => !hasDefaultProjectIcon(member)) ? (
                <SettingResetButton
                  ariaLabel={gt`Reset project icon to default`}
                  disabled={isSavingFavicon || !canEditGroup}
                  onClick={() => void setProjectIcon(defaultProjectIcon)}
                />
              ) : null
            }
            control={
              <div className="flex items-center gap-2">
                <ProjectFavicon project={group} className="size-6" />
                <Button
                  size="sm"
                  variant="outline"
                  type="button"
                  aria-label={gt`Choose a project icon`}
                  disabled={isSavingFavicon || !canEditGroup}
                  onClick={() => setIconPickerOpen(true)}
                >
                  <T>Choose icon</T>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  type="button"
                  aria-label={gt`Choose a project icon file`}
                  disabled={isSavingFavicon || !canEditGroup}
                  onClick={() => setFaviconPickerOpen(true)}
                >
                  <T>Choose file</T>
                </Button>
              </div>
            }
          />
          {canOrganize ? (
            <>
              <SettingsRow
                title={gt`Pin`}
                description={gt`Pinned projects come first in project pickers.`}
                control={
                  <Switch
                    checked={group.pinned}
                    disabled={isOrganizing}
                    onCheckedChange={(checked) =>
                      void organize(
                        { pinned: Boolean(checked) },
                        checked ? gt`Failed to pin project` : gt`Failed to unpin project`,
                      )
                    }
                    aria-label={gt`Pin project`}
                  />
                }
              />
              <SettingsRow
                title={gt`Archive`}
                description={
                  group.archived
                    ? gt`Hidden from project pickers. Threads and files are kept.`
                    : gt`Hides the project from project pickers. Threads and files are kept.`
                }
                control={
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isOrganizing}
                    onClick={() =>
                      void organize(
                        { archived: !group.archived },
                        group.archived
                          ? gt`Failed to unarchive project`
                          : gt`Failed to archive project`,
                      )
                    }
                  >
                    {group.archived
                      ? gt`Unarchive`
                      : gt({ context: "verb, archives a project" })`Archive`}
                  </Button>
                }
              />
            </>
          ) : null}
        </SettingsSection>
        {checkoutChoices}
        <GitSettingsLinks />
        <ProjectActionsSettings />
        <ProjectRepositoriesSettings members={group.memberProjects} />
        <ProjectWorktreeLayoutSettings members={group.memberProjects} />
        <SettingsSection title={gt`Danger`}>
          <SettingsRow
            title={
              hasOtherMembers
                ? gt`Remove checkout`
                : group.memberProjects.length > 1
                  ? gt`Remove this project everywhere`
                  : gt`Remove project`
            }
            description={
              hasOtherMembers
                ? gt`Deletes only the selected checkout entries and their threads. Other checkouts and files on disk are kept.`
                : group.memberProjects.length > 1
                  ? gt`${plural(
                      { count: group.memberProjects.length },
                      {
                        other: part`Deletes all ${{ count: group.memberProjects.length }} checkout entries and their threads on every machine. Files on disk are not touched.`,
                      },
                    )}`
                  : gt`Deletes the project entry and its threads. Files on disk are not touched.`
            }
            control={
              <Button
                size="sm"
                variant="destructive-outline"
                disabled={!canEditGroup}
                onClick={() => void removeMembers(group.memberProjects)}
              >
                <Trash2Icon />
                {hasOtherMembers
                  ? gt`Remove checkout`
                  : group.memberProjects.length > 1
                    ? gt`Remove all entries`
                    : gt`Remove project`}
              </Button>
            }
          />
        </SettingsSection>
      </SettingsPageContainer>

      <ProjectFaviconPickerDialog
        key={`${filePickerProject.environmentId}:${filePickerProject.workspaceRoot}:${faviconPickerOpen}`}
        cwd={filePickerProject.workspaceRoot}
        environmentId={filePickerProject.environmentId}
        onOpenChange={setFaviconPickerOpen}
        {...(pickProjectFavicon
          ? { onPickExternal: () => pickProjectFavicon(filePickerProject.workspaceRoot) }
          : {})}
        onSelect={(path) => void setProjectIcon({ faviconPath: path, projectIcon: null })}
        open={faviconPickerOpen && canEditGroup}
        projectName={group.displayName}
      />
      {iconPickerOpen && canEditGroup ? (
        <Suspense fallback={null}>
          <ProjectIconPickerDialog
            current={projectIcon}
            projectName={group.title}
            open
            onOpenChange={setIconPickerOpen}
            onSelect={(icon) => void setProjectIcon({ faviconPath: null, projectIcon: icon })}
          />
        </Suspense>
      ) : null}
    </>
  );
}

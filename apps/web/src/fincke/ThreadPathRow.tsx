// apps/web/src/fincke/ThreadPathRow.tsx
// shows the current checkout and thread origin, keeping the project inline on phones
import { resolveCheckoutBranch } from "@456code/client-runtime/checkout-branch";
import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@456code/client-runtime/environment";
import { projectHasReadyProvider } from "@456code/client-runtime/state/new-thread-project";
import {
  pickableProjectGroups,
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@456code/client-runtime/state/project-grouping";
import { scratchProjectDefaultLabel } from "@456code/client-runtime/state/scratch-project-title";
import type { EnvironmentProject } from "@456code/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { VcsStatusResult } from "@456code/contracts/git";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderPlusIcon,
  GitBranchIcon,
  MonitorIcon,
} from "lucide-react";
import type { MouseEvent } from "react";

import { resolveBranchToolbarValue, type EnvMode } from "../components/BranchToolbar.logic";
import { openCommandPalette } from "../commandPaletteBus";
import { useSortedProjectGroups } from "../components/CommandPaletteLookups";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { Badge } from "../components/ui/badge";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { MiddleTruncate } from "../components/ui/middle-truncate";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useClientSettings } from "../hooks/useSettings";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { moveDraftToProject } from "../lib/moveDraftToProject";
import { cn } from "../lib/utils";
import { buildSidebarProjectPickerEntries } from "../sidebarProjectGrouping";
import { useProjects } from "../state/entities";
import {
  useEnvironmentLabel,
  useEnvironmentProviders,
  useEnvironments,
} from "../state/environments";
import { environmentIdsKey } from "../state/environmentAtomList";
import {
  environmentSessionStatesAtom,
  readEnvironmentScope,
  sessionHasScope,
} from "../state/session";
import { useProjectIconFallbacks } from "../state/projects";
import { useEnvironmentQuerySelector } from "../state/query";
import { vcsEnvironment } from "../state/vcs";
import { textDirection } from "../textDirection";
import { projectHueStyle } from "./projectHue";
import { useMiddleTabsStore } from "./middle-tabs";

export interface ThreadCheckoutProps {
  gitStatusCwd: string | null;
  envMode: EnvMode;
  activeWorktreePath: string | null;
  activeThreadBranch: string | null;
}

interface ThreadPathRowProps extends ThreadCheckoutProps {
  draftId?: DraftId | null;
  environmentId: EnvironmentId;
  activeProject: EnvironmentProject | null;
  onNewThreadInProject: (() => void) | undefined;
  originTitle: string | null;
  originDescription: string | null;
  onOpenOrigin: () => void;
  onOriginContextMenu: (event: MouseEvent) => void;
  linkOrigin: string | null;
}

function selectCheckoutBranch(result: AsyncResult.AsyncResult<VcsStatusResult, unknown>) {
  return resolveCheckoutBranch(
    AsyncResult.getOrElse(result, () => null),
    null,
  );
}

function PathSeparator() {
  return <ChevronRightIcon aria-hidden className="hidden size-3 shrink-0 md:block" />;
}

const PROJECT_CLASS =
  "inline-flex min-w-0 items-center gap-1.5 md:min-w-5 [html[data-theme-id=fincke-ocean]_&]:text-(--project-hue,var(--muted-foreground))";
const LINK_CLASS =
  "cursor-pointer rounded-sm transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function DraftProjects({ draftId, project }: { draftId: DraftId; project: EnvironmentProject }) {
  const gt = useGT();
  const openDraft = useNewThreadHandler();
  const { environments } = useEnvironments();
  const providers = useEnvironmentProviders();
  const hosts = new Map(environments.map((entry) => [entry.environmentId, entry.label] as const));
  const groups = useSortedProjectGroups(hosts);
  const sessions = useAtomValue(environmentSessionStatesAtom(environmentIdsKey([...hosts.keys()])));
  const allowed = new Set(
    environments.flatMap(({ environmentId }, index) =>
      sessionHasScope(sessions[index]!, AuthOrchestrationOperateScope) ? [environmentId] : [],
    ),
  );
  const entries = buildSidebarProjectPickerEntries({
    groups: pickableProjectGroups(groups),
    preferredProjectRef: scopeProjectRef(project.environmentId, project.id),
    hasReadyProvider: ({ environmentId, id }) => {
      const host = environments.find((entry) => entry.environmentId === environmentId);
      const available = providers.get(environmentId);
      return projectHasReadyProvider(
        host?.connection.phase === "connected" && allowed.has(environmentId),
        available && { ...host?.serverConfig, providers: available },
        id,
      );
    },
  });
  const blocked = useMiddleTabsStore((state) =>
    state.tabs.some(
      (tab) => tab.dirty && tab.target.kind === "draft" && tab.target.draftId === draftId,
    ),
  );
  const choose = (target: EnvironmentProject) => {
    const draft = useComposerDraftStore.getState().getDraftSession(draftId);
    if (
      blocked ||
      !draft ||
      draft.promotedTo ||
      draft.environmentId !== project.environmentId ||
      draft.projectId !== project.id ||
      !readEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope)
    )
      return;
    if (!readEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope)) return;
    if (!moveDraftToProject(draftId, target)) {
      const ref = scopeProjectRef(target.environmentId, target.id);
      void openDraft(ref, draft.group ? { group: draft.group } : undefined);
    }
  };
  return (
    <>
      {blocked ? (
        <MenuItem disabled>
          <T>Finish your edits before changing projects</T>
        </MenuItem>
      ) : null}
      {entries.map(({ group, targetProject, isPreferred }) => {
        const host = hosts.get(targetProject.environmentId) ?? targetProject.environmentId;
        const duplicate = entries.some(
          (other) =>
            other.group.projectKey !== group.projectKey &&
            other.group.displayName === group.displayName,
        );
        return (
          <MenuItem
            key={group.projectKey}
            disabled={blocked || isPreferred || !allowed.has(targetProject.environmentId)}
            onClick={() => choose(targetProject)}
          >
            <ProjectFavicon project={targetProject} defer className="size-3.5" />
            <span className="min-w-0 flex-1">
              <span className="block truncate" dir={textDirection(group.displayName)}>
                {group.displayName}
              </span>
              <span
                className="block text-xs wrap-anywhere whitespace-normal text-muted-foreground"
                dir="ltr"
              >
                <bdi>{host}</bdi>
                {duplicate ? ` · ${targetProject.workspaceRoot}` : null}
              </span>
            </span>
            {isPreferred ? <CheckIcon aria-hidden /> : null}
          </MenuItem>
        );
      })}
      <MenuItem
        disabled={blocked}
        onClick={() => openCommandPalette({ open: "add-project", draftId })}
      >
        <FolderPlusIcon aria-hidden />
        {gt`Add project`}
      </MenuItem>
    </>
  );
}

function PathProject({
  project,
  draftId,
  onNewThread,
}: {
  project: EnvironmentProject;
  draftId: DraftId | null;
  onNewThread: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const iconFallbacks = useProjectIconFallbacks(project, settings);
  const name =
    scratchProjectDefaultLabel(project, m) ??
    resolveProjectDisplayTitle(project, projects, settings);
  const label = gt`New thread in ${{ project: name }}`;
  const content = (
    <>
      <ProjectFavicon
        project={project}
        fallbackProjects={iconFallbacks}
        className="size-3.5 md:size-3.25"
      />
      <MiddleTruncate
        data-slot="workspace-breadcrumb-text"
        value={name}
        showTitle={false}
        variant="cap-aligned"
      />
    </>
  );
  if (draftId) {
    const choose = gt`Change draft project from ${{ name }}`;
    return (
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label={choose}
              style={projectHueStyle(project)}
              className={cn(PROJECT_CLASS, LINK_CLASS)}
            />
          }
        >
          {content}
          <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
        </MenuTrigger>
        <MenuPopup align="start" className="w-80">
          <DraftProjects draftId={draftId} project={project} />
        </MenuPopup>
      </Menu>
    );
  }
  return (
    <SharedTooltipTrigger
      render={
        onNewThread ? (
          <button
            type="button"
            aria-label={label}
            onClick={onNewThread}
            style={projectHueStyle(project)}
            className={cn(PROJECT_CLASS, LINK_CLASS)}
          />
        ) : (
          <span style={projectHueStyle(project)} className={PROJECT_CLASS} />
        )
      }
      label={onNewThread ? label : name}
    >
      {content}
    </SharedTooltipTrigger>
  );
}

export function ThreadPathRow(props: ThreadPathRowProps) {
  const gt = useGT();
  const { environmentId, gitStatusCwd, originTitle, originDescription, linkOrigin } = props;
  const host = useEnvironmentLabel(environmentId);
  const currentGitBranch = useEnvironmentQuerySelector(
    gitStatusCwd ? vcsEnvironment.status({ environmentId, input: { cwd: gitStatusCwd } }) : null,
    selectCheckoutBranch,
  );
  const branch =
    currentGitBranch &&
    resolveBranchToolbarValue({
      envMode: props.envMode,
      activeWorktreePath: props.activeWorktreePath,
      activeThreadBranch: props.activeThreadBranch,
      currentGitBranch,
    });
  return (
    <nav
      aria-label={gt`Thread breadcrumb`}
      className={cn(
        "flex min-w-0 items-center gap-1.5 overflow-clip text-sm text-muted-foreground md:order-last md:h-(--chat-path-row-height) md:shrink-0 md:bg-background md:px-4 md:text-xs",
        props.activeProject ? "max-md:mr-2 max-md:min-w-4 max-md:max-w-[40%]" : "max-md:hidden",
      )}
    >
      {host ? (
        <SharedTooltipTrigger
          render={<span className="hidden min-w-5 max-w-1/3 items-center gap-1.5 md:inline-flex" />}
          label={host}
        >
          <MonitorIcon aria-hidden className="size-3.25 shrink-0" />
          <span dir="auto" className="truncate">
            {host}
          </span>
        </SharedTooltipTrigger>
      ) : null}
      {host && props.activeProject ? <PathSeparator /> : null}
      {props.activeProject ? (
        <PathProject
          project={props.activeProject}
          draftId={props.draftId ?? null}
          onNewThread={props.onNewThreadInProject}
        />
      ) : null}
      {branch ? (
        <>
          {host || props.activeProject ? <PathSeparator /> : null}
          <SharedTooltipTrigger
            render={<span className="hidden min-w-5 items-center gap-1.5 md:inline-flex" />}
            label={<span dir="ltr">{branch}</span>}
          >
            <GitBranchIcon aria-hidden className="size-3.25 shrink-0" />
            <span dir="ltr" className="truncate text-foreground/80">
              {branch}
            </span>
          </SharedTooltipTrigger>
        </>
      ) : null}
      {originTitle !== null ? (
        <>
          {host || props.activeProject || branch ? <PathSeparator /> : null}
          <SharedTooltipTrigger
            render={
              <button
                type="button"
                aria-label={originDescription ?? originTitle}
                onClick={props.onOpenOrigin}
                onContextMenu={props.onOriginContextMenu}
                className={cn("hidden min-w-4 max-w-1/3 md:inline-flex", LINK_CLASS)}
                data-abandons-rename
              />
            }
            label={originDescription ?? originTitle}
          >
            <span dir={textDirection(originTitle)} className="truncate">
              {originTitle}
            </span>
          </SharedTooltipTrigger>
        </>
      ) : null}
      {linkOrigin ? (
        <SharedTooltipTrigger
          render={<Badge variant="info" size="sm" className="max-w-1/3 max-md:hidden" />}
          label={
            <T>
              Started by an agent on <Var>{linkOrigin}</Var> through a linked environment.
            </T>
          }
        >
          <span className="truncate">
            <T>
              From <Var>{linkOrigin}</Var>
            </T>
          </span>
        </SharedTooltipTrigger>
      ) : null}
    </nav>
  );
}

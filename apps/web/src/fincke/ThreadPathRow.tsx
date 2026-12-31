// apps/web/src/fincke/ThreadPathRow.tsx
// shows the current checkout and thread origin, keeping the project inline on phones
import { resolveCheckoutBranch } from "@456code/client-runtime/checkout-branch";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@456code/client-runtime/state/project-grouping";
import { scratchProjectDefaultLabel } from "@456code/client-runtime/state/scratch-project-title";
import type { EnvironmentProject } from "@456code/client-runtime/state/shell";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { VcsStatusResult } from "@456code/contracts/git";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages, Var } from "gt-react";
import { ChevronRightIcon, GitBranchIcon, MonitorIcon } from "lucide-react";
import type { MouseEvent } from "react";

import { resolveBranchToolbarValue, type EnvMode } from "../components/BranchToolbar.logic";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { Badge } from "../components/ui/badge";
import { MiddleTruncate } from "../components/ui/middle-truncate";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useClientSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { useProjects } from "../state/entities";
import { useEnvironmentLabel } from "../state/environments";
import { useProjectIconFallbacks } from "../state/projects";
import { useEnvironmentQuerySelector } from "../state/query";
import { vcsEnvironment } from "../state/vcs";
import { textDirection } from "../textDirection";
import { projectHueStyle } from "./projectHue";

export interface ThreadCheckoutProps {
  gitStatusCwd: string | null;
  envMode: EnvMode;
  activeWorktreePath: string | null;
  activeThreadBranch: string | null;
}

interface ThreadPathRowProps extends ThreadCheckoutProps {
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

function PathProject({
  project,
  onNewThread,
}: {
  project: EnvironmentProject;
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
        <PathProject project={props.activeProject} onNewThread={props.onNewThreadInProject} />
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

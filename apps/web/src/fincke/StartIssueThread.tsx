// apps/web/src/fincke/StartIssueThread.tsx
// the button that opens a new thread draft from an open issue, & its command palette rows
import { useAtomValue } from "@effect/atom-react";
import { isStandaloneIssueLink } from "@456code/client-runtime/issue-links";
import { issueDisplayKey } from "@456code/client-runtime/issue-presentation";
import { scopeProjectRef } from "@456code/client-runtime/environment";
import type { EnvironmentProject } from "@456code/client-runtime/state/models";
import { sessionDeniesScope } from "@456code/client-runtime/state/session";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import type { IssueDetail } from "@456code/contracts/issue";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react";
import { ChevronDownIcon, MessageSquarePlusIcon } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { writeHandoffToComposer } from "~/components/pullRequest/usePullRequestActions";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useProjects } from "~/state/entities";
import { environmentAtomList, environmentIdsKey } from "~/state/environmentAtomList";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { issueTrackerEnvironment } from "~/state/issueTrackers";
import { environmentSessionStatesAtom, sessionHasScope } from "~/state/session";
import { textDirection } from "~/textDirection";

import {
  buildStartIssueThreadTask,
  resolveIssueThreadStart,
  type IssueThreadChoice,
  type StartEnvironment,
} from "./start-issue-thread.logic";

const trackerListsAtom = environmentAtomList("start-issue-thread-trackers", (environmentId) =>
  issueTrackerEnvironment.connections({ environmentId, input: {} }),
);

function useStartEnvironments(issue: Pick<IssueDetail, "url">): ReadonlyArray<StartEnvironment> {
  const { environments } = useEnvironments();
  const connectedIds = useConnectedEnvironmentIds();
  const sessions = useAtomValue(
    environmentSessionStatesAtom(
      environmentIdsKey(environments.map(({ environmentId }) => environmentId)),
    ),
  );
  const standalone = isStandaloneIssueLink(issue.url);
  // reading the teams asks the tracker, so only hosts that could start the thread are read
  const readIds = standalone
    ? environments.flatMap(({ environmentId, serverConfig }, index) =>
        connectedIds.includes(environmentId) &&
        serverConfig?.environment.capabilities.issues === true &&
        sessionHasScope(sessions[index]!, AuthOrchestrationOperateScope)
          ? [environmentId]
          : [],
      )
    : [];
  const lists = useAtomValue(trackerListsAtom(environmentIdsKey(readIds)));
  return environments.map(({ environmentId, label }, index) => {
    const session = sessions[index]!;
    const list = lists[readIds.indexOf(environmentId)];
    return {
      environmentId,
      label,
      connected: connectedIds.includes(environmentId),
      access: sessionHasScope(session, AuthOrchestrationOperateScope)
        ? "granted"
        : sessionDeniesScope(session, AuthOrchestrationOperateScope)
          ? "denied"
          : "unknown",
      trackers:
        list === undefined
          ? null
          : AsyncResult.getOrElse(list, () => (list._tag === "Failure" ? "failed" : "pending")),
    };
  });
}

export interface LabeledIssueThreadChoice extends IssueThreadChoice {
  readonly checkout: string | null;
  readonly label: string;
}

function labelChoices(
  choices: ReadonlyArray<IssueThreadChoice>,
  projects: ReadonlyArray<EnvironmentProject>,
): ReadonlyArray<LabeledIssueThreadChoice> {
  const rows = choices.map((choice) => ({
    choice,
    label: `${choice.projectTitle} · ${choice.host}`,
    path: projects.find(
      (project) =>
        project.environmentId === choice.environmentId && project.id === choice.projectId,
    )?.workspaceRoot,
  }));
  return rows.map(({ choice, label, path }) => {
    const duplicates = rows.filter((row) => row.label === label && row.choice !== choice);
    if (!duplicates.length) return { ...choice, label, checkout: null };
    const checkout =
      !path || duplicates.some((row) => row.path === path)
        ? [path, choice.key].filter(Boolean).join(" · ")
        : path;
    return { ...choice, label: `${label} · ${checkout}`, checkout };
  });
}

/** What the command palette offers for the issue on screen: one row per project. */
export interface IssueThreadStarts {
  readonly issueKey: string;
  readonly issueLabel: string;
  readonly choices: ReadonlyArray<LabeledIssueThreadChoice>;
  readonly start: (choice: IssueThreadChoice) => void;
}

const published = new Map<symbol, IssueThreadStarts>();
const listeners = new Set<() => void>();
let snapshot: IssueThreadStarts | null = null;

const latestStarts = () => Array.from(published.values()).at(-1) ?? null;
const startsKey = (starts: IssueThreadStarts | null) =>
  starts && JSON.stringify([starts.issueKey, starts.issueLabel, starts.choices]);

function publish(owner: symbol, starts: IssueThreadStarts | null) {
  if (starts === null) published.delete(owner);
  else published.set(owner, starts);
  const latest = latestStarts();
  // the button renders often, so rows change only when what they say does
  if (startsKey(latest) === startsKey(snapshot)) return;
  snapshot = latest && { ...latest, start: (choice) => latestStarts()?.start(choice) };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Null while no open issue on screen can start a thread. The latest issue opened wins. */
export function useIssueThreadStarts(): IssueThreadStarts | null {
  return useSyncExternalStore(subscribe, () => snapshot);
}

export interface StartIssueThreadProps {
  /** The host and project the issue is read through, which need not own it. */
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly issue: IssueDetail;
}

/** Opens a draft with the issue in its message box. Nothing is sent. */
export function StartIssueThread(props: StartIssueThreadProps) {
  // moving to another state can close it, and a closed issue has nothing to start
  return props.issue.state.category === "open" ? <OpenIssueStart {...props} /> : null;
}

function OpenIssueStart({ environmentId, projectId, issue }: StartIssueThreadProps) {
  const gt = useGT();
  const newThread = useNewThreadHandler();
  const projects = useProjects();
  const environments = useStartEnvironments(issue);
  const [starting, setStarting] = useState(false);
  const [hintOpen, setHintOpen] = useState(false);
  const [owner] = useState(() => Symbol("issue"));
  const state = resolveIssueThreadStart({
    issue,
    shownIn: { environmentId, projectId },
    projects,
    environments,
  });

  const choices = state.kind === "ready" ? labelChoices(state.choices, projects) : null;
  const start = async (choice: IssueThreadChoice) => {
    if (starting || !choices?.some((current) => current.key === choice.key)) return;
    setStarting(true);
    // a draft that already holds text is left alone: the handler opens a fresh one beside it
    const opened = await newThread(scopeProjectRef(choice.environmentId, choice.projectId)).then(
      (result) => result,
      () => null,
    );
    setStarting(false);
    if (opened === null) {
      toastManager.add({
        type: "error",
        title: gt`Could not open a thread`,
        description: gt`Try again from the project.`,
      });
      return;
    }
    writeHandoffToComposer(opened.draftId, buildStartIssueThreadTask(issue));
    toastManager.add({
      type: "success",
      title: gt`Draft opened in ${{ project: choice.projectTitle }} on ${{ host: choice.host }}`,
      description: gt`The issue is in the message box. Read it over, then send.`,
    });
  };

  const issueLabel = `${issue.title} · ${issueDisplayKey(issue)}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the command palette lives outside this tree and offers what this button does
  useEffect(() => {
    publish(
      owner,
      choices && {
        issueKey: issue.displayKey,
        issueLabel,
        choices,
        start: (choice) => void start(choice),
      },
    );
  }, [owner, issue.displayKey, issueLabel, choices, start]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- takes the rows away with the button, not on every change of handlers
  useEffect(() => () => publish(owner, null), [owner]);

  if (state.kind === "hidden") return null;

  const label = gt`Start a thread`;
  const icon = <MessageSquarePlusIcon aria-hidden className="size-3.5" />;

  if (choices !== null && choices.length > 1) {
    return (
      <Menu>
        <MenuTrigger
          render={<Button size="xs" variant="outline" aria-disabled={starting || undefined} />}
        >
          {icon}
          {label}
          <ChevronDownIcon aria-hidden className="size-3" />
        </MenuTrigger>
        <MenuPopup align="start">
          {choices.map((choice) => (
            <MenuItem key={choice.key} aria-label={choice.label} onClick={() => void start(choice)}>
              <span className="min-w-0">
                <span className="block truncate" dir={textDirection(choice.projectTitle)}>
                  {choice.projectTitle}
                </span>
                <span className="block truncate text-xs text-muted-foreground" dir="auto">
                  {choice.host}
                </span>
                {choice.checkout ? (
                  <span
                    className="block max-w-sm font-mono text-xs wrap-anywhere whitespace-normal text-muted-foreground"
                    dir="ltr"
                  >
                    {choice.checkout}
                  </span>
                ) : null}
              </span>
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    );
  }

  const only = choices?.[0];
  const reason =
    state.kind === "checking"
      ? gt`Checking which project this issue belongs to...`
      : state.kind === "offline"
        ? gt`The project for this issue is on ${{ host: state.host }}, which is offline.`
        : state.kind === "unreadable"
          ? gt`Could not check which project on ${{ host: state.host }} this issue belongs to.`
          : state.kind === "no-project"
            ? isStandaloneIssueLink(issue.url)
              ? gt`No project on a connected host is linked to team ${{ team: issue.scope }}. Link one in Settings -> Source control & issues.`
              : gt`No project on a connected host uses ${{ repository: issue.scope }}. Add it as a project first.`
            : null;
  const hint =
    reason ??
    (only
      ? gt`Opens a draft in ${{ project: only.projectTitle }} on ${{ host: only.host }}`
      : label);
  const blocked = reason !== null || starting;
  return (
    <Tooltip open={hintOpen} onOpenChange={setHintOpen}>
      <TooltipTrigger
        closeOnClick={reason === null}
        render={
          <Button
            size="xs"
            variant="outline"
            // not disabled, which would keep the reason from a keyboard
            aria-disabled={blocked || undefined}
            aria-description={hint}
            onClick={() => {
              // touch has no hover, so a tap shows why
              if (reason !== null) setHintOpen(true);
              else if (only) void start(only);
            }}
          />
        }
      >
        {icon}
        {label}
      </TooltipTrigger>
      <TooltipPopup side="bottom" describesTrigger={false}>
        {hint}
      </TooltipPopup>
    </Tooltip>
  );
}

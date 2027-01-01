// apps/web/src/components/issue/IssueThreadLinks.tsx
// existing threads for this issue and host-scoped link actions
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@456code/client-runtime/state/runtime";
import { threadWokeAt } from "@456code/client-runtime/state/thread-settled";
import { visibleLinkedThreads } from "@456code/client-runtime/state/threads";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@456code/client-runtime/environment";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@456code/contracts/auth";
import type { EnvironmentId, ProjectId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import {
  threadIssueKeysEqual,
  type IssueDetail,
  type IssueRef,
  type ThreadIssueKey,
} from "@456code/contracts/issue";
import { Link2Icon, Link2OffIcon, MessagesSquareIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useMessages, msg, T, useGT } from "gt-react";
import { useRef, useState } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { requestConfirmDialog } from "~/confirmDialog";
import { SidebarStatusIcon, sidebarStatusKindForPill } from "~/fincke/SidebarStatusIcon";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { useConnectedEnvironmentIds, useEnvironmentLabel } from "~/state/environments";
import { orchestrationEnvironment } from "~/state/orchestration";
import { textDirection } from "~/textDirection";
import { useUiStateStore } from "~/uiStateStore";
import {
  useAnyEnvironmentHiding,
  useEnvironmentThreadRefs,
  useProject,
  useQuietThreadShell,
} from "~/state/entities";
import { issueEnvironment } from "~/state/issues";
import { environmentPresentations } from "~/state/presentation";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { environmentThreadShells, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";

import { resolveThreadLastVisitedAt, resolveThreadStatusPill } from "../Sidebar.logic";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { ThreadLinkPicker } from "../ThreadLinkPicker";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface IssueThreadLinksProps {
  environmentId: EnvironmentId;
  reference: IssueRef & { readonly host: string };
  issue: Pick<IssueDetail, "url" | "displayKey" | "title">;
  threadRef: ScopedThreadRef | null;
}

/** Everything before the issue in its address, which names the workspace on a shared tracker. */
function issueWorkspace(url: string): string {
  return url.split("/issue")[0]!.toLowerCase();
}

function LinkedThread({
  threadRef,
  projectId,
  duplicate,
  title,
  host,
  issueKey,
  issueUrl,
  pending,
  onUnlink,
}: {
  threadRef: ScopedThreadRef;
  projectId: ProjectId;
  duplicate: boolean;
  title: string;
  host: string | null;
  issueKey: ThreadIssueKey;
  issueUrl: string;
  pending: boolean;
  onUnlink: ((title: string) => void) | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const shell = useQuietThreadShell(threadRef);
  // older settled and archived threads can be absent from a live shell
  const lookup = useEnvironmentQuery(
    shell === null
      ? orchestrationEnvironment.threadLinkMetadata({
          environmentId: threadRef.environmentId,
          input: { threadIds: [threadRef.threadId] },
        })
      : null,
  );
  const metadata = lookup.data?.[threadRef.threadId];
  const project = useProject(
    duplicate
      ? scopeProjectRef(
          threadRef.environmentId,
          shell?.projectId ?? metadata?.projectId ?? projectId,
        )
      : null,
  );
  const checkout = duplicate ? (shell?.worktreePath ?? project?.workspaceRoot ?? projectId) : null;
  const context = [host, shell?.branch, checkout].filter(Boolean).join(" · ");
  const missing = shell === null && lookup.isSuccess && !lookup.isPending && !metadata;
  const name = shell?.title.trim() || metadata?.title.trim() || title.trim() || gt`Untitled thread`;
  const key = scopedThreadKey(threadRef);
  const visited = useUiStateStore((state) => state.threadLastVisitedAtById[key]);
  const nowMinute = useNowMinute();
  const status =
    shell &&
    resolveThreadStatusPill({
      thread: { ...shell, lastVisitedAt: resolveThreadLastVisitedAt(shell.lastVisitedAt, visited) },
      wokeAt: threadWokeAt(shell, { now: `${nowMinute}:00.000Z` }),
    });
  // another host's ENG-1 can belong to a different workspace, and only the link's address says so
  const link =
    host !== null && issueKey.tracker !== "github"
      ? shell?.issues?.find((existing) => threadIssueKeysEqual(existing, issueKey))
      : null;
  if (link && issueWorkspace(link.url) !== issueWorkspace(issueUrl)) return null;
  const canUnlink = !missing && link !== undefined;
  const content = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate" dir={textDirection(name)}>
          {name}
        </span>
        {context ? (
          <span
            dir="ltr"
            className={cn("block text-muted-foreground", duplicate ? "wrap-anywhere" : "truncate")}
          >
            {context}
          </span>
        ) : null}
      </span>
      {missing ? (
        <span>
          <T>Thread no longer exists</T>
        </span>
      ) : shell ? (
        <SidebarStatusIcon
          kind={status ? sidebarStatusKindForPill(status.label) : "idle"}
          label={status ? m(status.label) : gt`Idle`}
          colorClass={status?.colorClass ?? "text-muted-foreground"}
        />
      ) : (
        <span className="text-muted-foreground">
          <T>Status unknown</T>
        </span>
      )}
    </>
  );
  return (
    <div className="flex min-w-0 items-center gap-1 text-xs">
      {missing ? (
        <span className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-muted-foreground">
          {content}
        </span>
      ) : (
        <Link
          to="/$environmentId/$threadId"
          params={threadRef}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1.5 hover:bg-accent"
        >
          <MessagesSquareIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          {content}
        </Link>
      )}
      {canUnlink && onUnlink ? (
        <SharedTooltipTrigger
          label={gt`Unlink from thread`}
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={pending}
              aria-label={gt`Unlink from ${{ thread: name }}`}
              onClick={() => onUnlink(name)}
            />
          }
        >
          <Link2OffIcon aria-hidden className="size-3.5" />
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
}

// the list deduplicates issues by url, but each host owns its thread links
export function IssueThreadLinks(props: IssueThreadLinksProps) {
  const others = useConnectedEnvironmentIds().filter((id) => id !== props.environmentId);
  return (
    <>
      <HostThreadLinks {...props} hostId={props.environmentId} />
      {others.map((hostId) => (
        <HostThreadLinks key={hostId} {...props} hostId={hostId} />
      ))}
    </>
  );
}

function HostThreadLinks({
  environmentId: issueEnvironmentId,
  hostId: environmentId,
  reference,
  issue,
  threadRef,
}: IssueThreadLinksProps & { hostId: EnvironmentId }) {
  const m = useMessages();
  const gt = useGT();
  const view = useOwnerWindow();
  const local = environmentId === issueEnvironmentId;
  const host = useEnvironmentLabel(environmentId) ?? environmentId;
  const key = {
    tracker: reference.tracker,
    host: reference.host,
    scope: reference.scope,
    key: reference.key,
  };
  const current = useQuietThreadShell(
    local && threadRef?.environmentId === environmentId ? threadRef : null,
  );
  const linkedHere = current?.issues?.some((existing) => threadIssueKeysEqual(existing, key));
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const listsThreads = useAtomValue(
    environmentPresentations.serverConfigsAtom,
    (configs) => configs.get(environmentId)?.environment.capabilities.issueLinkedThreads === true,
  );
  const link = useAtomCommand(threadEnvironment.linkIssue, { reportFailure: false });
  const unlink = useAtomCommand(threadEnvironment.unlinkIssue, { reportFailure: false });
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const hidingAnywhere = useAnyEnvironmentHiding();
  const loadedThreadRefs = useEnvironmentThreadRefs(environmentId);
  const relationsAtom = issueEnvironment.linkedThreads({ environmentId, input: key });
  const relations = useEnvironmentQuery(listsThreads && canRead ? relationsAtom : null);
  // keep the rows in place during refresh
  const [lastRelations, setLastRelations] = useState(relations.data);
  if (relations.data !== null && relations.data !== lastRelations) {
    setLastRelations(relations.data);
  }
  const [pending, setPending] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const changeLink = async (threadId: ThreadId, removeFrom?: string) => {
    if (pending || !canOperate) return;
    setPending(true);
    const remove = removeFrom !== undefined;
    if (
      remove &&
      !(await requestConfirmDialog(
        gt`Unlink ${{ issue: issue.displayKey }} from “${{ thread: removeFrom }}” on ${{ host }}?`,
        { variant: "destructive", confirmLabel: gt`Unlink` },
        view,
      ))
    ) {
      setPending(false);
      return;
    }
    const result = await (remove
      ? unlink({ environmentId, input: { threadId, ...key } })
      : link({
          environmentId,
          input: {
            threadId,
            ...key,
            projectId: reference.projectId,
            url: issue.url,
            displayKey: issue.displayKey,
            title: issue.title,
            source: "manual",
          },
        }));
    setPending(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: remove ? m(msg("Could not unlink the issue")) : m(msg("Could not link the issue")),
        description: readableFailure(
          squashAtomCommandFailure(result),
          m(msg("The server refused it.")),
        ),
      });
      return;
    }
    if (listsThreads) relations.refresh();
    setPickerOpen(false);
  };

  if (!canRead || (!local && !listsThreads)) return null;
  const rows = (relations.data ?? lastRelations)?.threads ?? [];
  const linkedThreads = visibleLinkedThreads(
    current && linkedHere && !rows.some((row) => row.id === current.id) ? [current, ...rows] : rows,
    environmentId,
    loadedThreadRefs,
    hiddenKeys,
    hidingAnywhere,
  );
  const titles = new Set<string>();
  const duplicateTitles = new Set<string>();
  for (const row of linkedThreads) {
    if (titles.has(row.title)) duplicateTitles.add(row.title);
    titles.add(row.title);
  }
  const linkLabel = current ? gt`Link to this thread` : gt`Link to thread`;
  return (
    <>
      {linkedThreads.map((row) => (
        <LinkedThread
          key={row.id}
          threadRef={scopeThreadRef(environmentId, row.id)}
          title={row.title}
          projectId={row.projectId}
          duplicate={duplicateTitles.has(row.title)}
          host={local ? null : host}
          issueKey={key}
          issueUrl={issue.url}
          pending={pending}
          onUnlink={canOperate ? (title) => void changeLink(row.id, title) : null}
        />
      ))}
      {local && canOperate && !linkedHere ? (
        <Button
          ref={triggerRef}
          size="xs"
          variant="ghost"
          disabled={pending}
          onClick={() => (current ? void changeLink(current.id) : setPickerOpen(true))}
        >
          <Link2Icon aria-hidden className="size-3.5" />
          {linkLabel}
        </Button>
      ) : null}
      {relations.error !== null ? (
        <Button size="xs" variant="ghost" onClick={() => openCommandPalette({ query: issue.url })}>
          <MessagesSquareIcon aria-hidden className="size-3.5" />
          {local
            ? gt`Search for linked threads`
            : gt`Links unavailable on ${{ host }}. Search threads`}
        </Button>
      ) : null}
      {pickerOpen ? (
        <Dialog open onOpenChange={setPickerOpen}>
          <DialogPopup className="max-w-md" finalFocus={triggerRef} showCloseButton={false}>
            <DialogTitle className="sr-only">
              <T>Link issue to a thread</T>
            </DialogTitle>
            <ThreadLinkPicker
              environmentId={environmentId}
              pending={pending}
              isLinked={(candidate) =>
                (candidate.issues ?? []).some((existing) => threadIssueKeysEqual(existing, key))
              }
              onSelect={(threadId) => void changeLink(threadId)}
            />
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}

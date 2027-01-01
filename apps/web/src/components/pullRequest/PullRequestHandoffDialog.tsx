// apps/web/src/components/pullRequest/PullRequestHandoffDialog.tsx
// shows the repository, branch & destination of a pull request task before anything is written
import { scopeThreadRef } from "@456code/client-runtime/environment";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { PullRequestDetail } from "@456code/contracts/pullRequest";
import { select, T, useGT, Var } from "gt-react";
import type { ReactNode } from "react";

import { LinkedThreadStatus } from "~/fincke/FailedChecksCard";
import { useQuietThreadShellSelector } from "~/state/entities";
import { textDirection } from "~/textDirection";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Radio, RadioGroup } from "../ui/radio-group";
import { changeRequestTermKind } from "./changeRequestTerm";
import type { PullRequestLinkedThread } from "./pullRequestDetail.logic";
import {
  pullRequestHandoffChecksOut,
  pullRequestHandoffDestinationKey,
  type PullRequestCheckout,
  type PullRequestHandoffDestination,
  type PullRequestHandoffRequest,
} from "./pullRequestHandoffPreview.logic";

export type PullRequestHandoffSubject = Pick<
  PullRequestDetail,
  "provider" | "repository" | "number" | "title" | "headBranch" | "baseBranch"
> & { readonly headRepositoryNameWithOwner?: string | null | undefined };

export interface PullRequestHandoffPreview {
  readonly request: PullRequestHandoffRequest;
  readonly destinations: ReadonlyArray<PullRequestHandoffDestination>;
  /** The picked destination's key. Null asks for a pick. */
  readonly selected: string | null;
  /** Where the branch is checked out. Undefined while that is being read. */
  readonly checkout: PullRequestCheckout | null | undefined;
  /** The linked threads are still being read, or could not be. */
  readonly threadsNotice: "loading" | "failed" | null;
  /** A linked thread is being checked before it is written to. */
  readonly checking: boolean;
  readonly error: string | null;
}

function useRequestTitle(request: PullRequestHandoffRequest): string {
  const gt = useGT();
  switch (request.kind) {
    case "conflicts":
      return gt`Resolve conflicts`;
    case "findings":
      return request.checksOnly ? gt`Fix failing checks` : gt`Fix findings`;
    case "lines":
      return gt`Ask an agent about these lines`;
    case "comment":
      return gt`Add a comment to a thread`;
    case "finding":
      return request.finding.kind === "check" ? gt`Fix a failed check` : gt`Fix a review comment`;
  }
}

/** The one thing a task is about, in its own words. Null where the title says it all. */
function requestExcerpt(request: PullRequestHandoffRequest): string | null {
  switch (request.kind) {
    case "conflicts":
    case "findings":
      return null;
    case "lines":
      return request.selection.request.trim() || request.selection.comment.filePath;
    case "comment":
    case "finding": {
      const about = request.kind === "comment" ? request.subject : request.finding;
      if (about.kind === "check") return about.check.name;
      const comment = about.kind === "thread" ? about.thread.comments[0] : about.comment;
      return comment?.body.trim() || null;
    }
  }
}

function PreviewRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-3">
      <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 wrap-anywhere">{children}</dd>
    </div>
  );
}

function DestinationOption({
  value,
  title,
  children,
}: {
  value: string;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3">
      <Radio value={value} className="mt-0.5" />
      <span className="min-w-0 flex-1 space-y-0.5 text-xs text-muted-foreground">
        <span className="block text-sm font-medium text-foreground">{title}</span>
        {children}
      </span>
    </label>
  );
}

function ThreadOption({
  environmentId,
  thread,
  headBranch,
}: {
  environmentId: EnvironmentId;
  thread: PullRequestLinkedThread;
  headBranch: string;
}) {
  const gt = useGT();
  const threadRef = scopeThreadRef(environmentId, thread.id);
  const branch = useQuietThreadShellSelector(threadRef, (shell) => shell?.branch ?? null);
  const worktreePath = useQuietThreadShellSelector(
    threadRef,
    (shell) => shell?.worktreePath ?? null,
  );
  const approvalWaiting = useQuietThreadShellSelector(
    threadRef,
    (shell) => shell?.hasPendingApprovals === true,
  );
  return (
    <DestinationOption
      value={pullRequestHandoffDestinationKey({ kind: "thread", thread })}
      title={
        <span dir={textDirection(thread.title)} className="block truncate">
          {thread.title.trim() || gt`Untitled thread`}
        </span>
      }
    >
      <LinkedThreadStatus environmentId={environmentId} thread={thread} />
      {branch === null ? null : (
        <span className="block wrap-anywhere">
          {branch === headBranch ? (
            gt`On this branch`
          ) : (
            <T>
              On another branch:{" "}
              <Var>
                <bdi dir="ltr">{branch}</bdi>
              </Var>
            </T>
          )}
        </span>
      )}
      {worktreePath === null ? null : (
        <span dir="ltr" className="block font-mono wrap-anywhere">
          {worktreePath}
        </span>
      )}
      {approvalWaiting ? (
        <span className="block text-warning-foreground">
          <T>It is waiting for your approval. Answer that before you send the task.</T>
        </span>
      ) : null}
    </DestinationOption>
  );
}

function NewThreadOption({
  mode,
  checkout,
  machine,
}: {
  mode: "worktree" | "local" | "none";
  checkout: PullRequestCheckout | null | undefined;
  machine: string | null;
}) {
  const gt = useGT();
  const existing = mode === "worktree" && checkout?.kind === "worktree" ? checkout.path : null;
  return (
    <DestinationOption
      value="new"
      title={
        existing !== null
          ? gt`New thread in the existing worktree`
          : mode === "worktree"
            ? gt`New thread in a worktree`
            : mode === "local"
              ? gt`New thread in the project's checkout`
              : gt`New thread`
      }
    >
      <span className="block">
        {existing !== null
          ? gt`The branch is checked out there. It is brought up to date first.`
          : mode === "worktree"
            ? checkout === undefined
              ? gt`Looking for a checkout of this branch. One that exists is used again.`
              : gt`Checks the branch out in its own folder. Nothing you have open moves.`
            : mode === "local"
              ? gt`The project is already on this branch. This stops if it has uncommitted changes.`
              : gt`Starts in the project. Nothing is checked out.`}
      </span>
      {existing === null ? null : (
        <span dir="ltr" className="block font-mono wrap-anywhere">
          {existing}
        </span>
      )}
      {machine === null ? null : (
        <span dir="auto" className="block">
          {machine}
        </span>
      )}
    </DestinationOption>
  );
}

/** Controlled: the caller owns the pick, and acts on it only in `onConfirm`. */
export function PullRequestHandoffDialog({
  environmentId,
  subject,
  preview,
  machine,
  onSelect,
  onConfirm,
  onCancel,
}: {
  /** The machine the linked threads are on. */
  environmentId: EnvironmentId;
  subject: PullRequestHandoffSubject;
  /** Null closes it. */
  preview: PullRequestHandoffPreview | null;
  /** Names the machine a new thread starts on, where there are several. */
  machine: string | null;
  onSelect: (key: string) => void;
  onConfirm: (destination: PullRequestHandoffDestination) => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      open={preview !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogPopup>
        {preview === null ? null : (
          <HandoffPreviewBody
            environmentId={environmentId}
            subject={subject}
            preview={preview}
            machine={machine}
            onSelect={onSelect}
            onConfirm={onConfirm}
            onCancel={onCancel}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function HandoffPreviewBody({
  environmentId,
  subject,
  preview,
  machine,
  onSelect,
  onConfirm,
  onCancel,
}: {
  environmentId: EnvironmentId;
  subject: PullRequestHandoffSubject;
  preview: PullRequestHandoffPreview;
  machine: string | null;
  onSelect: (key: string) => void;
  onConfirm: (destination: PullRequestHandoffDestination) => void;
  onCancel: () => void;
}) {
  const gt = useGT();
  const { request, destinations, selected, checkout, threadsNotice, checking, error } = preview;
  const title = useRequestTitle(request);
  const excerpt = requestExcerpt(request);
  const term = changeRequestTermKind(sourceControlClients.get(subject.provider).changeRequest);
  const destination =
    destinations.find((entry) => pullRequestHandoffDestinationKey(entry) === selected) ?? null;
  const headRepository = subject.headRepositoryNameWithOwner;
  const fork =
    headRepository && headRepository.toLowerCase() !== subject.repository.toLowerCase()
      ? headRepository
      : null;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {pullRequestHandoffChecksOut(request) ? (
            <T>
              Choose where the task goes. Nothing is written or checked out until you confirm, and
              nothing is sent until you send it.
            </T>
          ) : (
            <T>
              Choose where this goes. Nothing is written until you confirm, and nothing is sent
              until you send it.
            </T>
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <dl className="space-y-1.5 text-sm">
          <PreviewRow label={gt`Repository`}>
            <bdi dir="ltr">{subject.repository}</bdi>
          </PreviewRow>
          <PreviewRow
            label={gt`${select(
              { term },
              { mr: "Merge request", cr: "Change request", other: "Pull request" },
            )}`}
          >
            <bdi dir="ltr">#{subject.number}</bdi> <bdi>{subject.title}</bdi>
          </PreviewRow>
          <PreviewRow label={gt`Branch`}>
            <bdi dir="ltr" className="font-mono text-xs">
              {fork === null ? subject.headBranch : `${fork}:${subject.headBranch}`}
            </bdi>
          </PreviewRow>
          <PreviewRow label={gt`Merges into`}>
            <bdi dir="ltr" className="font-mono text-xs">
              {subject.baseBranch}
            </bdi>
          </PreviewRow>
          {excerpt === null ? null : (
            <PreviewRow label={gt({ context: "what a task is about" })`About`}>
              <span dir="auto" className="line-clamp-2">
                {excerpt}
              </span>
            </PreviewRow>
          )}
        </dl>
        <RadioGroup
          aria-label={gt`Destination`}
          value={selected ?? ""}
          onValueChange={(value) => onSelect(String(value))}
          disabled={checking}
        >
          {destinations.map((entry) =>
            entry.kind === "beside" ? (
              <DestinationOption key="beside" value="beside" title={gt`This thread`}>
                <span className="block">
                  <T>Goes in the message box beside this panel, after any text already there.</T>
                </span>
              </DestinationOption>
            ) : entry.kind === "thread" ? (
              <ThreadOption
                key={entry.thread.id}
                environmentId={environmentId}
                thread={entry.thread}
                headBranch={subject.headBranch}
              />
            ) : (
              <NewThreadOption key="new" mode={entry.mode} checkout={checkout} machine={machine} />
            ),
          )}
        </RadioGroup>
        {destinations.length === 0 && threadsNotice === null ? (
          <p role="status" className="text-sm text-muted-foreground">
            <T>This connection can't write to a thread here or check the branch out.</T>
          </p>
        ) : null}
        {threadsNotice === null ? null : (
          <p role="status" className="text-xs text-muted-foreground">
            {threadsNotice === "loading"
              ? gt`Loading the linked threads…`
              : gt`Couldn't load the linked threads.`}
          </p>
        )}
        {error === null ? null : (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <DialogAction
          // which checkout a new thread gets is not known before the local branches are read.
          disabled={
            destination === null ||
            checking ||
            (destination.kind === "new" && destination.mode !== "none" && checkout === undefined)
          }
          onClick={() => {
            if (destination !== null) onConfirm(destination);
          }}
        >
          {checking
            ? gt`Checking the thread…`
            : destination?.kind !== "new"
              ? gt`Add to the message box`
              : destination.mode === "none"
                ? gt`Start the thread`
                : gt`Check out and start the thread`}
        </DialogAction>
      </DialogFooter>
    </>
  );
}

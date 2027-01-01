// apps/web/src/components/chat/ChildThreadApprovals.tsx
// routes child approval decisions from the parent conversation

import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import {
  approvalTitle,
  isRequestAlreadyAnswered,
} from "@456code/client-runtime/state/approval-actions";
import type { ChildThreadApproval } from "@456code/client-runtime/state/thread-requests";
import { childApprovalMode } from "@456code/client-runtime/state/thread-requests";
import {
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { T, useGT, useMessages, Var } from "gt-react";
import { useRef, useState } from "react";
import { useProject, useThreadWorkspace } from "../../state/entities";
import { useEnvironmentConnected, useEnvironmentLabel } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { childThreadApprovalsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { ShieldAlertFilledIcon } from "../Icons";
import { InlineButton } from "../ui/button";
import { ApprovalDetails, ApprovalSource } from "./ApprovalText";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";

function ChildApproval({
  entry,
  onOpenThread,
}: {
  entry: ChildThreadApproval;
  onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const { environmentId, threadId } = entry.thread;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const connected = useEnvironmentConnected(environmentId);
  const hostLabel = useEnvironmentLabel(environmentId);
  const workspace = useThreadWorkspace(entry.thread);
  const project = useProject(workspace ? { environmentId, projectId: workspace.projectId } : null);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const gt = useGT();
  const messages = useMessages();
  const cardRef = useRef<HTMLElement>(null);
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { approval } = entry;
  const live = approval.responseCapability === "live";
  const canRespond = canOperate && connected;
  const mode = childApprovalMode(entry, messages);
  const childLink = (
    <InlineButton onClick={() => onOpenThread(threadId, environmentId)}>
      <bdi className="whitespace-normal wrap-anywhere">{entry.title}</bdi>
    </InlineButton>
  );
  const onRespond: Parameters<
    typeof ComposerPendingApprovalActions
  >[0]["onRespondToApproval"] = async (requestId, decision) => {
    if (!live || !canRespond || responding) return;
    setResponding(true);
    setError(null);
    const result = await respond({ environmentId, input: { threadId, requestId, decision } });
    setResponding(false);
    // A server refusal can arrive as a defect, which also reads as an unknown outcome.
    if (isRequestAlreadyAnswered(result, requestId)) {
      setError(gt`This request was already answered.`);
    } else if (isAtomCommandOutcomeUnknown(result)) {
      setError(
        gt`Couldn't confirm your decision. If this request is still here once reconnected, answer it again.`,
      );
    } else if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error ? failure.message : gt`Failed to submit approval decision.`,
      );
    }
    return result;
  };
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      aria-label={gt`Approval from ${{ title: entry.title }}`}
      className="flex min-w-0 shrink-0 flex-col gap-2 rounded-lg border border-border bg-background p-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
    >
      <div className="flex min-w-0 items-start gap-2">
        <ShieldAlertFilledIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0 wrap-anywhere">
          <p className="text-sm font-semibold">{approvalTitle(approval, messages)}</p>
          <p className="text-muted-foreground">
            <T>
              Asked by <Var>{childLink}</Var>
            </T>{" "}
            · {mode}
          </p>
        </div>
      </div>
      <ApprovalSource
        approval={approval}
        hostLabel={hostLabel}
        threadFolder={workspace?.worktreePath ?? project?.workspaceRoot ?? null}
      />
      <ApprovalDetails
        environmentId={environmentId}
        approval={approval}
        className="max-h-[min(12rem,20dvh)]"
      />
      <div role="status" className="wrap-anywhere empty:-mt-2">
        {!live ? (
          <p className="text-warning-foreground">
            <T>The agent that asked is no longer running. Stop or restart the run to continue.</T>
          </p>
        ) : !connected ? (
          <p className="text-warning-foreground">
            {hostLabel
              ? gt`${{ host: hostLabel }} is disconnected. You can answer once it reconnects.`
              : gt`The agent's computer is disconnected. You can answer once it reconnects.`}
          </p>
        ) : !canOperate ? (
          <p className="text-warning-foreground">
            <T>This connection can view this thread but can't answer requests.</T>
          </p>
        ) : null}
      </div>
      {error !== null ? (
        <p role="alert" className="text-destructive wrap-anywhere">
          {error}
        </p>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 *:max-w-full pointer-coarse:gap-y-3">
        <ComposerPendingApprovalActions
          environmentId={environmentId}
          requestId={approval.requestId}
          isResponding={responding}
          canRespond={live}
          disabled={!canRespond}
          pendingLabel={gt`Awaiting approval`}
          options={approval.options}
          focusAfterAnswer={cardRef}
          onRespondToApproval={onRespond}
        />
      </div>
    </section>
  );
}

export function ChildThreadApprovals({
  threadRef,
  onOpenThread,
}: {
  threadRef: ScopedThreadRef | null;
  onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const gt = useGT();
  const approvals = useAtomValue(childThreadApprovalsAtom(threadRef));
  if (approvals.length === 0) return null;
  return (
    <div
      role="group"
      aria-label={gt`Child thread approvals`}
      className="mb-2 flex max-h-[min(30rem,50dvh)] flex-col gap-2 overflow-y-auto"
    >
      {approvals.map((entry) => (
        <ChildApproval
          key={JSON.stringify([
            entry.thread.environmentId,
            entry.thread.threadId,
            entry.approval.requestId,
          ])}
          entry={entry}
          onOpenThread={onOpenThread}
        />
      ))}
    </div>
  );
}

import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ThreadContextRecord } from "@456code/contracts/composerContext";
import type { ProviderDriverKind } from "@456code/contracts/providerInstance";
import {
  type ComposerDispatchMode,
  commandWaitsForTurn,
} from "@456code/client-runtime/state/composer-dispatch";
import { mSource, msg } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";
import { collectInlineContextIds } from "@456code/client-runtime/composer-editor/inline-context-references";
import type { ComposerThreadDraftState } from "../../composerDraftStore";
import type { PendingApproval } from "../../session-logic";
import type { SessionPhase } from "../../types";

/** Compare user content, including edited image bytes, without treating upload metadata as an edit. */
export function composerDraftContentChanged(
  before: ComposerThreadDraftState | null,
  after: ComposerThreadDraftState | null,
): boolean {
  if (before === after) return false;
  if (!before || !after) return true;
  const sameIds = (left: ReadonlyArray<{ id: string }>, right: ReadonlyArray<{ id: string }>) =>
    left.length === right.length && left.every((item, index) => item.id === right[index]?.id);
  return (
    before.prompt !== after.prompt ||
    !sameIds(before.images, after.images) ||
    before.images.some((image, index) => image.file !== after.images[index]?.file) ||
    !sameIds(before.files, after.files) ||
    before.terminalContexts !== after.terminalContexts ||
    before.previewAnnotations !== after.previewAnnotations ||
    before.reviewComments !== after.reviewComments ||
    before.threadContexts !== after.threadContexts ||
    before.environmentContexts !== after.environmentContexts ||
    before.replyTo !== after.replyTo ||
    before.fanOutLineup !== after.fanOutLineup ||
    before.depth !== after.depth
  );
}

/** Attached threads the prompt still links to; replacing linked text leaves stale records. */
export function referencedThreadContexts(draft: {
  readonly prompt: string;
  readonly threadContexts: ReadonlyArray<ThreadContextRecord>;
}): ReadonlyArray<ThreadContextRecord> {
  if (draft.threadContexts.length === 0) return [];
  const referenced = new Set(collectInlineContextIds(draft.prompt));
  return draft.threadContexts.filter((record) => referenced.has(record.contextId));
}

interface ThreadReaders {
  readonly threadContexts: ReadonlyArray<ThreadContextRecord>;
  readonly candidateEnvironmentIds: ReadonlyArray<EnvironmentId>;
  /** The draft's machine and the machines it links to, which the send guard also checks. */
  readonly draftEnvironmentId: EnvironmentId | null;
  readonly linkedEnvironments: ReadonlyMap<EnvironmentId, string>;
}

/**
 * The candidates whose agent can read every attached thread. A machine holding all of them
 * comes first; only without one does the draft's machine count through its links.
 */
export function environmentsReadingEveryThread(input: ThreadReaders): EnvironmentId[] {
  const owners = input.candidateEnvironmentIds.filter((environmentId) =>
    input.threadContexts.every((record) => record.environmentId === environmentId),
  );
  if (owners.length > 0) return owners;
  return input.candidateEnvironmentIds.filter(
    (environmentId) =>
      environmentId === input.draftEnvironmentId &&
      input.threadContexts.every(
        (record) =>
          record.environmentId === environmentId ||
          input.linkedEnvironments.has(record.environmentId),
      ),
  );
}

/** Why a send waits for the user to pick a machine when no machine was chosen automatically. */
export function loadBalancingSendWarning(
  input: ThreadReaders & { readonly pending: boolean },
  resolve: MessageResolver = mSource,
) {
  if (input.pending) {
    return {
      title: resolve(msg("Checking machine resources")),
      description: resolve(
        msg("Resource checks are still running. You can choose a machine in the composer."),
      ),
    };
  }
  const noMachineReadsEveryThread =
    input.threadContexts.length > 0 && environmentsReadingEveryThread(input).length === 0;
  return {
    title: resolve(msg("Choose a machine to continue")),
    description: noMachineReadsEveryThread
      ? resolve(
          msg(
            "No machine can read every attached thread. Choose a machine in the composer or remove the threads.",
          ),
        )
      : resolve(
          msg(
            "No eligible machine has available resources. Choose a machine in the composer to override.",
          ),
        ),
  };
}

/**
 * Why a multiple-model send cannot start: the server predates worktree bootstrap, or the
 * draft is not a new thread on a Git branch with at least one model.
 */
export function multipleModelSendBlock(input: {
  readonly selectionCount: number;
  readonly serverSupportsWorktreeBootstrap: boolean;
  readonly isLocalDraftThread: boolean;
  readonly isGitRepo: boolean;
  readonly branch: string | null;
}): "server-outdated" | "needs-new-git-thread" | null {
  if (!input.serverSupportsWorktreeBootstrap) return "server-outdated";
  if (
    !input.isLocalDraftThread ||
    !input.isGitRepo ||
    !input.branch ||
    input.selectionCount === 0
  ) {
    return "needs-new-git-thread";
  }
  return null;
}

/**
 * The mode a send really goes out with, and whether it waits for the turn. The approval card's
 * line and the send both read this, so what the card says is what happens.
 */
export function resolveSendDispatch(input: {
  readonly dispatchMode: ComposerDispatchMode;
  readonly phase: SessionPhase;
  readonly provider: ProviderDriverKind;
  readonly canSteer: boolean;
  readonly sendQueuesBehindSetup: boolean;
  readonly message: Parameters<typeof commandWaitsForTurn>[0];
}): { readonly dispatchMode: ComposerDispatchMode; readonly queues: boolean } {
  const running = input.phase === "running" || input.phase === "connecting";
  // Coral takes only queued follow-ups, even when the send shortcut asks to steer.
  const mustQueue =
    (input.provider === "coral" && input.phase === "running") ||
    (running && !input.canSteer && input.dispatchMode === "auto");
  const dispatchMode = mustQueue ? "queue" : input.dispatchMode;
  return {
    dispatchMode,
    queues:
      dispatchMode === "queue" ||
      input.sendQueuesBehindSetup ||
      (running && dispatchMode !== "restart" && commandWaitsForTurn(input.message)),
  };
}

export interface ShownApproval {
  /** The thread it was shown in. */
  readonly scope: string;
  readonly requestId: PendingApproval["requestId"];
  readonly index: number;
}

/** Keeps the request on screen. Once it is answered, the one that takes its place shows. */
export function nextShownApproval(
  current: ShownApproval | null,
  scope: string,
  approvals: ReadonlyArray<PendingApproval>,
): ShownApproval | null {
  if (approvals.length === 0) return null;
  const shown = current?.scope === scope ? current : null;
  const found = approvals.findIndex((approval) => approval.requestId === shown?.requestId);
  const index = found >= 0 ? found : Math.min(shown?.index ?? 0, approvals.length - 1);
  const requestId = approvals[index]!.requestId;
  return shown?.requestId === requestId && shown.index === index
    ? shown
    : { scope, requestId, index };
}

/** Why a message sent over pending approvals did not go out, or null to stop quietly. */
export function approvalRedirectNotice(
  input: {
    readonly draftChanged: boolean;
    readonly declined: boolean;
    readonly approvalResponding: boolean;
    readonly approvalArrived: boolean;
  },
  resolve: MessageResolver = mSource,
): string | null {
  if (input.draftChanged) {
    return input.declined
      ? resolve(msg("Approval declined. Your message changed, so it wasn't sent."))
      : resolve(msg("Your message changed, so it wasn't sent."));
  }
  if (input.approvalResponding) {
    return resolve(msg("An approval is already being answered, so your message wasn't sent."));
  }
  if (input.approvalArrived) {
    return resolve(msg("Another approval arrived, so your message wasn't sent."));
  }
  // The card explains a failure only for the request on screen.
  return input.declined
    ? null
    : resolve(msg("A waiting request couldn't be declined, so your message wasn't sent."));
}

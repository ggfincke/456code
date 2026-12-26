import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { deriveThreadStructureRuntime } from "@t3tools/client-runtime/state/thread-execution";
import { threadHasCaughtUpTo } from "@t3tools/client-runtime/state/threads";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { getMessages, msg, useMessages } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import { useMissingWorkspace } from "../features/threads/useThreadWorkspace";
import { makeQueuedMessageMetadata } from "../lib/commandMetadata";
import { scopedThreadKey } from "../lib/scopedEntities";
import { acknowledgedThreadMessagesAtom } from "./acknowledged-thread-messages";
import { appAtomRegistry } from "./atom-registry";
import { useQuietThreadShell } from "./entities";
import { environmentSession, sessionHasScope } from "./session";
import { clearThreadComposerError } from "./thread-composer-error";
import { readThreadIsCurrent, useThreadIsCurrent } from "./thread-freshness";
import { enqueueThreadOutboxMessage, threadOutboxManager } from "./thread-outbox";
import { environmentThreadDetails, environmentThreadShells } from "./threads";
import { composerDraftsAtom } from "./use-composer-drafts";

export interface CoralCompactControl {
  /** The Coral session answers this thread and can compact its history. */
  readonly supported: boolean;
  /** Why it cannot compact right now, or null when it can. */
  readonly blockedReason: string | null;
  /** Resolves true once the request is on its way. */
  readonly compact: () => Promise<boolean>;
}

type CompactState = "unsupported" | "ready" | keyof typeof BLOCKED_REASONS;

const BLOCKED_REASONS = {
  connecting: msg("Reconnecting"),
  denied: msg("This device can't run this thread"),
  busy: msg("Wait for the current turn to finish"),
  waiting: msg("Answer the open request first"),
  workspace: msg("The thread's folder is missing"),
};

/** One value for the button and the tap, so both follow the same rules. */
const compactStateAtom = Atom.family((threadKey: string) =>
  Atom.make((get): CompactState => {
    const ref = parseScopedThreadKey(threadKey);
    if (ref === null) return "unsupported";
    const projection = get(environmentThreadDetails.quietThreadAtom(ref))?.projection;
    const thread = get(environmentThreadShells.threadShellAtom(ref));
    if (!projection || !thread) return "unsupported";
    const selection = get(composerDraftsAtom)[threadKey]?.modelSelection ?? thread.modelSelection;
    const session = projection.providerThreads.find(
      ({ id }) => id === projection.thread.activeProviderThreadId,
    );
    if (
      session?.driver !== "coral" ||
      session.providerInstanceId !== selection.instanceId ||
      session.contextUsage?.coral?.canCompact !== true
    ) {
      return "unsupported";
    }
    const auth = get(environmentSession.sessionStateAtom(ref.environmentId));
    if (!sessionHasScope(auth, AuthOrchestrationOperateScope)) {
      return sessionDeniesScope(auth, AuthOrchestrationOperateScope) ? "denied" : "connecting";
    }
    const requests = get(environmentThreadDetails.pendingRequestsAtom(ref));
    if (
      thread.hasPendingApprovals ||
      thread.hasPendingUserInput ||
      (requests !== null && requests.approvals.length + requests.userInputs.length > 0)
    ) {
      return "waiting";
    }
    const sending =
      (get(threadOutboxManager.queuedMessagesByThreadKeyAtom)[threadKey]?.length ?? 0) > 0 ||
      get(acknowledgedThreadMessagesAtom).some(
        (sent) =>
          scopedThreadKey(sent.environmentId, sent.threadId) === threadKey &&
          !threadHasCaughtUpTo(sent, {
            sequence: get(environmentThreadDetails.sequenceAtom(ref)),
            messages: projection.messages,
          }),
      );
    return sending ||
      threadRuntimeIsActive(thread.runtime) ||
      threadRuntimeIsActive(deriveThreadStructureRuntime(projection)) ||
      projection.runs.some(({ status }) => status === "queued")
      ? "busy"
      : "ready";
  }).pipe(Atom.withLabel(`mobile-coral-compact:${threadKey}`)),
);
const UNSUPPORTED_ATOM = Atom.make<CompactState>("unsupported");

async function requestCompaction(ref: ScopedThreadRef): Promise<boolean> {
  const threadKey = scopedThreadKey(ref.environmentId, ref.threadId);
  if (!readThreadIsCurrent(ref) || appAtomRegistry.get(compactStateAtom(threadKey)) !== "ready") {
    return false;
  }
  const metadata = makeQueuedMessageMetadata();
  clearThreadComposerError(threadKey);
  try {
    // In the queue before the first await, so a second tap already finds the thread busy.
    await enqueueThreadOutboxMessage({
      environmentId: ref.environmentId,
      threadId: ref.threadId,
      messageId: MessageId.make(metadata.messageId),
      commandId: CommandId.make(metadata.commandId),
      text: "/compact",
      restoreToDraft: false,
      attachments: [],
      usesThreadModel: true,
      dispatchMode: "queue",
      createdAt: metadata.createdAt,
    });
    return true;
  } catch (error) {
    const m = await getMessages();
    Dialog.alert(
      m(msg("Could not compact the conversation")),
      errorDisplayMessage(error, m) ?? m(msg("Try again.")),
    );
    return false;
  }
}

/** Compacts the open Coral conversation on the model it already uses. */
export function useCoralCompact(ref: ScopedThreadRef | null): CoralCompactControl {
  const m = useMessages();
  const state = useAtomValue(
    ref === null
      ? UNSUPPORTED_ATOM
      : compactStateAtom(scopedThreadKey(ref.environmentId, ref.threadId)),
  );
  const current = useThreadIsCurrent(ref);
  const workspaceMissing = useMissingWorkspace(useQuietThreadShell(ref)) !== null;
  const supported = state !== "unsupported";
  const blocked = !supported
    ? null
    : !current
      ? "connecting"
      : workspaceMissing
        ? "workspace"
        : state === "ready"
          ? null
          : state;
  return {
    supported,
    blockedReason: blocked === null ? null : m(BLOCKED_REASONS[blocked]),
    compact: async () => (ref === null || workspaceMissing ? false : requestCompaction(ref)),
  };
}

// apps/mobile/src/features/threads/coral/use-coral-session.ts
// reads one thread's coral session for the quick reads and the session sheet

import { useAtomValue } from "@effect/atom-react";
import { selectCoralSession, type CoralSession } from "@456code/client-runtime/state/coral-session";
import {
  deriveCoralLivePhase,
  deriveCoralPromptSpace,
  estimateCoralUnsentAdditions,
  type CoralLivePhase,
  type CoralPromptSpaceState,
} from "@456code/client-runtime/state/coral-usage";
import type { ThreadStructure } from "@456code/client-runtime/state/models";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@456code/client-runtime/state/shell";
import {
  deriveRunlessWorkStartedAt,
  deriveThreadActivityRun,
  deriveThreadStructureRuntime,
  pendingProviderStartup,
} from "@456code/client-runtime/state/thread-execution";
import type { ComposerContextRecord } from "@456code/contracts/composerContext";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { OrchestrationV2TurnItemStatus } from "@456code/contracts/orchestrationV2";

import { referencedComposerContext } from "../../../lib/composerContext";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { acknowledgedThreadMessagesAtom } from "../../../state/acknowledged-thread-messages";
import { useQuietThreadShell } from "../../../state/entities";
import { useThreadIsCurrent } from "../../../state/thread-freshness";
import { environmentThreadDetails } from "../../../state/threads";
import { useComposerDraft, useComposerDraftSettings } from "../../../state/use-composer-drafts";
import {
  useQuietThreadStructure,
  useQuietVisibleTurnItems,
} from "../../../state/use-thread-detail";
import {
  dispatchingQueuedMessageIdsAtom,
  useThreadOutboxMessages,
} from "../../../state/use-thread-outbox";
import { presentThreadShell } from "@456code/client-runtime/state/shell";
import { threadDetailToShell } from "../../../state/use-thread-selection";

const SETTLED_ITEM_STATUSES: ReadonlySet<OrchestrationV2TurnItemStatus> = new Set([
  "completed",
  "failed",
  "interrupted",
  "cancelled",
]);
// attachments are counted on their own; mentions & skills are already part of the draft text
const COUNTED_CONTEXT_KINDS: ReadonlySet<ComposerContextRecord["kind"]> = new Set([
  "image",
  "file",
  "mention",
  "skill",
]);

export interface CoralThreadSession {
  readonly threadKey: string;
  /** Null once the thread is gone. */
  readonly thread: EnvironmentThreadShell | null;
  /** The draft's model pick, or the thread's own. */
  readonly selection: ModelSelection | null;
  /** False while the thread is cached, syncing, or offline. */
  readonly current: boolean;
  readonly livePhase: CoralLivePhase | null;
  readonly session: CoralSession;
}

function isCompactCommand(message: {
  readonly text: string;
  readonly attachments: ReadonlyArray<unknown>;
}): boolean {
  return message.text.trim().toLowerCase() === "/compact" && message.attachments.length === 0;
}

function readLivePhase(input: {
  readonly current: boolean;
  readonly projection: ThreadStructure;
  readonly selection: ModelSelection;
  readonly session: CoralSession;
  /** The message on its way to the server, before its run appears. */
  readonly sending: Parameters<typeof isCompactCommand>[0] | undefined;
  readonly hasPendingApproval: boolean;
  readonly hasPendingUserInput: boolean;
}): CoralLivePhase | null {
  const { projection, session } = input;
  if (session.otherProviderRunning) return null;
  const items = session.activeRunItems;
  const compactCommandIsActive =
    items.some((item) => item.type === "user_message" && isCompactCommand(item)) &&
    !items.some((item) => item.type === "compaction" && SETTLED_ITEM_STATUSES.has(item.status));
  const run = deriveThreadActivityRun(projection);
  return deriveCoralLivePhase({
    fresh: input.current,
    isWorking:
      threadRuntimeIsActive(deriveThreadStructureRuntime(projection)) ||
      deriveRunlessWorkStartedAt(projection) !== null,
    isSendBusy: input.sending !== undefined,
    isCompacting:
      compactCommandIsActive || (input.sending !== undefined && isCompactCommand(input.sending)),
    // an existing thread's workspace setup shows as its run's `preparing` status
    isPreparingWorktree: false,
    hasPendingApproval: input.hasPendingApproval,
    hasPendingUserInput: input.hasPendingUserInput,
    activeRunStatus: run?.status ?? null,
    activeRunTurnEnded: run?.turnEnded === true,
    providerStartingPhase:
      pendingProviderStartup(projection, input.selection.instanceId)?.phase ?? null,
    providerSessionStatus: session.providerSession?.status ?? null,
    activeRunItems: items,
  });
}

/** Everything but the unsent draft, so typing does not re-render its callers. */
export function useCoralSession(ref: ScopedThreadRef): CoralThreadSession {
  const threadKey = scopedThreadKey(ref.environmentId, ref.threadId);
  const shell = useQuietThreadShell(ref);
  const projection = useQuietThreadStructure(ref)?.projection ?? null;
  // the list leaves out idle subagents & older settled threads, which can still be open
  const thread =
    shell ??
    (projection === null
      ? null
      : presentThreadShell(ref.environmentId, threadDetailToShell(projection)!));
  const visibleTurnItems = useQuietVisibleTurnItems(ref);
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const current = useThreadIsCurrent(ref);
  const selection =
    useComposerDraftSettings(threadKey).modelSelection ?? thread?.modelSelection ?? null;
  const queued = useThreadOutboxMessages()[threadKey];
  const dispatchingIds = useAtomValue(dispatchingQueuedMessageIdsAtom);
  const acknowledged = useAtomValue(acknowledgedThreadMessagesAtom);

  const session = selectCoralSession({
    projection,
    visibleTurnItems,
    providerInstanceId: selection?.instanceId ?? null,
  });
  const sending =
    queued?.find(
      (message) => message.creation === undefined && dispatchingIds[message.messageId],
    ) ??
    acknowledged.find(
      (message) =>
        scopedThreadKey(message.environmentId, message.threadId) === threadKey &&
        !projection?.messages.some((projected) => projected.id === message.messageId),
    );
  const livePhase =
    projection === null || selection === null
      ? null
      : readLivePhase({
          current,
          projection,
          selection,
          session,
          sending,
          hasPendingApproval:
            (requests?.approvals.length ?? 0) > 0 || thread?.hasPendingApprovals === true,
          hasPendingUserInput:
            (requests?.userInputs.length ?? 0) > 0 || thread?.hasPendingUserInput === true,
        });

  return { threadKey, thread, selection, current, livePhase, session };
}

/** Reads the draft text, so only a small leaf should call it. */
export function useCoralPromptSpace({
  threadKey,
  selection,
  current,
  livePhase,
  session,
}: CoralThreadSession): CoralPromptSpaceState {
  // the thread's own draft; an open queued-message edit has its own key & is not counted
  const draft = useComposerDraft(threadKey);
  const { providerThread, providerTurns, contextWindow } = session;
  const context = referencedComposerContext(draft.text, draft.context);
  return deriveCoralPromptSpace({
    fresh: current,
    replying: livePhase !== null,
    providerThread,
    selectedModel: selection?.model,
    hasPriorActivity: providerTurns.length > 0 || contextWindow !== null,
    unsent: estimateCoralUnsentAdditions({
      baseDraft: {
        prompt: draft.text,
        attachmentCount: draft.attachments.length,
        hasContextRecords:
          context?.records.some((record) => !COUNTED_CONTEXT_KINDS.has(record.kind)) ?? false,
      },
      wrapperBytes: providerThread?.contextUsage?.coral?.wrapperBytes,
    }),
  });
}

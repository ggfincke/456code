import { useComposerAttachmentActions } from "./use-composer-attachment-actions";
import { errorDisplayMessage } from "@456code/client-runtime/errors";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Dialog from "../components/ui/Dialog";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import {
  CommandId,
  MessageId,
  EnvironmentId,
  type ThreadId,
  type PlanId,
} from "@456code/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@456code/contracts/chatAttachment";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type RuntimeMode,
  type ProviderInteractionMode,
} from "@456code/contracts/providerPolicy";

import { readEnvironmentScope } from "./session";
import { useAtomValue } from "@effect/atom-react";
import {
  COMPACT_COMMAND_PATTERN,
  compactBeforeSendTokens,
} from "@456code/client-runtime/state/context-window";
import { threadRuntimeIsActive } from "@456code/client-runtime/state/shell";
import {
  runStopRequested,
  threadSteersDuringCompaction,
} from "@456code/client-runtime/state/thread-workflows";
import { resolvePendingHandoff } from "@456code/client-runtime/handoff";
import {
  announcedRun,
  isDetailBehindShell,
  offeredPromptSuggestion,
} from "@456code/client-runtime/state/thread-activity-announcement";
import { orchestrationEnvironment } from "./orchestration";
import { useEnvironmentQuery } from "./query";
import {
  canResumeThread,
  deriveProviderSubagentStatus,
  deriveProviderExtensionStatuses,
  deriveResumableRunId,
  deriveLatestThreadRun,
  deriveRunlessWorkStartedAt,
  deriveThreadActivityRun,
  deriveThreadStructureRuntime,
  threadRuntimeHasInterruptibleRun,
} from "@456code/client-runtime/state/thread-execution";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  type ThreadStructure,
  type ThreadStructureVisibleTurnItem,
  resolveThreadWorkingStartedAt,
} from "@456code/client-runtime/state/models";
import { deriveThreadTitleSeed } from "@456code/client-runtime/operations";
import type { UpgradedLegacyContext } from "@456code/shared/composerContextLegacy";
import { restoreAttachmentOnlyBootstrapPrompt } from "@456code/shared/composerContextReferences";
import { trimMessageText } from "@456code/shared/model";
import {
  composerContextSendBlockReason,
  reidentifyComposerContext,
  serializeComposerMessageForServer,
  uploadedComposerContext,
} from "../lib/composerContext";
import { uuidv4 } from "../lib/uuid";
import { useNowMinuteMs } from "../lib/clock";

import { makeQueuedMessageMetadata } from "../lib/commandMetadata";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
  resolveThreadModelSelection,
} from "../lib/modelOptions";
import { resolveProviderInteractionMode } from "./legacy-plan-mode";

import {
  type DraftComposerImageAttachment,
  isFileBackedComposerAttachment,
} from "../lib/composerImages";
import { retainComposerAttachmentFileForPreview } from "../lib/composerAttachmentPreviewRetention";
import { scopedThreadKey } from "../lib/scopedEntities";
import {
  acknowledgedThreadMessagesAtom,
  pruneCaughtUpAcknowledgedThreadMessages,
} from "./acknowledged-thread-messages";
import { selectPendingAcknowledgedMessages } from "../features/threads/pending-thread-feed";
import { threadAllowsProviderSwitch } from "./thread-provider-switching";
import { appAtomRegistry } from "./atom-registry";
import {
  coralFitWarning,
  coralSendRefusal,
  isCoralSelection,
  openCoralSendsAtom,
  queuedModelFields,
  settleCoralSends,
  withCoralPickOptions,
} from "./coral-send";
import { readThreadIsCurrent } from "./thread-freshness";
import type { SideChatMessage } from "../features/threads/useStartSideChat";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentUploadsAtom,
  uploadComposerAttachmentShared,
} from "./composer-attachment-uploads";
import {
  appendComposerDraftAttachments,
  insertComposerDraftContext,
  clearComposerDraft,
  clearComposerDraftContent,
  composerContextImportsAtom,
  getComposerDraftSnapshot,
  isFreshSessionPending,
  mergeComposerDraftContent,
  removeComposerDraftAttachment,
  scheduleUnusedComposerAttachmentCleanup,
  setComposerDraftText,
  setFreshSessionPending,
  updateComposerDraftSettings,
  useComposerDraft,
  useComposerDraftSettings,
} from "./use-composer-drafts";
import {
  consultationMessage,
  consultationMinimum,
  parseConsultationCommand,
} from "@456code/client-runtime/consultation";
import {
  isClearComposerCommand,
  parseCrossCheckCommand,
  parseSideChatCommand,
} from "@456code/shared/composerTrigger";
import { fanOutMessage, fanOutPlanMessage } from "@456code/client-runtime/fan-out";
import { readyProposedPlan } from "@456code/client-runtime/proposed-plan";
import { withDraftDepth } from "../fincke/depth";
import { draftFanOutNote } from "../fincke/fanOut";
import { prepareFanOut } from "../fincke/fanOutSend";
import { useFanOutModels } from "../fincke/fanOutState";
import {
  canLeadFanOut,
  consultationUnavailableReason,
  registerConsultationSubmitter,
  resolveConsultationParticipants,
  type ConsultationSheetParams,
} from "../fincke/consultation";
import { crossCheckOffered } from "../fincke/crossCheckOffered";
import { orchestrationV2WorktreePending } from "@456code/shared/orchestrationV2ThreadError";
import {
  compactionBlocksSteering,
  resolveComposerDispatchMode,
  type ActiveTurnComposerAction,
} from "@456code/client-runtime/state/composer-dispatch";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { settlePromise, squashAtomCommandFailure } from "@456code/client-runtime/state/runtime";
import { prepareTurnAttachments } from "../lib/attachmentUpload";
import { DEFAULT_FOLLOW_UP_BEHAVIOR } from "../lib/followUpBehavior";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";
import { environmentThreadDetails } from "./threads";
import {
  endQueuedRunEdit,
  getQueuedRunEdit,
  isQueuedRunEditSaving,
  keptQueuedEditAttachments,
  queuedEditDraftKey,
  removeQueuedRunEditAttachment,
  resolveQueuedEditPayload,
  startQueuedRunEditSave,
  useQueuedRunEdit,
} from "./queued-run-edit";
import { type M, getMessages, msg, useMessages, plural, part } from "gt-react-native";
import { setPendingConnectionError } from "./use-remote-environment-registry";
import { clearThreadComposerError, setThreadComposerError } from "./thread-composer-error";
import {
  useQuietThreadStructure,
  useQuietVisibleTurnItems,
  useQuietVisibleTurnItemsValue,
  useSelectedThreadOutline,
  useThreadStructureValue,
} from "./use-thread-detail";
import { useThreadSelection } from "./use-thread-selection";
import { enqueueThreadOutboxMessage } from "./thread-outbox";
import { hasComposerDraftOperations } from "./composerDraftOperations";
import { dispatchingQueuedMessageIdsAtom, useThreadOutboxMessages } from "./use-thread-outbox";
import { threadEnvironment } from "./threads";
import { useAtomCommand } from "./use-atom-command";

const EMPTY_QUEUE_WORKFLOW_ATOM = Atom.make<null>(null).pipe(
  Atom.withLabel("mobile-thread-queue-workflow:empty"),
);
// Threads whose next send keeps the full history instead of compacting first.
const fullHistoryThreadKeysAtom = Atom.make<Readonly<Record<string, true>>>({}).pipe(
  Atom.keepAlive,
);

function setKeepFullHistory(threadKey: string, keep: boolean) {
  const { [threadKey]: kept, ...rest } = appAtomRegistry.get(fullHistoryThreadKeysAtom);
  if ((kept === true) === keep) return;
  appAtomRegistry.set(fullHistoryThreadKeysAtom, keep ? { ...rest, [threadKey]: true } : rest);
}

const EMPTY_THREAD_SEQUENCE_ATOM = Atom.make(0);

const selectRuntime = (structure: ThreadStructure | null) =>
  structure === null ? null : deriveThreadStructureRuntime(structure);
const selectLatestRun = (structure: ThreadStructure | null) =>
  structure === null ? null : deriveLatestThreadRun(structure);
const selectRunlessWorkStartedAt = (structure: ThreadStructure | null) =>
  structure === null ? null : deriveRunlessWorkStartedAt(structure);
const selectProviderSubagentStatus = (structure: ThreadStructure | null) =>
  structure === null ? null : deriveProviderSubagentStatus(structure);

function selectRunCompaction(activeRunId: string | null) {
  return (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) => {
    const compactMessage = rows.findLast(
      ({ item }) =>
        item.runId === activeRunId &&
        item.type === "user_message" &&
        item.text.trim().toLowerCase() === "/compact" &&
        item.attachments.length === 0,
    );
    return {
      commandActive:
        compactMessage !== undefined &&
        !rows.some(
          ({ item }) =>
            item.runId === activeRunId &&
            item.type === "compaction" &&
            (item.status === "completed" ||
              item.status === "failed" ||
              item.status === "interrupted" ||
              item.status === "cancelled"),
        ),
      running: rows.some(
        ({ item }) =>
          item.runId === activeRunId && item.type === "compaction" && item.status === "running",
      ),
    };
  };
}

export function appendReviewCommentToDraft(
  input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly draft: UpgradedLegacyContext;
    readonly attachments?: ReadonlyArray<DraftComposerImageAttachment>;
  },
  m: M,
): boolean {
  const threadKey = scopedThreadKey(input.environmentId, input.threadId);
  if (
    !insertComposerDraftContext(
      threadKey,
      reidentifyComposerContext(input.draft.text, input.draft.records, uuidv4),
    )
  ) {
    Dialog.alert(
      m(msg("Too many context items")),
      m(msg("Remove some context from the draft and try again.")),
    );
    return false;
  }
  if (input.attachments && input.attachments.length > 0) {
    const rejectedCount = appendComposerDraftAttachments(threadKey, input.attachments, {
      appendReference: true,
    });
    if (rejectedCount > 0) {
      setPendingConnectionError(
        m(
          msg`${plural(
            { count: rejectedCount },
            {
              one: part`${{ count: rejectedCount }} comment attachment was not added. Messages can contain at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} attachments.`,
              other: part`${{ count: rejectedCount }} comment attachments were not added. Messages can contain at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} attachments.`,
            },
          )}`,
        ),
      );
    }
  }
  return true;
}

/** Resolve per call so callbacks created before editing still target the current draft. */
function activeComposerDraftKey(thread: {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
}): string {
  const threadKey = scopedThreadKey(thread.environmentId, thread.id);
  const edit = getQueuedRunEdit(threadKey);
  return edit === null ? threadKey : queuedEditDraftKey(threadKey, edit.runId);
}

export function useThreadDraftForThread(input: {
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
}) {
  const threadKey =
    input.environmentId && input.threadId
      ? scopedThreadKey(input.environmentId, input.threadId)
      : null;
  const draft = useComposerDraft(threadKey);

  return {
    draftMessage: draft.text,
    draftContext: draft.context,
    draftAttachments: draft.attachments,
  };
}

export function useThreadComposerState(input: {
  readonly workspaceMissing?: boolean;
  readonly threadCwd?: string | null;
  /** Forks the thread into a side chat that gets `message`; resolves false when it did not start. */
  readonly startSideChat: (
    source: ScopedThreadRef,
    message: SideChatMessage,
    settings: { readonly runtimeMode: RuntimeMode; readonly modelSelection: ModelSelection },
  ) => Promise<boolean>;
  /** Opens the checker sheet, which sends the `/crosscheck` draft itself. */
  readonly openCrossCheck?: (source: ScopedThreadRef) => void;
  /** Opens the consultation picker sheet, which sends in the current thread on confirm. */
  readonly openConsultation?: (params: ConsultationSheetParams) => void;
}) {
  const {
    selectedThread: selectedThreadShell,
    selectedThreadCreation,
    selectedThreadDetailRef,
    selectedEnvironmentRuntime,
  } = useThreadSelection();
  const resolve = useMessages();
  const selectedThreadProjection = useSelectedThreadOutline();
  const acknowledgedMessages = useAtomValue(acknowledgedThreadMessagesAtom);
  const queuedMessagesByThreadKey = useThreadOutboxMessages();
  const dispatchingQueuedMessageIds = useAtomValue(dispatchingQueuedMessageIdsAtom);
  const editQueuedRun = useAtomCommand(threadEnvironment.editQueuedRun, {
    label: "edit queued message",
    reportFailure: false,
  });
  const [isSavingQueuedEdit, setIsSavingQueuedEdit] = useState(false);
  const savingQueuedEditRef = useRef(false);
  const startingSideChatRef = useRef(false);
  const cleanupConsultationSubmitterRef = useRef<(() => void) | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases any registered consultation sheet submitter when the thread unmounts
  useEffect(
    () => () => {
      cleanupConsultationSubmitterRef.current?.();
      cleanupConsultationSubmitterRef.current = null;
    },
    [],
  );

  const selectedThreadKey = selectedThreadShell
    ? scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id)
    : null;
  const selectedThreadQueuedMessages = selectedThreadKey
    ? (queuedMessagesByThreadKey[selectedThreadKey] ?? []).filter(
        (message) => message.creation === undefined,
      )
    : [];
  // The thread sends one message at a time, the head of its queue.
  const dispatchingQueuedMessageId =
    selectedThreadQueuedMessages.find((message) => dispatchingQueuedMessageIds[message.messageId])
      ?.messageId ?? null;
  const selectedThreadMessages = selectedThreadProjection?.projection.messages;
  const hasAcknowledgedForThread =
    selectedThreadKey !== null &&
    acknowledgedMessages.some(
      (entry) => scopedThreadKey(entry.environmentId, entry.threadId) === selectedThreadKey,
    );
  const selectedThreadSequence = useAtomValue(
    selectedThreadDetailRef === null || !hasAcknowledgedForThread
      ? EMPTY_THREAD_SEQUENCE_ATOM
      : environmentThreadDetails.sequenceAtom(selectedThreadDetailRef),
  );
  const selectedThreadPendingAcknowledgedMessages = selectPendingAcknowledgedMessages(
    acknowledgedMessages,
    {
      threadKey: selectedThreadKey,
      queuedMessages: selectedThreadQueuedMessages,
      sequence: selectedThreadSequence,
      projectedMessages: selectedThreadMessages,
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prunes the app-wide acknowledged atom when the mounted thread catches up
  useEffect(() => {
    if (selectedThreadKey === null || !hasAcknowledgedForThread) return;
    pruneCaughtUpAcknowledgedThreadMessages(selectedThreadKey, {
      sequence: selectedThreadSequence,
      messages: selectedThreadMessages,
    });
  }, [hasAcknowledgedForThread, selectedThreadKey, selectedThreadSequence, selectedThreadMessages]);
  const openCoralSends = useAtomValue(openCoralSendsAtom);
  const threadProjection = useQuietThreadStructure(
    openCoralSends.length > 0 ? selectedThreadDetailRef : null,
  )?.projection;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a turn can be refused long after its send succeeded; each send is forgotten before its text comes back, so this cannot loop
  useEffect(() => {
    if (selectedThreadKey === null || !threadProjection || openCoralSends.length === 0) return;
    settleCoralSends(selectedThreadKey, threadProjection);
  }, [openCoralSends, selectedThreadKey, threadProjection]);

  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const followUpBehavior = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.followUpBehavior ?? DEFAULT_FOLLOW_UP_BEHAVIOR)
    : DEFAULT_FOLLOW_UP_BEHAVIOR;
  const queueWorkflow = useAtomValue(
    selectedThreadDetailRef === null
      ? EMPTY_QUEUE_WORKFLOW_ATOM
      : environmentThreadDetails.queueWorkflowAtom(selectedThreadDetailRef),
  );
  const queuedRunEdit = useQueuedRunEdit(selectedThreadKey);
  const composerDraftKey =
    selectedThreadKey === null
      ? null
      : queuedRunEdit === null
        ? selectedThreadKey
        : queuedEditDraftKey(selectedThreadKey, queuedRunEdit.runId);
  const selectedDraft = useComposerDraftSettings(composerDraftKey);
  const threadDraftSettings = useComposerDraftSettings(selectedThreadKey);
  const selectedThreadQueueCount = selectedThreadQueuedMessages.length;
  const selectedThread = selectedThreadShell;
  const serverConfig = selectedEnvironmentRuntime?.serverConfig;
  const threadModelSelection = selectedThread
    ? resolveThreadModelSelection(serverConfig, selectedThread)
    : null;
  const modelSelection = selectedDraft.modelSelection ?? threadModelSelection;
  const handoffSelection = isModelSelectionUnavailable(
    serverConfig,
    modelSelection,
    selectedThread?.projectId ?? null,
  )
    ? null
    : modelSelection;
  const providers = serverConfig?.providers;
  const freshContext = selectedDraft.freshContext === true;
  const selectPendingHandoff = useMemo(
    () => (structure: ThreadStructure | null) =>
      resolvePendingHandoff(structure, handoffSelection, providers ?? [], freshContext),
    [handoffSelection, providers, freshContext],
  );
  const pendingHandoff = useThreadStructureValue(selectedThreadDetailRef, selectPendingHandoff);
  const runtimeMode = threadDraftSettings.runtimeMode ?? selectedThread?.runtimeMode ?? null;
  const selectedProvider = selectedEnvironmentRuntime?.serverConfig?.providers.find(
    (provider) => provider.instanceId === modelSelection?.instanceId,
  );
  const interactionMode = selectedThread
    ? resolveProviderInteractionMode(
        selectedProvider,
        threadDraftSettings.interactionMode ?? selectedThread.interactionMode,
      )
    : null;
  const canSwitchThreadProvider = threadAllowsProviderSwitch({
    thread: selectedThreadShell,
    projection: selectedThreadProjection?.projection,
  });
  const detailRuntime = useThreadStructureValue(selectedThreadDetailRef, selectRuntime);
  const selectedThreadRuntime = selectedThreadProjection
    ? detailRuntime
    : (selectedThreadShell?.runtime ?? null);
  const selectActivityRun = useMemo(
    () => (structure: ThreadStructure | null) =>
      structure === null ? null : deriveThreadActivityRun(structure, providers),
    [providers],
  );
  const detailActivityRun = useThreadStructureValue(selectedThreadDetailRef, selectActivityRun);
  const selectedThreadActivityRun = selectedThreadProjection
    ? detailActivityRun
    : (selectedThreadShell?.latestRun ?? null);
  const detailLatestRun = useThreadStructureValue(selectedThreadDetailRef, selectLatestRun);
  const selectedThreadAnnouncedRun = announcedRun(
    selectedThreadActivityRun,
    selectedThreadProjection?.projection.runs ?? [],
  );
  const selectedThreadDetailBehindShell = isDetailBehindShell(
    selectedThreadProjection ? detailLatestRun : null,
    selectedThreadShell?.latestRun ?? null,
  );

  const activeRunId =
    selectedThreadRuntime?.activeRunId && threadRuntimeIsActive(selectedThreadRuntime)
      ? selectedThreadRuntime.activeRunId
      : null;
  const selectCompaction = useMemo(() => selectRunCompaction(activeRunId), [activeRunId]);
  const runCompaction = useQuietVisibleTurnItemsValue(
    activeRunId === null ? null : selectedThreadDetailRef,
    selectCompaction,
  );
  const compactCommandIsActive =
    selectedThreadQueuedMessages.some(
      (message) =>
        message.messageId === dispatchingQueuedMessageId &&
        message.text.trim().toLowerCase() === "/compact" &&
        message.attachments.length === 0,
    ) || runCompaction.commandActive;
  const compactionRunning = runCompaction.running;
  const isCompacting = compactCommandIsActive || compactionRunning;
  const compactionBlocksSteer = compactionBlocksSteering({
    compactCommandIsActive,
    compactionRunning,
    steersDuringCompaction: threadSteersDuringCompaction(selectedThreadProjection?.projection),
    run: selectedThreadProjection?.projection.runs.find((run) => run.id === activeRunId),
    messages: selectedThreadMessages,
  });
  const steerAwaitsStop = queueWorkflow?.canPromoteToSteer === true && !compactionBlocksSteer;
  const selectStopRequested = useMemo(
    () => (structure: ThreadStructure | null) => runStopRequested(structure, activeRunId),
    [activeRunId],
  );
  const stopRequested = useThreadStructureValue(
    steerAwaitsStop ? selectedThreadDetailRef : null,
    selectStopRequested,
  );
  const canSteerActiveTurn = steerAwaitsStop && !stopRequested;
  // A stop or a restart holds the queue, completion wakes included, until it
  // is resumed; the queue sheet lists only the user's own messages.
  const queueHeld = queueWorkflow?.isHeld === true;
  const lastErrorClass = selectedThreadRuntime?.lastErrorClass;
  const selectResumableRunId = useMemo(
    () => (structure: ThreadStructure | null) =>
      structure === null
        ? null
        : deriveResumableRunId(structure, lastErrorClass === undefined ? null : { lastErrorClass }),
    [lastErrorClass],
  );
  const resumableRunId = useThreadStructureValue(selectedThreadDetailRef, selectResumableRunId);
  const canResume = selectedThreadProjection
    ? canResumeThread(selectedThreadProjection.projection, resumableRunId, queueHeld)
    : queueHeld;

  const runlessWorkStartedAt = useThreadStructureValue(
    selectedThreadDetailRef,
    selectRunlessWorkStartedAt,
  );
  const activeWorkStartedAt = (() => {
    if (!selectedThreadShell) {
      return null;
    }
    return (
      resolveThreadWorkingStartedAt({
        latestRun: selectedThreadActivityRun,
        runtime: selectedThreadRuntime,
      }) ?? runlessWorkStartedAt
    );
  })();
  const runlessWorkActive = runlessWorkStartedAt !== null;

  const providerSubagentStatus = useThreadStructureValue(
    selectedThreadDetailRef,
    selectProviderSubagentStatus,
  );

  const activeThreadBusy = threadRuntimeIsActive(selectedThreadRuntime);
  const threadIdle =
    !activeThreadBusy &&
    !runlessWorkActive &&
    !isCompacting &&
    selectedThreadQueuedMessages.length === 0;
  // Only a send into an idle thread can compact first, so the rows are read only then.
  const idleDetailRef = threadIdle ? selectedThreadDetailRef : null;
  const idleStructure = useQuietThreadStructure(idleDetailRef);
  const idleVisibleTurnItems = useQuietVisibleTurnItems(idleDetailRef);
  const resumeCompactionTokens = (selection: ModelSelection | null, text: string, now: string) =>
    selectedEnvironmentRuntime?.connectionState === "connected" &&
    idleStructure !== null &&
    serverConfig != null &&
    selection !== null
      ? compactBeforeSendTokens({
          projection: idleStructure.projection,
          visibleTurnItems: idleVisibleTurnItems,
          selection,
          providers: serverConfig.providers,
          settings: serverConfig.settings,
          text,
          threadIdle,
          now,
        })
      : null;
  // Older servers decode the missing setting as false, so true also proves the method exists.
  const latestRun = selectedThread?.latestRun ?? null;
  const promptSuggestionQuery = useEnvironmentQuery(
    selectedThread && latestRun !== null && serverConfig?.settings.promptSuggestionsEnabled === true
      ? orchestrationEnvironment.v2.promptSuggestion({
          environmentId: selectedThread.environmentId,
          input: { threadId: selectedThread.id },
        })
      : null,
  );
  // A fresh session cannot see what the suggestion refers to; a queued edit owns the composer.
  // A sent message is not yet a run, so the last run's suggestion would return until it starts.
  const promptSuggestion =
    activeThreadBusy ||
    selectedThreadQueuedMessages.length > 0 ||
    selectedThreadPendingAcknowledgedMessages.length > 0 ||
    isCompacting ||
    queuedRunEdit !== null ||
    selectedDraft.freshContext === true
      ? null
      : (offeredPromptSuggestion(
          promptSuggestionQuery.data,
          latestRun,
          selectedThreadProjection?.projection.runs ?? [],
        )?.text ?? null);
  const nowMinuteMs = useNowMinuteMs();
  const compactTokens =
    selectedDraft.freshContext === true
      ? null
      : resumeCompactionTokens(modelSelection, "", new Date(nowMinuteMs).toISOString());
  const fullHistoryThreadKeys = useAtomValue(fullHistoryThreadKeysAtom);
  const keepFullHistory =
    selectedThreadKey !== null && fullHistoryThreadKeys[selectedThreadKey] === true;
  const interruptibleRunId = threadRuntimeHasInterruptibleRun(selectedThreadRuntime)
    ? (selectedThreadRuntime?.activeRunId ?? null)
    : null;

  type Thread = NonNullable<typeof selectedThreadShell>;
  type Draft = ReturnType<typeof getComposerDraftSnapshot>;

  /** What a send of this draft runs on: the draft's pick, or the thread's own selection. */
  const draftModelSelection = (draft: Draft, thread: Thread): ModelSelection => {
    const pick = draft.modelSelection;
    if (pick === undefined) return resolveThreadModelSelection(serverConfig, thread);
    return isCoralSelection(serverConfig, pick)
      ? withCoralPickOptions(pick, {
          modelSelection: thread.modelSelection,
          modelSettings: selectedThreadProjection?.projection.thread.modelSettings,
        })
      : pick;
  };

  /** Alerts and returns true when Coral cannot take this message, before anything is cleared. */
  const refusedByCoral = (message: {
    readonly thread: Thread;
    readonly draft: Draft;
    readonly selection: ModelSelection;
    readonly text: string;
    readonly attachmentCount: number;
    readonly title?: string;
  }): boolean => {
    const { thread, draft, selection, text } = message;
    const refusal = coralSendRefusal(
      {
        config: serverConfig,
        selection,
        runtimeMode: draft.runtimeMode ?? thread.runtimeMode,
        attachmentCount: message.attachmentCount,
        text,
      },
      resolve,
    );
    if (refusal !== null) {
      Dialog.alert(message.title ?? resolve(msg("Message not sent")), refusal);
      return true;
    }
    const ref = { environmentId: thread.environmentId, threadId: thread.id };
    if (
      !isCoralSelection(serverConfig, selection) ||
      activeThreadBusy ||
      runlessWorkActive ||
      isCompacting ||
      selectedThreadQueuedMessages.length > 0 ||
      selectedThreadPendingAcknowledgedMessages.length > 0 ||
      draft.freshContext === true ||
      COMPACT_COMMAND_PATTERN.test(text) ||
      !readThreadIsCurrent(ref)
    ) {
      return false;
    }
    const warning = coralFitWarning(
      {
        config: serverConfig,
        cwd: input.threadCwd ?? null,
        projection: selectedThreadProjection?.projection,
        selection,
      },
      resolve,
    );
    if (warning === null) return false;
    Dialog.alert(warning.title, warning.description);
    return true;
  };

  const cancelQueuedRunEdit = () => {
    if (selectedThreadKey === null || savingQueuedEditRef.current) return;
    endQueuedRunEdit(selectedThreadKey);
  };

  const onRemoveQueuedEditAttachment = (attachmentId: string) => {
    if (selectedThreadKey === null) return;
    removeQueuedRunEditAttachment(selectedThreadKey, attachmentId);
  };

  const offersFanOut = (thread: NonNullable<typeof selectedThreadShell>, lead: ModelSelection) =>
    canLeadFanOut(serverConfig, lead, {
      lineage: thread.lineage,
      projection: selectedThreadProjection?.projection,
    });
  const { last: lastFanOutModels } = useFanOutModels(selectedThreadShell?.environmentId ?? null);
  /** The draft's `$fan-out`; undefined when it starts none, null when it cannot start yet. */
  const fanOutFor = (
    thread: NonNullable<typeof selectedThreadShell>,
    draft: ReturnType<typeof getComposerDraftSnapshot>,
    text: string,
    lead: ModelSelection,
  ) => {
    const note = offersFanOut(thread, lead) ? draftFanOutNote(text) : null;
    if (note === null || !serverConfig) return undefined;
    return prepareFanOut(
      {
        note,
        lineup: {
          config: serverConfig,
          edited: draft.fanOutLineup,
          last: lastFanOutModels,
        },
        context: draft.context,
      },
      resolve,
    );
  };

  const saveQueuedRunEdit = async () => {
    const thread = selectedThreadShell;
    if (!thread || savingQueuedEditRef.current) return;
    const threadKey = scopedThreadKey(thread.environmentId, thread.id);
    const edit = getQueuedRunEdit(threadKey);
    if (edit === null) return;
    const draftKey = queuedEditDraftKey(threadKey, edit.runId);
    if (hasComposerDraftOperations(draftKey)) {
      Dialog.alert(
        resolve(msg("Could not save the queued message")),
        resolve(msg("Wait for draft changes to finish before saving.")),
      );
      return;
    }
    const draft = getComposerDraftSnapshot(draftKey);
    const text = trimMessageText(draft.text);
    const keptAttachments = keptQueuedEditAttachments(edit, draft.context);
    if (text.length === 0 && keptAttachments.length === 0 && draft.attachments.length === 0) {
      Dialog.alert(
        resolve(msg("Add a message")),
        resolve(msg("A queued message cannot be left empty.")),
      );
      return;
    }
    if (keptAttachments.length + draft.attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      Dialog.alert(
        resolve(msg("Too many attachments")),
        resolve(
          msg`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
        ),
      );
      return;
    }
    // A queued message stays in its thread, so saving `/side` would send it to main.
    if (parseSideChatCommand(text)) {
      Dialog.alert(
        resolve(msg("Queued message not updated")),
        resolve(
          msg`A queued message can't move to a side chat. Remove ${{ side: "/side" }} or ${{ btw: "/btw" }} to save it.`,
        ),
      );
      return;
    }
    if (parseCrossCheckCommand(text)) {
      Dialog.alert(
        resolve(msg("Queued message not updated")),
        resolve(
          msg`A queued message can't start a cross-check. Remove ${{ command: "/crosscheck" }} to save it.`,
        ),
      );
      return;
    }
    if (parseConsultationCommand(text)) {
      Dialog.alert(
        resolve(msg("Queued message not updated")),
        resolve(
          msg`A queued message can't start a consultation. Remove ${{ consult: "/consult" }} or ${{ debate: "/debate" }} to save it.`,
        ),
      );
      return;
    }
    const modelSelection =
      draft.modelSelection === undefined
        ? thread.modelSelection
        : draftModelSelection(draft, thread);
    if (
      refusedByCoral({
        thread,
        draft,
        selection: modelSelection,
        text,
        attachmentCount: keptAttachments.length + draft.attachments.length,
        title: resolve(msg("Queued message not updated")),
      })
    ) {
      return;
    }
    const fanOut = fanOutFor(thread, draft, text, draftModelSelection(draft, thread));
    if (fanOut === null) return;
    const finishSave = startQueuedRunEditSave(threadKey);
    if (finishSave === null) return;
    savingQueuedEditRef.current = true;
    setIsSavingQueuedEdit(true);
    const capabilities = selectedEnvironmentRuntime?.serverConfig?.environment.capabilities;
    const prepared = await settlePromise(() =>
      Effect.runPromise(
        prepareTurnAttachments({
          environmentId: thread.environmentId,
          attachments: draft.attachments,
          supportsImageUploads: capabilities !== undefined,
          uploadAttachment: (attachment) =>
            uploadComposerAttachmentShared(thread.environmentId, attachment),
        }),
      ),
    );
    if (AsyncResult.isFailure(prepared)) {
      savingQueuedEditRef.current = false;
      setIsSavingQueuedEdit(false);
      finishSave(false);
      const error = squashAtomCommandFailure(prepared);
      Dialog.alert(
        resolve(msg("Could not save the queued message")),
        errorDisplayMessage(error, resolve) ?? resolve(msg("Your edit is still in the composer.")),
      );
      return;
    }
    if (prepared.value.status !== "ready") {
      savingQueuedEditRef.current = false;
      setIsSavingQueuedEdit(false);
      finishSave(false);
      return;
    }
    const payload = resolveQueuedEditPayload({
      edit,
      draftContext: draft.context,
      draftAttachments: draft.attachments,
      uploaded: prepared.value.attachments,
    });
    const message = fanOut
      ? fanOutMessage({ ...fanOut, context: payload.context })
      : { text, context: payload.context };
    // Without a context the server keeps the depth and records the message already has.
    const context =
      message.context || !Equal.equals(draft.depth, edit.originalDepth)
        ? withDraftDepth(message.context, {
            environmentId: thread.environmentId,
            threadId: thread.id,
            edited: draft.depth,
          })
        : undefined;
    const result = await editQueuedRun({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        runId: edit.runId,
        text: restoreAttachmentOnlyBootstrapPrompt(message.text, payload.attachments.length > 0),
        ...(!edit.followsThreadSelection || draft.modelSelection ? { modelSelection } : {}),
        edit: {
          messageId: edit.messageId,
          attachments: payload.attachments,
          ...(context ? { context } : {}),
        },
      },
    });
    savingQueuedEditRef.current = false;
    setIsSavingQueuedEdit(false);
    if (result._tag !== "Success") {
      // The run left the queue during the save; its exit already told the composer what happened.
      if (!finishSave(false)) return;
      Dialog.alert(
        resolve(msg("Could not save the queued message")),
        resolve(msg("It may have already started. Your edit is still in the composer.")),
      );
      return;
    }
    // False when the edit was cancelled or begun again meanwhile; its draft is the newer edit's.
    if (finishSave(true)) {
      clearComposerDraft(draftKey, {
        deferAttachmentCleanup: true,
      });
    }
    scheduleUnusedComposerAttachmentCleanup(draft.attachments);
  };

  const { openCrossCheck, openConsultation } = input;
  const offersCrossCheck =
    openCrossCheck !== undefined &&
    crossCheckOffered(
      { selectedThread: selectedThreadShell, selectedThreadCreation, selectedEnvironmentRuntime },
      selectedThreadProjection?.projection.runs ?? [],
    );
  const offersConsultation =
    openConsultation !== undefined &&
    consultationUnavailableReason(
      {
        thread: selectedThreadShell,
        threadCreation: selectedThreadCreation,
        serverConfig,
        modelSelection,
        projection: selectedThreadProjection?.projection,
      },
      resolve,
    ) === null;

  const enqueueCurrentThreadMessage = (params: {
    readonly sendText: string;
    readonly sendContext: ReturnType<typeof getComposerDraftSnapshot>["context"];
    readonly restoreText: string;
    readonly restoreContext: ReturnType<typeof getComposerDraftSnapshot>["context"];
    readonly attachments: ReturnType<typeof getComposerDraftSnapshot>["attachments"];
    readonly modelSelection: ModelSelection;
    readonly provider: NonNullable<typeof serverConfig>["providers"][number] | undefined;
    readonly draft: ReturnType<typeof getComposerDraftSnapshot>;
    readonly thread: NonNullable<typeof selectedThreadShell>;
    readonly threadKey: string;
    readonly followUpOverride: ActiveTurnComposerAction | undefined;
    readonly isApprovalRedirect: boolean;
    readonly onWillEnqueue: (() => void) | undefined;
    readonly implementsPlan?: PlanId | undefined;
  }) => {
    // Resolve at send time because outbox delivery may be delayed.
    // An approval redirect must steer the waiting turn instead of queueing behind it.
    const activeTurnDefault = params.isApprovalRedirect ? "steer" : followUpBehavior;
    const followUpAction = resolveComposerDispatchMode({
      running: activeThreadBusy && canSteerActiveTurn,
      alternateModifier:
        params.followUpOverride !== undefined && params.followUpOverride !== activeTurnDefault,
      activeTurnDefault,
    });
    const setupRunning = [selectedThreadActivityRun?.status, selectedThreadRuntime?.status].some(
      (status) => status === "preparing" || status === "starting",
    );
    // An unsteerable turn resolves to "auto" above, but a send that promised to wait must queue.
    const mustQueue = activeThreadBusy && params.followUpOverride === "queue";
    const followUpDispatchMode =
      setupRunning || mustQueue ? "queue" : followUpAction === "auto" ? null : followUpAction;

    // A redirect belongs to the approval it answers; the armed session waits for the next message.
    const freshContext = !params.isApprovalRedirect && isFreshSessionPending(params.threadKey);
    const metadata = makeQueuedMessageMetadata();
    // A fresh session drops the context a compaction would summarize. Only a send the notice
    // announced compacts, since the notice's minute clock can trail the exact deadline.
    const compactBeforeSend =
      compactTokens !== null &&
      !freshContext &&
      followUpDispatchMode === null &&
      appAtomRegistry.get(fullHistoryThreadKeysAtom)[params.threadKey] !== true &&
      resumeCompactionTokens(params.modelSelection, params.sendText, metadata.createdAt) !== null;
    const messageId = MessageId.make(metadata.messageId);
    params.onWillEnqueue?.();
    clearThreadComposerError(params.threadKey);
    const enqueuePromise = enqueueThreadOutboxMessage({
      environmentId: params.thread.environmentId,
      threadId: params.thread.id,
      messageId,
      commandId: CommandId.make(metadata.commandId),
      text: params.sendText,
      attachments: [...params.attachments],
      context: withDraftDepth(params.sendContext, {
        environmentId: params.thread.environmentId,
        threadId: params.thread.id,
        edited: params.draft.depth,
      }),
      ...queuedModelFields({
        config: serverConfig,
        pick: params.draft.modelSelection,
        selection: params.modelSelection,
        threadSelection: params.thread.modelSelection,
      }),
      runtimeMode: params.draft.runtimeMode ?? params.thread.runtimeMode,
      interactionMode:
        params.implementsPlan === undefined
          ? resolveProviderInteractionMode(
              params.provider,
              params.draft.interactionMode ?? params.thread.interactionMode,
            )
          : "default",
      ...(params.implementsPlan === undefined
        ? {}
        : {
            sourceProposedPlan: { threadId: params.thread.id, planId: params.implementsPlan },
          }),
      ...(compactBeforeSend
        ? { compactBeforeSend, dispatchMode: "queue" as const }
        : followUpDispatchMode === null
          ? {}
          : { dispatchMode: followUpDispatchMode }),
      ...(freshContext ? { freshContext: true } : {}),
      createdAt: metadata.createdAt,
    });
    clearComposerDraftContent(params.threadKey, { deferAttachmentCleanup: true });
    if (params.implementsPlan !== undefined) {
      updateComposerDraftSettings(params.threadKey, { interactionMode: "default" });
    }
    if (freshContext) setFreshSessionPending(params.threadKey, false);
    const settled = enqueuePromise.then(
      () => {
        setKeepFullHistory(params.threadKey, false);
        scheduleUnusedComposerAttachmentCleanup(params.attachments);
        return true;
      },
      (error: unknown) => {
        // Restore with uncapped append; capped merge could drop attachments added during the failed write.
        void mergeComposerDraftContent(params.threadKey, {
          text: params.restoreText,
          context: params.restoreContext,
          fanOutLineup: params.draft.fanOutLineup,
          depth: params.draft.depth,
          attachments: [],
        });
        appendComposerDraftAttachments(params.threadKey, params.attachments, { restore: true });
        if (params.implementsPlan !== undefined) {
          updateComposerDraftSettings(params.threadKey, {
            interactionMode: params.draft.interactionMode,
          });
        }
        if (freshContext) setFreshSessionPending(params.threadKey, true);
        setThreadComposerError(
          params.threadKey,
          errorDisplayMessage(error, resolve) ?? resolve(msg("Failed to save the queued message.")),
        );
        return false;
      },
    );
    return { messageId, settled };
  };

  const onSendMessage = async (
    followUpOverride?: ActiveTurnComposerAction,
    beforeDispatch?: (
      text: string,
      hasAttachmentsOrContext: boolean,
    ) => Promise<boolean | "responded">,
    onWillEnqueue?: () => void,
  ) => {
    if (
      selectedThreadShell &&
      selectedEnvironmentRuntime?.connectionState === "connected" &&
      !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope)
    )
      return null;
    if (!selectedThreadShell) {
      return null;
    }
    // Before thread creation succeeds, follow-ups could become orphaned and be dropped by the drain.
    if (selectedThreadCreation !== null) {
      return null;
    }

    const editKey = scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id);
    if (getQueuedRunEdit(editKey) !== null) {
      await saveQueuedRunEdit();
      return null;
    }
    if (input.workspaceMissing) return null;

    // Until a side chat start settles, its draft may be only partly back in the composer.
    if (startingSideChatRef.current) return null;
    const threadKey = scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id);
    const draft = getComposerDraftSnapshot(threadKey);
    if (appAtomRegistry.get(composerContextImportsAtom)[threadKey]) return null;
    const thread = selectedThreadShell;
    const text = trimMessageText(draft.text);
    const attachments = draft.attachments;
    if (
      composerAttachmentUploadBlockReason(
        {
          environmentId: selectedThreadShell.environmentId,
          attachments,
          connected: selectedEnvironmentRuntime?.connectionState === "connected",
          serverConfig: selectedEnvironmentRuntime?.serverConfig ?? null,
          states: appAtomRegistry.get(composerAttachmentUploadsAtom),
        },
        resolve,
      ) !== null
    )
      return null;
    if (text.length === 0 && attachments.length === 0) {
      return null;
    }
    const serverConfig = selectedEnvironmentRuntime?.serverConfig;
    const modelSelection = draftModelSelection(draft, thread);
    const modelUnavailable =
      selectedEnvironmentRuntime?.connectionState === "connected" &&
      isModelSelectionUnavailable(serverConfig, modelSelection, thread.projectId);
    const alertModelUnavailable = () => {
      const { title, detail } = describeUnavailableModelSelection(
        serverConfig,
        modelSelection,
        thread.projectId,
        resolve,
      );
      Dialog.alert(title, detail);
    };
    // Recovery preserves over-cap attachments; require trimming or outbox delivery would reject indefinitely.
    if (attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      Dialog.alert(
        resolve(msg("Too many attachments")),
        resolve(
          msg`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
        ),
      );
      return null;
    }

    const contextBlockReason = composerContextSendBlockReason(draft.context, resolve);
    if (contextBlockReason) {
      Dialog.alert(resolve(msg("Too much context")), contextBlockReason);
      return null;
    }

    // Before the thread's own model checks, since another model does the checking.
    if (beforeDispatch === undefined && parseCrossCheckCommand(text)) {
      if (offersCrossCheck) {
        openCrossCheck({ environmentId: thread.environmentId, threadId: thread.id });
      } else {
        Dialog.alert(
          resolve(msg("Cross-check not started")),
          resolve(msg("A cross-check needs a thread with a finished turn.")),
        );
      }
      return null;
    }

    const consultationCommand =
      beforeDispatch === undefined ? parseConsultationCommand(text, serverConfig?.providers) : null;
    if (consultationCommand) {
      const blockedReason = consultationUnavailableReason(
        {
          thread,
          threadCreation: selectedThreadCreation,
          serverConfig,
          modelSelection,
          projection: selectedThreadProjection?.projection,
        },
        resolve,
      );
      if (blockedReason !== null) {
        Dialog.alert(resolve(msg("Consultation not started")), blockedReason);
        return null;
      }
      if (modelUnavailable) {
        alertModelUnavailable();
        return null;
      }
      const leadProvider = serverConfig?.providers.find(
        (entry) => entry.instanceId === modelSelection.instanceId,
      );
      const sendConsultationInThread = (
        command: typeof consultationCommand,
        participants: ReadonlyArray<ModelSelection>,
        targetDraft: typeof draft,
        targetSelection: ModelSelection,
        targetProvider: typeof leadProvider,
      ) => {
        const built = consultationMessage({
          ...command,
          participants,
          requestId: uuidv4(),
          context: targetDraft.context,
        });
        const builtContextBlock = composerContextSendBlockReason(built.context, resolve);
        if (builtContextBlock) {
          Dialog.alert(resolve(msg("Too much context")), builtContextBlock);
          return null;
        }
        if (
          refusedByCoral({
            thread,
            draft: targetDraft,
            selection: targetSelection,
            text: built.text,
            attachmentCount: targetDraft.attachments.length,
          })
        ) {
          return null;
        }
        const queued = enqueueCurrentThreadMessage({
          sendText: built.text,
          sendContext: built.context,
          restoreText: targetDraft.text,
          restoreContext: targetDraft.context,
          attachments: targetDraft.attachments,
          modelSelection: targetSelection,
          provider: targetProvider,
          draft: targetDraft,
          thread,
          threadKey,
          followUpOverride,
          isApprovalRedirect: false,
          onWillEnqueue,
        });
        if (queued && command.mode !== "continue") {
          void savePreferences(
            command.mode === "consult"
              ? { consultationConsultModels: [...participants] }
              : { consultationDebateModels: [...participants] },
          );
        }
        return queued;
      };

      if (consultationCommand.mode === "continue") {
        return (
          sendConsultationInThread(consultationCommand, [], draft, modelSelection, leadProvider)
            ?.messageId ?? null
        );
      }

      const { resolved, unresolved } = resolveConsultationParticipants(
        consultationCommand.participants,
        serverConfig,
        input.threadCwd ?? null,
        thread.projectId,
      );
      const unresolvedCount = unresolved.length + (consultationCommand.unresolved?.length ?? 0);
      if (
        unresolvedCount === 0 &&
        resolved.length >= consultationMinimum(consultationCommand.mode)
      ) {
        return (
          sendConsultationInThread(
            consultationCommand,
            resolved,
            draft,
            modelSelection,
            leadProvider,
          )?.messageId ?? null
        );
      }

      if (!openConsultation) {
        Dialog.alert(
          resolve(msg("Consultation not started")),
          resolve(msg("Could not open the model picker.")),
        );
        return null;
      }
      cleanupConsultationSubmitterRef.current?.();
      const submitKey = uuidv4();
      cleanupConsultationSubmitterRef.current = registerConsultationSubmitter(
        submitKey,
        async (pickedParticipants) => {
          const latestDraft = getComposerDraftSnapshot(threadKey);
          const latestCommand = parseConsultationCommand(
            trimMessageText(latestDraft.text),
            serverConfig?.providers,
          );
          if (!latestCommand || latestCommand.mode !== consultationCommand.mode) {
            return false;
          }
          if (latestDraft.attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
            Dialog.alert(
              resolve(msg("Too many attachments")),
              resolve(
                msg`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
              ),
            );
            return false;
          }
          const latestSelection = draftModelSelection(latestDraft, thread);
          const latestBlocked = consultationUnavailableReason(
            {
              thread,
              threadCreation: selectedThreadCreation,
              serverConfig,
              modelSelection: latestSelection,
              projection: selectedThreadProjection?.projection,
            },
            resolve,
          );
          if (latestBlocked !== null) {
            Dialog.alert(resolve(msg("Consultation not started")), latestBlocked);
            return false;
          }
          if (
            selectedEnvironmentRuntime?.connectionState === "connected" &&
            isModelSelectionUnavailable(serverConfig, latestSelection, thread.projectId)
          ) {
            const { title, detail } = describeUnavailableModelSelection(
              serverConfig,
              latestSelection,
              thread.projectId,
              resolve,
            );
            Dialog.alert(title, detail);
            return false;
          }
          const latestProvider = serverConfig?.providers.find(
            (entry) => entry.instanceId === latestSelection.instanceId,
          );
          const queued = sendConsultationInThread(
            latestCommand,
            pickedParticipants,
            latestDraft,
            latestSelection,
            latestProvider,
          );
          if (!queued) return false;
          const ok = await queued.settled;
          if (ok) {
            cleanupConsultationSubmitterRef.current?.();
            cleanupConsultationSubmitterRef.current = null;
          }
          return ok;
        },
      );
      openConsultation({
        environmentId: thread.environmentId,
        projectId: thread.projectId,
        cwd: input.threadCwd ?? null,
        lead: modelSelection,
        mode: consultationCommand.mode,
        submitKey,
        explicitParticipants: resolved,
        hasExplicitMentions: consultationCommand.participants.length > 0 || unresolvedCount > 0,
        unresolvedCount,
      });
      return null;
    }

    // A redirect's text answers its approval, so `/side` there is that text, not the command.
    const sideChatCommand = beforeDispatch === undefined ? parseSideChatCommand(text) : null;
    if (sideChatCommand) {
      if (sideChatUnavailableReason !== null) {
        Dialog.alert(resolve(msg("Side chat not started")), sideChatUnavailableReason);
      } else if (
        sideChatCommand.prompt.length === 0 &&
        attachments.length === 0 &&
        (draft.context?.records.length ?? 0) === 0
      ) {
        Dialog.alert(
          resolve(msg("Ask a side question")),
          resolve(msg`Type the question after ${{ command: "/side" }}, then send it.`),
        );
      } else if (modelUnavailable) {
        alertModelUnavailable();
      } else if (
        !refusedByCoral({
          thread,
          draft,
          selection: modelSelection,
          text: sideChatCommand.prompt,
          attachmentCount: attachments.length,
        })
      ) {
        startingSideChatRef.current = true;
        // Cleared at send, like a queued message, so nothing in it can vanish mid-start. The
        // holds keep the local files until the side chat has them or the draft has them back.
        const fileHolds = attachments
          .filter(isFileBackedComposerAttachment)
          .map(retainComposerAttachmentFileForPreview);
        const starting = settlePromise(async () => {
          const prepared = await Effect.runPromise(
            prepareTurnAttachments({
              environmentId: thread.environmentId,
              attachments,
              supportsImageUploads: true,
              uploadAttachment: (attachment) =>
                uploadComposerAttachmentShared(thread.environmentId, attachment),
            }),
          );
          if (prepared.status !== "ready") return false;
          return input.startSideChat(
            { environmentId: thread.environmentId, threadId: thread.id },
            {
              ...serializeComposerMessageForServer(
                restoreAttachmentOnlyBootstrapPrompt(
                  sideChatCommand.prompt,
                  prepared.attachments.length > 0,
                ),
                withDraftDepth(
                  uploadedComposerContext(draft.context, attachments, prepared.attachments),
                  {
                    environmentId: thread.environmentId,
                    threadId: thread.id,
                    edited: draft.depth,
                    startsThread: true,
                  },
                ),
              ),
              attachments: prepared.attachments,
              draftAttachments: attachments,
              titleSeed: deriveThreadTitleSeed(
                { text: sideChatCommand.prompt, attachments },
                resolve,
              ),
            },
            {
              runtimeMode: draft.runtimeMode ?? thread.runtimeMode,
              modelSelection,
            },
          );
        });
        // Only now: the side chat has joined the draft's uploads, so none of them starts over.
        clearComposerDraftContent(threadKey, { deferAttachmentCleanup: true });
        const started = await starting;
        if (AsyncResult.isSuccess(started) && started.value) {
          scheduleUnusedComposerAttachmentCleanup(attachments);
        } else {
          // Restore with uncapped append; a capped merge could drop attachments added meanwhile.
          // A failed disk write still leaves the merged draft in memory, and the append saves again.
          await mergeComposerDraftContent(threadKey, {
            text: draft.text,
            context: draft.context,
            depth: draft.depth,
            attachments: [],
          }).catch(() => undefined);
          appendComposerDraftAttachments(threadKey, attachments, { restore: true });
          if (AsyncResult.isFailure(started)) {
            const error = squashAtomCommandFailure(started);
            const m = await getMessages();
            Dialog.alert(
              m(msg("Side chat not started")),
              errorDisplayMessage(error, m) ?? m(msg("Could not start a side chat.")),
            );
          }
        }
        startingSideChatRef.current = false;
        for (const release of fileHolds) release();
      }
      return null;
    }
    // A redirect's text answers its approval, so /clear there is that text, not the command.
    if (
      beforeDispatch === undefined &&
      selectedEnvironmentRuntime?.serverConfig?.environment.capabilities.freshContext === true &&
      thread.latestRun != null &&
      attachments.length === 0 &&
      draft.context === undefined &&
      isClearComposerCommand(text)
    ) {
      setFreshSessionPending(threadKey, true);
      clearComposerDraftContent(threadKey);
      return null;
    }

    if (modelUnavailable) {
      alertModelUnavailable();
      return null;
    }
    if (
      refusedByCoral({
        thread,
        draft,
        selection: modelSelection,
        text,
        attachmentCount: attachments.length,
      })
    ) {
      return null;
    }
    const provider = serverConfig?.providers.find(
      (entry) => entry.instanceId === modelSelection.instanceId,
    );
    if (beforeDispatch !== undefined) {
      if (offersFanOut(thread, modelSelection) && draftFanOutNote(text) !== null) {
        Dialog.alert(
          resolve(msg("Fan-out not started")),
          resolve(msg("Answer the approval before starting a fan-out.")),
        );
        return null;
      }
      const response = await beforeDispatch(
        text,
        attachments.length > 0 || draft.context !== undefined,
      );
      if (!response) return null;
      // A context paste still landing, or any draft or settings change while approvals were
      // declined, means this snapshot is no longer what the user sent.
      if (appAtomRegistry.get(composerContextImportsAtom)[threadKey]) return null;
      const current = getComposerDraftSnapshot(threadKey);
      if (
        current.text !== draft.text ||
        JSON.stringify(current.context) !== JSON.stringify(draft.context) ||
        JSON.stringify(current.modelSelection) !== JSON.stringify(draft.modelSelection) ||
        current.depth !== draft.depth ||
        current.runtimeMode !== draft.runtimeMode ||
        current.interactionMode !== draft.interactionMode ||
        current.attachments.length !== attachments.length ||
        current.attachments.some((attachment, index) => attachment.id !== attachments[index]?.id)
      )
        return null;
      if (response === "responded") {
        clearComposerDraftContent(threadKey);
        return null;
      }
    }

    const fanOut =
      beforeDispatch === undefined ? fanOutFor(thread, draft, text, modelSelection) : undefined;
    if (fanOut === null) return null;
    // On a ready plan, the command alone implements it. With more text it is a new request.
    const plan =
      fanOut?.note === "" && attachments.length === 0 && !activeThreadBusy
        ? readyProposedPlan({
            projection: idleStructure?.projection,
            latestRunId: thread.latestRun?.runId,
            interactionMode,
          })
        : null;
    const message = !fanOut
      ? { text, context: draft.context }
      : plan
        ? fanOutPlanMessage({
            ...fanOut,
            planMarkdown: plan.planMarkdown,
            context: draft.context,
          })
        : fanOutMessage({ ...fanOut, context: draft.context });

    return enqueueCurrentThreadMessage({
      sendText: message.text,
      sendContext: message.context,
      restoreText: text,
      restoreContext: draft.context,
      attachments,
      modelSelection,
      provider,
      draft,
      thread,
      threadKey,
      followUpOverride,
      isApprovalRedirect: beforeDispatch !== undefined,
      onWillEnqueue,
      implementsPlan: plan?.id,
    }).messageId;
  };

  // Side chats do not nest or start from subagents, and need a server that forks them.
  const sideChatUnavailableReason = (() => {
    const serverConfig = selectedEnvironmentRuntime?.serverConfig;
    if (selectedThreadShell?.lineage.sideChat === true)
      return resolve(msg("Side chats cannot start side chats."));
    if (selectedThreadShell?.lineage.relationshipToParent === "subagent") {
      return resolve(msg("Subagent threads cannot start side chats."));
    }
    if (!selectedThreadShell || !serverConfig) {
      return resolve(msg("Side chats are not ready yet. Try again in a moment."));
    }
    if (serverConfig.environment.capabilities.sideChats !== true) {
      return resolve(
        msg`Update this environment's ${{ product: "456code" }} server to use side chats.`,
      );
    }
    if (selectedThreadCreation !== null) {
      return resolve(msg("Side chats start after the first message."));
    }
    if (
      orchestrationV2WorktreePending(
        selectedThreadShell.worktreePath ?? null,
        selectedThreadProjection?.projection.runs ?? [],
      )
    ) {
      return resolve(msg("Available once the thread's worktree is set up."));
    }
    return null;
  })();

  /** Queues a standalone text command such as `/goal clear` and leaves the composer draft alone. */
  const onSendCommand = async (text: string) => {
    if (
      input.workspaceMissing ||
      !selectedThreadShell ||
      selectedThreadCreation !== null ||
      (selectedEnvironmentRuntime?.connectionState === "connected" &&
        !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope))
    ) {
      return null;
    }
    const thread = selectedThreadShell;
    // Goal commands belong to the thread itself, not the model or modes picked in the draft.
    const serverConfig = selectedEnvironmentRuntime?.serverConfig;
    const modelSelection = resolveThreadModelSelection(serverConfig, thread);
    if (
      selectedEnvironmentRuntime?.connectionState === "connected" &&
      isModelSelectionUnavailable(serverConfig, modelSelection, thread.projectId)
    ) {
      const { title, detail } = describeUnavailableModelSelection(
        serverConfig,
        modelSelection,
        thread.projectId,
        resolve,
      );
      Dialog.alert(title, detail);
      return null;
    }
    const metadata = makeQueuedMessageMetadata();
    const messageId = MessageId.make(metadata.messageId);
    await enqueueThreadOutboxMessage({
      environmentId: thread.environmentId,
      threadId: thread.id,
      messageId,
      commandId: CommandId.make(metadata.commandId),
      text,
      restoreToDraft: false,
      attachments: [],
      ...queuedModelFields({
        config: serverConfig,
        pick: undefined,
        selection: modelSelection,
        threadSelection: thread.modelSelection,
      }),
      runtimeMode: thread.runtimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      createdAt: metadata.createdAt,
    });
    return messageId;
  };

  const onChangeDraftMessage = (value: string) => {
    if (!selectedThreadShell) {
      return;
    }

    const threadKey = activeComposerDraftKey(selectedThreadShell);
    setComposerDraftText(threadKey, value);
  };

  const {
    onPickDraftMedia,
    onPickDraftFiles,
    onNativePasteImages,
    onNativePasteText,
    onAttachPreviewFile,
  } = useComposerAttachmentActions({
    draftKey: selectedThreadShell ? activeComposerDraftKey(selectedThreadShell) : null,
    serverConfig: selectedEnvironmentRuntime?.serverConfig,
    queuedEditThreadKey: queuedRunEdit === null ? null : selectedThreadKey,
  });

  const onRemoveDraftImage = (imageId: string) => {
    if (!selectedThreadShell) {
      return;
    }

    const threadKey = activeComposerDraftKey(selectedThreadShell);
    removeComposerDraftAttachment(threadKey, imageId);
  };

  const onUpdateInteractionMode = (value: ProviderInteractionMode) => {
    if (!selectedThreadKey) {
      return;
    }
    const modelSelection =
      getComposerDraftSnapshot(selectedThreadKey).modelSelection ?? selectedThread?.modelSelection;
    const provider = selectedEnvironmentRuntime?.serverConfig?.providers.find(
      (candidate) => candidate.instanceId === modelSelection?.instanceId,
    );
    updateComposerDraftSettings(selectedThreadKey, {
      interactionMode: resolveProviderInteractionMode(provider, value),
    });
  };

  return {
    offersCrossCheck,
    offersConsultation,
    promptSuggestion,
    selectedThreadActivityRun,
    selectedThreadAnnouncedRun,
    selectedThreadDetailBehindShell,
    selectedThreadQueueCount,
    selectedThreadQueuedMessages,
    selectedThreadPendingAcknowledgedMessages,
    dispatchingQueuedMessageId,
    activeWorkStartedAt,
    runlessWorkActive,
    extensionStatuses: deriveProviderExtensionStatuses(
      selectedThreadProjection?.projection ?? null,
    ),
    providerSubagentStatus,
    isCompacting,
    compactBeforeSend:
      compactTokens === null || selectedThreadKey === null
        ? null
        : {
            tokens: compactTokens,
            keepFullHistory,
            toggleKeepFullHistory: () => setKeepFullHistory(selectedThreadKey, !keepFullHistory),
          },
    composerDraftKey,
    followUpBehavior,
    canSteerActiveTurn,
    queueHeld,
    resumableRunId,
    canResume,
    queuedRunEdit,
    isSavingQueuedEdit,
    cancelQueuedRunEdit,
    onRemoveQueuedEditAttachment,
    modelSelection,
    pendingHandoff,
    canSwitchThreadProvider,
    runtimeMode,
    interactionMode,
    activeThreadBusy,
    interruptibleRunId,
    onChangeDraftMessage,
    onPickDraftMedia,
    onPickDraftFiles,
    onNativePasteImages,
    onAttachPreviewFile: async (loadFile: Parameters<typeof onAttachPreviewFile>[0]) => {
      if (selectedThreadKey !== null && isQueuedRunEditSaving(selectedThreadKey)) {
        Dialog.alert(resolve(msg("Could not attach photo or video")), resolve(msg("Try again.")));
        return;
      }
      await onAttachPreviewFile(loadFile);
    },
    onNativePasteText,
    onRemoveDraftImage,
    onSendMessage,
    onUpdateInteractionMode,
    onSendCommand,
    sideChatUnavailableReason,
  };
}

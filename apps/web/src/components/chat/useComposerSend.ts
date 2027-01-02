// apps/web/src/components/chat/useComposerSend.ts
// validates and dispatches composer sends for the active thread
import { canSendToProvider } from "../../fincke/coralSendPolicy";
import {
  formatCoralSendRefusal,
  prepareComposerTargets,
} from "@456code/client-runtime/state/coral-send-policy";
import * as Equal from "effect/Equal";
import { getLocale, type M, useMessages, msg } from "gt-react";
import { thrownErrorMessage } from "@456code/client-runtime/errors";
import {
  isClearComposerCommand,
  isForkComposerCommand,
  parseCrossCheckCommand,
  parseSideChatCommand,
} from "@456code/shared/composerTrigger";
import type { CrossCheckPick } from "@456code/client-runtime/cross-check";
import {
  consultationMessage,
  parseConsultationCommand,
} from "@456code/client-runtime/consultation";
import {
  fanOutLineupFor,
  fanOutLineupProblem,
  fanOutMessage,
  fanOutPlanMessage,
  fanOutRoleLabel,
} from "@456code/client-runtime/fan-out";
import { depthForNewThread, resolveDepth, withDepth } from "../../fincke/workDepth";
import type { CrossCheckNote } from "../../fincke/useCrossCheck";
import { readWorktreeBaseBranch } from "../../worktreeRepositoryChoiceStore";
import { armFreshSession, disarmFreshSession, readFreshSessionArm } from "./freshSessionArms";
import {
  mergeDirectPreviewAnnotation,
  resolveBackgroundDraftWorkspaceOptions,
  shouldDockDraftHeroForSubmission,
  restorePlanFollowUpComposer,
  buildExpiredTerminalContextToastCopy,
  deriveComposerSendState,
  draftFanOutNote,
  startsPlanFanOut,
  boundAttachmentIds,
  formatOutgoingPrompt,
  optimisticMessageAttachments,
  planComposerTurn,
  deriveComposerSendTitle,
  snapshotComposerSend,
  withMessageContext,
  makeThreadErrorSetter,
} from "../ChatView.logic";
import { parseFastModeCommand } from "@456code/client-runtime/fast-mode";
import { isUsageLimitsCommand } from "@456code/shared/usageLimits";
import { isSkillReloadCommand } from "@456code/client-runtime/providerSkills";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type {
  ComposerContextRecord,
  ResponseContextRecord,
  ThreadContextRecord,
} from "@456code/contracts/composerContext";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { PreviewAnnotationPayload } from "@456code/contracts/ipc";
import { DEFAULT_MODEL } from "@456code/contracts/model";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { ProviderInteractionMode, RuntimeMode } from "@456code/contracts/providerPolicy";
import type { UnifiedSettings } from "@456code/contracts/settings";

import { wasBootstrapThreadDeleted, wasLaunchThreadIdTaken } from "@456code/client-runtime/errors";
import {
  approvalArrivedSince,
  approvalSendEffect,
} from "@456code/client-runtime/state/approval-actions";
import {
  declinePendingApprovals,
  sendApprovalFeedback,
} from "@456code/client-runtime/state/thread-requests";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@456code/client-runtime/environment";
import { createModelSelection } from "@456code/shared/model";
import { type SetStateAction, useLayoutEffect, useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@456code/client-runtime/state/runtime";
import {
  type ComposerSubmissionIntent,
  collapseExpandedComposerCursor,
  parseStandaloneComposerSlashCommand,
} from "../../composer-logic";
import { resolvePlanFollowUpSubmission } from "../../proposedPlan";
import { type ChatMessage } from "../../types";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { rememberCopiedComposerAttachments } from "~/lib/copiedComposerAttachments";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  encodeComposerContextFragment,
} from "@456code/shared/composerContextClipboard";
import { newMessageId, newThreadId, randomUUID } from "~/lib/utils";
import { planAdvanceToNextThread } from "../../advanceToNextThread";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { readPendingWorkspaceDefault } from "../../lib/draftWorkspaceDefaults";
import { buildThreadRouteParams } from "../../threadRoutes";
import {
  beginBackgroundDraftSubmissionByRef,
  clearBackgroundDraftSubmissionByRef,
  finalizePromotedDraftThreadByRef,
  markPromotedDraftThreadByRef,
  restoreFailedDraftThread,
  checkoutPullRequestUrlToLink,
  composerDraftHasUserContent,
  composerTargetKey,
  isFollowUpDraft,
  markFollowUpDraft,
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type DraftThreadEnvMode,
  useComposerDraftStore,
  DraftId,
} from "../../composerDraftStore";
import type { TerminalContextDraft } from "../../lib/terminalContext";
import {
  collectInlineContextIds,
  ensureInlineContextReferences,
  formatInlineContextReference,
} from "@456code/client-runtime/composer-editor/inline-context-references";
import {
  asKnownContextRecord,
  buildMessageContext,
  copyableAttachmentContextRecord,
  previewAnnotationContextReference,
  responseContextReference,
} from "../../lib/composerContextRecords";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { environmentThreadDetails, startComposerTurn } from "../../state/threads";
import { COMPACT_COMMAND_PATTERN } from "@456code/client-runtime/state/context-window";
import {
  formatCoralModelFitWarning,
  getCoralModelFitMismatch,
} from "@456code/client-runtime/state/coral-model-fit";
import { vcsEnvironment } from "../../state/vcs";
import { runMobileComposerTransition } from "./draftHeroTransition";
import { useClientSettingsHydrated, useEnvironmentSettings } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { environmentPresentations } from "../../state/presentation";
import {
  approvalRedirectNotice,
  resolveSendDispatch,
  composerDraftContentChanged,
  loadBalancingSendWarning,
  multipleModelSendBlock,
  referencedThreadContexts,
} from "./composerSend.logic";
import { usePlanFollowUpSend } from "./useProposedPlanSend";
import { useMultipleModelSend } from "./useMultipleModelSend";
import type { SideChatMessage } from "./useSideChat";
import {
  FORK_UNAVAILABLE,
  type ComposerDispatchMode,
  type ForkLatest,
} from "@456code/client-runtime/state/composer-dispatch";
import {
  getUploadedAttachments,
  refreshExpiredAttachmentUploads,
  readAttachmentUpload,
  releaseDraftAttachments,
  retryAttachmentUpload,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  countPreparingComposerImages,
  holdComposerSend,
  watchComposerSendEdits,
} from "./preparingComposerImages";
import {
  composerImageDedupKey,
  environmentFileUploadLimit,
  fileAttachmentCapabilityBlockReason,
} from "./composerAttachmentFiles";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { readEnvironmentScope, readPreparedConnection } from "../../state/session";
import { ensureWorktreeLayoutApproved } from "../../worktreeLayoutApproval";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  threadContextsOutsideEnvironment,
} from "@456code/shared/composerContextReferences";
import {
  draftFanoutSelectionsAtom,
  draftSendState,
  type MultipleModelTarget,
  resolveMultipleModelTargets,
  prepareTurnAttachments,
  restoreComposerDraft,
} from "./chatViewSend";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@456code/client-runtime/state/shell";

import type { Dispatch } from "react";
import type { ComposerThreadTarget } from "../../composerDraftStore";
import type { ProviderInstanceEntry } from "../../providerInstances";
import type { SessionPhase } from "../../types";
import type { DraftSessionState } from "../../composerDraftStore";
import { draftSendGroup } from "../../lib/draftThreadGroup";
import type { ComposerHandleRef } from "../../composerHandleContext";
import type { useLogicalProjectEnvironments } from "../../hooks/useLogicalProjectEnvironments";
import type { LatestProposedPlanState } from "../../session-logic";
import type { useDraftEnvironmentRouting } from "./useDraftEnvironmentRouting";
import type { useLocalDispatchState } from "./useLocalDispatchState";
import type { usePendingThreadRequests } from "./usePendingThreadRequests";
import type { useQueuedRunEdit } from "./useQueuedRunEdit";
import type { useTimelineFollow } from "./useTimelineFollow";
import type { useUsageLimitsPanel } from "./useUsageLimitsPanel";
import type { useWorktreeSetup } from "./useWorktreeSetup";

const ENVIRONMENT_UNAVAILABLE_SEND_TOAST_TRAIL_SIZE = 3;

const selectPlanModeEnabled = (settings: UnifiedSettings) => settings.planModeEnabled;

function readEnvironmentPresentation(environmentId: EnvironmentId) {
  return appAtomRegistry.get(environmentPresentations.presentationsAtom).get(environmentId);
}

function liveAttachmentCapabilities(
  environmentId: EnvironmentId,
  files: ReadonlyArray<ComposerFileAttachment>,
  m: M,
) {
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId) ?? null;
  const supportsAttachmentUploads = config !== null;
  return {
    supportsAttachmentUploads,
    fileBlockReason: fileAttachmentCapabilityBlockReason(
      {
        files,
        environmentId,
        attachmentUploadsCapabilityKnown: config !== null,
        supportsAttachmentUploads,
        ...environmentFileUploadLimit(config, readPreparedConnection(environmentId)),
      },
      m,
    ),
  };
}

// The reply leads the message, so its card sits above the text it is about. Text that
// already points at that response, from a pasted card, keeps its one reference.
function withReplyReference(prompt: string, replyTo: ResponseContextRecord | null) {
  return replyTo && !collectInlineContextIds(prompt).includes(replyTo.contextId)
    ? `${formatInlineContextReference(responseContextReference(replyTo))} ${prompt}`
    : prompt;
}

function draftHasNonPromptContent(target: ComposerThreadTarget) {
  const draft = useComposerDraftStore.getState().getComposerDraft(target);
  return draft ? composerDraftHasUserContent({ ...draft, prompt: "" }) : false;
}

type PendingThreadRequests = ReturnType<typeof usePendingThreadRequests>;
type LocalDispatchState = ReturnType<typeof useLocalDispatchState>;
type DraftEnvironmentRouting = ReturnType<typeof useDraftEnvironmentRouting>;
type UsageLimitsPanel = ReturnType<typeof useUsageLimitsPanel>;
type TimelineFollow = ReturnType<typeof useTimelineFollow>;

interface ComposerSendInput {
  readonly workspaceMissing?: boolean;
  readonly environmentId: EnvironmentId;
  readonly routeThreadKey: string;
  readonly currentRouteThreadKeyRef: { readonly current: string | null };
  readonly draftId: DraftId | null;
  readonly draftThread: DraftSessionState | null;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly activeThreadKey: string | null;
  readonly activeThreadBranch: string | null;
  readonly activeProject: EnvironmentProject | null;
  readonly activeProjectIsScratch: boolean;
  readonly activeProjectDefaultModelSelection: ModelSelection | null;
  readonly activeProposedPlan: LatestProposedPlanState | null;
  readonly activeMessageCount: number;
  readonly isServerThread: boolean;
  readonly isLocalDraftThread: boolean;
  readonly isGitRepo: boolean;
  /** Undefined until the project folder's Git status has loaded. */
  readonly knownIsGitRepo: boolean | undefined;
  readonly phase: SessionPhase;
  readonly runtimeMode: RuntimeMode;
  readonly sendEnvMode: DraftThreadEnvMode;
  /** Tracked repositories a new worktree takes; undefined leaves the choice to the server. */
  readonly worktreeRepositories: ReadonlyArray<{ readonly path: string }> | undefined;
  readonly startFromOrigin: boolean;
  readonly localCheckoutBranchMismatch: {
    readonly threadBranch: string;
    readonly currentBranch: string;
  } | null;
  readonly logicalProjectEnvironments: ReturnType<typeof useLogicalProjectEnvironments>;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly composerRef: ComposerHandleRef;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly promptRef: { current: string };
  readonly composerImagesRef: { current: ComposerImageAttachment[] };
  readonly composerFilesRef: { current: ComposerFileAttachment[] };
  readonly composerTerminalContextsRef: { current: TerminalContextDraft[] };
  readonly queuedRunEdit: ReturnType<typeof useQueuedRunEdit>;
  readonly isRevertingCheckpoint: boolean;
  readonly threadDetailLoading: boolean;
  readonly activeEnvironmentUnavailable: boolean;
  readonly isSendBusy: boolean;
  readonly sendQueuesBehindSetup: boolean;
  /** False while the running turn takes no steering, so a message queues. */
  readonly canSteer: boolean;
  readonly isDraftHeroState: boolean;
  readonly panelAnimationsActive: boolean;
  readonly panelAnimationDurationMs: number;
  readonly keepFullHistory: boolean;
  /** `/clear` can arm a fresh session on this thread. */
  readonly freshSessionAvailable: boolean;
  readonly onForkLatest: ForkLatest | undefined;
  readonly resumeCompactionTokens: number | null;
  readonly showPlanFollowUpPrompt: boolean;
  readonly usageLimitsKey: string | null;
  readonly usageLimitsOffered: boolean;
  readonly openUsageLimits: UsageLimitsPanel["open"];
  readonly clearUsageLimitsFor: UsageLimitsPanel["clearFor"];
  readonly needsLoadBalancing: boolean;
  readonly loadBalancing: DraftEnvironmentRouting["loadBalancing"];
  readonly refreshBeforeSend: DraftEnvironmentRouting["refreshBeforeSend"];
  readonly readPendingEnvironmentChange: DraftEnvironmentRouting["readPendingEnvironmentChange"];
  readonly pendingApprovals: PendingThreadRequests["pendingApprovals"];
  readonly respondingRequestIds: PendingThreadRequests["respondingRequestIds"];
  readonly activePendingUserInput: PendingThreadRequests["activePendingUserInput"];
  readonly onRespondToApproval: PendingThreadRequests["onRespondToApproval"];
  readonly beginLocalDispatch: LocalDispatchState["beginLocalDispatch"];
  readonly resetLocalDispatch: LocalDispatchState["resetLocalDispatch"];
  readonly beginWorktreeSetup: ReturnType<typeof useWorktreeSetup>["begin"];
  readonly captureDraftHeroComposerRect: () => void;
  readonly setDockedDraftHeroThreadKey: Dispatch<SetStateAction<string | null>>;
  readonly setSetupQueueSendThreadKey: Dispatch<SetStateAction<string | null>>;
  readonly setOptimisticUserMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  /** Takes ownership of, and later releases, an optimistic message's blob previews. */
  readonly optimisticBlobPreviews: {
    readonly track: (message: ChatMessage) => void;
    readonly release: (message: ChatMessage) => void;
  };
  readonly setThreadError: ReturnType<typeof makeThreadErrorSetter>;
  readonly setKeepFullHistory: (threadKey: string, keep: boolean) => void;
  readonly anchorNewTurn: TimelineFollow["anchorNewTurn"];
  readonly scrollToEnd: TimelineFollow["scrollToEnd"];
  readonly acknowledgeActiveThreadWoke: () => void;
  readonly handleInteractionModeChange: (mode: ProviderInteractionMode) => void;
  /** Resolves true once the side chat started and got the message. */
  readonly onSideChat?: ((message: SideChatMessage | undefined) => Promise<boolean>) | undefined;
  /** Refuses `/side` with this reason and keeps the draft. */
  readonly sideChatDisabledReason: string | null;
  /** Resolves true once the cross-check fork got its message; absent where none can start. */
  readonly onCrossCheck?:
    | ((pick: CrossCheckPick, note: CrossCheckNote) => Promise<boolean>)
    | undefined;
  /** Refuses `/consult` and `/debate` with this reason and keeps the draft; null runs them. */
  readonly consultationDisabledReason: string | null;
  readonly handleNewThreadInActiveProject: () => void;
  readonly persistThreadSettingsForNextTurn: (input: {
    threadId: ThreadId;
    createdAt: string;
    branch?: string;
    runtimeMode: RuntimeMode;
    interactionMode: ProviderInteractionMode;
  }) => Promise<AtomCommandResult<void, unknown>>;
  /** Links a checked-out pull request to its thread; best effort, failures only logged. */
  readonly linkCheckoutPullRequest: (threadRef: ScopedThreadRef, url: string) => void;
}

/**
 * Everything the composer's send button can start: a turn on this thread or a new one,
 * a multiple-model start, a queued or steering message, a plan follow-up or implementation
 * thread, and resuming an interrupted run. Each path restores the draft
 * when it fails.
 */
export function useComposerSend(input: ComposerSendInput) {
  const m = useStableCallback(useMessages());
  const {
    environmentId,
    routeThreadKey,
    currentRouteThreadKeyRef,
    draftId,
    draftThread,
    activeThread,
    activeThreadKey,
    activeThreadBranch,
    activeProject,
    activeProjectIsScratch,
    activeProjectDefaultModelSelection,
    activeProposedPlan,
    activeMessageCount,
    isServerThread,
    isLocalDraftThread,
    isGitRepo,
    knownIsGitRepo,
    phase,
    runtimeMode,
    sendEnvMode,
    worktreeRepositories,
    startFromOrigin,
    localCheckoutBranchMismatch,
    logicalProjectEnvironments,
    providerInstanceEntries,
    composerRef,
    composerDraftTarget,
    promptRef,
    composerImagesRef,
    composerFilesRef,
    composerTerminalContextsRef,
    queuedRunEdit,
    isRevertingCheckpoint,
    threadDetailLoading,
    activeEnvironmentUnavailable,
    isSendBusy,
    sendQueuesBehindSetup,
    canSteer,
    isDraftHeroState,
    panelAnimationsActive,
    panelAnimationDurationMs,
    keepFullHistory,
    freshSessionAvailable,
    onForkLatest,
    resumeCompactionTokens,
    showPlanFollowUpPrompt,
    usageLimitsKey,
    usageLimitsOffered,
    openUsageLimits,
    clearUsageLimitsFor,
    needsLoadBalancing,
    loadBalancing,
    refreshBeforeSend,
    readPendingEnvironmentChange,
    pendingApprovals,
    respondingRequestIds,
    activePendingUserInput,
    onRespondToApproval: onRespondToApprovalStable,
    beginLocalDispatch,
    resetLocalDispatch,
    beginWorktreeSetup,
    captureDraftHeroComposerRect,
    setDockedDraftHeroThreadKey,
    setSetupQueueSendThreadKey,
    setOptimisticUserMessages,
    optimisticBlobPreviews,
    setThreadError,
    setKeepFullHistory,
    anchorNewTurn,
    scrollToEnd,
    acknowledgeActiveThreadWoke,
    handleInteractionModeChange,
    onSideChat,
    sideChatDisabledReason,
    onCrossCheck,
    consultationDisabledReason,
    handleNewThreadInActiveProject,
    persistThreadSettingsForNextTurn,
    linkCheckoutPullRequest,
  } = input;
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  const handleNewThread = useNewThreadHandler();
  const navigate = useNavigate();
  const clientSettingsHydrated = useClientSettingsHydrated();
  const planModeEnabled = useEnvironmentSettings(environmentId, selectPlanModeEnabled);
  const startThreadTurn = useOrchestrationCommand(startComposerTurn, {
    reportFailure: false,
  });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshLocalStatus = useAtomCommand(vcsEnvironment.refreshLocalStatusForPicker, {
    reportFailure: false,
  });
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const setComposerDraftTerminalContexts = useComposerDraftStore(
    (store) => store.setTerminalContexts,
  );
  const setComposerDraftPreviewAnnotations = useComposerDraftStore(
    (store) => store.setPreviewAnnotations,
  );
  const setComposerDraftReviewComments = useComposerDraftStore((store) => store.setReviewComments);
  const setComposerDraftThreadContexts = useComposerDraftStore((store) => store.setThreadContexts);
  const setComposerDraftEnvironmentContexts = useComposerDraftStore(
    (store) => store.setEnvironmentContexts,
  );
  const clearComposerDraftContent = useComposerDraftStore((store) => store.clearComposerContent);
  const sendToMultipleModels = useMultipleModelSend({
    environmentId,
    routeThreadKey,
    currentRouteThreadKeyRef,
    draftId,
    composerDraftTarget,
    composerRef,
    promptRef,
    startFromOrigin,
    worktreeRepositories,
    resetLocalDispatch,
    setThreadError,
  });
  const submitPlanFollowUp = usePlanFollowUpSend({
    environmentId,
    routeThreadKey,
    activeThread,
    activeThreadBranch,
    activeProposedPlan,
    isServerThread,
    isSendBusy,
    composerRef,
    beginLocalDispatch,
    resetLocalDispatch,
    runtimeMode,
    localCheckoutBranchMismatch,
    setOptimisticUserMessages,
    setThreadError,
    anchorNewTurn,
    persistThreadSettingsForNextTurn,
  });
  const { sendInFlight: sendInFlightRef } = draftSendState(routeThreadKey);
  const composerSendGenerationRef = useRef(0);
  const environmentUnavailableSendToastSlotRef = useRef(0);
  // The consult picker sends in a second call, which has to keep a choice to queue.
  const consultationDispatchModeRef = useRef<ComposerDispatchMode>("auto");
  // A send awaits uploads before it declines, so it reads the approvals pending by then.
  const pendingApprovalsRef = useRef(pendingApprovals);
  const respondingRequestIdsRef = useRef(respondingRequestIds);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors approvals into refs that an async send reads after awaiting uploads
  useLayoutEffect(() => {
    pendingApprovalsRef.current = pendingApprovals;
    respondingRequestIdsRef.current = respondingRequestIds;
  }, [pendingApprovals, respondingRequestIds]);

  // After a wait the composer can show another draft: another thread's, a question's answer, or a
  // queued message opened for an edit. Then only the store takes the prompt.
  const writeToEditor = (
    prompt: string,
    cursorState?: { readonly cursor: number; readonly detectTrigger: boolean },
  ) => {
    const composer = composerRef.current;
    if (composer?.getAttachmentTargetKey() !== composerTargetKey(composerDraftTarget)) return false;
    promptRef.current = prompt;
    composer.resetCursorState({ prompt, ...cursorState });
    return true;
  };
  const onSend = async (
    e?: { preventDefault: () => void },
    dispatchMode: ComposerDispatchMode = "auto",
    submissionIntent: ComposerSubmissionIntent = "foreground",
    directAnnotation?: {
      annotation: PreviewAnnotationPayload;
      image: ComposerImageAttachment | null;
    },
    /** The picker's choice for a `/crosscheck` draft, which sends it. */
    crossCheckPick?: CrossCheckPick,
    /** The picker's models for a `/consult` or `/debate` draft, which sends it. */
    consultationParticipants?: ReadonlyArray<ModelSelection>,
  ) => {
    e?.preventDefault();
    // What the user pressed send on; uploads below can take a while, and a redirect must not
    // decline approvals for a draft that changed meanwhile.
    let promptAtSend = promptRef.current;
    const approvalsAtSend = pendingApprovalsRef.current;
    const isCurrentRouteThread = () => currentRouteThreadKeyRef.current === routeThreadKey;
    const fork =
      !queuedRunEdit.isEditing &&
      !activePendingUserInput &&
      pendingApprovals.length === 0 &&
      isForkComposerCommand(promptAtSend);
    if (
      (fork ||
        (usageLimitsOffered && usageLimitsKey !== null && isUsageLimitsCommand(promptAtSend))) &&
      !directAnnotation &&
      !draftHasNonPromptContent(composerDraftTarget) &&
      countPreparingComposerImages(composerTargetKey(composerDraftTarget)) === 0
    ) {
      const clearCommand = () => {
        if (
          fork &&
          (promptRef.current !== promptAtSend ||
            draftHasNonPromptContent(composerDraftTarget) ||
            countPreparingComposerImages(composerTargetKey(composerDraftTarget)) > 0)
        )
          return false;
        setComposerDraftPrompt(composerDraftTarget, "");
        if (isCurrentRouteThread()) {
          promptRef.current = "";
          composerRef.current?.resetCursorState();
        }
        return true;
      };
      if (!fork) {
        if (openUsageLimits()) clearCommand();
        return;
      }
      if (!isCurrentRouteThread() || !onForkLatest) {
        toastManager.add({ type: "info", title: m(FORK_UNAVAILABLE) });
        return;
      }
      await onForkLatest(clearCommand);
      return;
    }

    // Read before any wait; the composer on screen may belong to another thread after it.
    let sendCtx = composerRef.current?.getSendContext();
    // `/side` beats an open question and a plan follow-up, which would send the text to main.
    const sideChatCommand =
      sendCtx && !directAnnotation && !queuedRunEdit.isEditing
        ? parseSideChatCommand(promptAtSend)
        : null;
    const crossCheckCommand =
      sendCtx && !directAnnotation && !queuedRunEdit.isEditing
        ? parseCrossCheckCommand(promptAtSend)
        : null;
    let consultationCommand =
      sendCtx && !directAnnotation && !queuedRunEdit.isEditing
        ? parseConsultationCommand(promptAtSend, providerInstanceEntries)
        : null;

    const notifyDirectAnnotationAttached = () => {
      if (!directAnnotation) return;
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: m(msg("Annotation attached to draft")),
          description: m(
            msg("Sending is unavailable right now. Finish the current action, then send."),
          ),
        }),
      );
    };
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      !activeThread ||
      // Saving a queued edit is fine; steering or restarting with it starts a turn.
      (input.workspaceMissing &&
        (!queuedRunEdit.isEditing || dispatchMode === "steer" || dispatchMode === "restart")) ||
      isRevertingCheckpoint ||
      !clientSettingsHydrated ||
      threadDetailLoading ||
      readPendingEnvironmentChange() !== null
    ) {
      notifyDirectAnnotationAttached();
      return;
    }
    if ((isSendBusy && !sendQueuesBehindSetup) || sendInFlightRef.current) {
      if (directAnnotation) {
        notifyDirectAnnotationAttached();
      } else if (
        promptAtSend.trim().length > 0 ||
        draftHasNonPromptContent(composerDraftTarget) ||
        countPreparingComposerImages(composerTargetKey(composerDraftTarget)) > 0
      ) {
        toastManager.add(
          stackedThreadToast({
            type: "info",
            title: m(msg("Still sending your previous message.")),
            description: m(msg("Send again once it goes through or fails.")),
          }),
        );
      }
      return;
    }
    if (needsLoadBalancing) {
      const draft = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
      toastManager.add({
        type: "warning",
        ...loadBalancingSendWarning(
          {
            pending: loadBalancing.pending,
            threadContexts: draft ? referencedThreadContexts(draft) : [],
            candidateEnvironmentIds: logicalProjectEnvironments.map(
              (candidate) => candidate.environmentId,
            ),
            draftEnvironmentId: environmentId,
            linkedEnvironments,
          },
          m,
        ),
      });
      return;
    }
    if (activeEnvironmentUnavailable) {
      const toastSlot = environmentUnavailableSendToastSlotRef.current;
      environmentUnavailableSendToastSlotRef.current =
        (toastSlot + 1) % ENVIRONMENT_UNAVAILABLE_SEND_TOAST_TRAIL_SIZE;
      toastManager.add({
        ...stackedThreadToast({
          type: "warning",
          title: m(msg("Not connected: message not sent")),
          description: m(msg("Reconnecting to the environment. Try again once it is connected.")),
        }),
        id: `chat-send-environment-unavailable:${toastSlot}`,
      });
      return;
    }
    if (sideChatDisabledReason !== null && sideChatCommand) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("Side chat not started")),
          description: sideChatDisabledReason,
        }),
      );
      return;
    }
    if (crossCheckCommand && onCrossCheck === undefined) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("Cross-check not started")),
          description: m(msg("A cross-check needs a thread with a finished turn.")),
        }),
      );
      return;
    }
    if (crossCheckCommand && crossCheckPick === undefined) {
      composerRef.current?.openCrossCheck();
      return;
    }
    // A consultation stays in this thread, so only which models it asks is settled here.
    let consultationPicks: ReadonlyArray<ModelSelection> | null = null;
    if (consultationCommand) {
      const refusal =
        consultationDisabledReason ??
        (sendCtx?.multipleModelSelections
          ? m(msg("Pick one model for this thread to lead the consultation."))
          : null);
      if (refusal !== null) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: m(msg("Consultation not started")),
            description: refusal,
          }),
        );
        return;
      }
      // Unnamed or too few models open the picker, which sends again once confirmed.
      consultationPicks =
        consultationParticipants ??
        composerRef.current?.resolveConsultation(consultationCommand) ??
        null;
      if (consultationPicks === null) {
        consultationDispatchModeRef.current = dispatchMode;
        return;
      }
      if (consultationParticipants) dispatchMode = consultationDispatchModeRef.current;
    }
    const heldForImages = directAnnotation ? null : holdComposerSend(composerDraftTarget);
    if (heldForImages) {
      if ((await heldForImages).status === "cancelled") return;
      const draftAfterHold = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
      if (!draftAfterHold) return;
      promptAtSend = draftAfterHold.prompt;
      if (consultationCommand) {
        const reparsed = parseConsultationCommand(promptAtSend, providerInstanceEntries);
        // Edited into another command while images finished; let the next send decide.
        if (reparsed?.mode !== consultationCommand.mode) return;
        consultationCommand = reparsed;
      }
      if (sendCtx) {
        sendCtx = {
          ...sendCtx,
          prompt: promptAtSend,
          images: draftAfterHold.images,
          files: draftAfterHold.files,
          terminalContexts: draftAfterHold.terminalContexts,
          previewAnnotations: draftAfterHold.previewAnnotations,
          reviewComments: draftAfterHold.reviewComments,
          threadContexts: draftAfterHold.threadContexts,
          environmentContexts: draftAfterHold.environmentContexts,
          fanOutLineup:
            sendCtx.fanOutLineup && draftAfterHold.fanOutLineup
              ? fanOutLineupFor(
                  draftAfterHold.fanOutLineup,
                  sendCtx.fanOutLineup.sharing !== undefined,
                  readEnvironmentPresentation(environmentId)?.serverConfig?.environment.capabilities
                    .fanOutWeights === true,
                )
              : sendCtx.fanOutLineup,
          depth:
            sendCtx.depth &&
            resolveDepth({
              edited: draftAfterHold.depth,
              job: sendCtx.depth.jobId
                ? { id: sendCtx.depth.jobId, policy: sendCtx.depth.policy }
                : null,
              settings: sendCtx.depth.policy,
            }),
        };
      }
    }
    const startDraftAttachmentUploads = (
      attachments: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment>,
    ) => {
      for (const attachment of attachments) {
        const upload =
          readAttachmentUpload(attachment.id)?.status === "failed"
            ? retryAttachmentUpload
            : startAttachmentUpload;
        upload({ environmentId, image: attachment, draftTarget: composerDraftTarget });
      }
    };
    const warnStrandedThreadContext = (
      text: string,
      records: ReadonlyArray<ThreadContextRecord>,
    ) => {
      const strandedThread = threadContextsOutsideEnvironment({
        text,
        records,
        environmentId,
        linkedEnvironments,
      })[0];
      if (!strandedThread) return false;
      const owner =
        readEnvironmentPresentation(strandedThread.environmentId)?.entry.target.label ?? null;
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("Attached thread is on another machine")),
          description:
            owner === null
              ? m(
                  msg`This machine's agent can't read "${{ title: strandedThread.title }}". Remove it, or switch back to its machine to send.`,
                )
              : m(
                  msg`This machine's agent can't read "${{ title: strandedThread.title }}". Remove it, or switch back to ${{ owner }} to send.`,
                ),
        }),
      );
      return true;
    };
    // Both start another thread with this draft; only where it goes differs.
    const threadCommand =
      crossCheckCommand && crossCheckPick && onCrossCheck
        ? ({ kind: "cross-check", prompt: crossCheckCommand.note } as const)
        : onSideChat && sideChatCommand && sideChatDisabledReason === null
          ? ({ kind: "side-chat", prompt: sideChatCommand.prompt } as const)
          : null;
    if (sendCtx && threadCommand) {
      const isCrossCheck = threadCommand.kind === "cross-check";
      const startThread = async (message: SideChatMessage | undefined) => {
        if (!isCrossCheck) return onSideChat?.(message) ?? false;
        if (!onCrossCheck || !crossCheckPick) return false;
        return onCrossCheck(crossCheckPick, message ?? { text: "", attachments: [] });
      };
      const replyTo =
        useComposerDraftStore.getState().getComposerDraft(composerDraftTarget)?.replyTo ?? null;
      const prompt = withReplyReference(threadCommand.prompt, replyTo);
      const { sendableTerminalContexts, hasSendableContent } = deriveComposerSendState({
        prompt,
        imageCount: sendCtx.images.length + sendCtx.files.length,
        terminalContexts: sendCtx.terminalContexts,
        elementContextCount:
          (replyTo === null ? 0 : 1) +
          sendCtx.previewAnnotations.length +
          sendCtx.reviewComments.length +
          sendCtx.threadContexts.length +
          sendCtx.environmentContexts.length,
      });
      if (warnStrandedThreadContext(prompt, sendCtx.threadContexts)) return;
      const snapshot = snapshotComposerSend({
        ...sendCtx,
        prompt,
        sendableTerminalContexts,
        replyTo,
        fanOutLineup: null,
        editedDepth:
          useComposerDraftStore.getState().getComposerDraft(composerDraftTarget)?.depth ?? null,
      });
      const capabilities = liveAttachmentCapabilities(environmentId, snapshot.files, m);
      if (capabilities.fileBlockReason !== null) {
        setThreadError(activeThread.id, capabilities.fileBlockReason);
        return;
      }
      const depth = depthForNewThread(sendCtx.depth);
      // A cross-check leaves this thread, so even a bare command clears before it navigates.
      const sendsDraft = hasSendableContent || isCrossCheck;
      sendInFlightRef.current = true;
      if (capabilities.supportsAttachmentUploads) startDraftAttachmentUploads(snapshot.attachments);
      const wasFollowUpDraft = sendsDraft && isFollowUpDraft(composerDraftTarget);
      // Cleared at send, like a regular message, so nothing in it can change or vanish mid-start.
      if (sendsDraft) {
        clearComposerDraftContent(composerDraftTarget);
        writeToEditor("");
      }
      const started = await settlePromise(async () => {
        if (!hasSendableContent) return startThread(undefined);
        const attachments = await prepareTurnAttachments({
          environmentId,
          attachments: snapshot.attachments,
          usesAttachmentUploads: capabilities.supportsAttachmentUploads,
          draftTarget: composerDraftTarget,
        });
        // `startThread` forks the thread on screen, which may have changed during the upload.
        if (currentRouteThreadKeyRef.current !== routeThreadKey) return false;
        const attachmentIds = boundAttachmentIds(attachments, snapshot.attachments);
        return startThread({
          attachments,
          // In-place image edits retain the draft id but change the cached byte fingerprint.
          draftAttachments: snapshot.attachments.map((attachment) =>
            attachment.type === "image" ? { id: composerImageDedupKey(attachment) } : attachment,
          ),
          ...withMessageContext({
            text: snapshot.messageText || (isCrossCheck ? "" : ATTACHMENT_ONLY_BOOTSTRAP_PROMPT),
            context: withDepth(
              buildMessageContext({
                ...snapshot,
                attachments: snapshot.attachments.map((attachment, index) => ({
                  attachment,
                  attachmentId: attachmentIds[index]!,
                })),
              }),
              depth,
            ),
          }),
          titleSeed: deriveComposerSendTitle(snapshot, m),
        });
      }).finally(() => {
        sendInFlightRef.current = false;
      });
      const startedOk = started._tag === "Success" && started.value;
      if (started._tag === "Failure") {
        const error = squashAtomCommandFailure(started);
        setThreadError(
          activeThread.id,
          error instanceof Error
            ? error.message
            : isCrossCheck
              ? m(msg("Could not start the cross-check."))
              : m(msg("Could not start a side chat.")),
        );
      }
      if (sendsDraft) {
        if (startedOk && capabilities.supportsAttachmentUploads) {
          releaseDraftAttachments(snapshot.attachments);
        }
        // A restore clones the images first, so the sent previews can go either way.
        if (!startedOk) {
          const hadNewDraft = composerDraftHasUserContent(
            useComposerDraftStore.getState().getComposerDraft(composerDraftTarget),
          );
          restoreComposerDraft(composerDraftTarget, { ...snapshot, draftText: promptAtSend });
          if (wasFollowUpDraft && !hadNewDraft) markFollowUpDraft(composerDraftTarget);
        }
        for (const image of snapshot.images) {
          if (image.previewUrl.startsWith("blob:")) URL.revokeObjectURL(image.previewUrl);
        }
        if (!startedOk) {
          writeToEditor(
            useComposerDraftStore.getState().getComposerDraft(composerDraftTarget)?.prompt ??
              promptAtSend,
          );
        }
        return;
      }
      if (startedOk && currentRouteThreadKeyRef.current === routeThreadKey) {
        if (promptRef.current === promptAtSend) {
          setComposerDraftPrompt(composerDraftTarget, "");
          promptRef.current = "";
        }
        composerRef.current?.resetCursorState();
      }
      return;
    }
    if (!sendCtx?.providerAvailable) {
      notifyDirectAnnotationAttached();
      return;
    }
    const multipleModelSelections = sendCtx.multipleModelSelections;
    const multipleModelBlock =
      multipleModelSelections === null
        ? null
        : multipleModelSendBlock({
            selectionCount: multipleModelSelections.length,
            serverSupportsWorktreeBootstrap:
              readEnvironmentPresentation(activeThread.environmentId)?.serverConfig?.environment
                .capabilities.requiredWorktreeBootstrap === true,
            isLocalDraftThread,
            isGitRepo,
            branch: activeThreadBranch,
          });
    if (multipleModelBlock === "server-outdated") {
      setThreadError(
        activeThread.id,
        m(msg("Update this server before starting multiple models.")),
      );
      return;
    }
    if (multipleModelBlock === "needs-new-git-thread") {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("Choose models and a base branch")),
          description: m(
            msg("Multiple models need a new thread in a Git project. Each gets its own worktree."),
          ),
        }),
      );
      return;
    }
    const {
      images: sendContextImages,
      files: composerFiles,
      terminalContexts: composerTerminalContexts,
      previewAnnotations: sendContextPreviewAnnotations,
      reviewComments: composerReviewComments,
      threadContexts: composerThreadContexts,
      environmentContexts: composerEnvironmentContexts,
      selectedProvider: ctxSelectedProvider,
      selectedModel: ctxSelectedModel,
      selectedProviderModels: ctxSelectedProviderModels,
      selectedPromptEffort: ctxSelectedPromptEffort,
      selectedModelSelection: ctxSelectedModelSelection,
      interactionMode: sendInteractionMode,
      interactionModeEnabled: sendInteractionModeEnabled,
    } = sendCtx;
    if (directAnnotation && !canSendToProvider(ctxSelectedProvider, phase)) {
      notifyDirectAnnotationAttached();
      return;
    }
    const dispatch = resolveSendDispatch({
      dispatchMode,
      phase,
      provider: ctxSelectedProvider,
      canSteer,
      sendQueuesBehindSetup,
      message: { text: promptAtSend, attachments: [...sendContextImages, ...composerFiles] },
    });
    dispatchMode = dispatch.dispatchMode;
    // Settled on what was on screen when Send was pressed: a request answered during an upload
    // must not turn feedback for it into declining the others.
    const { shownPendingApprovalIds, shownApprovalId, depth } = sendCtx;
    const readApprovalEffect = (hasAttachments: boolean) =>
      approvalSendEffect({
        approvals: approvalsAtSend,
        heldRequestIds: new Set(
          approvalsAtSend
            .map((approval) => approval.requestId)
            .filter((requestId) => !shownPendingApprovalIds.includes(requestId)),
        ),
        shownRequestId: shownApprovalId,
        queues: dispatch.queues,
        hasAttachments,
      });
    // The annotation is already in the draft. The browser panel can't show what sending it does
    // to a waiting request, so it goes no further.
    if (directAnnotation && ["decline", "feedback"].includes(readApprovalEffect(true).kind)) {
      notifyDirectAnnotationAttached();
      return;
    }
    const { images: composerImages, previewAnnotations: composerPreviewAnnotations } =
      mergeDirectPreviewAnnotation({
        images: sendContextImages,
        fileCount: composerFiles.length,
        previewAnnotations: sendContextPreviewAnnotations,
        direct: directAnnotation,
      });
    if (multipleModelSelections === null) {
      const preflight = prepareComposerTargets(
        [
          {
            provider: ctxSelectedProvider,
            interactionMode: sendInteractionMode,
            model: ctxSelectedModel,
          },
        ],
        runtimeMode,
        composerImages.length +
          composerFiles.length +
          (queuedRunEdit.editingAttachments?.length ?? 0),
        promptAtSend,
      );
      if (preflight.refusal !== null) {
        setThreadError(activeThread.id, formatCoralSendRefusal(preflight.refusal, m));
        return;
      }
    }
    // A direct "send annotation" writes the draft and sends in the same tick; the reference
    // must be in the text now, not after the next render.
    const draftPrompt = directAnnotation
      ? ensureInlineContextReferences(promptAtSend, [
          previewAnnotationContextReference(directAnnotation.annotation),
        ])
      : promptAtSend;
    const draftAtSend = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
    const replyTo = draftAtSend?.replyTo ?? null;
    // The consultation chip leads the text: only a leading one asks other models.
    const consultation =
      consultationCommand && consultationPicks
        ? {
            ...consultationCommand,
            note: withReplyReference(consultationCommand.note, replyTo),
            participants: consultationPicks,
            requestId: randomUUID(),
          }
        : null;
    const fanOutNote =
      sendCtx.fanOutLineup === null || consultation ? null : draftFanOutNote(draftPrompt);
    const fanOut =
      sendCtx.fanOutLineup !== null && fanOutNote !== null
        ? {
            note: withReplyReference(fanOutNote, replyTo),
            lineup: sendCtx.fanOutLineup,
            requestId: randomUUID(),
          }
        : null;
    const fanOutProblem = fanOut && fanOutLineupProblem(fanOut.lineup);
    if (fanOutProblem) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("Fan-out not started")),
          description: m(msg`Pick a model for ${{ role: fanOutRoleLabel(fanOutProblem, m) }}.`),
        }),
      );
      return;
    }
    const promptForSend = consultation
      ? consultationMessage(consultation).text
      : fanOut
        ? fanOutMessage(fanOut).text
        : withReplyReference(draftPrompt, replyTo);
    if (warnStrandedThreadContext(promptForSend, composerThreadContexts)) return;
    if (queuedRunEdit.isEditing) {
      // A queued message stays in its thread, so saving `/side` would send it to main.
      if (!directAnnotation && parseSideChatCommand(promptAtSend)) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: m(msg("Queued message not updated")),
            description: m(
              msg("A queued message can't move to a side chat. Remove /side or /btw to save it."),
            ),
          }),
        );
        return;
      }
      if (!directAnnotation && parseCrossCheckCommand(promptAtSend)) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: m(msg("Queued message not updated")),
            description: m(
              msg("A queued message can't start a cross-check. Remove /crosscheck to save it."),
            ),
          }),
        );
        return;
      }
      if (!directAnnotation && parseConsultationCommand(promptAtSend)) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: m(msg("Queued message not updated")),
            description: m(
              msg(
                "A queued message can't start a consultation. Remove /consult or /debate to save it.",
              ),
            ),
          }),
        );
        return;
      }
      // Edit mode repurposes the composer: sending saves the queued message
      // in place instead of dispatching a new turn.
      await queuedRunEdit.saveEdit(
        {
          modelSelection: ctxSelectedModelSelection,
          prompt: promptForSend,
          images: composerImages,
          files: composerFiles,
          terminalContexts: composerTerminalContexts,
          reviewComments: composerReviewComments,
          previewAnnotations: composerPreviewAnnotations,
          threadContexts: composerThreadContexts,
          environmentContexts: composerEnvironmentContexts,
          replyTo,
          fanOut,
          depth,
          editedDepth: draftAtSend?.depth ?? null,
        },
        setThreadError,
        { dispatchMode, submissionIntent },
      );
      return;
    }
    const {
      trimmedPrompt: trimmed,
      sendableTerminalContexts: sendableComposerTerminalContexts,
      expiredTerminalContextCount,
      hasSendableContent,
    } = deriveComposerSendState({
      prompt: promptForSend,
      imageCount: composerImages.length + composerFiles.length,
      terminalContexts: composerTerminalContexts,
      // a bare `/consult` or `$fan-out` is only its chip, which the text check strips
      elementContextCount:
        (consultation === null && fanOut === null ? 0 : 1) +
        composerPreviewAnnotations.length +
        composerReviewComments.length +
        composerThreadContexts.length +
        composerEnvironmentContexts.length,
    });
    const composerHoldsOnlyText =
      fanOut === null &&
      composerImages.length === 0 &&
      composerFiles.length === 0 &&
      sendableComposerTerminalContexts.length === 0 &&
      composerPreviewAnnotations.length === 0 &&
      composerReviewComments.length === 0 &&
      composerThreadContexts.length === 0 &&
      composerEnvironmentContexts.length === 0 &&
      replyTo === null;
    if (freshSessionAvailable && composerHoldsOnlyText && isClearComposerCommand(trimmed)) {
      armFreshSession(routeThreadKey);
      clearComposerDraftContent(composerDraftTarget);
      writeToEditor("");
      return;
    }
    // Read once: an arm made while this send is in flight belongs to the next message.
    const freshArm = freshSessionAvailable ? readFreshSessionArm(routeThreadKey) : undefined;
    const fansOutPlan = fanOut !== null && startsPlanFanOut(draftPrompt, replyTo);
    if (
      !directAnnotation &&
      consultation === null &&
      (fanOut === null || fansOutPlan) &&
      freshArm === undefined &&
      sendInteractionModeEnabled &&
      showPlanFollowUpPrompt &&
      activeProposedPlan &&
      composerImages.length === 0 &&
      composerFiles.length === 0
    ) {
      const followUp = resolvePlanFollowUpSubmission({
        draftText: fansOutPlan ? "" : promptForSend,
        planMarkdown: activeProposedPlan.planMarkdown,
      });
      const planFanOut = fansOutPlan
        ? {
            planMarkdown: activeProposedPlan.planMarkdown,
            lineup: fanOut.lineup,
            requestId: fanOut.requestId,
          }
        : null;
      const followUpText = planFanOut ? fanOutPlanMessage(planFanOut).text : followUp.text.trim();
      const outgoingFollowUpText = formatOutgoingPrompt({
        provider: ctxSelectedProvider,
        model: ctxSelectedModel,
        models: ctxSelectedProviderModels,
        effort: ctxSelectedPromptEffort,
        text: followUpText,
      });
      if (
        isCurrentRouteThread() &&
        composerRef.current?.validateProviderInput(outgoingFollowUpText) === false
      ) {
        return;
      }
      const followUpPromptSnapshot = promptAtSend;
      const followUpTerminalContexts = [...sendableComposerTerminalContexts];
      const followUpReviewComments = [...composerReviewComments];
      const followUpPreviewAnnotations = [...composerPreviewAnnotations];
      const followUpThreadContexts = [...composerThreadContexts];
      const followUpEnvironmentContexts = [...composerEnvironmentContexts];
      const followUpFanOutLineup = draftAtSend?.fanOutLineup ?? null;
      const followUpDepth = draftAtSend?.depth ?? null;
      clearComposerDraftContent(composerDraftTarget);
      if (isCurrentRouteThread()) {
        promptRef.current = "";
        composerRef.current?.resetCursorState();
      }
      const followUpContext = buildMessageContext({
        terminalContexts: sendableComposerTerminalContexts,
        reviewComments: composerReviewComments,
        previewAnnotations: composerPreviewAnnotations,
        threadContexts: composerThreadContexts,
        environmentContexts: composerEnvironmentContexts,
      });
      const followUpSent = await submitPlanFollowUp({
        text: followUpText,
        context: withDepth(
          planFanOut
            ? fanOutPlanMessage({ ...planFanOut, context: followUpContext }).context
            : followUpContext,
          depth,
        ),
        interactionMode: followUp.interactionMode,
      });
      if (!followUpSent) {
        restorePlanFollowUpComposer({
          snapshot: {
            prompt: followUpPromptSnapshot,
            terminalContexts: followUpTerminalContexts,
            reviewComments: followUpReviewComments,
            previewAnnotations: followUpPreviewAnnotations,
            threadContexts: followUpThreadContexts,
            environmentContexts: followUpEnvironmentContexts,
          },
          draftHasUserContent: composerDraftHasUserContent(
            useComposerDraftStore.getState().getComposerDraft(composerDraftTarget),
          ),
          routeIsCurrent: currentRouteThreadKeyRef.current === routeThreadKey,
          writeComposerRefs: (snapshot) => {
            promptRef.current = snapshot.prompt;
            composerTerminalContextsRef.current = [...snapshot.terminalContexts];
          },
          writePrompt: (prompt) => {
            setComposerDraftPrompt(composerDraftTarget, prompt);
            if (followUpFanOutLineup !== null) {
              useComposerDraftStore
                .getState()
                .setFanOutLineup(composerDraftTarget, followUpFanOutLineup);
            }
            if (followUpDepth !== null) {
              useComposerDraftStore.getState().setDepth(composerDraftTarget, followUpDepth);
            }
          },
          writeTerminalContexts: (contexts) =>
            setComposerDraftTerminalContexts(composerDraftTarget, [...contexts]),
          writeReviewComments: (comments) =>
            setComposerDraftReviewComments(composerDraftTarget, [...comments]),
          writePreviewAnnotations: (annotations) =>
            setComposerDraftPreviewAnnotations(composerDraftTarget, [...annotations]),
          writeThreadContexts: (records) =>
            setComposerDraftThreadContexts(composerDraftTarget, [...records]),
          writeEnvironmentContexts: (records) =>
            setComposerDraftEnvironmentContexts(composerDraftTarget, [...records]),
          resetCursor: (options) => composerRef.current?.resetCursorState(options),
        });
      } else if (
        submissionIntent === "background" &&
        currentRouteThreadKeyRef.current === routeThreadKey
      ) {
        handleNewThreadInActiveProject();
      }
      return;
    }
    const fastModeCommand =
      composerHoldsOnlyText && multipleModelSelections === null
        ? parseFastModeCommand(trimmed)
        : null;
    if (
      fastModeCommand &&
      isCurrentRouteThread() &&
      composerRef.current?.runFastModeCommand(fastModeCommand)
    ) {
      clearComposerDraftContent(composerDraftTarget);
      promptRef.current = "";
      composerRef.current?.resetCursorState();
      return;
    }
    const standaloneSlashCommand =
      sendInteractionModeEnabled && composerHoldsOnlyText
        ? parseStandaloneComposerSlashCommand(trimmed)
        : null;
    if (standaloneSlashCommand && multipleModelSelections === null) {
      // a typed /plan toggles, matching the menu item
      handleInteractionModeChange(
        standaloneSlashCommand === "plan" && sendInteractionMode === "plan"
          ? "default"
          : standaloneSlashCommand,
      );
      clearComposerDraftContent(composerDraftTarget);
      if (isCurrentRouteThread()) {
        promptRef.current = "";
        composerRef.current?.resetCursorState();
      }
      return;
    }
    if (!hasSendableContent) {
      if (expiredTerminalContextCount > 0) {
        const toastCopy = buildExpiredTerminalContextToastCopy(
          expiredTerminalContextCount,
          "empty",
          m,
        );
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: toastCopy.title,
            description: toastCopy.description,
          }),
        );
      }
      return;
    }
    if (!activeProject) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("Choose a project first")),
          description: m(msg("This draft no longer points to an available project.")),
        }),
      );
      return;
    }
    const threadIdForSend = activeThread.id;
    const snapshotPrompt = (prompt: string) =>
      snapshotComposerSend({
        prompt,
        images: composerImages,
        files: composerFiles,
        terminalContexts: composerTerminalContexts,
        sendableTerminalContexts: sendableComposerTerminalContexts,
        previewAnnotations: composerPreviewAnnotations,
        reviewComments: composerReviewComments,
        threadContexts: composerThreadContexts,
        environmentContexts: composerEnvironmentContexts,
        replyTo,
        fanOutLineup: fanOut?.lineup ?? draftAtSend?.fanOutLineup ?? null,
        editedDepth: draftAtSend?.depth ?? null,
      });
    // The fan-out as typed: what a failed send restores, and what a model that can't lead one gets.
    const typedFanOut = fanOut && snapshotPrompt(withReplyReference(draftPrompt, replyTo));
    const sendSnapshot = {
      ...snapshotPrompt(promptForSend),
      // a failed consultation or fan-out comes back as typed, so sending again asks the same models
      ...(consultation ? { draftText: promptAtSend } : {}),
      ...(typedFanOut ? { draftText: typedFanOut.draftText } : {}),
    };
    const {
      files: composerFilesSnapshot,
      attachments: composerAttachmentsSnapshot,
      terminalContexts: composerTerminalContextsSnapshot,
      previewAnnotations: composerPreviewAnnotationsSnapshot,
      reviewComments: composerReviewCommentsSnapshot,
      threadContexts: composerThreadContextsSnapshot,
      environmentContexts: composerEnvironmentContextsSnapshot,
      messageText: messageTextForSend,
    } = sendSnapshot;
    let projectIsGitRepo = knownIsGitRepo;
    if (
      knownIsGitRepo === undefined &&
      readEnvironmentPresentation(environmentId)?.serverConfig?.environment.capabilities
        .worktreeLaunchWithoutBaseRef !== true &&
      sendEnvMode === "worktree" &&
      !activeThreadBranch &&
      !activeThread.worktreePath &&
      !activeProjectIsScratch
    ) {
      // Older environments require a base ref in every worktree launch.
      projectIsGitRepo = true;
      const draftBeforeStatus = useComposerDraftStore
        .getState()
        .getComposerDraft(composerDraftTarget);
      sendInFlightRef.current = true;
      const status = await refreshLocalStatus({
        environmentId,
        input: { cwd: activeProject.workspaceRoot, omitResult: false },
      }).finally(() => {
        sendInFlightRef.current = false;
      });
      if (status._tag === "Success" && !("omitted" in status.value) && !status.value.isRepo) {
        projectIsGitRepo = false;
      }
      if (
        composerDraftContentChanged(
          draftBeforeStatus,
          useComposerDraftStore.getState().getComposerDraft(composerDraftTarget),
        )
      ) {
        setThreadError(
          threadIdForSend,
          m(msg("Draft changed while preparing this message. Review it and send again.")),
        );
        return;
      }
    }
    const plainProjectBaseBranch = readWorktreeBaseBranch(activeProject);
    const {
      missingWorktreeBaseBranch,
      baseBranchForWorktree,
      compactBeforeSend,
      turnDispatchMode,
      shouldQueueBehindActiveRun,
    } = planComposerTurn({
      messageText: messageTextForSend,
      sendQueuesBehindSetup,
      isServerThread,
      activeMessageCount,
      sendEnvMode,
      worktreePath: activeThread.worktreePath,
      activeThreadBranch,
      projectIsGitRepo,
      plainProjectBaseBranch,
      isScratchProject: activeProjectIsScratch,
      resumeCompactionTokens,
      keepFullHistory,
      phase,
      dispatchMode,
      freshContext: freshArm !== undefined,
    });
    if (missingWorktreeBaseBranch) {
      setThreadError(
        threadIdForSend,
        m(msg("Select a base branch before sending in New worktree mode.")),
      );
      return;
    }
    if (
      isServerThread &&
      !isLocalDraftThread &&
      multipleModelSelections === null &&
      ctxSelectedProvider === "coral" &&
      phase === "ready" &&
      !shouldQueueBehindActiveRun &&
      freshArm === undefined &&
      !compactBeforeSend &&
      !COMPACT_COMMAND_PATTERN.test(trimmed)
    ) {
      const coralProvider = providerInstanceEntries.find(
        (entry) => entry.instanceId === ctxSelectedModelSelection.instanceId,
      )?.snapshot;
      const projection = appAtomRegistry.get(
        environmentThreadDetails.threadAtom(scopeThreadRef(environmentId, threadIdForSend)),
      )?.projection;
      const coralModelFitMismatch = getCoralModelFitMismatch({
        provider: coralProvider,
        cwd: activeThread.worktreePath ?? activeProject.workspaceRoot,
        projection,
        targetSelection: ctxSelectedModelSelection,
        isIdle: !isSendBusy && !sendQueuesBehindSetup,
      });
      if (coralModelFitMismatch !== null) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            ...formatCoralModelFitWarning(coralModelFitMismatch, m, getLocale()),
          }),
        );
        return;
      }
    }
    const prepareWorktree = baseBranchForWorktree !== null;
    // A project may set its worktrees up with its own commands, which run only once a person
    // has approved their text. Asking takes as long as the user does, so the draft is compared
    // across it like any other wait before a send.
    if (prepareWorktree || multipleModelSelections !== null) {
      const draftBeforeApproval = useComposerDraftStore
        .getState()
        .getComposerDraft(composerDraftTarget);
      sendInFlightRef.current = true;
      // The commands are read as they are now, which takes a round trip, so the send shows as sending.
      const showsWait = isCurrentRouteThread();
      if (showsWait) {
        beginLocalDispatch({
          preparingWorktree: true,
          submissionIntent:
            submissionIntent === "background" && !isLocalDraftThread
              ? "foreground"
              : submissionIntent,
        });
      }
      const layoutApproval = await ensureWorktreeLayoutApproved({
        environmentId,
        projectId: activeProject.id,
        projectTitle: activeProject.title,
      }).finally(() => {
        sendInFlightRef.current = false;
        if (showsWait && isCurrentRouteThread()) resetLocalDispatch();
      });
      if (layoutApproval.status === "cancelled") return;
      if (layoutApproval.status === "blocked") {
        setThreadError(threadIdForSend, layoutApproval.message);
        return;
      }
      if (
        composerDraftContentChanged(
          draftBeforeApproval,
          useComposerDraftStore.getState().getComposerDraft(composerDraftTarget),
        )
      ) {
        setThreadError(
          threadIdForSend,
          m(msg("Draft changed while preparing this message. Review it and send again.")),
        );
        return;
      }
    }
    // Records bind attachments by the id each side knows: the local id for the optimistic
    // row, the upload id (or local id on the data-URL path) on the wire; the server
    // rebinds them to the persisted id.
    const buildOutgoingMessageContext = (
      attachmentIds: ReadonlyArray<string>,
      startsFanOut?: boolean,
    ) => {
      const context = buildMessageContext({
        terminalContexts: composerTerminalContextsSnapshot,
        reviewComments: composerReviewCommentsSnapshot,
        previewAnnotations: composerPreviewAnnotationsSnapshot,
        threadContexts: composerThreadContextsSnapshot,
        environmentContexts: composerEnvironmentContextsSnapshot,
        replyTo,
        attachments: composerAttachmentsSnapshot.map((attachment, index) => ({
          attachment,
          attachmentId: attachmentIds[index] ?? attachment.id,
        })),
      });
      // * one request id, so the optimistic row & the sent message hold the same record
      const withCommand = consultation
        ? consultationMessage({ ...consultation, context }).context
        : fanOut && startsFanOut !== false
          ? fanOutMessage({ ...fanOut, context }).context
          : context;
      return withDepth(withCommand, depth);
    };
    const outgoingMessageContext = buildOutgoingMessageContext(
      composerAttachmentsSnapshot.map((attachment) => attachment.id),
    );
    const approvalEffect = readApprovalEffect(
      composerAttachmentsSnapshot.length > 0 || Boolean(outgoingMessageContext?.records.length),
    );
    // After navigating away, the pending requests read here are another thread's.
    const approvalArrived = () =>
      !dispatch.queues &&
      !shouldQueueBehindActiveRun &&
      isCurrentRouteThread() &&
      approvalArrivedSince(
        pendingApprovalsRef.current,
        approvalsAtSend.map((approval) => approval.requestId),
      );
    const messageIdForSend = newMessageId();
    const messageCreatedAt = new Date().toISOString();
    const outgoingMessageText = formatOutgoingPrompt({
      provider: ctxSelectedProvider,
      model: ctxSelectedModel,
      models: ctxSelectedProviderModels,
      effort: ctxSelectedPromptEffort,
      text: messageTextForSend || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
    });
    if (
      isCurrentRouteThread() &&
      composerRef.current?.validateProviderInput(outgoingMessageText) === false
    ) {
      return;
    }

    const readLiveAttachmentCapabilities = () =>
      liveAttachmentCapabilities(environmentId, composerFilesSnapshot, m);

    const requestedTargets: MultipleModelTarget[] = [];
    for (const resolved of resolveMultipleModelTargets(
      {
        selections: multipleModelSelections ?? [],
        providerInstanceEntries,
        messageText: typedFanOut?.messageText ?? messageTextForSend,
        fanOutText: fanOut ? messageTextForSend : null,
        planModeEnabled,
        interactionMode: sendInteractionMode,
      },
      m,
    )) {
      if ("error" in resolved) {
        setThreadError(threadIdForSend, resolved.error);
        return;
      }
      if (
        isCurrentRouteThread() &&
        composerRef.current?.validateProviderInput(resolved.text) === false
      )
        return;
      requestedTargets.push(resolved);
    }
    const preparedTargets = prepareComposerTargets(
      requestedTargets,
      runtimeMode,
      composerAttachmentsSnapshot.length,
      messageTextForSend,
    );
    if (preparedTargets.refusal !== null) {
      setThreadError(threadIdForSend, formatCoralSendRefusal(preparedTargets.refusal, m));
      return;
    }
    const multipleTargets = preparedTargets.targets;

    const draftBeforePreparation = useComposerDraftStore
      .getState()
      .getComposerDraft(composerDraftTarget);
    const draftChangedDuringPreparation = () => {
      if (isCurrentRouteThread() && composerRef.current?.hasPendingAttachments() === true)
        return true;
      const draft = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
      return composerDraftContentChanged(draftBeforePreparation, draft);
    };
    sendInFlightRef.current = true;
    const sendGeneration = ++composerSendGenerationRef.current;
    const attachmentCapabilitiesBeforeUpload = readLiveAttachmentCapabilities();
    if (attachmentCapabilitiesBeforeUpload.fileBlockReason !== null) {
      sendInFlightRef.current = false;
      setThreadError(threadIdForSend, attachmentCapabilitiesBeforeUpload.fileBlockReason);
      return;
    }
    const turnUsesAttachmentUploads =
      composerFilesSnapshot.length > 0
        ? attachmentCapabilitiesBeforeUpload.supportsAttachmentUploads
        : (readEnvironmentPresentation(environmentId)?.serverConfig ?? null) !== null;
    // Uploads finish after the message shows as sending; the turn starts once they land.
    if (turnUsesAttachmentUploads) startDraftAttachmentUploads(composerAttachmentsSnapshot);

    if (
      isCurrentRouteThread() &&
      multipleModelSelections === null &&
      shouldDockDraftHeroForSubmission({ isDraftHeroState, activeThreadKey, submissionIntent }) &&
      activeThreadKey
    ) {
      const docking = runMobileComposerTransition(
        () => {
          captureDraftHeroComposerRect();
          setDockedDraftHeroThreadKey(activeThreadKey);
        },
        {
          active: panelAnimationsActive,
          durationMs: panelAnimationDurationMs,
        },
      );
      // Awaiting only a real transition keeps an inline dock in the same render as the send.
      if (docking) await docking;
    }

    const attachmentCapabilitiesBeforeDispatch = readLiveAttachmentCapabilities();
    if (draftChangedDuringPreparation()) {
      sendInFlightRef.current = false;
      setThreadError(
        threadIdForSend,
        m(msg("Draft changed while preparing this message. Review it and send again.")),
      );
      setDockedDraftHeroThreadKey((currentThreadKey) =>
        currentThreadKey === activeThreadKey ? null : currentThreadKey,
      );
      return;
    }
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      attachmentCapabilitiesBeforeDispatch.fileBlockReason !== null
    ) {
      sendInFlightRef.current = false;
      setThreadError(
        threadIdForSend,
        attachmentCapabilitiesBeforeDispatch.fileBlockReason ??
          m(msg("This connection cannot change threads.")),
      );
      setDockedDraftHeroThreadKey((currentThreadKey) =>
        currentThreadKey === activeThreadKey ? null : currentThreadKey,
      );
      return;
    }
    // Declining is irreversible, so a redirect waits for its uploads instead of failing after.
    if (
      turnUsesAttachmentUploads &&
      composerAttachmentsSnapshot.length > 0 &&
      approvalEffect.kind === "decline"
    ) {
      await refreshExpiredAttachmentUploads({
        environmentId,
        images: composerAttachmentsSnapshot,
        draftTarget: composerDraftTarget,
      });
      if (draftChangedDuringPreparation()) {
        sendInFlightRef.current = false;
        setThreadError(
          threadIdForSend,
          m(msg("Draft changed while preparing this message. Review it and send again.")),
        );
        setDockedDraftHeroThreadKey((currentThreadKey) =>
          currentThreadKey === activeThreadKey ? null : currentThreadKey,
        );
        return;
      }
      const uploadBlockReason =
        readLiveAttachmentCapabilities().fileBlockReason ??
        (getUploadedAttachments({ environmentId, images: composerAttachmentsSnapshot }) === null
          ? m(msg("Retry or remove failed uploads before sending."))
          : null);
      if (uploadBlockReason !== null) {
        sendInFlightRef.current = false;
        setThreadError(threadIdForSend, uploadBlockReason);
        setDockedDraftHeroThreadKey((currentThreadKey) =>
          currentThreadKey === activeThreadKey ? null : currentThreadKey,
        );
        return;
      }
    }
    // A message that redirects the agent declines what it is waiting for, and a queued one never
    // does. Declining happens only here, after everything above has accepted the send, so local
    // commands and rejected drafts leave requests alone. After navigating away during an upload,
    // the pending requests are another thread's, so this send leaves them alone too.
    const approvalsToDecline =
      approvalEffect.kind === "decline" && isCurrentRouteThread()
        ? pendingApprovalsRef.current.filter((approval) =>
            approvalEffect.approvals.some((target) => target.requestId === approval.requestId),
          )
        : [];
    const arrivedBeforeDecline = approvalArrived();
    if (
      approvalsToDecline.length > 0 ||
      approvalEffect.kind === "feedback" ||
      arrivedBeforeDecline
    ) {
      // A draft edited since send, or a paste still landing in it, is no longer the message
      // the user sent.
      const attachmentIdsAtSend = composerAttachmentsSnapshot.map((attachment) => attachment.id);
      // A direct annotation send writes its image and reference into the draft as it sends,
      // so the live draft may still lack them; anything else differing is a real edit.
      const annotationImageId = directAnnotation?.image?.id;
      const attachmentIdsBeforeAnnotation = attachmentIdsAtSend.filter(
        (id) => id !== annotationImageId,
      );
      const sameIds = (left: ReadonlyArray<string>, right: ReadonlyArray<string>) =>
        left.length === right.length && left.every((id, index) => id === right[index]);
      const draftChangedSinceSend = () => {
        const liveDraft = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
        const onCurrentThread = isCurrentRouteThread();
        if (onCurrentThread && composerRef.current?.hasPendingAttachments() === true) return true;
        const sendContext = onCurrentThread ? composerRef.current?.getSendContext() : undefined;
        const attachmentIds = sendContext
          ? [...sendContext.images, ...sendContext.files].map((attachment) => attachment.id)
          : liveDraft
            ? [...liveDraft.images, ...liveDraft.files].map((attachment) => attachment.id)
            : attachmentIdsAtSend;
        const livePrompt = onCurrentThread
          ? promptRef.current
          : (liveDraft?.prompt ?? promptAtSend);
        const promptUnchanged = [promptAtSend, draftPrompt, promptForSend].includes(livePrompt);
        const attachmentsUnchanged =
          sameIds(attachmentIds, attachmentIdsAtSend) ||
          (annotationImageId !== undefined &&
            sameIds(attachmentIds, attachmentIdsBeforeAnnotation));
        // The reply is not in the prompt, so cancelling or changing it is checked on its own.
        const liveReply = liveDraft?.replyTo ?? null;
        return !promptUnchanged || !attachmentsUnchanged || liveReply !== replyTo;
      };
      const draftBeforeDecline = useComposerDraftStore
        .getState()
        .getComposerDraft(composerDraftTarget);
      const changedBeforeDecline = draftChangedSinceSend();
      const notifyNotSent = (title: string | null) => {
        if (title === null) return;
        toastManager.add({
          type: "info",
          title,
          description: m(msg("Send again when it's ready.")),
        });
      };
      const approvalResponding = (
        approvalEffect.kind === "feedback" ? [approvalEffect.target] : approvalsToDecline
      ).some((approval) => respondingRequestIdsRef.current.includes(approval.requestId));
      if (approvalEffect.kind === "feedback") {
        const { target } = approvalEffect;
        if (approvalEffect.blocked) {
          setThreadError(
            threadIdForSend,
            fanOut
              ? m(msg("Answer the approval before starting a fan-out."))
              : m(msg("Send approval feedback without attachments or added context.")),
          );
          sendInFlightRef.current = false;
          return;
        }
        if (
          changedBeforeDecline ||
          approvalResponding ||
          arrivedBeforeDecline ||
          !isCurrentRouteThread()
        ) {
          sendInFlightRef.current = false;
          notifyNotSent(
            isCurrentRouteThread()
              ? approvalRedirectNotice(
                  {
                    draftChanged: changedBeforeDecline,
                    declined: false,
                    approvalResponding,
                    approvalArrived: arrivedBeforeDecline,
                  },
                  m,
                )
              : null,
          );
          return;
        }
        if (!pendingApprovalsRef.current.some((entry) => entry.requestId === target.requestId)) {
          sendInFlightRef.current = false;
          notifyNotSent(m(msg("This request was already answered, so your message wasn't sent.")));
          return;
        }
        const sent = await sendApprovalFeedback(
          target,
          messageTextForSend,
          onRespondToApprovalStable,
        ).catch(() => false);
        sendInFlightRef.current = false;
        if (
          sent &&
          !draftChangedSinceSend() &&
          currentRouteThreadKeyRef.current === routeThreadKey &&
          useComposerDraftStore.getState().getComposerDraft(composerDraftTarget) ===
            draftBeforeDecline
        ) {
          promptRef.current = "";
          clearComposerDraftContent(composerDraftTarget);
          composerRef.current?.resetCursorState();
        }
        return;
      }
      const declined =
        !changedBeforeDecline &&
        !approvalResponding &&
        !arrivedBeforeDecline &&
        (await declinePendingApprovals(approvalsToDecline, onRespondToApprovalStable).catch(
          () => false,
        ));
      const draftChanged =
        changedBeforeDecline ||
        draftChangedSinceSend() ||
        useComposerDraftStore.getState().getComposerDraft(composerDraftTarget) !==
          draftBeforeDecline;
      // An approval that arrived since Send would block the redirect; keep the draft so the next
      // send declines it too.
      const arrived = arrivedBeforeDecline || approvalArrived();
      if (
        !declined ||
        draftChanged ||
        arrived ||
        currentRouteThreadKeyRef.current !== routeThreadKey
      ) {
        sendInFlightRef.current = false;
        setDockedDraftHeroThreadKey((currentThreadKey) =>
          currentThreadKey === activeThreadKey ? null : currentThreadKey,
        );
        notifyNotSent(
          approvalRedirectNotice(
            { draftChanged, declined, approvalResponding, approvalArrived: arrived },
            m,
          ),
        );
        return;
      }
    }
    if (sendQueuesBehindSetup) {
      setSetupQueueSendThreadKey(activeThreadKey);
    } else if (isCurrentRouteThread()) {
      beginLocalDispatch({
        providerInstanceId: ctxSelectedModelSelection.instanceId,
        preparingWorktree: multipleModelSelections !== null || prepareWorktree,
        submissionIntent:
          submissionIntent === "background" && !isLocalDraftThread
            ? "foreground"
            : submissionIntent,
      });
      beginWorktreeSetup(
        multipleModelSelections === null && prepareWorktree
          ? { environmentId, threadId: threadIdForSend }
          : null,
      );
    }

    const turnAttachmentsPromise = prepareTurnAttachments({
      environmentId,
      attachments: composerAttachmentsSnapshot,
      usesAttachmentUploads: turnUsesAttachmentUploads,
      draftTarget: composerDraftTarget,
    });
    if (multipleModelSelections !== null) {
      await sendToMultipleModels({
        threadId: threadIdForSend,
        project: activeProject,
        branch: activeThreadBranch!,
        selections: multipleModelSelections,
        targets: multipleTargets,
        sendSnapshot,
        createdAt: messageCreatedAt,
        attachmentsPromise: turnAttachmentsPromise,
        usesAttachmentUploads: turnUsesAttachmentUploads,
        readFileBlockReason: () => readLiveAttachmentCapabilities().fileBlockReason,
        buildOutgoingMessageContext,
        isCurrentSend: () => composerSendGenerationRef.current === sendGeneration,
        draftChangedDuringPreparation,
      });
      return;
    }
    const optimisticAttachments = optimisticMessageAttachments(composerAttachmentsSnapshot);
    if (shouldQueueBehindActiveRun) {
      scrollToEnd();
    } else {
      anchorNewTurn(
        scopedThreadKey(scopeThreadRef(activeThread.environmentId, threadIdForSend)),
        messageIdForSend,
      );
    }
    const optimisticMessage: ChatMessage = {
      id: messageIdForSend,
      role: "user",
      text: outgoingMessageText,
      ...(optimisticAttachments.length > 0 ? { attachments: optimisticAttachments } : {}),
      ...(outgoingMessageContext !== undefined ? { context: outgoingMessageContext } : {}),
      runId: null,
      createdAt: messageCreatedAt,
      updatedAt: messageCreatedAt,
      streaming: false,
      ...(shouldQueueBehindActiveRun
        ? { inputIntent: "queued_turn" as const }
        : phase === "running" && dispatchMode === "steer"
          ? { inputIntent: "steer" as const }
          : {}),
    };
    // After leaving the thread during an upload, its previews were already released and the
    // message is never shown, so tracking them would keep them alive past the thread.
    if (currentRouteThreadKeyRef.current === routeThreadKey) {
      optimisticBlobPreviews.track(optimisticMessage);
    } else {
      optimisticBlobPreviews.release(optimisticMessage);
    }
    setOptimisticUserMessages((existing) => [...existing, optimisticMessage]);
    setThreadError(threadIdForSend, null);
    if (expiredTerminalContextCount > 0) {
      const toastCopy = buildExpiredTerminalContextToastCopy(
        expiredTerminalContextCount,
        "omitted",
        m,
      );
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: toastCopy.title,
          description: toastCopy.description,
        }),
      );
    }
    const sentDraftThreadRef = isLocalDraftThread
      ? scopeThreadRef(environmentId, threadIdForSend)
      : null;
    // Keep new-thread flows from reusing this draft while attachments and worktree setup settle.
    if (sentDraftThreadRef) markPromotedDraftThreadByRef(sentDraftThreadRef);
    const wasFollowUpDraft = isFollowUpDraft(composerDraftTarget);
    const messageSent = Promise.withResolvers<void>();
    clearComposerDraftContent(composerDraftTarget, { keepSavedUntil: messageSent.promise });
    writeToEditor("");

    const title = deriveComposerSendTitle(sendSnapshot, m);
    const threadCreateModelSelection = createModelSelection(
      ctxSelectedModelSelection.instanceId,
      ctxSelectedModel ||
        (ctxSelectedProvider === "coral"
          ? ""
          : activeProjectDefaultModelSelection?.model || DEFAULT_MODEL),
      ctxSelectedModelSelection.options,
    );

    let failure: AtomCommandResult<unknown, unknown> | null = null;

    if (failure === null && isServerThread) {
      const settingsResult = await persistThreadSettingsForNextTurn({
        threadId: threadIdForSend,
        createdAt: messageCreatedAt,
        ...(localCheckoutBranchMismatch
          ? { branch: localCheckoutBranchMismatch.currentBranch }
          : {}),
        runtimeMode,
        interactionMode: sendInteractionMode,
      });
      if (settingsResult._tag === "Failure") {
        failure = settingsResult;
      }
    }

    const turnAttachmentsResult = await settlePromise(async () => {
      const turnAttachments = await turnAttachmentsPromise;
      const liveFileBlockReason = readLiveAttachmentCapabilities().fileBlockReason;
      if (liveFileBlockReason !== null) {
        throw new Error(liveFileBlockReason);
      }
      // The failure puts the draft back.
      if (approvalArrived()) {
        throw new Error(m(msg("Another approval arrived, so your message wasn't sent.")));
      }
      return turnAttachments;
    });
    if (failure === null && turnAttachmentsResult._tag === "Failure") {
      failure = turnAttachmentsResult;
    }

    // Snapshot the next thread now; starting a turn can move this thread in the list.
    const advanceToNextThread =
      submissionIntent === "next" && !isLocalDraftThread
        ? (planAdvanceToNextThread(scopeThreadRef(environmentId, threadIdForSend)) ??
          handleNewThreadInActiveProject)
        : null;
    if (failure === null && compactBeforeSend) {
      const compactResult = await startThreadTurn({
        environmentId,
        input: {
          threadId: threadIdForSend,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: "/compact",
            attachments: [],
            idleCompaction: "onReturn",
          },
          modelSelection: ctxSelectedModelSelection,
          runtimeMode,
          interactionMode: sendInteractionMode,
          waitForSession: true,
        },
      });
      if (compactResult._tag === "Failure") {
        failure = compactResult;
      }
    }

    let backgroundDraftOpened = false;
    let turnStartSucceeded = false;
    if (failure === null && turnAttachmentsResult._tag === "Success") {
      const sendGroup = draftSendGroup(draftThread?.group, environmentId);
      const bootstrap =
        isLocalDraftThread || prepareWorktree
          ? {
              ...(isLocalDraftThread
                ? {
                    createThread: {
                      projectId: activeProject.id,
                      title,
                      modelSelection: threadCreateModelSelection,
                      runtimeMode,
                      interactionMode: sendInteractionMode,
                      branch: activeThreadBranch,
                      worktreePath: activeThread.worktreePath,
                      createdAt: activeThread.createdAt,
                      ...(sendGroup ? { group: sendGroup } : {}),
                    },
                  }
                : {
                    existingThread: {
                      projectId: activeProject.id,
                      title: activeThread.title,
                    },
                  }),
              ...(prepareWorktree
                ? {
                    prepareWorktree: {
                      projectCwd: activeProject.workspaceRoot,
                      ...(baseBranchForWorktree === undefined
                        ? plainProjectBaseBranch && { plainProjectBaseBranch }
                        : { baseBranch: baseBranchForWorktree }),
                      ...(startFromOrigin ? { startFromOrigin: true } : {}),
                      ...(worktreeRepositories ? { repositories: worktreeRepositories } : {}),
                    },
                    runSetupScript: true,
                  }
                : {}),
            }
          : undefined;
      const backgroundThreadRef =
        submissionIntent === "background" && isLocalDraftThread
          ? scopeThreadRef(environmentId, threadIdForSend)
          : null;
      // Read the live session, not the render snapshot: the draft is finalized away once the
      // thread exists.
      const checkoutPullRequestUrl = isLocalDraftThread
        ? checkoutPullRequestUrlToLink(
            draftId === null ? null : useComposerDraftStore.getState().getDraftSession(draftId),
          )
        : null;
      if (backgroundThreadRef) beginBackgroundDraftSubmissionByRef(backgroundThreadRef);
      const finishProjectCheck =
        baseBranchForWorktree === undefined && !sendQueuesBehindSetup && isCurrentRouteThread()
          ? beginWorktreeSetup({ environmentId, threadId: threadIdForSend }, true)
          : undefined;
      const launch = startThreadTurn({
        environmentId,
        input: {
          threadId: threadIdForSend,
          message: {
            messageId: messageIdForSend,
            role: "user",
            attachments: turnAttachmentsResult.value,
            ...withMessageContext({
              text: outgoingMessageText,
              context: buildOutgoingMessageContext(
                boundAttachmentIds(turnAttachmentsResult.value, composerAttachmentsSnapshot),
              ),
            }),
          },
          modelSelection: ctxSelectedModelSelection,
          titleSeed: title,
          runtimeMode,
          interactionMode: sendInteractionMode,
          dispatchMode: turnDispatchMode,
          ...(freshArm === undefined ? {} : { freshContext: true }),
          ...(bootstrap ? { bootstrap } : {}),
          createdAt: messageCreatedAt,
          waitForSession: true,
          onSent: messageSent.resolve,
        },
      });
      const startPromise = finishProjectCheck ? launch.finally(finishProjectCheck) : launch;
      if (backgroundThreadRef) {
        try {
          backgroundDraftOpened = Boolean(
            await handleNewThread(
              scopeProjectRef(activeProject.environmentId, activeProject.id),
              resolveBackgroundDraftWorkspaceOptions({
                envMode: sendEnvMode,
                branch: activeThreadBranch,
                startFromOrigin,
              }),
            ),
          );
        } catch (error) {
          clearBackgroundDraftSubmissionByRef(backgroundThreadRef);
          toastManager.add(
            stackedThreadToast({
              type: "warning",
              title: m(msg("Could not open a fresh composer")),
              description: thrownErrorMessage(error, m) ?? undefined,
            }),
          );
        }
      }
      const startResult = await startPromise;
      if (startResult._tag === "Failure") {
        failure = startResult;
      } else {
        turnStartSucceeded = true;
        if (isSkillReloadCommand(trimmed)) {
          void refreshProviders({
            environmentId,
            input: {
              instanceId: ctxSelectedModelSelection.instanceId,
              cwd: activeThread.worktreePath ?? activeProject.workspaceRoot,
              fresh: true,
            },
          });
        }
        if (checkoutPullRequestUrl) {
          linkCheckoutPullRequest(
            scopeThreadRef(environmentId, threadIdForSend),
            checkoutPullRequestUrl,
          );
        }
        // Like the fresh-session arm, a toggle made during this send belongs to the next message.
        if (keepFullHistory) setKeepFullHistory(routeThreadKey, false);
        if (freshArm !== undefined) disarmFreshSession(routeThreadKey, freshArm);
        clearUsageLimitsFor(routeThreadKey);
        if (turnUsesAttachmentUploads) {
          releaseDraftAttachments(composerAttachmentsSnapshot);
        }
        acknowledgeActiveThreadWoke();
        // A draft still on screen finalizes once its thread route takes over.
        if (sentDraftThreadRef) {
          if (backgroundDraftOpened || currentRouteThreadKeyRef.current !== routeThreadKey) {
            finalizePromotedDraftThreadByRef(sentDraftThreadRef);
          } else {
            clearBackgroundDraftSubmissionByRef(sentDraftThreadRef);
          }
        }
        if (backgroundThreadRef) {
          if (backgroundDraftOpened) {
            toastManager.add({
              type: "success",
              title: m(msg("Started in background")),
              timeout: 5_000,
              actionProps: {
                children: m(msg({ context: "verb, opens the background thread" })`Open`),
                onClick: () => {
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams(backgroundThreadRef),
                  });
                },
              },
            });
          }
        } else if (currentRouteThreadKeyRef.current === routeThreadKey) {
          if (submissionIntent === "background") handleNewThreadInActiveProject();
          else advanceToNextThread?.();
        }
      }
    }

    // A message can wait while its server is removed, which cleared the drafts of its threads.
    const serverRemoved = readEnvironmentPresentation(environmentId) === undefined;
    if (failure !== null && !serverRemoved) {
      if (isLocalDraftThread && draftId && draftThread) {
        const failureError = squashAtomCommandFailure(failure);
        restoreFailedDraftThread(
          draftId,
          draftThread,
          wasBootstrapThreadDeleted(failureError) || wasLaunchThreadIdTaken(failureError)
            ? newThreadId()
            : threadIdForSend,
        );
        clearBackgroundDraftSubmissionByRef(scopeThreadRef(environmentId, threadIdForSend));
      }
      // Only an acknowledged send replaces its optimistic row, so a failed one leaves here.
      setOptimisticUserMessages((existing) => {
        const next = existing.filter((message) => message.id !== messageIdForSend);
        return next.length === existing.length ? existing : next;
      });
      // A restored draft clones its images, so the sent copies are no longer used.
      optimisticBlobPreviews.release(optimisticMessage);
      if (
        composerDraftHasUserContent(
          useComposerDraftStore.getState().getComposerDraft(composerDraftTarget),
        )
      ) {
        // A draft typed meanwhile keeps the composer, so the failed text stays reachable here.
        const hasText = sendSnapshot.draftText.trim().length > 0;
        // Its attachments copy as context records, so pasting the message brings them back.
        const inlineContextIds = new Set(collectInlineContextIds(sendSnapshot.draftText));
        const failedRecords: ComposerContextRecord[] = [];
        const screenshotContextIds = new Set<string>();
        for (const candidate of outgoingMessageContext?.records ?? []) {
          const record = asKnownContextRecord(candidate);
          if (record?.kind === "image" || record?.kind === "file") continue;
          if (!inlineContextIds.has(candidate.contextId)) continue;
          failedRecords.push(candidate);
          if (record?.kind === "preview-annotation" && record.screenshotContextId) {
            screenshotContextIds.add(record.screenshotContextId);
          }
        }
        const failedFiles = new Map<string, File>();
        const standaloneReferences: string[] = [];
        for (const attachment of composerAttachmentsSnapshot) {
          const record = copyableAttachmentContextRecord(
            attachment,
            readAttachmentUpload(attachment.id),
          );
          if (!record) continue;
          failedRecords.push(record);
          if (attachment.file) failedFiles.set(record.attachmentId, attachment.file);
          if (
            !inlineContextIds.has(record.contextId) &&
            !screenshotContextIds.has(record.contextId)
          ) {
            standaloneReferences.push(
              formatInlineContextReference({
                kind: record.kind,
                contextId: record.contextId,
                label: record.label,
              }),
            );
          }
        }
        // Attachments sent beside the text get a chip, so the copy carries every one of them.
        const failedText =
          standaloneReferences.length === 0
            ? sendSnapshot.draftText
            : `${sendSnapshot.draftText}\n${standaloneReferences.join(" ")}`;
        const failedFragment =
          failedRecords.length === 0
            ? null
            : encodeComposerContextFragment({
                version: 1,
                source: { environmentId, threadId: threadIdForSend },
                records: failedRecords,
              });
        // An image-only message has nothing to copy, but its failure still needs a notice.
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: isAtomCommandInterrupted(failure)
              ? m(msg("Message may not have been sent"))
              : m(msg("Message not sent")),
            description: hasText
              ? m(msg("Your new draft was kept. Copy the failed message to send it again."))
              : m(msg("Your new draft was kept.")),
            // The toast holds the only trace of the failed message, so it stays until dismissed.
            timeout: 0,
            data: { hideCopyButton: true },
            ...(hasText
              ? {
                  actionProps: {
                    children: m(msg("Copy message")),
                    onClick: () => {
                      if (failedFragment) {
                        rememberCopiedComposerAttachments(environmentId, failedFiles);
                      }
                      // Text alone would paste chips with no attachment behind them.
                      void writeTextToClipboard(
                        failedText,
                        {
                          target: "failed message",
                          unavailableMessage: msg(
                            "Clipboard API is unavailable while copying failed message.",
                          ),
                          failureMessage: msg("Failed to copy failed message to the clipboard."),
                        },
                        failedFragment
                          ? { [COMPOSER_CONTEXT_CLIPBOARD_MIME]: failedFragment }
                          : undefined,
                        { requireHtml: failedFragment !== null },
                      ).catch((error: unknown) => {
                        toastManager.add(
                          stackedThreadToast({
                            type: "error",
                            title:
                              error instanceof Error
                                ? error.message
                                : m(msg("Failed to copy failed message to the clipboard.")),
                          }),
                        );
                      });
                    },
                  },
                }
              : {}),
          }),
        );
      } else {
        const retryComposerImages = restoreComposerDraft(composerDraftTarget, sendSnapshot);
        if (wasFollowUpDraft) markFollowUpDraft(composerDraftTarget);
        const cursor = collapseExpandedComposerCursor(
          sendSnapshot.draftText,
          sendSnapshot.draftText.length,
        );
        if (writeToEditor(sendSnapshot.draftText, { cursor, detectTrigger: true })) {
          composerImagesRef.current = retryComposerImages;
          composerFilesRef.current = composerFilesSnapshot;
          composerTerminalContextsRef.current = composerTerminalContextsSnapshot;
        }
      }
      if (!isAtomCommandInterrupted(failure)) {
        const error = squashAtomCommandFailure(failure);
        setThreadError(
          threadIdForSend,
          thrownErrorMessage(error, m) ?? m(msg("Failed to send message.")),
        );
        if (
          draftId &&
          (backgroundDraftOpened || currentRouteThreadKeyRef.current !== routeThreadKey)
        ) {
          toastManager.add({
            id: `chat-send-draft-failed:${draftId}`,
            ...stackedThreadToast({
              type: "error",
              title:
                submissionIntent === "background"
                  ? m(msg("Background task failed"))
                  : m(msg("Could not start thread")),
              description: thrownErrorMessage(error, m) ?? m(msg("Failed to send message.")),
              timeout: 0,
              actionProps: {
                children: m(msg("Open draft")),
                onClick: () => {
                  void navigate({ to: "/draft/$draftId", params: { draftId } });
                },
              },
            }),
          });
        }
      }
    }
    messageSent.resolve();
    sendInFlightRef.current = false;
    setSetupQueueSendThreadKey((current) => (current === activeThreadKey ? null : current));
    if (!turnStartSucceeded) {
      setDockedDraftHeroThreadKey((currentThreadKey) =>
        currentThreadKey === activeThreadKey ? null : currentThreadKey,
      );
      if (!sendQueuesBehindSetup && isCurrentRouteThread()) resetLocalDispatch();
    }
  };

  const onSendLatest = useStableCallback(onSend);
  const notSentToastId = `chat-send-draft-not-sent:${draftId}`;
  // Auto balance can move a draft to another machine, and so to another key, while it stays open.
  const isStillOpen = () => currentRouteThreadKeyRef.current !== null;
  const reportDraftChangedBeforeSend = () => {
    const draft = draftId && useComposerDraftStore.getState().getDraftSession(draftId);
    // A second send can start the thread while the first one still waits.
    if (!draft || draft.promotedTo) return;
    if (!isStillOpen() || !activeThread) {
      toastManager.add({
        id: notSentToastId,
        ...stackedThreadToast({
          type: "warning",
          title: m(msg("Message not sent")),
          description: m(msg("Your new draft was kept.")),
          timeout: 0,
          actionProps: {
            children: m(msg("Open draft")),
            onClick: () => {
              void navigate({ to: "/draft/$draftId", params: { draftId } });
            },
          },
        }),
      });
      return;
    }
    setThreadError(
      activeThread.id,
      m(msg("Draft changed while preparing this message. Review it and send again.")),
    );
  };
  const waitBeforeSend = async <T>(pending: Promise<T>) => {
    const finishWatching = watchComposerSendEdits(composerDraftTarget);
    const fanoutSelectionsAtom = draftFanoutSelectionsAtom(routeThreadKey);
    const fanoutSelections = appAtomRegistry.get(fanoutSelectionsAtom);
    sendInFlightRef.current = true;
    const result = await pending
      .catch((error: unknown) => {
        finishWatching();
        return Promise.reject(error);
      })
      .finally(() => {
        sendInFlightRef.current = false;
      });
    const watchedStatus = finishWatching();
    const draftStatus =
      watchedStatus === "ready" &&
      !Equal.equals(fanoutSelections, appAtomRegistry.get(fanoutSelectionsAtom))
        ? "edited"
        : watchedStatus;
    const sameRoute = currentRouteThreadKeyRef.current === routeThreadKey;
    if (draftStatus === "edited") reportDraftChangedBeforeSend();
    return { result, draftReady: draftStatus === "ready", sameRoute };
  };
  const sendWithEnvironmentRefresh = async (...args: Parameters<typeof onSend>) => {
    const refresh =
      args[3] || sendInFlightRef.current || readPendingEnvironmentChange() !== null
        ? null
        : refreshBeforeSend(isGitRepo);
    if (refresh === null) return onSend(...args);
    const { result, draftReady } = await waitBeforeSend(refresh);
    if (!draftReady) return;
    if (result === "changed" || !isStillOpen()) return reportDraftChangedBeforeSend();
    if (result) return onSendLatest(...args);
  };
  const sendWithEnvironmentRefreshLatest = useStableCallback(sendWithEnvironmentRefresh);
  const onSendWithRouting = async (...args: Parameters<typeof onSend>) => {
    args[0]?.preventDefault();
    toastManager.close(notSentToastId);
    if (draftId) toastManager.close(`chat-send-draft-failed:${draftId}`);
    const workspaceDefault =
      draftId && !sendInFlightRef.current ? readPendingWorkspaceDefault(draftId) : null;
    if (workspaceDefault === null) return sendWithEnvironmentRefresh(...args);
    const { result, draftReady, sameRoute } = await waitBeforeSend(workspaceDefault);
    if (result === "moved") reportDraftChangedBeforeSend();
    if (result === false || result === "moved" || !draftReady) return;
    if (!sameRoute) return reportDraftChangedBeforeSend();
    return sendWithEnvironmentRefreshLatest(...args);
  };
  return { onSend: onSendWithRouting };
}

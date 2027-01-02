// apps/web/src/components/chat/ChatComposer.tsx
// edits task drafts and presents provider-aware composer controls
import { copySnapshot } from "./copySnapshot";
import { composerRequiresModifier } from "@456code/client-runtime/composer-shortcut-context";
import { useComposerTypingGuard } from "./useComposerTypingGuard";
import { insertAttachmentReferencesForDraft } from "./composerAttachmentReferences";
import type { ComposerAttachmentInsertion } from "@456code/client-runtime/composer-editor/attachment-insertion";
import { DESKTOP_PASTE_AS_TEXT_EVENT } from "../../lib/desktopPasteAsText";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { isPreviewFocused } from "../../lib/previewFocus";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";
import {
  draftRuntimeModeLimitsInstance,
  draftSupportedRuntimeModes,
  resolveCompatibleRuntimeMode,
  runtimeModeConfig,
  resolveRuntimeModeOptions,
  runtimeModeDenial,
} from "./runtimeModeConfig";
import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { useEnvironmentLabel, usePrimaryEnvironmentId } from "../../state/environments";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  importPastedComposerText,
  type PastedComposerClipboard,
  readPastedComposerClipboard,
  readPastedPlainText,
} from "../composerInlineTokenPaste";
import {
  questionAttachmentDraftId,
  trackOpenQuestionAttachmentDraft,
} from "../../questionAttachments";
import type { AssistantCitation } from "@456code/contracts/assistantCitations";
import { AuthOrchestrationOperateScope, AuthProvidersManageScope } from "@456code/contracts/auth";
import type {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@456code/contracts/baseSchemas";
import {
  type ChatAttachment as ContractChatAttachment,
  type ChatFileAttachment,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@456code/contracts/chatAttachment";
import type {
  ComposerContextId,
  ResponseContextRecord,
  ThreadContextRecord,
  EnvironmentContextRecord,
  ComposerContextRecord,
} from "@456code/contracts/composerContext";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { EnvironmentRequestInvalidError } from "@456code/contracts/environmentHttp";
import type { DepthSelection, FanOutLineup } from "@456code/contracts/fanOut";
import {
  type PreviewAnnotationPayload,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
} from "@456code/contracts/ipc";
import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@456code/contracts/keybindings";
import { clampManagedRuntimeMode } from "@456code/contracts/managedPolicy";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import {
  isDelegatedAppThread,
  type OrchestrationV2ReportedFastMode,
  type OrchestrationV2Run,
} from "@456code/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@456code/contracts/providerInstance";
import type {
  ProviderInteractionMode,
  ProviderApprovalDecision,
  RuntimeMode,
} from "@456code/contracts/providerPolicy";
import type { ServerProvider } from "@456code/contracts/server";
import type { UnifiedSettings } from "@456code/contracts/settings";
import type { ThreadPullRequestLink } from "@456code/contracts/threadPullRequest";

import type {
  EnvironmentConnectionPresentation,
  IndirectUploadRoute,
} from "@456code/client-runtime/connection";
import {
  executeAtomQuery,
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { projectEnvironment } from "../../state/projects";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { formatComposerModelMention } from "@456code/client-runtime/composer-model-mentions";
import { isPasteAsTextShortcut } from "@456code/client-runtime/text-paste";
import {
  detectPastedSecrets,
  pastedSecretReference,
  pastedSecretReferenceFiles,
  secretRequestFailureMessage,
  type PastedSecretSource,
} from "@456code/client-runtime/secret-request";
import { scopedThreadKey, scopeThreadRef } from "@456code/client-runtime/environment";
import { isTriggerAtPromptStart, serializeComposerFileLink } from "@456code/shared/composerTrigger";
import {
  canFallbackLocalFileToPath,
  type FolderDropTarget,
  folderDropTarget,
  resolveLocalFilePath,
} from "./folderDrop";
import { wslImagePasteReader } from "./composerFocusRedirect";
import { splitTransferredFiles } from "./workspaceFileDrop";
import { createModelSelection, normalizeModelSlug } from "@456code/shared/model";
import { USAGE_LIMITS_COMMAND } from "@456code/shared/usageLimits";
import {
  lazy,
  memo,
  Suspense,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { getLocale, msg, T, useGT, useMessages, Var, plural, part } from "gt-react";
import { flushSync } from "react-dom";
import {
  clampCollapsedComposerCursor,
  type ComposerTrigger,
  type ComposerSubmissionIntent,
  collapseExpandedComposerCursor,
  sendAndNextChordMeanings,
  composerStateAtPromptEnd,
  detectComposerTrigger,
  expandCollapsedComposerCursor,
  formatAssistantCitationForComposer,
  isComposerMenuShown,
  isPathSuggestionCurrent,
  extendReplacementRangeForTrailingSpace,
  replaceTextRange,
  parseStandaloneComposerSlashCommand,
} from "../../composer-logic";
import { DEFAULT_COMPOSER_PLACEHOLDER } from "../../composerPlaceholder";
import {
  deriveComposerSendState,
  draftFanOutNote,
  startsPlanFanOut,
  getAntigravitySendBlockReason,
  resolveComposerInteractionMode,
} from "../ChatView.logic";
import { threadHasStarted } from "../../lib/chatThreadActions";
import {
  dataTransferHasComposerMention,
  makeComposerMentionDragHandlers,
} from "./composerMentionDrag";
import { serializeComposerImages } from "./composerImagePersistence";
import {
  isInsideCollapsedComposerControls,
  isInsideRestingComposerControlScope,
  markOpenToEffort,
  markOpenToPermissions,
} from "./composerEventScope";
import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type DraftId,
  composerFileNeedsReattach,
  composerDraftHasNonPromptContent,
  composerDraftHasUserContent,
  composerTargetKey,
  isFollowUpDraft,
  markFollowUpDraft,
  readComposerDraftPrompt,
  resolveLiveComposerDraftTarget,
  useComposerDraftStore,
  useComposerThreadDraft,
} from "../../composerDraftStore";
import { ComposerStashBadge } from "./ComposerStashBadge";
import { ComposerStashMenu } from "./ComposerStashMenu";
import { useComposerTriggerState } from "./useComposerTriggerState";
import { useComposerMenuItems } from "./useComposerMenuItems";
import { useComposerMultilinePrompt } from "./useComposerMultilinePrompt";
import {
  type QueuedAttachmentContextBinding,
  reconcileAttachmentContextReferences,
  useRetainedContextPayloads,
} from "./composerContextUndo";
import { ComposerBanner } from "./ComposerBanner";
import { composerMainSurfaceClassName } from "./ComposerSurface";
import { CollapsedComposerPromptPreview } from "./CollapsedComposerPromptPreview";
import { ComposerBannerStack, type ComposerBannerStackItem } from "./ComposerBannerStack";
import {
  attachmentsToReleaseOnUploadCapabilityLoss,
  classifyComposerAttachmentFile,
  composerOtherFilesForPresentation,
  fileAttachmentCapabilityBlockReason,
  fileAttachmentStagingLimit,
  fileFitsUploadLimit,
  isPreviewableComposerVideo,
  clipboardHtmlImageContent,
  imagesToAttachBesidePastedText,
  shouldHandleComposerAttachmentPaste,
  readComposerImageBytes,
  clipboardImageNotReady,
} from "./composerAttachmentFiles";
import { readResizeImageAttachments } from "../../hooks/useResizeImageAttachments";
import { prepareImageForAttachment } from "../../lib/imageCompression";
import {
  releaseAttachmentUpload,
  releaseDraftAttachment,
  retryAttachmentUpload,
  startAttachmentUpload,
  useAttachmentUploadStore,
} from "../../lib/attachmentUploadQueue";
import { attachmentUploadBlockReason } from "../../lib/attachmentUploadState";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { shortcutLabelForCommand, type ShortcutMatchContext } from "../../keybindings";
import {
  type TerminalContextDraft,
  type TerminalContextSelection,
} from "../../lib/terminalContext";
import {
  environmentContextRecord,
  formatComposerContextReference,
  threadContextRecord,
  toKindScopedComposerContextId,
} from "@456code/shared/composerContextReferences";
import {
  type ComposerCitationCommentRequest,
  type ComposerPromptEditorHandle,
  ComposerPromptEditorTiptap as ComposerPromptEditor,
} from "../ComposerPromptEditorTiptap";
import {
  ComposerContextActionsContext,
  composerContextRecordsFromDraft,
} from "../composerContextPresentation";
import { observeResize } from "~/lib/observeResize";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import {
  collectInlineContextIds,
  type ComposerContextReference,
  ensureInlineContextReferences,
  formatInlineContextReference,
  insertInlineContextReference,
  inlineContextReferenceReplacement,
  leadingBoundary,
} from "@456code/client-runtime/composer-editor/inline-context-references";
import {
  attachmentContextRecord,
  copyableAttachmentContextRecord,
  previewAnnotationContextId,
  previewAnnotationContextRecord,
  reviewCommentContextId,
  reviewCommentContextReference,
  reviewCommentContextRecord,
  terminalContextReference,
  terminalContextRecord,
  threadContextReference,
  environmentContextReference,
} from "~/lib/composerContextRecords";
import { rememberCopiedComposerAttachments } from "~/lib/copiedComposerAttachments";
import { useThreadContextDrop, threadContextDropTargetProps } from "./threadContextDrag";
import { droppedThreadContextRecord } from "./threadContextDrop.logic";
import { readThreadShell } from "~/state/entities";
import { useLinkedEnvironments } from "~/state/peerLinks";
import { encodeComposerContextFragment } from "@456code/shared/composerContextClipboard";
import { threadContextAttachment } from "~/lib/threadContextAttachment";
import {
  type ComposerCommandItem,
  ComposerCommandMenu,
  composerSuggestionOptionId,
} from "./ComposerCommandMenu";
import {
  ComposerAttachButton,
  ComposerAttachInput,
  ComposerAttachmentFileList,
  ComposerAttachmentMediaRow,
  ComposerFilePreviewDialog,
  ComposerQueuedAttachmentRow,
  ComposerRestingImagePreviews,
} from "./ComposerAttachmentStrip";
import {
  ApprovalSendContext,
  CollapsedComposerStopAction,
  type ComposerStopHandle,
} from "./ComposerPrimaryActions";
import { ComposerFooterPrimaryActions } from "./ComposerFooterControls";
import { type ApprovalBlock, ApprovalDock } from "../../fincke/ApprovalDock";
import { useArrival } from "../../fincke/useArrival";
import {
  type ApprovalSendEffect,
  approvalSendEffect,
  approvalSendLine,
  approvalSendState,
} from "@456code/client-runtime/state/approval-actions";
import { nextShownApproval, resolveSendDispatch, type ShownApproval } from "./composerSend.logic";
import { parseConsultationCommand } from "@456code/client-runtime/consultation";
import { parseFastModeCommand } from "@456code/client-runtime/fast-mode";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import { ComposerPlanFollowUpBanner } from "./ComposerPlanFollowUpBanner";
import { resolveComposerMenuActiveItemId } from "./composerMenuHighlight";
import { buildPullRequestReferenceContext } from "../pullRequest/pullRequestDetail.logic";
import {
  getComposerFastModeChange,
  getComposerPromptInjectionState,
  getComposerReasoningStep,
} from "./composerProviderState";
import { readPromptUltrathink } from "./TraitsPicker";
import { useApplyThreadModelPick } from "./useApplyThreadModelPick";
import {
  buildAttachmentVideoPreview,
  buildExpandedImagePreview,
  type ExpandedImagePreview,
} from "./ExpandedImagePreview";
import { cn, isMacPlatform, randomUUID } from "~/lib/utils";
import {
  getComposerPromptLengthValidationMessage,
  getComposerSubmissionValidationMessage,
  submitComposerDraft,
} from "./composerSubmission";
import { ComposerPromptLengthValidation } from "./ComposerPromptLengthValidation";
import { notifyIfDraftWorkPending, pendingDraftWork } from "./pendingDraftWork";
import { importComposerThreadAttachment } from "./composerThreadImport";

const isEnvironmentRequestInvalidError = Schema.is(EnvironmentRequestInvalidError);
import { toastManager } from "../ui/toast";
import { ArrowRightIcon, BuildingIcon, CircleAlertIcon, PlayIcon, ReplyIcon } from "lucide-react";
import * as Atom from "effect/reactivity/Atom";
import type { EnvironmentThreadStructure } from "@456code/client-runtime/state/shell";
import { environmentThreadDetails } from "../../state/threads";
import {
  formatCoralModelFitWarning,
  getCoralModelFitMismatch,
} from "@456code/client-runtime/state/coral-model-fit";
import { useNavigate } from "@tanstack/react-router";
import { assistantCitationLabel } from "@456code/shared/assistantCitations";
import { openAssistantCitation, sideChatParentId } from "../../lib/assistantCitationNavigation";
import { Button } from "../ui/button";
import { closeOpenPopups } from "../ui/open-popups";
import { Spinner } from "../ui/spinner";
import { useManagedPolicy } from "../../state/managedPolicy";
import { proposedPlanTitle } from "@456code/shared/proposedPlanText";
import { hasProviderSetup } from "./ProviderStatusBanner";
import { type AppModelOption, getAppModelOptionsForInstance } from "../../modelSelection";

import { isVideoAttachment, type SessionPhase, type Thread } from "../../types";
import {
  type ComposerPromptHistory,
  type ComposerPromptHistoryPosition,
} from "./composerPromptHistory";
import { usePendingUserInputDraft } from "./usePendingThreadRequests";
import type {
  LatestProposedPlanState,
  PendingApproval,
  PendingUserInput,
} from "../../session-logic";
import {
  commandWaitsForTurn,
  composerRunsDraftLocally,
  resolveComposerDispatchMode,
  type ComposerDispatchMode,
  type ForkLatest,
} from "@456code/client-runtime/state/composer-dispatch";
import type { AttachmentAddition } from "@456code/client-runtime/state/attachments";
import {
  providerSkillHasFile,
  providerSkillInstructions,
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
} from "@456code/client-runtime/providerSkills";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { Kbd } from "../ui/kbd";
import { fillPendingSecretRequest } from "./SecretRequestCard";
import { appendPendingKeys, getPendingKeys, isPendingKey, usePendingKeys } from "./pendingKeys";
import { PastedSecretChips } from "./PastedSecretChips";
import { AddSecretDialog } from "./AddSecretDialog";
import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  useHasSoftwareKeyboard,
  useSoftwareKeyboardOpen,
} from "../../hooks/useSoftwareKeyboardOpen";
import { useStableCallback } from "../../hooks/useStableCallback";
import type { TimelineScrollKey } from "./pageScrollController";
import { usePanelAnimationSettings } from "../../panelAnimations";
import { readHostEnvironmentId } from "../../state/primaryEnvironment";
import {
  readEnvironmentScope,
  readPreparedConnection,
  useEnvironmentScope,
  usePreparedConnection,
} from "../../state/session";
import type { ReviewCommentContext } from "../../reviewCommentContext";
import { useComposerRestingTransition } from "./useComposerRestingTransition";
import {
  ComposerCommandMenuLayer,
  DeferredComposerCommandMenuLayer,
} from "./ComposerCommandMenuLayer";
import { useRestingComposerControlsLayout } from "./useRestingComposerControlsLayout";
import { useProviderWorkspaceSnapshotRefresh } from "./useProviderWorkspaceSnapshotRefresh";
import {
  RuntimeModeLimitsTargetContext,
  runtimeModeLimitsTarget,
  useProviderRuntimeModeLimits,
} from "../../state/runtimeModeLimits";
import { useComposerProviderModel } from "./useComposerProviderModel";
import { useComposerImageGroups } from "./useComposerImageGroups";
import { type QueuedMessageStashMove, useComposerStash } from "./useComposerStash";
import { useComposerContextImport } from "./useComposerContextImport";
import {
  type LocalFilePathFallbackEntry,
  useComposerAttachmentIntake,
} from "./useComposerAttachmentIntake";
import { isQueuedFileAttachment, isQueuedImageAttachment } from "./queuedMessageEdit";
import {
  cancelHeldComposerSend,
  countPreparingComposerImages,
  invalidatePendingSubmit,
  useComposerSendHeld,
  usePreparingComposerImages,
} from "./preparingComposerImages";
import { HELD_COMPOSER_SEND_BANNER_ID } from "./ComposerHeldSendBanner";
import { ComposerControlsBar } from "./ComposerControlsBar";
import { composerCommandKeyHandler } from "./composerCommandKey";
import { promptSuggestionToAccept, usePromptSuggestion } from "./usePromptSuggestion";
import { useFreshSessionArmed } from "./freshSessionArms";
import type { CrossCheckPick } from "@456code/client-runtime/cross-check";
import { CrossCheckPicker, type CrossCheckPickerTarget } from "../../fincke/CrossCheckPicker";
import {
  ConsultationPicker,
  offeredParticipants,
  rememberConsultationPick,
  type ConsultationPick,
  type ConsultationPickerTarget,
} from "../../fincke/ConsultationPicker";
import {
  consultationMinimum,
  type ConsultationCommand,
} from "@456code/client-runtime/consultation";
import { fanOutLineupFor, resolveFanOutLineup } from "@456code/client-runtime/fan-out";
import { ComposerWorkControls } from "../../fincke/ComposerWorkControls";
import { FanOutChip } from "../../fincke/FanOutChip";
import {
  useFanOutModels,
  useFanOutSharing,
  useFanOutWeights,
  useWorkDepth,
  useWorkJob,
} from "../../fincke/fanOutState";
import { resolveDepth } from "../../fincke/workDepth";

function consumePasteAsTextShortcut(deadline: { current: number }): boolean {
  const armed = Date.now() <= deadline.current;
  deadline.current = 0;
  return armed;
}

export interface ChatComposerHandle {
  focusAtEnd: () => void;
  focusAt: (cursor: number) => void;
  addDroppedFiles: (files: File[]) => void;
  readonly acceptsNewAttachments: boolean;
  /**
   * Stages files only when this composer belongs to `threadRef`: null for another thread, else
   * whether intake staged any of them (it reports its own rejections).
   */
  attachFilesToThread: (
    threadRef: ScopedThreadRef,
    files: File[],
    options?: { readonly focus?: boolean; readonly reservedDraftKey?: string },
  ) => Promise<boolean> | null;
  getAttachmentTargetKey: () => string;
  /** The largest such file `threadRef`'s composer stages, or why it can't; null for another thread. */
  attachmentLimitFor: (
    threadRef: ScopedThreadRef,
    file: Pick<File, "name" | "type">,
  ) =>
    | { readonly maxBytes: number; readonly indirectRoute: IndirectUploadRoute | null }
    | { readonly error: string }
    | null;
  /**
   * Adds a file on this machine by its path, only where the agent may read this machine's files
   * and its backend is known to share this disk. Null for another thread.
   */
  attachLocalFilePathToThread: (
    threadRef: ScopedThreadRef,
    path: string,
  ) => Promise<boolean> | null;
  addDroppedFolders: (folders: File[]) => void;
  hasPendingAttachments: () => boolean;
  insertTextAtEnd: (
    text: string,
    options?: { ensureLeadingBoundary?: boolean; clipboardPaste?: PastedComposerClipboard },
  ) => boolean;
  pasteTextAtEnd: (
    clipboardData: DataTransfer,
    options: { bypassAutoAttachment: boolean; trusted: boolean },
  ) => boolean;
  citeAssistantText: (
    citation: AssistantCitation,
    sourceAnchor?: AssistantCitationSourceAnchor,
  ) => boolean;
  replyToResponse: (response: ResponseContextRecord) => boolean;
  openModelPicker: () => void;
  stepReasoningEffort: (direction: 1 | -1) => void;
  /** Runs a `/fast` command on the toggle; false when the model has none to change. */
  runFastModeCommand: (command: "toggle" | "on" | "off") => boolean;
  toggleModelPicker: () => void;
  /** Opens the checker picker, over the model control by default; false where none can start. */
  openCrossCheck: (target?: CrossCheckPickerTarget) => boolean;
  /**
   * The models a `/consult` or `/debate` names, when they are offered and enough; otherwise
   * opens the picker seeded with the offered ones and returns null.
   */
  resolveConsultation: (command: ConsultationCommand) => ReadonlyArray<ModelSelection> | null;
  openControl: (command: KeybindingCommand) => void;
  isModelPickerOpen: () => boolean;
  /** Stops the running turn through the visible Stop button; false when none is mounted. */
  requestStop: () => boolean;
  /** Clicks the shown approval card's approve or decline button; false when no card is shown. */
  respondToShownApproval: (
    action: "approve" | "decline",
    options?: { readonly repeat?: boolean },
  ) => boolean;
  isCaretAtStart: () => boolean;
  compactContext: () => void;
  readSnapshot: () => {
    value: string;
    cursor: number;
    expandedCursor: number;
    contextIds: string[];
  };
  resetCursorState: (options?: {
    cursor?: number;
    prompt?: string;
    detectTrigger?: boolean;
  }) => void;
  addTerminalContext: (selection: TerminalContextSelection) => void;
  getSendContext: () => {
    prompt: string;
    images: ComposerImageAttachment[];
    files: ComposerFileAttachment[];
    terminalContexts: TerminalContextDraft[];
    previewAnnotations: PreviewAnnotationPayload[];
    reviewComments: ReviewCommentContext[];
    threadContexts: ThreadContextRecord[];
    environmentContexts: EnvironmentContextRecord[];
    /** What a `$fan-out` in the draft runs with; null where it is sent as plain text. */
    fanOutLineup: FanOutLineup | null;
    /** What the message is sent with; null leaves it to the server. */
    depth: DepthSelection | null;
    selectedPromptEffort: string | null;
    selectedModelSelection: ModelSelection;
    multipleModelSelections: ReadonlyArray<ModelSelection> | null;
    providerAvailable: boolean;
    selectedProvider: ProviderDriverKind;
    selectedModel: string;
    selectedProviderModels: ReadonlyArray<ServerProvider["models"][number]>;
    interactionMode: ProviderInteractionMode;
    interactionModeEnabled: boolean;
    shownPendingApprovalIds: ReadonlyArray<RuntimeRequestId>;
    /** The one request on the card, which feedback answers. */
    shownApprovalId: RuntimeRequestId | null;
  };
  validateProviderInput: (providerInput: string) => boolean;
  setMultipleModelSelections: (selections: ReadonlyArray<ModelSelection>) => void;
}

export interface ChatComposerProps {
  /** Runs on each edit of the message, but not of an answer to a question. */
  onPromptEdit: () => void;
  composerDraftTarget: ScopedThreadRef | DraftId;
  environmentId: EnvironmentId;
  canOperateThread: boolean;
  attachmentUploadsCapabilityKnown: boolean;
  supportsAttachmentUploads: boolean;
  supportsQuestionAttachments: boolean;
  maxFileAttachmentBytes: number | null;
  indirectUploadRoute: IndirectUploadRoute | null;
  routeKind: "server" | "draft";
  /** False as soon as a draft's first message is sent, before the route moves to its thread. */
  isUnsentDraft: boolean;
  routeThreadRef: ScopedThreadRef;
  draftId: DraftId | null;
  multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  supportsMultipleModels: boolean;
  onMultipleModelSelectionsChange: React.Dispatch<
    React.SetStateAction<ReadonlyArray<ModelSelection> | null>
  >;

  activeThreadId: ThreadId | null;
  activeThread: Thread | undefined;
  activeThreadRuns: ReadonlyArray<OrchestrationV2Run>;
  readPromptHistory: () => ComposerPromptHistory;
  forceExpandedOnMobile: boolean;
  projectSelectionRequired: boolean;

  phase: SessionPhase;
  canInterrupt: boolean;
  isSendBusy: boolean;
  canResume: boolean;
  isRevertingCheckpoint?: boolean;
  sendDisabledReason: string | null;
  isPreparingWorktree: boolean;
  canSteer: boolean;
  sendQueuesBehindSetup: boolean;
  bannerItems: readonly ComposerBannerStackItem[];
  /** The Scroll to end button is showing just above the composer, where the level pill floats. */
  scrollToEndShown?: boolean;
  resumeCompactionTokens: number | null;
  keepFullHistory: boolean;
  onToggleKeepFullHistory: () => void;
  onUsageLimitsCommand?: (() => void) | undefined;
  sideChatAvailable?: boolean;
  sideChatDisabledReason?: string | null;
  /** Runs the picked cross-check; absent where none can start. */
  onCrossCheckPick?: ((pick: CrossCheckPick) => void) | undefined;
  crossCheckDisabledReason?: string | null | undefined;
  /** Sends the draft's `/consult` or `/debate` with the picked models; absent where none can run. */
  onConsultationPick?: ((pick: ConsultationPick) => void) | undefined;
  /** `$fan-out` starts a run here; otherwise it is sent as typed. */
  fanOutAvailable: boolean;
  onForkLatest?: ForkLatest | undefined;
  /** Arms a fresh session for the next message; absent where `/clear` is unavailable. */
  onFreshSession?: (() => void) | undefined;
  environmentUnavailable: {
    readonly label: string;
    readonly connection: EnvironmentConnectionPresentation;
  } | null;

  /** What went wrong with the last answer to each request. */
  approvalErrors: ReadonlyMap<RuntimeRequestId, string>;
  /** False while the thread is still catching up, so a request may be over already. */
  threadIsCurrent: boolean;
  threadFolder: string | null;
  onRespondToApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
  pendingApprovals: PendingApproval[];
  onHeldRequestIdsChange: (requestIds: ReadonlySet<string>) => void;
  pendingUserInputs: PendingUserInput[];
  activePendingIsResponding: boolean;
  respondingRequestIds: RuntimeRequestId[];

  showPlanFollowUpPrompt: boolean;
  activeProposedPlan: LatestProposedPlanState | null;

  runtimeMode: RuntimeMode;
  defaultRuntimeMode?: RuntimeMode;
  interactionMode: ProviderInteractionMode;

  lockedProvider: ProviderDriverKind | null;
  providerStatuses: ServerProvider[];
  providerCatalogKnown: boolean;
  activeProjectDefaultModelSelection: ModelSelection | null | undefined;
  activeThreadModelSelection: ModelSelection | null | undefined;
  reportedModelSelection?: ModelSelection | null;
  reportedFastMode?: OrchestrationV2ReportedFastMode | null;
  activeProjectId: ProjectId | null;

  compactThreadUnavailable: boolean;
  compactDisabled: boolean;

  resolvedTheme: "light" | "dark";
  settings: UnifiedSettings;
  keybindings: ResolvedKeybindingsConfig;
  getShortcutContext: (eventTarget: EventTarget | null) => ShortcutMatchContext;
  terminalOpen: boolean;
  gitCwd: string | null;
  pullRequestProjectId: ProjectId | null;
  pullRequestRepository: string | null;
  threadPullRequests: ReadonlyArray<ThreadPullRequestLink> | undefined;
  onComposerOverlayHeightChange: (height: number) => void;

  promptRef: React.RefObject<string>;
  composerImagesRef: React.RefObject<ComposerImageAttachment[]>;
  composerFilesRef: React.RefObject<ComposerFileAttachment[]>;
  composerTerminalContextsRef: React.RefObject<TerminalContextDraft[]>;
  composerRef: React.RefObject<ChatComposerHandle | null>;
  onPageScrollKeyDown: (key: TimelineScrollKey, repeat: boolean) => boolean;
  onPageScrollKeyUp: (key: string) => void;
  onPageScrollRelease: () => void;

  editingQueuedAttachments: ReadonlyArray<{
    readonly attachment: ContractChatAttachment;
    readonly url: string | null;
    readonly contextIds?: ReadonlyArray<ComposerContextId> | undefined;
  }> | null;
  removedEditingQueuedAttachments?: ReadonlyArray<QueuedAttachmentContextBinding> | undefined;
  onRemoveEditingQueuedAttachment: (attachmentId: string) => void;
  onRestoreEditingQueuedAttachment?: ((attachment: ContractChatAttachment) => void) | undefined;
  canMoveEditingQueuedMessageToStash?: boolean | undefined;
  onMoveEditingQueuedMessageToStash?:
    | ((move: QueuedMessageStashMove) => Promise<boolean>)
    | undefined;

  onCompactContext: () => void;
  onSend: (
    e?: { preventDefault: () => void },
    dispatchMode?: ComposerDispatchMode,
    submissionIntent?: ComposerSubmissionIntent,
  ) => void;
  onSteerNextQueuedMessage: () => boolean;
  /** Queued messages, or background work the thread waits on. */
  threadOwesWork: () => boolean;
  onResume: () => void;
  onInterrupt: () => void;
  onSelectActivePendingUserInputOption: (questionId: string, optionValue: string) => void;
  onAdvanceActivePendingUserInput: () => void;
  onDismissActivePendingUserInput: (requestId: RuntimeRequestId) => void;
  onSelectActivePendingUserInputQuestion: (questionIndex: number) => void;
  onChangeActivePendingUserInputCustomAnswer: (questionId: string, value: string) => void;

  onProviderModelSelect: (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { focusComposer?: boolean; modelOptions?: ModelSelection["options"] },
  ) => void;
  onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
  getModelDisabledReason: (instanceId: ProviderInstanceId, model: string) => string | null;
  toggleInteractionMode: () => void;
  handleRuntimeModeChange: (mode: RuntimeMode) => void;
  handleInteractionModeChange: (mode: ProviderInteractionMode) => void;

  focusComposer: () => void;
  scheduleComposerFocus: () => void;
  setThreadError: (threadId: ThreadId | null, error: string | null) => void;
  onExpandImage: (preview: ExpandedImagePreview) => void;
  onFileOpen: (attachment: ChatFileAttachment) => void;
}

const LazyComposerAddProviderDialog = lazy(() =>
  import("./ComposerAddProviderDialog").then((module) => ({
    default: module.ComposerAddProviderDialog,
  })),
);

const NO_PROVIDER_SKILLS: ServerProvider["skills"] = [];
const NO_PROVIDER_SLASH_COMMANDS: ServerProvider["slashCommands"] = [];
const CARD_ARRIVAL_CLASS = "animate-step-in motion-reduce:animate-pop-in";
const NO_CORAL_QUIET_THREAD_ATOM = Atom.make<EnvironmentThreadStructure | null>(null);

// Component-local cursor clamp cache: avoids re-tokenizing unchanged prompts on caret moves
// and reuses already-bounded selections emitted by the Tiptap editor on edits.
function createPromptCursorClamper() {
  let cachedPrompt: string | undefined;
  let cachedCollapsedLength = 0;
  let boundedEditorPrompt: string | undefined;
  let boundedEditorCursor = -1;
  return {
    markEditorCursor(prompt: string, cursor: number) {
      boundedEditorPrompt = prompt;
      boundedEditorCursor = cursor;
    },
    clamp(prompt: string, cursor: number): number {
      if (prompt === boundedEditorPrompt && cursor === boundedEditorCursor) {
        return cursor;
      }
      if (prompt !== cachedPrompt) {
        cachedCollapsedLength = clampCollapsedComposerCursor(prompt, Number.POSITIVE_INFINITY);
        cachedPrompt = prompt;
      }
      if (!Number.isFinite(cursor)) return cachedCollapsedLength;
      return Math.max(0, Math.min(cachedCollapsedLength, Math.floor(cursor)));
    },
  };
}

export const ChatComposer = memo(function ChatComposer(props: ChatComposerProps) {
  const gt = useGT();
  const m = useMessages();
  const {
    composerDraftTarget,
    environmentId,
    canOperateThread,
    attachmentUploadsCapabilityKnown,
    supportsAttachmentUploads,
    supportsQuestionAttachments,
    maxFileAttachmentBytes,
    indirectUploadRoute,
    routeKind,
    isUnsentDraft,
    routeThreadRef,
    draftId,
    multipleModelSelections,
    supportsMultipleModels,
    onMultipleModelSelectionsChange: setMultipleModelSelections,
    activeThreadId,
    activeThread,
    activeThreadRuns,
    readPromptHistory,
    forceExpandedOnMobile,
    projectSelectionRequired,
    phase,
    canInterrupt,
    isSendBusy,
    canResume,
    isRevertingCheckpoint = false,
    sendDisabledReason: externalSendDisabledReason,
    isPreparingWorktree,
    canSteer: canSteerUnlessCompacting,
    environmentUnavailable,
    sendQueuesBehindSetup,
    approvalErrors,
    threadIsCurrent,
    threadFolder,
    onRespondToApproval,
    pendingApprovals,
    onHeldRequestIdsChange,
    pendingUserInputs: incomingPendingUserInputs,
    activePendingIsResponding: incomingPendingIsResponding,
    respondingRequestIds,
    showPlanFollowUpPrompt,
    activeProposedPlan,
    runtimeMode,
    interactionMode: requestedInteractionMode,
    lockedProvider,
    providerStatuses,
    providerCatalogKnown,
    activeProjectDefaultModelSelection,
    activeThreadModelSelection,
    reportedModelSelection,
    reportedFastMode,
    activeProjectId,
    compactThreadUnavailable,
    compactDisabled,
    fanOutAvailable,
    resolvedTheme,
    settings,
    keybindings,
    getShortcutContext,
    terminalOpen,
    gitCwd,
    pullRequestProjectId,
    pullRequestRepository,
    threadPullRequests,
    onComposerOverlayHeightChange,
    promptRef,
    composerRef,
    composerImagesRef,
    composerFilesRef,
    composerTerminalContextsRef,
    onPageScrollKeyDown,
    onPageScrollKeyUp,
    onPageScrollRelease,
    onCompactContext,
    onSend,
    onSteerNextQueuedMessage,
    threadOwesWork,
    onResume,
    onInterrupt,
    onSelectActivePendingUserInputOption,
    onAdvanceActivePendingUserInput,
    onDismissActivePendingUserInput,
    onSelectActivePendingUserInputQuestion,
    onChangeActivePendingUserInputCustomAnswer,
    onProviderModelSelect,
    onOpenProviderSetup,
    getModelDisabledReason,
    toggleInteractionMode,
    handleRuntimeModeChange,
    handleInteractionModeChange,
    focusComposer,
    scheduleComposerFocus,
    setThreadError,
    onExpandImage,
    onFileOpen,
    editingQueuedAttachments,
    removedEditingQueuedAttachments,
    onRemoveEditingQueuedAttachment,
    onRestoreEditingQueuedAttachment,
    canMoveEditingQueuedMessageToStash,
    onMoveEditingQueuedMessageToStash,
  } = props;
  const {
    activePendingProgress: incomingPendingProgress,
    activePendingDraftAnswers,
    activePendingQuestionIndex,
  } = usePendingUserInputDraft({
    environmentId,
    activeThreadId,
    activePendingUserInput: incomingPendingUserInputs[0] ?? null,
    supportsQuestionAttachments,
  });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const composerDraftTargetKey = composerTargetKey(composerDraftTarget);
  const {
    heldRequestIds,
    onDraftChange: onTypingGuardDraftChange,
    onFocus: onTypingGuardFocus,
    onBlur: onTypingGuardBlur,
    onSend: onTypingGuardSend,
  } = useComposerTypingGuard(composerDraftTargetKey, [
    ...pendingApprovals.map((request) => request.requestId),
    ...incomingPendingUserInputs.map((request) => request.requestId),
  ]);
  // A layout effect so the timeline never paints a held approval as answerable.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes held requests to the timeline without lifting per-keystroke typing state
  useLayoutEffect(() => {
    onHeldRequestIdsChange(heldRequestIds);
  }, [heldRequestIds, onHeldRequestIdsChange]);
  const shownApprovals = pendingApprovals.filter(
    (approval) => !heldRequestIds.has(approval.requestId),
  );
  const [storedShownApproval, setShownApproval] = useState<ShownApproval | null>(null);
  const routeThreadKey = scopedThreadKey(routeThreadRef);
  const shownApprovalEntry = nextShownApproval(storedShownApproval, routeThreadKey, shownApprovals);
  if (shownApprovalEntry !== storedShownApproval) setShownApproval(shownApprovalEntry);
  const shownApproval = shownApprovalEntry ? shownApprovals[shownApprovalEntry.index]! : null;
  const hostLabel = useEnvironmentLabel(environmentId);
  const holdingUserInput = incomingPendingUserInputs[0]
    ? heldRequestIds.has(incomingPendingUserInputs[0].requestId)
    : false;
  const pendingUserInputs = holdingUserInput ? [] : incomingPendingUserInputs;
  const activePendingProgress = holdingUserInput ? null : incomingPendingProgress;
  const activePendingIsResponding = !holdingUserInput && incomingPendingIsResponding;
  const isEditingQueuedMessage = editingQueuedAttachments !== null;
  const applyThreadModelPick = useApplyThreadModelPick();
  const composerDraft = useComposerThreadDraft(composerDraftTarget);
  const composerDraftTargetKeyRef = useRef("");
  const committedComposerDraftTargetRef = useRef(composerDraftTarget);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed draft target to refs read by async handlers
  useLayoutEffect(() => {
    composerDraftTargetKeyRef.current = composerDraftTargetKey;
    committedComposerDraftTargetRef.current = composerDraftTarget;
  });
  const questionAttachmentTarget =
    pendingUserInputs[0] && activePendingProgress?.activeQuestion
      ? questionAttachmentDraftId(
          environmentId,
          activeThreadId!,
          pendingUserInputs[0].requestId,
          activePendingProgress.activeQuestion.id,
        )
      : null;
  const queuedEditOwnsComposer =
    questionAttachmentTarget === null && pendingUserInputs.length === 0;
  const activeEditingQueuedAttachments = queuedEditOwnsComposer ? editingQueuedAttachments : null;
  const queuedTiles = activeEditingQueuedAttachments;
  const activeRemovedEditingQueuedAttachments = queuedEditOwnsComposer
    ? removedEditingQueuedAttachments
    : undefined;
  const attachmentDraftTarget = questionAttachmentTarget ?? composerDraftTarget;
  const attachmentDraft = useComposerThreadDraft(attachmentDraftTarget);
  const questionTakesSnapShots =
    supportsQuestionAttachments &&
    activePendingProgress?.activeQuestion?.allowCustomAnswer !== false &&
    !activePendingIsResponding;
  const questionRequest = pendingUserInputs[0];
  // Publish eligibility before async captures can observe a question the UI has already closed.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the open question's attachment draft in the module tracker before async captures read it
  useLayoutEffect(() => {
    if (!questionAttachmentTarget || !questionRequest || !questionTakesSnapShots) return;
    return trackOpenQuestionAttachmentDraft(routeThreadRef, {
      draftId: questionAttachmentTarget,
      requestKeys: questionRequest.questions.map((question) =>
        questionAttachmentDraftId(
          environmentId,
          activeThreadId!,
          questionRequest.requestId,
          question.id,
        ),
      ),
    });
  }, [
    activeThreadId,
    environmentId,
    questionAttachmentTarget,
    questionRequest,
    questionTakesSnapShots,
    routeThreadRef,
  ]);
  const attachmentTargetKey = composerTargetKey(attachmentDraftTarget);
  // Reject async imports after a draft switch.
  const attachmentTargetKeyRef = useRef(attachmentTargetKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed attachment target key to a ref so async imports reject after a draft switch
  useLayoutEffect(() => {
    attachmentTargetKeyRef.current = attachmentTargetKey;
  });
  const composerMountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks unmount so an awaited folder conversion cannot write into ChatView's reused promptRef
  useLayoutEffect(() => {
    composerMountedRef.current = true;
    return () => {
      composerMountedRef.current = false;
    };
  }, []);
  const prompt = composerDraft.prompt;
  const composerImages = attachmentDraft.images;
  const composerFiles = attachmentDraft.files;
  const inlineFileIdSet = (() => {
    if (questionAttachmentTarget || composerFiles.length === 0) return new Set<string>();
    const contextIds = new Set(collectInlineContextIds(prompt));
    return new Set(
      composerFiles
        .filter((file) => contextIds.has(toKindScopedComposerContextId("file", file.id)))
        .map((file) => file.id),
    );
  })();
  const composerVideos = composerFiles.filter((file) =>
    isPreviewableComposerVideo(file, environmentId),
  );
  const composerOtherFiles = composerOtherFilesForPresentation(
    composerFiles,
    environmentId,
    inlineFileIdSet,
  );
  const composerTerminalContexts = composerDraft.terminalContexts;
  const composerPreviewAnnotations = composerDraft.previewAnnotations;
  const composerReviewComments = composerDraft.reviewComments;
  const composerThreadContexts = attachmentDraft.threadContexts;
  const composerEnvironmentContexts = composerDraft.environmentContexts;
  const workDepth =
    useWorkDepth(environmentId) && !(activeThread && isDelegatedAppThread(activeThread));
  const [fanOutPanelDraft, setFanOutPanelDraft] = useState<string | null>(null);
  const fanOutPanelOpen = fanOutPanelDraft === composerDraftTargetKey;
  const fanOutWeights = useFanOutWeights(environmentId);
  const fanOutSharing = useFanOutSharing(environmentId);
  // Loaded before the command is typed, so a quick send still gets the models last sent.
  const fanOutModels = useFanOutModels(environmentId, fanOutAvailable || fanOutPanelOpen);
  const draftLineup = fanOutLineupFor(
    resolveFanOutLineup({
      edited: composerDraft.fanOutLineup,
      last: fanOutModels?.last,
      settings: settings.fanOutLineup,
    }),
    fanOutSharing,
    fanOutWeights,
  );
  const fanOutLineup = fanOutAvailable ? draftLineup : null;
  const sendsFanOut = fanOutAvailable && draftFanOutNote(prompt) !== null;
  const workJob = useWorkJob(environmentId, routeKind === "server" ? activeThreadId : null);
  const depthSelection = resolveDepth({
    edited: composerDraft.depth,
    job: workJob,
    settings: settings.depthPolicy,
  });
  // Until the job loads, the server knows better than the setting which depth an unedited draft has.
  const depth =
    workDepth && (workJob !== undefined || composerDraft.depth !== null) ? depthSelection : null;
  const {
    pendingSnapShotAnimations,
    pendingSnapShotIds,
    uncommittedSnapShotIds,
    standaloneComposerImages,
  } = useComposerImageGroups(attachmentDraftTarget, composerImages, composerPreviewAnnotations);
  const allPreparingComposerImages = usePreparingComposerImages(attachmentTargetKey);
  const preparingComposerImages = allPreparingComposerImages.filter((image) => !image.hidden);
  // A send waits for the thread draft's images; an open question's attachments stay in its card.
  const messageHasPreparingImages = usePreparingComposerImages(composerDraftTargetKey).length > 0;
  const composerSendHeld = useComposerSendHeld(composerDraftTargetKey);
  const cancelHeldSend = () => cancelHeldComposerSend(composerDraftTargetKey);
  const handleMultipleModelSelectionsChangeStable = useStableCallback(
    (next: React.SetStateAction<ReadonlyArray<ModelSelection> | null>) => {
      cancelHeldSend();
      setMultipleModelSelections(next);
    },
  );
  const nonPersistedComposerImageIds = attachmentDraft.nonPersistedImageIds;
  const uploadsByImageId = useAttachmentUploadStore((state) => state.uploadsByImageId);
  const openPrLink = useOpenPrLink(routeThreadRef);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const previewFile = composerFiles.find((file) => file.id === previewFileId);
  const expandComposerImage = (imageId: string) => {
    const preview =
      buildExpandedImagePreview(
        composerImages,
        imageId,
        copyComposerSnapshotStable,
        saveComposerImageEditStable,
      ) ??
      buildExpandedImagePreview(
        (activeEditingQueuedAttachments ?? []).flatMap(({ attachment, url }) =>
          isQueuedImageAttachment(attachment) && url ? [{ ...attachment, previewUrl: url }] : [],
        ),
        imageId,
      );
    if (preview) onExpandImage(preview);
  };
  const composerContextActionsBase = {
    environmentId,
    cwd: gitCwd ?? undefined,
    projectId: activeProjectId ?? undefined,
    openFile: (fileId: string) => {
      if (composerFiles.some((file) => file.id === fileId)) {
        setPreviewFileId(fileId);
        return;
      }
      const queuedFile = activeEditingQueuedAttachments?.find(
        ({ attachment }) => isQueuedFileAttachment(attachment) && attachment.id === fileId,
      )?.attachment;
      if (queuedFile && isQueuedFileAttachment(queuedFile)) onFileOpen(queuedFile);
    },
    // Without it a failed file's name keeps opening its preview, as it did before the retry.
    ...(canOperateThread
      ? {
          retryFileUpload: (fileId: string) => {
            const file = composerFiles.find((candidate) => candidate.id === fileId);
            if (!file) return;
            retryAttachmentUpload({
              environmentId,
              image: file,
              draftTarget: attachmentDraftTarget,
            });
          },
        }
      : {}),
    openMention: (path: string) => useRightPanelStore.getState().openFile(routeThreadRef, path),
    expandVideo: (fileId: string) => {
      const file = composerFiles.find((candidate) => candidate.id === fileId);
      if (file && isVideoAttachment(file)) {
        const localPreview = buildExpandedImagePreview([file], file.id);
        if (localPreview) {
          onExpandImage(localPreview);
          return;
        }
        if (file.uploadedAttachmentId === undefined || file.uploadEnvironmentId !== environmentId) {
          return;
        }
        const persistedPreview = buildAttachmentVideoPreview(environmentId, {
          type: "file",
          id: file.uploadedAttachmentId,
          name: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
        });
        if (persistedPreview) onExpandImage(persistedPreview);
        return;
      }
      const queuedFile = activeEditingQueuedAttachments?.find(
        ({ attachment }) => isQueuedFileAttachment(attachment) && attachment.id === fileId,
      )?.attachment;
      if (!queuedFile || !isQueuedFileAttachment(queuedFile) || !isVideoAttachment(queuedFile)) {
        return;
      }
      const persistedPreview = buildAttachmentVideoPreview(environmentId, queuedFile);
      if (persistedPreview) onExpandImage(persistedPreview);
    },
    openPullRequest: (event: React.MouseEvent<HTMLElement>, url: string) => {
      openPrLink(event, url);
    },
  };
  const composerContextRecords = composerContextRecordsFromDraft({
    terminalContexts: composerTerminalContexts,
    reviewComments: composerReviewComments,
    previewAnnotations: composerPreviewAnnotations,
    threadContexts: composerThreadContexts,
    environmentContexts: composerEnvironmentContexts,
    images: composerImages,
    files: composerFiles,
    existingAttachments: activeEditingQueuedAttachments ?? undefined,
    environmentId,
    uploadsByImageId,
  });
  const needsReattachFileCount = composerFiles.filter(composerFileNeedsReattach).length;
  const fileStagingLimit = fileAttachmentStagingLimit({
    attachmentUploadsCapabilityKnown,
    supportsAttachmentUploads,
    maxFileAttachmentBytes,
  });
  const fileCapabilityBlockReason = fileAttachmentCapabilityBlockReason(
    {
      files: composerFiles,
      environmentId,
      attachmentUploadsCapabilityKnown,
      supportsAttachmentUploads,
      maxFileAttachmentBytes,
      indirectRoute: indirectUploadRoute,
    },
    m,
  );
  const [keys, setPendingKeys] = usePendingKeys(composerDraftTargetKey, composerDraftTargetKey);
  const [addingSecret, setAddingSecret] = useState<{
    readonly targetKey: string;
    readonly takenNames: readonly string[];
    readonly insertAt: { readonly prompt: string; readonly at: number };
  } | null>(null);
  // The dialog belongs to the draft it opened for; switching threads or to a question's draft closes it.
  if (addingSecret !== null && addingSecret.targetKey !== composerDraftTargetKey) {
    setAddingSecret(null);
  }
  /** `at` is where the key goes: the caret, or where `/secret` was typed. */
  const startAddingSecret = (at: number) =>
    setAddingSecret({
      targetKey: composerDraftTargetKey,
      takenNames: [
        ...pastedSecretReferenceFiles(promptRef.current).map((ref) => ref.name),
        ...keys.map((key) => key.name),
      ],
      insertAt: { prompt: promptRef.current, at },
    });
  const savedNames = keys.length ? pastedSecretReferenceFiles(prompt).map((ref) => ref.name) : [];
  const names = new Set(savedNames);
  const duplicateNames = keys.some((key) => {
    if (names.has(key.name)) return true;
    names.add(key.name);
    return false;
  });
  const supportsPastedSecretFiles = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.pastedSecretFiles === true,
  );
  const permitted = useAtomValue(serverEnvironment.storePastedSecret.permissionAtom(environmentId));
  const canStorePastedSecrets = canOperateThread && permitted && supportsPastedSecretFiles;
  const requiresSelections =
    activePendingProgress?.activeQuestion?.multiSelect === true &&
    activePendingProgress.activeQuestion.required === true &&
    activePendingProgress.activeQuestion.minSelections !== undefined;
  const storeKey = useAtomCommand(serverEnvironment.storePastedSecret, {
    label: "store pasted secret",
    // Failure causes can contain the key.
    reportFailure: false,
    reportDefect: false,
  });
  const [savingKeys, setSavingKeys] = useState(false);
  const savingRef = useRef(false);
  const pendingKeysBlockReason = keys.length
    ? duplicateNames
      ? gt`Resolve duplicate key names before sending.`
      : gt`Secure or remove pending keys before sending.`
    : null;
  const upstreamAttachmentBlockReason =
    (questionAttachmentTarget &&
    !supportsQuestionAttachments &&
    (composerImages.length > 0 || composerFiles.length > 0)
      ? gt`Update this server to send files with question answers`
      : null) ??
    fileCapabilityBlockReason ??
    (supportsAttachmentUploads
      ? needsReattachFileCount > 0
        ? needsReattachFileCount === 1
          ? gt`Attach the interrupted file again or remove it`
          : gt`Attach the interrupted files again or remove them`
        : // A plain send waits for its uploads. Answers and approval redirects need them first.
          questionAttachmentTarget ||
            pendingApprovals.some((approval) => !heldRequestIds.has(approval.requestId))
          ? attachmentUploadBlockReason(
              {
                imageIds: [...composerImages, ...composerFiles].map((attachment) => attachment.id),
                uploadsByImageId,
                environmentId,
              },
              m,
            )
          : null
      : null);
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const addComposerDraftImages = useComposerDraftStore((store) => store.addImages);
  const removeComposerDraftImage = useComposerDraftStore((store) => store.removeImage);
  const replaceComposerDraftImageFile = useComposerDraftStore((store) => store.replaceImageFile);
  const addComposerDraftFiles = useComposerDraftStore((store) => store.addFiles);
  const removeComposerDraftFile = useComposerDraftStore((store) => store.removeFile);
  const insertComposerDraftTerminalContext = useComposerDraftStore(
    (store) => store.insertTerminalContext,
  );
  const setComposerDraftTerminalContexts = useComposerDraftStore(
    (store) => store.setTerminalContexts,
  );
  const removeComposerDraftPreviewAnnotation = useComposerDraftStore(
    (store) => store.removePreviewAnnotation,
  );
  const removeComposerDraftReviewComment = useComposerDraftStore(
    (store) => store.removeReviewComment,
  );
  const clearComposerDraftPersistedAttachments = useComposerDraftStore(
    (store) => store.clearPersistedAttachments,
  );
  const syncComposerDraftPersistedAttachments = useComposerDraftStore(
    (store) => store.syncPersistedAttachments,
  );
  const getComposerDraft = useComposerDraftStore((store) => store.getComposerDraft);
  const setComposerDraftReplyTo = useComposerDraftStore((store) => store.setReplyTo);
  const setComposerDraftFanOutLineup = useComposerDraftStore((store) => store.setFanOutLineup);
  const setFanOutLineupStable = useStableCallback((lineup: FanOutLineup) =>
    setComposerDraftFanOutLineup(composerDraftTarget, lineup),
  );
  const setComposerDraftDepth = useComposerDraftStore((store) => store.setDepth);
  const setDepthStable = useStableCallback((next: DepthSelection | null) =>
    setComposerDraftDepth(composerDraftTarget, next),
  );
  const navigate = useNavigate();

  // keep background uploads behind the same provider boundary as send preflight
  const {
    providerInstanceEntries,
    selectedProviderEntry,
    lockedContinuationGroupKey,
    unavailableProviderInstanceId,
    selectedInstanceId,
    selectedProvider,
    selectedProviderModels,
    composerModelOptions,
    selectedModel,
    composerProviderState,
  } = useComposerProviderModel({
    providerStatuses,
    settings,
    activeProjectId,
    threadRef: composerDraftTarget,
    threadModelSelection: activeThreadModelSelection,
    projectModelSelection: activeProjectDefaultModelSelection,
    promptInjectionState: getComposerPromptInjectionState(prompt),
    threadStarted: threadHasStarted(activeThread),
    candidateInstanceIds: [
      activeThreadModelSelection?.instanceId,
      activeThread?.runtime?.providerInstanceId,
      activeProjectDefaultModelSelection?.instanceId,
    ],
    lockedProvider,
    lockedInstanceId:
      activeThreadModelSelection?.instanceId ?? activeThread?.runtime?.providerInstanceId,
  });
  const mixedBatchIncludesCoral =
    multipleModelSelections?.some((selection) =>
      providerInstanceEntries.some(
        (entry) => entry.instanceId === selection.instanceId && entry.driverKind === "coral",
      ),
    ) ?? false;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts or releases server attachment uploads as upload capability, limits and draft attachments change
  useEffect(() => {
    if (mixedBatchIncludesCoral || !attachmentUploadsCapabilityKnown) {
      return;
    }
    if (!supportsAttachmentUploads) {
      // Reconnect or version skew can hide upload support; retain hydrated uploads.
      for (const attachment of attachmentsToReleaseOnUploadCapabilityLoss([
        ...composerImages,
        ...composerFiles,
      ])) {
        releaseAttachmentUpload(attachment.id);
      }
      return;
    }
    if (!canOperateThread) return;
    const fitsLimit = (file: ComposerFileAttachment) =>
      fileFitsUploadLimit(file, maxFileAttachmentBytes, environmentId);
    const invalidFiles = composerFiles.filter((file) => !fitsLimit(file));
    for (const attachment of attachmentsToReleaseOnUploadCapabilityLoss(invalidFiles)) {
      releaseAttachmentUpload(attachment.id);
    }
    const uploadableFiles = composerFiles.filter(fitsLimit);
    const uploadableAttachments = [...composerImages, ...uploadableFiles];
    for (const attachment of uploadableAttachments) {
      if (attachment.type === "file" && composerFileNeedsReattach(attachment)) {
        continue;
      }
      startAttachmentUpload({
        environmentId,
        image: attachment,
        draftTarget: attachmentDraftTarget,
      });
    }
    return;
  }, [
    mixedBatchIncludesCoral,
    attachmentUploadsCapabilityKnown,
    attachmentDraftTarget,
    canOperateThread,
    composerFiles,
    composerImages,
    environmentId,
    maxFileAttachmentBytes,
    supportsAttachmentUploads,
  ]);

  const noProviderAvailable =
    selectedProviderEntry === undefined && multipleModelSelections === null;
  const providerCatalogPending = noProviderAvailable && !providerCatalogKnown;
  const showProviderUnavailable = noProviderAvailable && !providerCatalogPending;
  const providerSetupInstanceId = noProviderAvailable
    ? (unavailableProviderInstanceId ??
      (lockedProvider === null
        ? providerInstanceEntries.find((entry) => hasProviderSetup(entry.snapshot))?.instanceId
        : undefined))
    : undefined;
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  // One object per open, so a late close from an earlier wizard cannot clear a newer one.
  const [addProviderRequest, setAddProviderRequest] = useState<{
    environmentId: EnvironmentId;
  } | null>(null);
  const openAddProvider = useStableCallback(() => setAddProviderRequest({ environmentId }));
  // Called before the derivation below: a hook between it and its uses stops React Compiler
  // from caching the mode options, and the footer then re-renders on every keystroke.
  const managedPolicy = useManagedPolicy(environmentId);
  // coral runs only take queued follow-ups, so never offer steering for them
  const canSteer = canSteerUnlessCompacting && selectedProvider !== "coral";
  const attachmentBlockReason =
    (selectedProvider === "coral" || mixedBatchIncludesCoral) &&
    (composerImages.length > 0 || composerFiles.length > 0 || composerVideos.length > 0)
      ? gt`Coral supports text only. Remove attachments or deselect Coral before sending.`
      : upstreamAttachmentBlockReason;
  // Same gate as Settings: a policy that allows no provider leaves nothing to add.
  const canAddProvider =
    canManageProviders && managedPolicy?.limits?.providers?.allowedDrivers?.length !== 0;
  const runtimeModeLimitsFor = runtimeModeLimitsTarget(
    environmentId,
    draftRuntimeModeLimitsInstance(selectedProviderEntry?.instanceId, multipleModelSelections),
    gitCwd,
  );
  const runtimeModeLimits = useProviderRuntimeModeLimits(runtimeModeLimitsFor);
  const { modes: compatibleRuntimeModes, mode: compatibleRuntimeMode } =
    resolveCompatibleRuntimeMode(
      runtimeMode,
      draftSupportedRuntimeModes(
        selectedProviderEntry?.snapshot.supportedRuntimeModes,
        multipleModelSelections,
        providerStatuses,
      ),
    );
  // Modes above an administrator's ceiling, or that the provider cannot run in this folder,
  // stay listed, disabled with the reason.
  const compatibleRuntimeModeOptions = resolveRuntimeModeOptions(
    compatibleRuntimeModes,
    managedPolicy,
    m,
    runtimeModeLimits,
  );
  // A thread or draft already above the ceiling would be refused; offer the broadest mode left.
  const runtimeModeCeilingDenial = runtimeModeDenial(managedPolicy, compatibleRuntimeMode, m);
  const runtimeModeCeilingFallback =
    runtimeModeCeilingDenial === undefined
      ? undefined
      : clampManagedRuntimeMode(managedPolicy, compatibleRuntimeMode, compatibleRuntimeModes);

  const providerSendBlockReason = getAntigravitySendBlockReason(
    selectedProviderEntry?.snapshot,
    selectedModel,
    m,
  );
  // While a question is open, the attachment strip holds that question's attachments, so their
  // block reason gates its Submit instead of the message send.
  const sendDisabledReason =
    externalSendDisabledReason ??
    (multipleModelSelections?.length === 0 ? gt`Select at least one model.` : null) ??
    pendingKeysBlockReason ??
    (questionAttachmentTarget ? null : attachmentBlockReason) ??
    runtimeModeCeilingDenial ??
    (multipleModelSelections === null ? providerSendBlockReason : null);
  const isSendDisabled = sendDisabledReason !== null;
  const selectedProviderStatus = selectedProviderEntry?.snapshot ?? null;
  const selectedProviderSkills = selectedProviderStatus
    ? resolveProviderSkillsForCwd(selectedProviderStatus, gitCwd)
    : NO_PROVIDER_SKILLS;
  const selectedProviderSlashCommands = selectedProviderStatus
    ? resolveProviderSlashCommandsForCwd(selectedProviderStatus, gitCwd)
    : NO_PROVIDER_SLASH_COMMANDS;
  const { refresh: refreshWorkspaceSnapshotOnTyping, scanning: workspaceSkillsScanning } =
    useProviderWorkspaceSnapshotRefresh({
      environmentId,
      gitCwd,
      instanceId: selectedProviderEntry?.instanceId,
    });

  const selectedPromptEffort = composerProviderState.promptEffort;
  const selectedModelOptionsForDispatch = composerProviderState.modelOptionsForDispatch;
  const { enabled: planModeUiEnabled, interactionMode } = resolveComposerInteractionMode({
    planModeEnabled: settings.planModeEnabled,
    provider: selectedProviderStatus,
    interactionMode: requestedInteractionMode,
  });
  const selectedModelSelection: ModelSelection = createModelSelection(
    selectedInstanceId,
    selectedModel,
    selectedModelOptionsForDispatch,
  );
  const selectedModelForPicker = selectedModel;
  const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<AppModelOption>>();
  for (const entry of providerInstanceEntries) {
    modelOptionsByInstance.set(
      entry.instanceId,
      getAppModelOptionsForInstance(
        settings,
        entry,
        entry.instanceId === selectedInstanceId ? selectedModelForPicker : null,
        // The composer only resolves to a hidden model when a started thread keeps its own.
        { keepHiddenSelection: true },
      ),
    );
  }

  const selectedModelForPickerWithCustomFallback = (() => {
    const currentOptions = modelOptionsByInstance.get(selectedInstanceId) ?? [];
    return currentOptions.some((option) => option.slug === selectedModelForPicker)
      ? selectedModelForPicker
      : (normalizeModelSlug(selectedModelForPicker, selectedProvider) ?? selectedModelForPicker);
  })();

  const [composerCursor, setComposerCursor] = useState(() =>
    collapseExpandedComposerCursor(prompt, prompt.length),
  );
  const [promptCursorClamper] = useState(createPromptCursorClamper);
  const {
    trigger: composerTrigger,
    setTrigger: setComposerTrigger,
    editTrigger: editComposerTrigger,
    followCaret: followComposerCaret,
    resolveTrigger: resolveComposerTrigger,
    settleTrigger: settleComposerTrigger,
    dismissTrigger: dismissComposerTrigger,
    resetTrigger: resetComposerTrigger,
  } = useComposerTriggerState(() => detectComposerTrigger(prompt, prompt.length));
  const [composerHighlightedItemId, setComposerHighlightedItemId] = useState<string | null>(null);
  const composerSuggestionId = useId();
  const composerSuggestionListId = `${composerSuggestionId}-${encodeURIComponent(draftId ?? activeThreadId ?? "new")}-suggestions`;
  const promptHistoryPositionRef = useRef<{
    targetKey: string;
    position: ComposerPromptHistoryPosition;
  } | null>(null);
  const pendingPromptHistoryRef = useRef<{ targetKey: string } | null>(null);
  const [composerHighlightedSearchKey, setComposerHighlightedSearchKey] = useState<string | null>(
    null,
  );
  const [isDragOverComposer, setIsDragOverComposer] = useState(false);
  const [isComposerModelPickerOpen, setIsComposerModelPickerOpen] = useState(false);
  const [crossCheckTarget, setCrossCheckTarget] = useState<CrossCheckPickerTarget | null>(null);
  const [consultationTarget, setConsultationTarget] = useState<ConsultationPickerTarget | null>(
    null,
  );
  const isSoftwareKeyboardOpen = useSoftwareKeyboardOpen();
  const hasSoftwareKeyboard = useHasSoftwareKeyboard();
  const isMobileViewport = useMediaQuery("max-sm") && hasSoftwareKeyboard;
  const [isComposerFocused, setIsComposerFocused] = useState(false);
  const [composerSubmissionError, setComposerSubmissionError] = useState<string | null>(null);
  const [composerMenuAnchor, setComposerMenuAnchor] = useState<HTMLDivElement | null>(null);
  const [hasWrappedPrompt, observeWrappedPrompt] = useComposerMultilinePrompt();
  const hasMultilinePrompt = prompt.includes("\n") || hasWrappedPrompt;
  const turnActive = phase === "running" || phase === "connecting";
  const draftHasContent = composerDraftHasUserContent(composerDraft);
  // A pending question or ready plan stays expanded: its card moves into the banner dock,
  // so collapsing would leave the surface empty and hide the plan actions.
  const isComposerCollapsedMobile =
    isMobileViewport &&
    keys.length === 0 &&
    !forceExpandedOnMobile &&
    !isComposerFocused &&
    !(turnActive && (draftHasContent || messageHasPreparingImages)) &&
    !hasMultilinePrompt &&
    pendingUserInputs.length === 0 &&
    !(showPlanFollowUpPrompt && activeProposedPlan !== null);

  const composerEditorRef = useRef<ComposerPromptEditorHandle>(null);
  const footerStopRef = useRef<ComposerStopHandle>(null);
  const collapsedStopRef = useRef<ComposerStopHandle>(null);
  const pasteAsTextShortcutUntilRef = useRef(0);
  const composerFormRef = useRef<HTMLFormElement>(null);
  const [isNarrowComposer, setIsNarrowComposer] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the side panel can resize the form without resizing its window
  useLayoutEffect(() => {
    const form = composerFormRef.current;
    if (!form) return;
    let narrow: boolean | undefined;
    return observeResize(form, ([entry]) => {
      if (!entry) return;
      const next = entry.contentRect.width < 640;
      if (next === narrow) return;
      narrow = next;
      setIsNarrowComposer(next);
    });
  }, []);
  const composerAttachInputRef = useRef<HTMLInputElement>(null);
  const composerSurfaceRef = useRef<HTMLDivElement>(null);
  const providerInputRejectedRef = useRef(false);
  const composerSelectLockRef = useRef(false);
  const composerMenuItemsRef = useRef<ComposerCommandItem[]>([]);
  const activeComposerMenuItemRef = useRef<ComposerCommandItem | null>(null);
  const composerBlurFrameRef = useRef<number | null>(null);
  const mobileComposerExpandFrameRef = useRef<number | null>(null);
  const mobileComposerExpandReleaseFrameRef = useRef<number | null>(null);
  const mobileComposerExpandInFlightRef = useRef(false);
  const pendingThreadImportsRef = useRef<Map<string, number>>(new Map());
  const isRevertingCheckpointRef = useRef(isRevertingCheckpoint);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed checkpoint revert flag to a ref read by async handlers
  useLayoutEffect(() => {
    isRevertingCheckpointRef.current = isRevertingCheckpoint;
  });

  const backgroundThread = use(BackgroundThreadContext);
  const hiddenThread = use(HiddenThreadContext);
  // The window that shows this composer: a thread pop-out's keys and focus are its own.
  const view = useOwnerWindow();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to keydown, window blur and the desktop paste-as-text event to arm plain-text paste
  useEffect(() => {
    // A background composer listens on its own form, so it never hears the main composer's keys.
    const target: EventTarget | null = backgroundThread ? composerFormRef.current : view;
    if (target === null) return;
    const armPasteAsTextShortcut = () => {
      // Electron's menu action can precede paste; browsers deliver keydown first.
      pasteAsTextShortcutUntilRef.current = Date.now() + 1_000;
    };
    const onKeyDown = (event: Event) => {
      // A thread pop-out's keys are `KeyboardEvent`s of its own window.
      const formWindow = composerFormRef.current?.ownerDocument.defaultView ?? window;
      if (
        event instanceof formWindow.KeyboardEvent &&
        event.target instanceof Node &&
        composerFormRef.current?.contains(event.target) &&
        isPasteAsTextShortcut(event, isMacPlatform(navigator.platform))
      ) {
        armPasteAsTextShortcut();
      }
    };
    const onBlur = () => {
      pasteAsTextShortcutUntilRef.current = 0;
    };
    const onDesktopPasteAsText = () => {
      const activeElement = view.document.activeElement;
      const blocksPasteToFocus =
        activeElement instanceof Element &&
        activeElement.closest(
          'input, textarea, select, button, a[href], summary, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], [role="button"], [role="menuitem"], [role="option"]',
        ) !== null;
      // A background composer takes no paste-to-focus, so it arms only for its own focus.
      if (
        (activeElement instanceof Node && composerFormRef.current?.contains(activeElement)) ||
        (!blocksPasteToFocus && !backgroundThread && !isPreviewFocused(view.document))
      ) {
        armPasteAsTextShortcut();
      }
    };
    target.addEventListener(DESKTOP_PASTE_AS_TEXT_EVENT, onDesktopPasteAsText);
    target.addEventListener("keydown", onKeyDown, true);
    // An arm lasts a second, so a background composer can skip the window blur reset.
    if (!backgroundThread) view.addEventListener("blur", onBlur);
    return () => {
      target.removeEventListener(DESKTOP_PASTE_AS_TEXT_EVENT, onDesktopPasteAsText);
      target.removeEventListener("keydown", onKeyDown, true);
      view.removeEventListener("blur", onBlur);
    };
  }, [backgroundThread, view]);

  const composerSendState = deriveComposerSendState({
    prompt,
    imageCount: composerImages.length + composerFiles.length,
    existingAttachmentCount: editingQueuedAttachments?.length ?? 0,
    terminalContexts: composerTerminalContexts,
    elementContextCount:
      composerPreviewAnnotations.length +
      composerReviewComments.length +
      composerThreadContexts.length +
      composerEnvironmentContexts.length,
  });
  const composerTriggerKind = composerTrigger?.kind ?? null;
  const slashCommandAtPromptStart =
    composerTrigger?.kind === "slash-command" &&
    isTriggerAtPromptStart(
      activePendingProgress ? activePendingProgress.customAnswer : prompt,
      composerTrigger,
    );
  const compactSlashCommandAvailable =
    composerTrigger?.kind === "slash-command" &&
    !compactThreadUnavailable &&
    prompt.slice(composerTrigger.rangeEnd).trim() === "" &&
    composerImages.length + composerFiles.length === 0 &&
    composerDraft.persistedAttachments.length === 0 &&
    composerTerminalContexts.length === 0 &&
    composerPreviewAnnotations.length === 0 &&
    composerReviewComments.length === 0;
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  const {
    items: composerMenuItems,
    settledTrigger: settledComposerTrigger,
    isLoading: isComposerMenuLoading,
    emptyState: composerMenuEmptyState,
    sectioned: composerMenuSectioned,
  } = useComposerMenuItems({
    composerTrigger,
    environmentId,
    linkedEnvironments,
    gitCwd,
    activeThreadId,
    pullRequestProjectId,
    pullRequestRepository,
    threadPullRequests,
    planModeUiEnabled,
    sideChatAvailable: props.sideChatAvailable === true,
    sideChatDisabledReason: props.sideChatDisabledReason ?? null,
    crossCheckAvailable: props.onCrossCheckPick !== undefined,
    crossCheckDisabledReason:
      props.onCrossCheckPick !== undefined ? null : (props.crossCheckDisabledReason ?? null),
    consultationsAvailable: props.onConsultationPick !== undefined,
    fanOutAvailable,
    forkAvailable: props.onForkLatest !== undefined,
    secretAvailable: canStorePastedSecrets && !requiresSelections,
    freshSessionAvailable: props.onFreshSession !== undefined,
    compactSlashCommandAvailable,
    slashCommandAtPromptStart,
    selectedProvider,
    selectedProviderSkills:
      composerTrigger &&
      (activePendingProgress?.customAnswer ?? prompt)[composerTrigger.rangeStart] === ":"
        ? selectedProviderSkills.filter(providerSkillHasFile)
        : selectedProviderSkills,
    selectedProviderSlashCommands,
    showSkillsInSlashMenu: settings.showSkillsInSlashMenu,
    workspaceSkillsScanning,
    questionAttachmentTarget,
    modelMentions: { instanceEntries: providerInstanceEntries, modelOptionsByInstance },
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- search results from the server decide whether text typed past a space is still a name
  useLayoutEffect(() => {
    if (settledComposerTrigger !== composerTrigger) {
      settleComposerTrigger(composerTrigger, settledComposerTrigger);
    }
  });
  const composerMenuOpen = isComposerMenuShown(composerTrigger, composerMenuItems.length);
  const composerMenuSearchKey = composerTrigger
    ? `${composerSuggestionListId}:${composerTrigger.kind}:${composerTrigger.query.trim().toLowerCase()}`
    : null;
  const activeComposerMenuItemId = resolveComposerMenuActiveItemId({
    items: composerMenuItems,
    highlightedItemId: composerHighlightedItemId,
    currentSearchKey: composerMenuSearchKey,
    highlightedSearchKey: composerHighlightedSearchKey,
  });
  const activeComposerMenuItem =
    composerMenuItems.find((item) => item.id === activeComposerMenuItemId) ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes committed composer menu state to refs read by editor key handlers
  useLayoutEffect(() => {
    composerMenuItemsRef.current = composerMenuItems;
    activeComposerMenuItemRef.current = activeComposerMenuItem;
  });

  const isComposerApprovalState = shownApproval !== null;
  // A send declines the approvals shown here to redirect the agent, so it steers the waiting
  // turn instead of queueing behind it. Approvals the typing guard holds stay unseen and pending.
  const followUpBehavior =
    selectedProvider === "coral"
      ? "queue"
      : isComposerApprovalState
        ? "steer"
        : settings.followUpBehavior;
  const composerSuggestionsVisible = composerMenuOpen && !hiddenThread;
  const composerSuggestionListVisible = composerSuggestionsVisible && composerMenuItems.length > 0;
  const activePendingUserInput = pendingUserInputs[0] ?? null;
  const showPlanBanner =
    !isComposerApprovalState &&
    pendingUserInputs.length === 0 &&
    !isComposerCollapsedMobile &&
    showPlanFollowUpPrompt &&
    activeProposedPlan !== null;
  const showCollapsedMobilePromptRow = isComposerCollapsedMobile;
  const showComposerAttachAction =
    fileStagingLimit !== null &&
    (!activePendingProgress ||
      (supportsQuestionAttachments &&
        activePendingProgress.activeQuestion?.allowCustomAnswer !== false));

  const editPromptFromTraits = (edit: (prompt: string) => string) => {
    const currentPrompt = getComposerDraft(composerDraftTarget)?.prompt ?? "";
    const nextPrompt = edit(currentPrompt);
    if (nextPrompt === currentPrompt) return;
    if (nextPrompt === promptRef.current) {
      scheduleComposerFocus();
      return;
    }
    promptRef.current = nextPrompt;
    setComposerDraftPrompt(composerDraftTarget, nextPrompt);
    const nextCursor = collapseExpandedComposerCursor(nextPrompt, nextPrompt.length);
    setComposerCursor(nextCursor);
    setComposerTrigger(detectComposerTrigger(nextPrompt, nextPrompt.length));
    scheduleComposerFocus();
  };
  const editPromptFromTraitsStable = useStableCallback(editPromptFromTraits);
  const promptUltrathink = readPromptUltrathink(prompt);

  const [inlineRestingControlsHost, setInlineRestingControlsHost] = useState<HTMLDivElement | null>(
    null,
  );
  const [workControlsElement, setWorkControlsElement] = useState<HTMLDivElement | null>(null);
  const {
    controlsRef: restingComposerControlsRef,
    attachControls: attachRestingComposerControls,
    hiddenBlockCount: restingControlsHiddenBlockCount,
    iconOnlyBlockCount: restingControlsIconOnlyBlockCount,
    controlsVisible: restingControlsVisible,
  } = useRestingComposerControlsLayout(inlineRestingControlsHost);
  const {
    attachControls: attachExpandedComposerControls,
    hiddenBlockCount: expandedControlsHiddenBlockCount,
    iconOnlyBlockCount: expandedControlsIconOnlyBlockCount,
    workControlsStep,
  } = useRestingComposerControlsLayout(null, true, workControlsElement);
  const hasMessageToSend = composerSendState.hasSendableContent || messageHasPreparingImages;
  const showResumeAction =
    canResume &&
    !composerDraftHasUserContent(composerDraft) &&
    !messageHasPreparingImages &&
    !isEditingQueuedMessage;
  const collapsedComposerPrimaryActionDisabled =
    phase === "running" ||
    isSendBusy ||
    composerSendHeld ||
    isSendDisabled ||
    noProviderAvailable ||
    projectSelectionRequired ||
    environmentUnavailable !== null ||
    (!hasMessageToSend && !showResumeAction);
  const readCollapsedPrimaryActionLabel = () =>
    composerSendHeld
      ? gt`Sending when ready`
      : showResumeAction
        ? gt`Resume thread`
        : props.resumeCompactionTokens !== null && !props.keepFullHistory
          ? gt`Open composer to compact and send`
          : sendState === "decline"
            ? gt`Decline and send`
            : sendState === "blocked"
              ? gt`Remove attachments to send this as feedback`
              : sendState === "feedback"
                ? gt`Decline with feedback`
                : gt`Send message`;

  const setPrompt = (nextPrompt: string) => {
    setComposerDraftPrompt(composerDraftTarget, nextPrompt);
  };

  const addComposerImage = (image: ComposerImageAttachment, addition?: AttachmentAddition) =>
    addComposerDraftImages(attachmentDraftTarget, [image], addition ? { addition } : undefined);

  const addComposerImagesToDraft = (
    images: ComposerImageAttachment[],
    addition?: AttachmentAddition,
  ) => addComposerDraftImages(attachmentDraftTarget, images, addition ? { addition } : undefined);

  const addComposerFilesToDraft = (
    files: ComposerFileAttachment[],
    options?: { readonly allowDuplicates?: boolean; readonly addition?: AttachmentAddition },
  ) =>
    addComposerDraftFiles(attachmentDraftTarget, files, {
      ...options,
      appendReference: questionAttachmentTarget === null,
    });

  const removeComposerImageFromDraft = (imageId: string) => {
    if (questionAttachmentTarget && activePendingIsResponding) return;
    releaseAttachmentUpload(imageId);
    removeComposerDraftImage(attachmentDraftTarget, imageId);
  };

  const removeComposerFileFromDraft = (fileId: string) => {
    if (questionAttachmentTarget && activePendingIsResponding) return;
    // Hydrated uploads use persisted attachment ids, not queue keys.
    const file = composerFilesRef.current.find((candidate) => candidate.id === fileId);
    if (file) {
      releaseDraftAttachment(file);
    } else {
      releaseAttachmentUpload(fileId);
    }
    removeComposerDraftFile(attachmentDraftTarget, fileId);
  };

  const addComposerDraftReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const addComposerDraftPreviewAnnotation = useComposerDraftStore(
    (store) => store.addPreviewAnnotation,
  );
  const addComposerDraftThreadContexts = useComposerDraftStore((store) => store.addThreadContexts);
  const setComposerDraftThreadContexts = useComposerDraftStore((store) => store.setThreadContexts);
  const addComposerDraftEnvironmentContexts = useComposerDraftStore(
    (store) => store.addEnvironmentContexts,
  );
  const setComposerDraftEnvironmentContexts = useComposerDraftStore(
    (store) => store.setEnvironmentContexts,
  );
  const buildContextClipboardFragment = (contextIds: ReadonlyArray<string>): string | null => {
    const wanted = new Set(contextIds);
    const copiedFiles = new Map<string, File>();
    for (const annotation of composerPreviewAnnotations) {
      if (
        wanted.has(previewAnnotationContextId(annotation.id)) &&
        composerImages.some((image) => image.id === annotation.id)
      ) {
        wanted.add(toKindScopedComposerContextId("image", annotation.id));
      }
    }
    const records: ComposerContextRecord[] = [
      ...composerTerminalContexts
        .filter((c) => wanted.has(terminalContextReference(c).contextId))
        .map(terminalContextRecord),
      ...composerThreadContexts.filter((record) => wanted.has(record.contextId)),
      ...composerEnvironmentContexts.filter((record) => wanted.has(record.contextId)),
      ...composerReviewComments
        .filter((c) => wanted.has(reviewCommentContextId(c.id)))
        .map(reviewCommentContextRecord),
      ...composerPreviewAnnotations
        .filter((a) => wanted.has(previewAnnotationContextId(a.id)))
        .map((annotation) =>
          previewAnnotationContextRecord(annotation, {
            screenshotContextId: composerImages.some((image) => image.id === annotation.id)
              ? annotation.id
              : undefined,
          }),
        ),
      ...[...composerImages, ...composerFiles]
        .filter((attachment) =>
          wanted.has(toKindScopedComposerContextId(attachment.type, attachment.id)),
        )
        .flatMap((attachment) => {
          const record = copyableAttachmentContextRecord(
            attachment,
            uploadsByImageId[attachment.id],
          );
          if (!record) return [];
          if (attachment.file) copiedFiles.set(record.attachmentId, attachment.file);
          return [record];
        }),
      ...(activeEditingQueuedAttachments ?? []).flatMap(({ attachment, contextIds }) => {
        if (!isQueuedImageAttachment(attachment) && !isQueuedFileAttachment(attachment)) return [];
        return (contextIds ?? [])
          .filter((contextId) => wanted.has(contextId))
          .map((contextId) =>
            attachmentContextRecord({
              attachment,
              attachmentId: attachment.id,
              contextId,
            }),
          );
      }),
    ];
    if (records.length === 0) return null;
    const fragment = encodeComposerContextFragment({
      version: 1,
      source: { environmentId, ...(activeThread ? { threadId: activeThread.id } : {}) },
      records,
    });
    if (fragment) rememberCopiedComposerAttachments(environmentId, copiedFiles);
    return fragment;
  };
  const copyComposerSnapshot = async (imageId: string) => {
    const image = composerImages.find((candidate) => candidate.id === imageId);
    if (!image) throw new Error(gt`Snapshot is no longer available.`);
    const contextId = toKindScopedComposerContextId("image", image.id);
    const fragment = buildContextClipboardFragment([contextId]);
    if (!fragment || !image.previewUrl) throw new Error(gt`The snapshot is not ready to copy.`);
    await copySnapshot(
      image.previewUrl,
      formatComposerContextReference({ kind: "image", contextId, label: image.name }),
      fragment,
    );
  };
  const copyComposerSnapshotStable = useStableCallback(copyComposerSnapshot);
  const saveComposerImageEdit = async (imageId: string, file: File) => {
    if (questionAttachmentTarget && activePendingIsResponding) return null;
    const prepared = await prepareImageForAttachment(file, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES, {
      resize: readResizeImageAttachments(),
    }).catch(() => null);
    if (!prepared?.ok) return null;
    await readComposerImageBytes(prepared.file);
    // The edited bytes replace the old ones under the same id, so its finished upload is stale.
    releaseAttachmentUpload(imageId);
    if (!replaceComposerDraftImageFile(attachmentDraftTarget, imageId, prepared.file)) return null;
    const stored = getComposerDraft(attachmentDraftTarget)?.images.find(
      (image) => image.id === imageId,
    );
    return stored ? { src: stored.previewUrl, file: stored.file } : null;
  };
  const saveComposerImageEditStable = useStableCallback(saveComposerImageEdit);
  // Stable after the callbacks it reads, so the compiler can cache the actions every chip reads.
  const expandImageStable = useStableCallback(expandComposerImage);
  const composerContextActions = { ...composerContextActionsBase, expandImage: expandImageStable };
  const buildContextClipboardFragmentStable = useStableCallback(buildContextClipboardFragment);
  const {
    loadThreadTranscript,
    countReservedAttachments,
    countReservedAttachmentsStable,
    importContextRecords,
    importContextFragment,
    importContextFragmentStable,
  } = useComposerContextImport({
    environmentId,
    linkedEnvironments,
    activeThread,
    activeThreadId,
    composerDraftTarget,
    attachmentDraftTarget,
    attachmentTargetKey,
    questionAttachmentTarget,
    pendingUserInputs,
    composerContextRecords,
    composerImages,
    pendingThreadImportsRef,
    addComposerFilesToDraft,
    removedQueuedAttachments: activeRemovedEditingQueuedAttachments,
    onRestoreQueuedAttachment: onRestoreEditingQueuedAttachment,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared prompt ref in step with the committed draft prompt for imperative handlers
  useEffect(() => {
    // A handoff can fill an empty draft after the composer mounted and took focus; its caret
    // belongs after that text, not at the start where the empty draft left it.
    if (promptRef.current === "" && prompt !== "") {
      const { cursor, trigger } = composerStateAtPromptEnd(prompt);
      setComposerCursor(cursor);
      resetComposerTrigger(trigger);
    }
    promptRef.current = prompt;
  }, [prompt, promptRef, resetComposerTrigger]);
  const boundedCursor = promptCursorClamper.clamp(prompt, composerCursor);
  if (boundedCursor !== composerCursor) {
    setComposerCursor(boundedCursor);
  }

  if (composerSubmissionError !== null) {
    const nextError = getComposerPromptLengthValidationMessage(prompt, m);
    if (nextError !== composerSubmissionError) {
      setComposerSubmissionError(nextError);
    }
  }

  const providerInputSignature = (promptValue: string) =>
    [
      composerPreviewAnnotations,
      composerReviewComments,
      composerTerminalContexts,
      promptValue,
      selectedModel,
      selectedPromptEffort,
      selectedProvider,
    ] as const;
  const [providerInputSubmissionError, setProviderInputSubmissionError] = useState<{
    readonly message: string;
    readonly inputs: ReturnType<typeof providerInputSignature>;
  } | null>(null);
  if (
    providerInputSubmissionError !== null &&
    providerInputSignature(prompt).some(
      (value, index) => value !== providerInputSubmissionError.inputs[index],
    )
  ) {
    setProviderInputSubmissionError(null);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared images ref in step with committed draft images for async handlers
  useEffect(() => {
    composerImagesRef.current = composerImages;
  }, [composerImages, composerImagesRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared files ref in step with committed draft files for async handlers
  useEffect(() => {
    composerFilesRef.current = composerFiles;
  }, [composerFiles, composerFilesRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared terminal contexts ref in step with committed draft contexts for async handlers
  useEffect(() => {
    composerTerminalContextsRef.current = composerTerminalContexts;
  }, [composerTerminalContexts, composerTerminalContextsRef]);

  // Never stamp the default top-row fallback into state, or stale kept results stick after a new search resolves.
  const keepComposerHighlight =
    composerHighlightedItemId !== null &&
    composerHighlightedSearchKey === composerMenuSearchKey &&
    activeComposerMenuItemId === composerHighlightedItemId;
  if (
    !keepComposerHighlight &&
    (composerHighlightedItemId !== null || composerHighlightedSearchKey !== null)
  ) {
    setComposerHighlightedItemId(null);
    setComposerHighlightedSearchKey(null);
  }

  const composerSessionKey = `${draftId ?? ""}:${activeThreadId ?? ""}`;
  const [shownComposerSessionKey, setShownComposerSessionKey] = useState(composerSessionKey);
  if (shownComposerSessionKey !== composerSessionKey) {
    setShownComposerSessionKey(composerSessionKey);
    setComposerHighlightedItemId(null);
    setComposerHighlightedSearchKey(null);
    setComposerSubmissionError(null);
    setProviderInputSubmissionError(null);
    const { cursor, trigger } = composerStateAtPromptEnd(prompt);
    setComposerCursor(cursor);
    resetComposerTrigger(trigger);
    setIsDragOverComposer(false);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads draft images as data URLs and persists them to the draft store, dropping stale results on cleanup
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (composerImages.length === 0) {
        clearComposerDraftPersistedAttachments(attachmentDraftTarget);
        return;
      }
      const getPersistedAttachmentsForThread = () =>
        getComposerDraft(attachmentDraftTarget)?.persistedAttachments ?? [];
      try {
        const currentPersistedAttachments = getPersistedAttachmentsForThread();
        const serialized = await serializeComposerImages(
          composerImages,
          currentPersistedAttachments,
        );
        if (cancelled) return;
        syncComposerDraftPersistedAttachments(attachmentDraftTarget, serialized);
      } catch {
        const currentImageIds = new Set(composerImages.map((image) => image.id));
        const fallbackPersistedAttachments = getPersistedAttachmentsForThread();
        const fallbackPersistedIds: Array<string> = [];
        for (const attachment of fallbackPersistedAttachments) {
          if (currentImageIds.has(attachment.id)) {
            fallbackPersistedIds.push(attachment.id);
          }
        }
        const fallbackPersistedIdSet = new Set(fallbackPersistedIds);
        const fallbackAttachments = fallbackPersistedAttachments.filter((attachment) =>
          fallbackPersistedIdSet.has(attachment.id),
        );
        if (cancelled) return;
        syncComposerDraftPersistedAttachments(attachmentDraftTarget, fallbackAttachments);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    attachmentDraftTarget,
    clearComposerDraftPersistedAttachments,
    composerImages,
    getComposerDraft,
    syncComposerDraftPersistedAttachments,
  ]);

  const retainedContextPayloads = useRetainedContextPayloads(composerDraftTargetKey);

  const onPromptChange = (
    nextPrompt: string,
    nextCursor: number,
    expandedCursor: number,
    cursorAdjacentToMention: boolean,
    contextIds: string[],
    textChanged: boolean,
    fromHistory = false,
  ) => {
    refreshWorkspaceSnapshotOnTyping();
    const updateTrigger = () => {
      if (textChanged) {
        editComposerTrigger(nextPrompt, expandedCursor, cursorAdjacentToMention);
      } else {
        followComposerCaret(nextPrompt, expandedCursor, cursorAdjacentToMention);
      }
    };
    onTypingGuardDraftChange();
    if (textChanged) props.onPromptEdit();
    if (textChanged) pendingPromptHistoryRef.current = null;
    promptRef.current = nextPrompt;
    setPrompt(nextPrompt);
    if (promptHistoryPositionRef.current?.position.recalled !== nextPrompt) {
      promptHistoryPositionRef.current = null;
    }
    promptCursorClamper.markEditorCursor(nextPrompt, nextCursor);
    setComposerCursor(nextCursor);
    updateTrigger();
    if (contextIds.length === 0 && composerContextRecords.size === 0) return;
    const referenced = new Set(contextIds);
    const retained = retainedContextPayloads;

    const liveTerminalIds = new Set<string>(
      composerTerminalContexts.map((context) => terminalContextReference(context).contextId),
    );
    const restoredTerminals = [...referenced].flatMap((contextId) => {
      if (liveTerminalIds.has(contextId)) return [];
      const context = retained.terminals.get(contextId);
      return context ? [context] : [];
    });
    const nextTerminals = [
      ...composerTerminalContexts.filter((context) =>
        referenced.has(terminalContextReference(context).contextId),
      ),
      ...restoredTerminals,
    ];
    for (const context of composerTerminalContexts) {
      const contextId = terminalContextReference(context).contextId;
      if (!referenced.has(contextId)) retained.terminals.set(contextId, context);
    }
    if (nextTerminals.length !== composerTerminalContexts.length || restoredTerminals.length > 0) {
      setComposerDraftTerminalContexts(composerDraftTarget, nextTerminals);
    }

    const liveThreadIds = new Set<string>(composerThreadContexts.map((record) => record.contextId));
    const restoredThreads = [...referenced].flatMap((contextId) => {
      if (liveThreadIds.has(contextId)) return [];
      const record = retained.threads.get(contextId);
      return record ? [record] : [];
    });
    const nextThreads = [
      ...composerThreadContexts.filter((record) => referenced.has(record.contextId)),
      ...restoredThreads,
    ];
    for (const record of composerThreadContexts) {
      if (!referenced.has(record.contextId)) retained.threads.set(record.contextId, record);
    }
    if (nextThreads.length !== composerThreadContexts.length || restoredThreads.length > 0) {
      setComposerDraftThreadContexts(composerDraftTarget, nextThreads);
    }

    const liveEnvironmentIds = new Set<string>(
      composerEnvironmentContexts.map((record) => record.contextId),
    );
    const restoredEnvironments = [...referenced].flatMap((contextId) => {
      if (liveEnvironmentIds.has(contextId)) return [];
      const record = retained.environments.get(contextId);
      return record ? [record] : [];
    });
    const nextEnvironments = [
      ...composerEnvironmentContexts.filter((record) => referenced.has(record.contextId)),
      ...restoredEnvironments,
    ];
    for (const record of composerEnvironmentContexts) {
      if (!referenced.has(record.contextId)) retained.environments.set(record.contextId, record);
    }
    if (
      nextEnvironments.length !== composerEnvironmentContexts.length ||
      restoredEnvironments.length > 0
    ) {
      setComposerDraftEnvironmentContexts(composerDraftTarget, nextEnvironments);
    }

    for (const comment of composerReviewComments) {
      const contextId = reviewCommentContextId(comment.id);
      if (!referenced.has(contextId)) {
        retained.reviewComments.set(contextId, comment);
        removeComposerDraftReviewComment(composerDraftTarget, comment.id);
      }
    }
    const liveReviewIds = new Set<string>(
      composerReviewComments.map((comment) => reviewCommentContextId(comment.id)),
    );
    for (const contextId of referenced) {
      if (liveReviewIds.has(contextId)) continue;
      const comment = retained.reviewComments.get(contextId);
      if (comment) {
        addComposerDraftReviewComment(composerDraftTarget, comment, { appendReference: false });
      }
    }

    const attachmentChanges = reconcileAttachmentContextReferences({
      referencedContextIds: referenced,
      files: composerFiles,
      queuedAttachments: (activeEditingQueuedAttachments ?? []).map(
        ({ attachment, contextIds }) => ({
          attachment,
          contextIds: contextIds ?? [],
        }),
      ),
      removedQueuedAttachments: activeRemovedEditingQueuedAttachments ?? [],
      fromHistory,
      images: composerImages,
      previewAnnotations: composerPreviewAnnotations,
      retained: retainedContextPayloads,
    });
    for (const annotationId of attachmentChanges.annotationIdsToRemove) {
      removeComposerDraftPreviewAnnotation(composerDraftTarget, annotationId);
    }
    for (const restored of attachmentChanges.annotationsToRestore) {
      if (restored.image) addComposerDraftImages(attachmentDraftTarget, [restored.image]);
      addComposerDraftPreviewAnnotation(composerDraftTarget, restored.annotation, {
        appendReference: false,
      });
    }
    for (const fileId of attachmentChanges.filesToRemove) {
      removeComposerDraftFile(attachmentDraftTarget, fileId);
    }
    if (attachmentChanges.filesToRestore.length > 0) {
      addComposerDraftFiles(attachmentDraftTarget, attachmentChanges.filesToRestore);
    }
    for (const attachmentId of attachmentChanges.queuedAttachmentIdsToRemove) {
      onRemoveEditingQueuedAttachment(attachmentId);
    }
    for (const attachment of attachmentChanges.queuedAttachmentsToRestore) {
      onRestoreEditingQueuedAttachment?.(attachment);
    }
  };
  const onPromptChangeStable = useStableCallback(onPromptChange);

  const pendingPromptCursorRef = useRef<{
    targetKey: string;
    prompt: string;
    expandedCursor: number;
  } | null>(null);

  const applyPromptReplacement = (
    rangeStart: number,
    rangeEnd: number,
    replacement: string,
    options?: {
      expectedText?: string;
      expandedCursorAfterReplace?: number;
      selectionAfterReplace?: { start: number; end: number };
      focusEditorAfterReplace?: boolean;
      citationComment?: {
        start: number;
        sourceAnchor: AssistantCitationSourceAnchor;
        insertedSpaces: ComposerCitationCommentRequest["insertedSpaces"];
      };
    },
  ): boolean => {
    const currentText = promptRef.current;
    const safeStart = Math.max(0, Math.min(currentText.length, rangeStart));
    const safeEnd = Math.max(safeStart, Math.min(currentText.length, rangeEnd));
    if (
      options?.expectedText !== undefined &&
      currentText.slice(safeStart, safeEnd) !== options.expectedText
    ) {
      return false;
    }
    const next = replaceTextRange(promptRef.current, rangeStart, rangeEnd, replacement);
    const selection = options?.selectionAfterReplace;
    const nextCursor = collapseExpandedComposerCursor(
      next.text,
      selection?.start ?? options?.expandedCursorAfterReplace ?? next.cursor,
    );
    const nextExpandedCursor =
      selection?.start ?? expandCollapsedComposerCursor(next.text, nextCursor);
    if (selection) composerEditorRef.current?.requestSelectionRange(next.text, selection);
    if (options?.citationComment) {
      composerEditorRef.current?.requestCitationComment({
        previousValue: currentText,
        value: next.text,
        citationStart: options.citationComment.start,
        sourceAnchor: options.citationComment.sourceAnchor,
        insertedSpaces: options.citationComment.insertedSpaces,
      });
    }
    promptRef.current = next.text;
    pendingPromptCursorRef.current = {
      targetKey: attachmentTargetKeyRef.current,
      prompt: next.text,
      expandedCursor: nextExpandedCursor,
    };
    setPrompt(next.text);
    onTypingGuardDraftChange();
    setComposerCursor(nextCursor);
    setComposerTrigger(detectComposerTrigger(next.text, nextExpandedCursor));
    if (options?.focusEditorAfterReplace !== false) {
      window.requestAnimationFrame(() => {
        if (promptRef.current !== next.text) return;
        composerEditorRef.current?.focusAt(nextCursor);
      });
    }
    return true;
  };
  const applyPromptReplacementStable = useStableCallback(applyPromptReplacement);

  const readComposerSnapshot = (): {
    value: string;
    cursor: number;
    expandedCursor: number;
    contextIds: string[];
  } => {
    const editorSnapshot = composerEditorRef.current?.readSnapshot();
    if (editorSnapshot) {
      return editorSnapshot;
    }
    return {
      value: promptRef.current,
      cursor: composerCursor,
      expandedCursor: expandCollapsedComposerCursor(promptRef.current, composerCursor),
      contextIds: collectInlineContextIds(promptRef.current),
    };
  };
  const readComposerSnapshotStable = useStableCallback(readComposerSnapshot);

  const submissionBlocked = noProviderAvailable || isSendDisabled;
  const resolveActiveComposerTrigger = (): {
    snapshot: { value: string; cursor: number; expandedCursor: number };
    trigger: ComposerTrigger | null;
  } => {
    const snapshot = readComposerSnapshot();
    return {
      snapshot,
      trigger: resolveComposerTrigger(snapshot.value, snapshot.expandedCursor),
    };
  };

  const { onUsageLimitsCommand } = props;
  const insertSkillText = useStableCallback(
    (input: {
      sessionKey: string;
      targetKey: string;
      prompt: string;
      trigger: ComposerTrigger;
      instructions: string | null;
    }) => {
      if (
        !composerEditorRef.current ||
        input.sessionKey !== `${environmentId}:${gitCwd}:${composerSessionKey}` ||
        input.targetKey !== attachmentTargetKey ||
        promptRef.current !== input.prompt
      )
        return;
      const selection = composerEditorRef.current.readSelectionRange();
      if (selection.start !== input.trigger.rangeEnd || selection.end !== input.trigger.rangeEnd)
        return;
      if (input.instructions === null) {
        toastManager.add({
          type: "error",
          title: gt`Couldn't insert skill instructions. Choose a complete, readable local skill file.`,
        });
        return;
      }
      const lengthError = getComposerPromptLengthValidationMessage(
        `${input.prompt.slice(0, input.trigger.rangeStart)}${input.instructions}\n${input.prompt.slice(input.trigger.rangeEnd)}`,
        m,
      );
      if (lengthError !== null) {
        toastManager.add({ type: "error", title: lengthError });
        return;
      }
      if (
        applyPromptReplacement(
          input.trigger.rangeStart,
          input.trigger.rangeEnd,
          `${input.instructions}\n`,
          {
            expectedText: input.prompt.slice(input.trigger.rangeStart, input.trigger.rangeEnd),
          },
        )
      )
        setComposerHighlightedItemId(null);
    },
  );
  const onSelectComposerItem = (item: ComposerCommandItem) => {
    if (composerSelectLockRef.current) return;
    composerSelectLockRef.current = true;
    window.requestAnimationFrame(() => {
      composerSelectLockRef.current = false;
    });
    const { snapshot, trigger } = resolveActiveComposerTrigger();
    if (!trigger) return;
    if (item.type === "path") {
      if (!isPathSuggestionCurrent(item.searchTarget, trigger, environmentId, gitCwd)) return;
      const replacement = `${serializeComposerFileLink(item.path)} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "slash-command") {
      if (item.command === "model") {
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          setComposerHighlightedItemId(null);
          setIsComposerModelPickerOpen(true);
        }
        return;
      }
      if (item.command === "wrapped") {
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          setComposerHighlightedItemId(null);
          void navigate({ to: "/wrapped" });
        }
        return;
      }
      if (item.command === "secret") {
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          setComposerHighlightedItemId(null);
          startAddingSecret(trigger.rangeStart);
        }
        return;
      }
      if (item.command === "clear" || item.command === "fork") {
        const clearCommand = () => {
          if (
            !composerMountedRef.current ||
            composerDraftTargetKeyRef.current !== composerDraftTargetKey ||
            promptRef.current !== snapshot.value
          )
            return false;
          // Sending /fork refuses a draft with attachments or context; the menu matches it.
          if (item.command === "fork") {
            const draft = getComposerDraft(composerDraftTarget);
            if (
              (draft && composerDraftHasUserContent({ ...draft, prompt: "" })) ||
              countPreparingComposerImages(composerDraftTargetKey) > 0
            )
              return false;
          }
          const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "");
          if (applied) setComposerHighlightedItemId(null);
          return applied;
        };
        if (item.command === "fork") void props.onForkLatest?.(clearCommand);
        else if (clearCommand()) props.onFreshSession?.();
        return;
      }
      if (
        item.command === "side" ||
        item.command === "btw" ||
        item.command === "crosscheck" ||
        item.command === "consult" ||
        item.command === "debate" ||
        item.command === "fan-out"
      ) {
        if ((item.command === "side" || item.command === "btw") && props.sideChatDisabledReason)
          return;
        if (
          item.command === "crosscheck" &&
          props.onCrossCheckPick === undefined &&
          props.crossCheckDisabledReason
        )
          return;
        const applied = applyPromptReplacement(
          trigger.rangeStart,
          trigger.rangeEnd,
          `/${item.command} `,
          { expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd) },
        );
        if (applied) setComposerHighlightedItemId(null);
        return;
      }
      if (!planModeUiEnabled) return;
      void handleInteractionModeChange(
        item.command === "plan" && interactionMode !== "plan" ? "plan" : "default",
      );
      const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
        expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
      });
      if (applied) {
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "provider-slash-command") {
      if (
        item.command.name === USAGE_LIMITS_COMMAND.name &&
        onUsageLimitsCommand &&
        !composerDraftHasNonPromptContent(getComposerDraft(composerDraftTarget))
      ) {
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          setComposerHighlightedItemId(null);
          onUsageLimitsCommand();
        }
        return;
      }
      const replacement = `/${item.command.name} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "skill") {
      if (snapshot.value[trigger.rangeStart] === ":") {
        if (!environmentId || !gitCwd) return;
        const workKey = attachmentTargetKey;
        if (pendingDraftWork.has(workKey)) return;
        void pendingDraftWork.readSkillText(workKey, async () => {
          const result = await executeAtomQuery(
            appAtomRegistry,
            projectEnvironment.readFile({
              environmentId,
              input: { cwd: gitCwd, relativePath: item.skill.path },
            }),
            { refresh: true, signal: AbortSignal.timeout(15_000) },
          );
          insertSkillText({
            sessionKey: `${environmentId}:${gitCwd}:${composerSessionKey}`,
            targetKey: workKey,
            prompt: snapshot.value,
            trigger,
            instructions:
              result._tag === "Success" ? providerSkillInstructions(result.value) : null,
          });
        });
        return;
      }
      const replacement = `$${item.skill.name} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "pull-request") {
      if (
        trigger.kind !== "pull-request" ||
        !composerMenuItemsRef.current.some((candidate) => candidate.id === item.id)
      ) {
        return;
      }
      const comment = buildPullRequestReferenceContext(item.pullRequest);
      const replacement = `${formatInlineContextReference(
        reviewCommentContextReference(comment),
      )} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        addComposerDraftReviewComment(composerDraftTarget, comment, {
          appendReference: false,
        });
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "thread") {
      if (trigger.kind !== "path") return;
      const shell = readThreadShell(item.thread);
      if (!shell) return;
      const record = threadContextRecord(item.thread, shell.title);
      const replacement = `${formatInlineContextReference(threadContextReference(record))} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        addComposerDraftThreadContexts(attachmentDraftTarget, [record], {
          appendReference: false,
        });
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "model") {
      if (trigger.kind !== "path") return;
      const replacement = `${formatComposerModelMention(item.instanceId, item.model)} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "environment") {
      if (trigger.kind !== "path") return;
      const record = environmentContextRecord(item.environmentId, item.label);
      const replacement = `${formatInlineContextReference(environmentContextReference(record))} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        addComposerDraftEnvironmentContexts(composerDraftTarget, [record], {
          appendReference: false,
        });
        setComposerHighlightedItemId(null);
      }
      return;
    }
  };
  const onSelectComposerItemStable = useStableCallback(onSelectComposerItem);

  const onComposerMenuItemHighlighted = (itemId: string | null) => {
    setComposerHighlightedItemId(itemId);
    setComposerHighlightedSearchKey(composerMenuSearchKey);
  };
  const onComposerMenuItemHighlightedStable = useStableCallback(onComposerMenuItemHighlighted);
  const onDismissComposerMenuStable = useStableCallback(() => {
    dismissComposerTrigger(composerTrigger);
  });

  const nudgeComposerMenuHighlight = (key: "ArrowDown" | "ArrowUp") => {
    if (composerMenuItems.length === 0) return;
    const highlightedIndex = composerMenuItems.findIndex(
      (item) => item.id === activeComposerMenuItemId,
    );
    const normalizedIndex = highlightedIndex >= 0 ? highlightedIndex : key === "ArrowDown" ? -1 : 0;
    const offset = key === "ArrowDown" ? 1 : -1;
    const nextIndex =
      (normalizedIndex + offset + composerMenuItems.length) % composerMenuItems.length;
    const nextItem = composerMenuItems[nextIndex];
    setComposerHighlightedItemId(nextItem?.id ?? null);
    setComposerHighlightedSearchKey(composerMenuSearchKey);
  };

  const blurMobileComposerAfterSend = () => {
    if (!isSoftwareKeyboardOpen) return;
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
      composerBlurFrameRef.current = null;
    }
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement) {
      activeElement.blur();
    }
    setIsComposerFocused(false);
  };

  const shouldBlurMobileComposerOnSubmit = () => {
    if (!isSoftwareKeyboardOpen) return false;
    if (isSendBusy || submissionBlocked || environmentUnavailable !== null || phase === "running") {
      return false;
    }
    return showPlanFollowUpPrompt || hasMessageToSend;
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server ends the turn, so the draft written during it is marked while both are there
  useLayoutEffect(() => {
    if (turnActive && draftHasContent) markFollowUpDraft(composerDraftTarget);
  }, [turnActive, draftHasContent, composerDraftTarget]);
  // Send-and-next shares its default chord with steer/queue and Send now. While the thread still
  // looks like it means those, the chord must not leave it.
  const readSendAndNextChord = (event: KeyboardEvent) => {
    const { sendsQueuedMessage, followsUp } = sendAndNextChordMeanings({
      event,
      keybindings,
      context: () => getShortcutContext(event.target),
      isSoftwareKeyboardOpen,
      hasSoftwareKeyboard,
      isDraftThread: isUnsentDraft,
      sendShortcut: settings.sendShortcut,
      prompt: promptRef.current,
    });
    const firstTurnStarting = routeKind === "draft" && !isUnsentDraft;
    return {
      sendsQueuedMessage,
      staysInThread:
        followsUp &&
        (firstTurnStarting || isFollowUpDraft(composerDraftTarget) || threadOwesWork()),
    };
  };
  const submitComposer = (
    event?: { preventDefault: () => void },
    dispatchMode?: ComposerDispatchMode,
    submissionIntent?: ComposerSubmissionIntent,
    options?: {
      readonly fromShortcut?: boolean;
      readonly ctrlEnter?: boolean;
      readonly sendsQueuedMessage?: boolean;
      readonly staysInThread?: boolean;
    },
  ) => {
    const sendIntent = options?.staysInThread ? "foreground" : submissionIntent;
    if (
      options?.fromShortcut &&
      sendIntent === "foreground" &&
      activePendingUserInput !== null &&
      activePendingProgress !== null &&
      !isEditingQueuedMessage &&
      !composerSendHeld &&
      promptRef.current.trim().length === 0 &&
      !composerDraftHasUserContent(getComposerDraft(composerDraftTarget)) &&
      countPreparingComposerImages(composerDraftTargetKey) === 0
    ) {
      const canRespondToQuestion =
        canOperateThread &&
        readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) &&
        activePendingUserInput.responseCapability !== "not_resumable" &&
        !activePendingIsResponding &&
        !respondingRequestIds.includes(activePendingUserInput.requestId);
      const hasExplicitQuestionAnswer =
        activePendingProgress.selectedOptionValues.length > 0 ||
        (activePendingProgress.usingCustomAnswer &&
          activePendingProgress.customAnswer !==
            activePendingProgress.activeQuestion?.initialAnswer);
      const canAdvanceQuestion =
        canRespondToQuestion &&
        attachmentBlockReason === null &&
        hasExplicitQuestionAnswer &&
        (activePendingProgress.isLastQuestion
          ? activePendingProgress.isComplete
          : activePendingProgress.canAdvance);
      if (canAdvanceQuestion) {
        event?.preventDefault();
        if (notifyIfDraftWorkPending(attachmentTargetKey, m)) return false;
        onAdvanceActivePendingUserInput();
        return true;
      }
    }
    if (submissionBlocked || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      event?.preventDefault();
      return false;
    }
    if (composerSendHeld) {
      event?.preventDefault();
      return false;
    }
    if (
      notifyIfDraftWorkPending(attachmentTargetKey, m) ||
      (composerDraftTargetKey !== attachmentTargetKey &&
        notifyIfDraftWorkPending(composerDraftTargetKey, m))
    ) {
      event?.preventDefault();
      return false;
    }
    if (
      options?.sendsQueuedMessage &&
      !activePendingProgress &&
      !isEditingQueuedMessage &&
      onSteerNextQueuedMessage()
    ) {
      return true;
    }
    if (
      options?.fromShortcut &&
      // Send-and-next shares Mod+Shift+Enter with the queue shortcut when sending needs a modifier,
      // and migrated non-Mac configs keep composer Mod+Enter after prepended Ctrl+Enter.
      ((submissionIntent === "next" &&
        (composerRequiresModifier(settings.sendShortcut, promptRef.current) ||
          (options.ctrlEnter === true && !isMacPlatform(navigator.platform)))) ||
        (submissionIntent === "alternate" &&
          (dispatchMode === "steer" ||
            (options.ctrlEnter === true && !isMacPlatform(navigator.platform))))) &&
      !activePendingProgress &&
      !isEditingQueuedMessage &&
      promptRef.current.trim().length === 0 &&
      !composerDraftHasUserContent(getComposerDraft(composerDraftTarget)) &&
      countPreparingComposerImages(attachmentTargetKey) === 0 &&
      onSteerNextQueuedMessage()
    ) {
      return true;
    }
    // An empty draft has nothing to send; Enter does what the Resume thread button does.
    if (showResumeAction && !activePendingProgress && promptRef.current.trim().length === 0) {
      event?.preventDefault();
      if (isSendBusy || environmentUnavailable !== null) return false;
      onResume();
      return true;
    }
    const submission = submitComposerDraft({
      resolve: m,
      prompt: promptRef.current,
      submissionTarget: "provider-turn",
      event,
      onSend: (sendEvent) => {
        providerInputRejectedRef.current = false;
        onSend(
          sendEvent,
          dispatchMode ??
            resolveComposerDispatchMode({
              running: phase === "running" || phase === "connecting",
              alternateModifier: false,
              activeTurnDefault: followUpBehavior,
              canSteer,
            }),
          sendIntent,
        );
        return !providerInputRejectedRef.current;
      },
    });
    setComposerSubmissionError(submission.validationMessage);
    if (!submission.didDispatch) return false;
    onTypingGuardSend();
    if (shouldBlurMobileComposerOnSubmit()) {
      blurMobileComposerAfterSend();
    }
    return true;
  };
  const submitComposerStable = useStableCallback(submitComposer);
  // older servers only have the chip, so a shortcut or plan action can open it before arming
  const showFanOutChip = !workDepth && fanOutAvailable && (sendsFanOut || fanOutPanelOpen);
  const openFanOutPanelStable = useStableCallback(() =>
    setFanOutPanelDraft(composerDraftTargetKey),
  );
  const onFanOutPanelOpenChangeStable = useStableCallback((open: boolean) => {
    setFanOutPanelDraft(open ? composerDraftTargetKey : null);
  });
  const onFanOutArmedChangeStable = useStableCallback((armed: boolean) => {
    if (!fanOutAvailable || !canOperateThread || pendingUserInputs.length > 0) return;
    const text = promptRef.current;
    const note = draftFanOutNote(text);
    const command = "$fan-out ";
    const cursor = readComposerSnapshot().expandedCursor;
    if (armed) {
      if (note !== null) return;
      applyPromptReplacement(0, 0, command, {
        expandedCursorAfterReplace: cursor + command.length,
        focusEditorAfterReplace: false,
      });
      return;
    }
    if (note === null) return;
    // remove just the inserted prefix to preserve indentation and newlines on a round trip
    const rest = text.slice(command.length);
    const prefixOnly = text.startsWith(command) && draftFanOutNote(rest) === null;
    applyPromptReplacement(0, prefixOnly ? command.length : text.length, prefixOnly ? "" : note, {
      ...(prefixOnly ? { expandedCursorAfterReplace: Math.max(0, cursor - command.length) } : {}),
      focusEditorAfterReplace: false,
    });
  });
  const onFanOutPlanStable = useStableCallback(() => {
    if (!sendsFanOut) onFanOutArmedChangeStable(true);
    openFanOutPanelStable();
  });
  const submitMessageAction = (
    alternateModifier: boolean,
    event?: React.MouseEvent<HTMLButtonElement>,
  ) => {
    event?.preventDefault();
    submitComposer(
      event,
      resolveComposerDispatchMode({
        running: turnActive,
        alternateModifier,
        activeTurnDefault: followUpBehavior,
        canSteer,
      }),
      turnActive && alternateModifier ? "alternate" : undefined,
    );
  };
  const handleSubmitMessageStable = useStableCallback(
    (event: React.MouseEvent<HTMLButtonElement>) =>
      submitMessageAction(isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey, event),
  );
  const handleSubmitAlternateStable = useStableCallback(() => submitMessageAction(true));
  const submitCitationAndSend = () => {
    return submitComposer(
      undefined,
      resolveComposerDispatchMode({
        running: phase === "running" || phase === "connecting",
        alternateModifier: false,
        activeTurnDefault: followUpBehavior,
        canSteer,
      }),
    );
  };
  const submitCitationAndSendStable = useStableCallback(submitCitationAndSend);
  // A question or another thread took the editor while a citation comment was
  // unsaved. Keep the comment in the prompt that comes back afterward.
  const saveCitationDraftToPrompt = (
    replacedValue: string,
    savedValue: string,
    draftKey: string,
  ) => {
    if (draftKey !== composerDraftTargetKey) {
      // The editor's layout effect runs before this component's, so the ref still holds the thread being left.
      const previousTarget = committedComposerDraftTargetRef.current;
      if (composerTargetKey(previousTarget) !== draftKey) return;
      const live = resolveLiveComposerDraftTarget(previousTarget);
      if (live === null || readComposerDraftPrompt(live) !== replacedValue) return;
      setComposerDraftPrompt(live, savedValue);
      return;
    }
    if (replacedValue !== prompt) return;
    if (promptRef.current === replacedValue) promptRef.current = savedValue;
    setPrompt(savedValue);
  };
  const saveCitationDraftToPromptStable = useStableCallback(saveCitationDraftToPrompt);
  const compactThreadContext = () => {
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      compactDisabled ||
      noProviderAvailable ||
      isComposerApprovalState ||
      pendingUserInputs.length > 0 ||
      phase === "running" ||
      isSendBusy ||
      !activeThreadId
    ) {
      return;
    }
    onCompactContext();
  };
  const compactThreadContextStable = useStableCallback(compactThreadContext);
  const expandMobileComposer = () => {
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
      composerBlurFrameRef.current = null;
    }
    if (mobileComposerExpandFrameRef.current !== null) {
      window.cancelAnimationFrame(mobileComposerExpandFrameRef.current);
    }
    if (mobileComposerExpandReleaseFrameRef.current !== null) {
      window.cancelAnimationFrame(mobileComposerExpandReleaseFrameRef.current);
    }
    mobileComposerExpandInFlightRef.current = true;
    setIsComposerFocused(true);
    mobileComposerExpandFrameRef.current = window.requestAnimationFrame(() => {
      mobileComposerExpandFrameRef.current = null;
      composerEditorRef.current?.focusAtEnd();
      mobileComposerExpandReleaseFrameRef.current = window.requestAnimationFrame(() => {
        mobileComposerExpandReleaseFrameRef.current = null;
        mobileComposerExpandInFlightRef.current = false;
      });
    });
  };
  const expandMobileComposerStable = useStableCallback(expandMobileComposer);

  // Escape dismisses the suggestion so Tab moves focus again.
  const { suggestion: promptSuggestion, dismiss: dismissPromptSuggestion } = usePromptSuggestion(
    environmentId,
    activeThread,
    activeThreadRuns,
  );
  // After /clear the next message starts a fresh session that cannot see what the suggestion refers to.
  const freshSessionArmed = useFreshSessionArmed(scopedThreadKey(routeThreadRef));
  // Offered only where the default placeholder would show, so it never hides a pending question.
  const offeredPromptSuggestion =
    phase !== "running" &&
    !isSendBusy &&
    !freshSessionArmed &&
    composerContextRecords.size === 0 &&
    !isComposerApprovalState &&
    !activePendingProgress &&
    !projectSelectionRequired &&
    !showProviderUnavailable
      ? promptSuggestion
      : null;

  const canRecallPromptHistory = useStableCallback(
    (targetKey: string, edge: "start" | "end") =>
      composerDraftTargetKey === targetKey &&
      pendingUserInputs.length === 0 &&
      composerImagesRef.current.length === 0 &&
      composerFilesRef.current.length === 0 &&
      composerTerminalContextsRef.current.length === 0 &&
      composerPreviewAnnotations.length === 0 &&
      composerReviewComments.length === 0 &&
      composerEditorRef.current?.isCaretOnVisualEdge(edge) === true,
  );

  const onComposerCommandKey = (key: string, event: KeyboardEvent, isTaskItem?: boolean) => {
    if (key === "Escape" && composerSendHeld && !event.isComposing) {
      cancelHeldSend();
      return true;
    }
    return composerCommandKeyHandler({
      keybindings,
      getShortcutContext,
      sendShortcut: settings.sendShortcut,
      composerRichTextEnabled: settings.composerRichTextEnabled,
      isDraftThread: isUnsentDraft,
      phase,
      canSteer,
      followUpBehavior,
      isSoftwareKeyboardOpen,
      planModeUiEnabled,
      hasSoftwareKeyboard,
      isLiteralPendingAnswer: false,
      readPromptHistory,
      canRecallPromptHistory,
      pendingPromptHistoryRef,
      promptHistoryPositionRef,
      composerDraftTarget,
      promptRef,
      composerEditorRef,
      composerMenuItemsRef,
      activeComposerMenuItemRef,
      isComposerMenuLoading,
      setComposerDraftPrompt: (target, recalled) => {
        setComposerDraftPrompt(target, recalled);
        setComposerDraftFanOutLineup(
          target,
          promptHistoryPositionRef.current?.position.fanOutLineup ?? null,
        );
      },
      setComposerDraftThreadContexts,
      setComposerDraftEnvironmentContexts,
      setComposerCursor,
      setComposerTrigger,
      setComposerHighlightedItemId,
      dismissComposerTrigger,
      toggleInteractionMode,
      nudgeComposerMenuHighlight,
      onSelectComposerItem,
      resolveActiveComposerTrigger,
      readComposerSnapshot,
      applyPromptReplacement,
      submitComposer: (submitEvent, mode, intent) =>
        submitComposer(submitEvent, mode, intent, {
          fromShortcut: true,
          ctrlEnter:
            event.key === "Enter" &&
            event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey &&
            !event.altKey,
          ...(intent === "next" ? readSendAndNextChord(event) : {}),
        }),
      promptSuggestion: offeredPromptSuggestion,
      dismissPromptSuggestion,
    })(key, event, isTaskItem);
  };

  const {
    stashQueue,
    isStashMenuOpen,
    closeStashMenu,
    stashPulseKey,
    restoreStashEntryStable,
    deleteStashEntryStable,
    toggleStashMenuStable,
  } = useComposerStash({
    environmentId,
    linkedEnvironments,
    composerDraftTarget,
    promptRef,
    readAttachmentDraft: () => ({
      images: composerImagesRef.current,
      files: composerFilesRef.current,
    }),
    readTerminalContexts: () => composerTerminalContextsRef.current,
    routeThreadRef,
    projectSelectionRequired,
    pendingUserInputs,
    activePendingProgress,
    prompt,
    composerMenuOpen,
    isComposerCollapsedMobile,
    composerPreviewAnnotations,
    composerReviewComments,
    composerThreadContexts,
    attachmentTargetKey,
    hasPendingKeys: keys.length > 0,
    isComposerDraftTargetOpen: (key) =>
      composerMountedRef.current && composerDraftTargetKeyRef.current === key,
    composerEditorRef,
    isRevertingCheckpoint: () => isRevertingCheckpointRef.current,
    pendingThreadImportsRef,
    setComposerCursor,
    setComposerTrigger,
    importContextRecords,
    expandMobileComposer: expandMobileComposerStable,
    editingQueuedMessage:
      activeEditingQueuedAttachments !== null && onMoveEditingQueuedMessageToStash
        ? {
            canMoveToStash: canMoveEditingQueuedMessageToStash === true,
            onMovedToStash: onMoveEditingQueuedMessageToStash,
          }
        : null,
  });
  const hasBlockingComposerTopDrawer = pendingUserInputs.length > 0;
  const composerControlsCollapsed = isComposerCollapsedMobile;
  // The collapsed mobile web composer keeps a second controls row inside the card.
  const showInlineRestingControls = isComposerCollapsedMobile;
  const composerControlsHidden = showInlineRestingControls && !restingControlsVisible;
  // Popovers and menus stack above app modals, so one left open would cover Settings or Usage.
  const composerMenusClosed = composerControlsHidden || hiddenThread;
  if (hiddenThread && crossCheckTarget !== null) {
    setCrossCheckTarget(null);
  }
  if (hiddenThread && consultationTarget !== null) {
    setConsultationTarget(null);
  }
  if (composerMenusClosed && isComposerModelPickerOpen) {
    setIsComposerModelPickerOpen(false);
  }
  if (
    fanOutPanelDraft !== null &&
    (hiddenThread || !fanOutPanelOpen || (!workDepth && !fanOutAvailable))
  ) {
    setFanOutPanelDraft(null);
  }
  const collapsedComposerImagePreviews =
    standaloneComposerImages.length > 0 ? (
      <ComposerRestingImagePreviews
        images={standaloneComposerImages}
        allImages={composerImages}
        resolvedTheme={resolvedTheme}
        onExpandImage={onExpandImage}
        onCopySnapshot={copyComposerSnapshotStable}
        onSaveImageEdit={saveComposerImageEditStable}
        onShowMore={expandMobileComposer}
      />
    ) : null;
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  const composerMainSurfaceRef = useComposerRestingTransition(
    composerControlsCollapsed,
    restingComposerControlsRef,
    onComposerOverlayHeightChange,
    panelAnimationsActive,
    panelAnimationDurationMs,
  );
  const restingHiddenBlockCount = showInlineRestingControls
    ? restingControlsHiddenBlockCount
    : composerControlsCollapsed
      ? 0
      : expandedControlsHiddenBlockCount;
  const iconOnlyBlockCount = showInlineRestingControls
    ? restingControlsIconOnlyBlockCount
    : composerControlsCollapsed
      ? 0
      : expandedControlsIconOnlyBlockCount;
  const composerControls = (
    <RuntimeModeLimitsTargetContext value={runtimeModeLimitsFor}>
      <ComposerControlsBar
        environmentId={environmentId}
        workspaceCwd={gitCwd}
        routeKind={typeof composerDraftTarget === "string" ? "draft" : routeKind}
        routeThreadRef={routeThreadRef}
        draftId={typeof composerDraftTarget === "string" ? composerDraftTarget : draftId}
        selectedProvider={selectedProvider}
        selectedInstanceId={selectedInstanceId}
        selectedModel={selectedModel}
        selectedProviderModels={selectedProviderModels}
        composerModelOptions={composerModelOptions}
        reportedModelSelection={reportedModelSelection}
        reportedFastMode={reportedFastMode}
        promptUltrathink={promptUltrathink}
        onPromptEdit={editPromptFromTraitsStable}
        planModeEnabled={settings.planModeEnabled}
        planModeUiEnabled={planModeUiEnabled}
        interactionMode={interactionMode}
        compatibleRuntimeMode={compatibleRuntimeMode}
        defaultRuntimeMode={props.defaultRuntimeMode}
        compatibleRuntimeModeOptions={compatibleRuntimeModeOptions}
        toggleInteractionMode={toggleInteractionMode}
        handleRuntimeModeChange={handleRuntimeModeChange}
        composerControlsCollapsed={composerControlsCollapsed || isNarrowComposer}
        effortDisplay={settings.effortDisplay}
        composerControlsHidden={composerMenusClosed}
        restingHiddenBlockCount={restingHiddenBlockCount}
        iconOnlyBlockCount={iconOnlyBlockCount}
        showProviderUnavailable={showProviderUnavailable}
        providerSetupInstanceId={providerSetupInstanceId}
        onOpenProviderSetup={onOpenProviderSetup}
        onAddProvider={canAddProvider ? openAddProvider : undefined}
        providerCatalogPending={providerCatalogPending}
        isSendBusy={isSendBusy}
        multipleModelsEnabled={routeKind === "draft" && supportsMultipleModels}
        multipleModelSelections={multipleModelSelections}
        onMultipleModelSelectionsChange={handleMultipleModelSelectionsChangeStable}
        selectedModelSelection={selectedModelSelection}
        onProviderModelSelect={onProviderModelSelect}
        activeThreadModelSelection={activeThreadModelSelection}
        selectedModelForPickerWithCustomFallback={selectedModelForPickerWithCustomFallback}
        lockedProvider={lockedProvider}
        lockedContinuationGroupKey={lockedContinuationGroupKey}
        providerInstanceEntries={providerInstanceEntries}
        keybindings={keybindings}
        modelOptionsByInstance={modelOptionsByInstance}
        terminalOpen={terminalOpen}
        modelPickerOpen={isComposerModelPickerOpen}
        onModelPickerOpenChange={setIsComposerModelPickerOpen}
        modelPickerIconClassName={composerProviderState.modelPickerIconClassName}
        getModelDisabledReason={getModelDisabledReason}
      />
    </RuntimeModeLimitsTargetContext>
  );
  // An open question owns the space above the composer. Only a machine problem,
  // which is why an answer could not go through, stays beside it.
  const replyTo = composerDraft?.replyTo ?? null;
  // A send waits for compressing images, so they count as attached.
  const holdsNoAttachedContext =
    composerImages.length + composerFiles.length + allPreparingComposerImages.length === 0 &&
    composerSendState.sendableTerminalContexts.length === 0 &&
    composerPreviewAnnotations.length === 0 &&
    composerReviewComments.length === 0 &&
    composerThreadContexts.length === 0 &&
    composerEnvironmentContexts.length === 0;
  const draftRunsLocally = composerRunsDraftLocally({
    text: prompt,
    commandText: composerSendState.trimmedPrompt,
    holdsOnlyText: holdsNoAttachedContext && replyTo === null,
    sideChat: props.sideChatAvailable === true || (props.sideChatDisabledReason ?? null) !== null,
    crossCheck: props.onCrossCheckPick !== undefined,
    usageLimits:
      props.onUsageLimitsCommand !== undefined && !composerDraftHasNonPromptContent(composerDraft),
    fork:
      !isEditingQueuedMessage &&
      pendingApprovals.length === 0 &&
      incomingPendingUserInputs.length === 0 &&
      !composerDraftHasNonPromptContent(composerDraft),
    freshSession: props.onFreshSession !== undefined,
  });
  // An open question's attachments belong to its answer, so only the draft's own count.
  const messageHoldsMoreThanText =
    composerDraft.images.length + composerDraft.files.length > 0 ||
    messageHasPreparingImages ||
    composerSendState.sendableTerminalContexts.length > 0 ||
    composerPreviewAnnotations.length > 0 ||
    composerReviewComments.length > 0 ||
    composerThreadContexts.length > 0 ||
    composerEnvironmentContexts.length > 0 ||
    replyTo !== null ||
    sendsFanOut;
  // Sending these runs a command here, saves a queued message or starts the plan, and none of
  // that answers a waiting request.
  const sendLeavesRequestsAlone = () => {
    if (isEditingQueuedMessage || draftRunsLocally) return true;
    if (!messageHoldsMoreThanText && multipleModelSelections === null) {
      const fastModeCommand = parseFastModeCommand(composerSendState.trimmedPrompt);
      if (
        fastModeCommand !== null &&
        !noProviderAvailable &&
        pendingUserInputs.length === 0 &&
        getComposerFastModeChange({
          provider: selectedProvider,
          model: selectedModel,
          models: selectedProviderModels,
          modelOptions: composerModelOptions?.[selectedInstanceId],
          planModeEnabled: settings.planModeEnabled,
          command: fastModeCommand,
        })
      ) {
        return true;
      }
      if (
        planModeUiEnabled &&
        parseStandaloneComposerSlashCommand(composerSendState.trimmedPrompt) !== null
      ) {
        return true;
      }
    }
    return (
      planModeUiEnabled &&
      showPlanFollowUpPrompt &&
      activeProposedPlan !== null &&
      composerDraft.images.length + composerDraft.files.length === 0 &&
      (!sendsFanOut || startsPlanFanOut(prompt, replyTo)) &&
      parseConsultationCommand(prompt) === null
    );
  };
  const sendQueues = () =>
    resolveSendDispatch({
      dispatchMode: resolveComposerDispatchMode({
        running: turnActive,
        alternateModifier: false,
        activeTurnDefault: followUpBehavior,
        canSteer,
      }),
      phase,
      provider: selectedProvider,
      canSteer,
      sendQueuesBehindSetup,
      message: {
        text: prompt,
        attachments: [...composerDraft.images, ...composerDraft.files],
      },
    }).queues;
  // Read by the card's line and the Send button; the send works it out from the same inputs.
  const approvalEffect: ApprovalSendEffect =
    !isComposerApprovalState || sendLeavesRequestsAlone()
      ? { kind: "none" }
      : approvalSendEffect({
          approvals: pendingApprovals,
          heldRequestIds,
          shownRequestId: shownApproval.requestId,
          queues: sendQueues(),
          hasAttachments: messageHoldsMoreThanText || parseConsultationCommand(prompt) !== null,
        });
  const sendState = approvalSendState(approvalEffect);
  const offerSteer =
    canSteer &&
    !sendQueuesBehindSetup &&
    (!turnActive ||
      !commandWaitsForTurn({
        text: prompt,
        attachments: [...composerDraft.images, ...composerDraft.files],
      }));
  const draftHoldsMessage = composerSendState.trimmedPrompt.length > 0 || messageHoldsMoreThanText;
  const sendAnswersRequests =
    approvalEffect.kind === "decline" || approvalEffect.kind === "feedback";
  const approvalBlock: ApprovalBlock | null = !canOperateThread
    ? { reason: gt`This connection can view this thread but can't answer requests.` }
    : environmentUnavailable !== null
      ? {
          reason: gt`Not connected to ${{ host: environmentUnavailable.label }}. You can answer once it reconnects.`,
        }
      : threadIsCurrent
        ? null
        : { reason: gt`Checking whether this still needs an answer…`, brief: true };
  const approvalArrived = useArrival(routeThreadKey, shownApproval !== null);
  const questionArrived = useArrival(routeThreadKey, pendingUserInputs.length > 0);
  // While requests can't be answered a send that would answer them is refused, so nothing is
  // promised. A message still queues while the thread catches up.
  const approvalLine =
    approvalBlock === null || (approvalBlock.brief && approvalEffect.kind === "queue")
      ? approvalSendLine(approvalEffect, draftHoldsMessage, m)
      : null;
  // The agent is blocked on a live question, so a message sent now interrupts it and drops the
  // answer picked so far. A question answered by message outlives the turn.
  const sendSkipsQuestion =
    approvalBlock === null &&
    approvalLine === null &&
    draftHoldsMessage &&
    !isEditingQueuedMessage &&
    activePendingUserInput?.responseCapability === "live" &&
    !sendLeavesRequestsAlone() &&
    !sendQueues();
  const canQueueInstead =
    (sendAnswersRequests || sendSkipsQuestion) &&
    turnActive &&
    draftHoldsMessage &&
    !submissionBlocked &&
    !composerSendHeld;
  const queueInstead = () => {
    submitComposerStable(undefined, "queue");
  };
  const showRequest = (requestId: RuntimeRequestId) => {
    const index = shownApprovals.findIndex((approval) => approval.requestId === requestId);
    if (index >= 0) setShownApproval({ scope: routeThreadKey, requestId, index });
  };
  const focusComposerAfterAnswer = () => {
    if (!hasSoftwareKeyboard) composerEditorRef.current?.focusAtEnd();
  };
  const coralQuietThread = useAtomValue(
    selectedProvider === "coral" &&
      routeKind === "server" &&
      typeof composerDraftTarget !== "string" &&
      !isEditingQueuedMessage &&
      !freshSessionArmed
      ? environmentThreadDetails.quietThreadAtom(routeThreadRef)
      : NO_CORAL_QUIET_THREAD_ATOM,
  );
  const coralModelFitMismatch =
    selectedProvider === "coral" &&
    routeKind === "server" &&
    typeof composerDraftTarget !== "string" &&
    !isEditingQueuedMessage &&
    !freshSessionArmed &&
    multipleModelSelections === null
      ? getCoralModelFitMismatch({
          provider: providerInstanceEntries.find(
            (entry) => entry.instanceId === selectedModelSelection.instanceId,
          )?.snapshot,
          cwd: gitCwd,
          projection: coralQuietThread?.projection,
          targetSelection: selectedModelSelection,
          isIdle: phase === "ready" && !isSendBusy,
        })
      : null;
  const coralModelFitBannerItems: readonly ComposerBannerStackItem[] = coralModelFitMismatch
    ? [
        {
          id: "coral-model-fit",
          variant: "warning",
          icon: <CircleAlertIcon />,
          ...formatCoralModelFitWarning(coralModelFitMismatch, m, getLocale()),
        },
      ]
    : [];
  const replyBannerItems: readonly ComposerBannerStackItem[] = replyTo
    ? [
        {
          id: "reply-to",
          variant: "default",
          icon: <ReplyIcon />,
          title: replyTo.subagents
            ? gt`Replying to ${{ titles: replyTo.subagents.map((subagent) => subagent.title).join(", ") }}`
            : gt({ context: "banner title; the message being replied to follows" })`Replying to`,
          description: (
            <button
              type="button"
              className="cursor-pointer hover:text-foreground"
              onClick={() => {
                const { citation } = replyTo;
                const source = readThreadShell(
                  scopeThreadRef(citation.environmentId, citation.threadId),
                );
                openAssistantCitation(navigate, citation, sideChatParentId(source));
              }}
            >
              {assistantCitationLabel(replyTo.citation)}
            </button>
          ),
          dismissLabel: gt`Cancel reply`,
          onDismiss: () => setComposerDraftReplyTo(composerDraftTarget, null),
        },
      ]
    : [];
  const bannerItems: readonly ComposerBannerStackItem[] =
    runtimeModeCeilingDenial === undefined || activePendingProgress
      ? [...props.bannerItems, ...coralModelFitBannerItems, ...replyBannerItems]
      : [
          ...props.bannerItems,
          ...coralModelFitBannerItems,
          ...replyBannerItems,
          {
            id: "managed-runtime-mode",
            variant: "warning",
            icon: <BuildingIcon />,
            title: runtimeModeCeilingDenial,
            ...(runtimeModeCeilingFallback === undefined
              ? {}
              : {
                  actions: (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => handleRuntimeModeChange(runtimeModeCeilingFallback)}
                    >
                      <T>
                        Switch to{" "}
                        <Var>{m(runtimeModeConfig[runtimeModeCeilingFallback].label)}</Var>
                      </T>
                    </Button>
                  ),
                }),
          },
        ];
  const shelfItems = hasBlockingComposerTopDrawer
    ? bannerItems.filter(
        (item) =>
          item.id === HELD_COMPOSER_SEND_BANNER_ID ||
          (item.group === "environment" &&
            (item.variant === "error" || item.variant === "warning")),
      )
    : bannerItems;

  const canInsertComposerText = !projectSelectionRequired;

  const readLiveComposerSelection = (): { start: number; end: number } => {
    const prompt = promptRef.current;
    const editorSnapshot = composerEditorRef.current?.readSnapshot();
    if (editorSnapshot) {
      if (editorSnapshot.value === prompt) {
        return (
          composerEditorRef.current?.readSelectionRange() ?? {
            start: editorSnapshot.expandedCursor,
            end: editorSnapshot.expandedCursor,
          }
        );
      }
      const pending = pendingPromptCursorRef.current;
      const cursor =
        pending?.targetKey === attachmentTargetKeyRef.current && pending.prompt === prompt
          ? pending.expandedCursor
          : prompt.length;
      return { start: cursor, end: cursor };
    }
    const cursor = readComposerSnapshot().expandedCursor;
    return { start: cursor, end: cursor };
  };

  const insertComposerText = (
    text: string,
    /** A number is an expanded prompt offset. */
    position: "cursor" | "end" | number,
    options?: {
      ensureLeadingBoundary?: boolean;
      citationCommentAnchor?: AssistantCitationSourceAnchor;
      reservedDraftKey?: string;
      clipboardPaste?: PastedComposerClipboard;
      focus?: boolean;
    },
  ): boolean => {
    if (
      text.length === 0 ||
      !canInsertComposerText ||
      (options?.citationCommentAnchor && !composerEditorRef.current)
    ) {
      return false;
    }
    if (options?.clipboardPaste) {
      text = importPastedComposerText(options.clipboardPaste, importContextFragment);
    }
    const prompt = promptRef.current;
    const cursor =
      position === "cursor"
        ? readLiveComposerSelection().start
        : position === "end"
          ? prompt.length
          : position;
    const boundary = options?.ensureLeadingBoundary ? leadingBoundary(prompt, cursor) : "";
    const rangeEnd = extendReplacementRangeForTrailingSpace(prompt, cursor, text);
    return applyPromptReplacement(
      cursor,
      rangeEnd,
      `${boundary}${text}`,
      options?.citationCommentAnchor
        ? {
            citationComment: {
              start: cursor + boundary.length,
              sourceAnchor: options.citationCommentAnchor,
              insertedSpaces: { before: boundary !== "", after: rangeEnd === cursor },
            },
            focusEditorAfterReplace: false,
          }
        : options?.focus === false
          ? { focusEditorAfterReplace: false }
          : undefined,
    );
  };
  const insertComposerTextStable = useStableCallback(insertComposerText);

  const insertAttachmentReferences = (
    references: ReadonlyArray<ComposerContextReference>,
    selection?: { start: number; end: number },
    pendingInsertion?: ComposerAttachmentInsertion,
    focus = true,
  ): boolean => {
    if (references.length === 0) return false;
    // Question answers carry attachments beside the answer, never as chips. Falling back to
    // the thread prompt here would hide the file behind a reference the question never shows.
    if (questionAttachmentTarget) return false;
    return insertAttachmentReferencesForDraft({
      target: composerDraftTarget,
      liveAttachmentTargetKey: attachmentTargetKeyRef.current,
      references,
      insertReferences: () => {
        if (pendingInsertion?.insert(references)) return true;
        if (selection) {
          const edit = inlineContextReferenceReplacement(promptRef.current, selection, references);
          return applyPromptReplacementStable(edit.start, edit.end, edit.text, {
            focusEditorAfterReplace: focus,
          });
        }
        const text = references.map(formatInlineContextReference).join(" ");
        const inserted = insertComposerTextStable(`${text} `, "cursor", {
          ensureLeadingBoundary: true,
          focus,
        });
        if (!inserted) {
          setPrompt(ensureInlineContextReferences(promptRef.current, references));
        }
        return true;
      },
    });
  };

  const resolveFolderTarget = (trustSavedLoopback = true) =>
    folderDropTarget({
      trustSavedLoopback,
      localEnvironmentDisabled: isLocalEnvironmentDisabled(),
      environmentId,
      primaryEnvironmentId,
      hostEnvironmentId: readHostEnvironmentId(),
      connection: readPreparedConnection(environmentId),
      isDesktopRenderer: window.desktopBridge !== undefined,
      primaryRunsInWsl:
        window.desktopBridge
          ?.getLocalEnvironmentBootstraps()
          .some(
            (bootstrap) =>
              bootstrap.id === PRIMARY_LOCAL_ENVIRONMENT_ID &&
              typeof bootstrap.runningDistro === "string",
          ) === true,
    });

  const resolveBackendPath = async (
    path: string,
    target: FolderDropTarget,
  ): Promise<string | null> => {
    if (typeof target === "string") return path;
    const converted = await window.desktopBridge
      ?.toLocalBackendPath(target.wslBackendId, path)
      .catch(() => null);
    return typeof converted === "string" && converted.length > 0 ? converted : null;
  };

  const canUseLocalFileFallback = (target: FolderDropTarget = resolveFolderTarget()) =>
    canFallbackLocalFileToPath({
      runtimeMode: compatibleRuntimeMode,
      runtimeModeCeilingDenial,
      runtimeModeLimits,
      canInsertComposerText,
      target,
    });

  const createLocalFileFallbackPathResolver = () => {
    if (!canUseLocalFileFallback()) return null;
    const sharesDisk = resolveFolderTarget(false) !== "remote";
    return (file: File, replacesUpload: boolean) =>
      replacesUpload && !sharesDisk
        ? null
        : resolveLocalFilePath(file, window.desktopBridge?.getPathForFile);
  };

  const commitLocalFileFallbackPaths = (
    paths: ReadonlyArray<string>,
    options: {
      readonly originTargetKey: string;
      readonly selection?: { start: number; end: number };
      readonly focus?: boolean;
    },
    verifiedTarget?: FolderDropTarget,
  ): boolean => {
    if (
      paths.length === 0 ||
      !composerMountedRef.current ||
      attachmentTargetKeyRef.current !== options.originTargetKey ||
      !canUseLocalFileFallback(verifiedTarget)
    ) {
      return false;
    }
    const text = `${paths.map((path) => serializeComposerFileLink(path)).join(" ")} `;
    const prompt = promptRef.current;
    const selection = options.selection ?? readLiveComposerSelection();
    const inserted = applyPromptReplacementStable(
      selection.start,
      extendReplacementRangeForTrailingSpace(prompt, selection.end, text),
      `${leadingBoundary(prompt, selection.start)}${text}`,
      options.focus === false ? { focusEditorAfterReplace: false } : undefined,
    );
    if (inserted && isComposerCollapsedMobile) expandMobileComposer();
    return inserted;
  };
  const commitLocalFileFallbackPathsStable = useStableCallback(commitLocalFileFallbackPaths);

  const insertLocalFileFallbackPaths = async (
    entries: ReadonlyArray<LocalFilePathFallbackEntry>,
    options: {
      readonly originTargetKey: string;
      readonly selection?: { start: number; end: number };
      readonly focus?: boolean;
    },
  ) => {
    // The editor now shows another draft, so no path goes in. A file that can upload still
    // belongs to the draft it was added to.
    const draftLeft = {
      insertedCount: 0,
      failedEntries: entries.filter((entry) => entry.file !== undefined),
      draftLeft: true,
    };
    if (!composerMountedRef.current || attachmentTargetKeyRef.current !== options.originTargetKey) {
      return draftLeft;
    }
    if (entries.length === 0) return { insertedCount: 0, failedEntries: [] };
    const target = resolveFolderTarget();
    if (!canUseLocalFileFallback(target)) {
      return { insertedCount: 0, failedEntries: entries };
    }
    const promptBeforeConvert = promptRef.current;
    const initialSelection = options.selection ?? readLiveComposerSelection();
    if (typeof target === "string") {
      const inserted = commitLocalFileFallbackPaths(
        entries.map((entry) => entry.path),
        {
          originTargetKey: options.originTargetKey,
          selection: initialSelection,
          ...(options.focus === undefined ? {} : { focus: options.focus }),
        },
        target,
      );
      return inserted
        ? { insertedCount: entries.length, failedEntries: [] }
        : { insertedCount: 0, failedEntries: entries };
    }
    cancelHeldComposerSend(options.originTargetKey);
    const converted = await Promise.all(
      entries.map((entry) => resolveBackendPath(entry.path, target)),
    );
    if (!composerMountedRef.current || attachmentTargetKeyRef.current !== options.originTargetKey) {
      return draftLeft;
    }
    const paths = converted.filter((path): path is string => path !== null);
    const failedEntries = entries.filter((_, index) => converted[index] === null);
    if (paths.length === 0) return { insertedCount: 0, failedEntries };
    const selection = promptRef.current === promptBeforeConvert ? initialSelection : undefined;
    const inserted = commitLocalFileFallbackPathsStable(paths, {
      originTargetKey: options.originTargetKey,
      ...(selection === undefined ? {} : { selection }),
      ...(options.focus === undefined ? {} : { focus: options.focus }),
    });
    return inserted
      ? { insertedCount: paths.length, failedEntries }
      : { insertedCount: 0, failedEntries: entries };
  };
  const insertLocalFileFallbackPathsStable = useStableCallback(insertLocalFileFallbackPaths);

  const { addComposerAttachments, stageComposerAttachments, removeComposerImage, foldPastedText } =
    useComposerAttachmentIntake({
      activeThreadId,
      activePendingProgress,
      activePendingIsResponding,
      pendingUserInputs,
      supportsQuestionAttachments,
      projectSelectionRequired,
      questionAttachmentTarget,
      attachmentTargetKey,
      attachmentDraftTarget,
      fileStagingLimit,
      indirectUploadRoute,
      existingAttachmentNames: activeEditingQueuedAttachments?.map(
        ({ attachment }) => attachment.name,
      ),
      promptRef,
      composerImagesRef,
      composerFilesRef,
      composerEditorRef,
      isRevertingCheckpointRef,
      setThreadError,
      countReservedAttachments,
      addComposerImage,
      addComposerImagesToDraft,
      addComposerFilesToDraft,
      removeComposerImageFromDraft,
      insertAttachmentReferences,
      createLocalFileFallbackPathResolver,
      insertLocalFileFallbackPaths: insertLocalFileFallbackPathsStable,
    });

  const addComposerAttachmentsAndFocus = (files: File[]) => {
    const draftKey = attachmentTargetKeyRef.current;
    // Inserting a chip refocuses the editor after the draft renders. Intake can finish after a
    // switch to another chat; leave that chat's focus alone.
    void addComposerAttachments(files).then((inserted) => {
      const sameDraft = composerMountedRef.current && attachmentTargetKeyRef.current === draftKey;
      if (!inserted && sameDraft) focusComposer();
    });
  };

  const onComposerCommandKeyStable = useStableCallback(onComposerCommandKey);
  const isPathQueryActiveStable = useStableCallback(
    () => resolveActiveComposerTrigger().trigger?.kind === "path",
  );

  const insertComposerTextAtEnd = (
    text: string,
    options?: Parameters<typeof insertComposerText>[2],
  ) => {
    const inserted = insertComposerText(text, "end", options);
    if (inserted && isComposerCollapsedMobile) {
      // Reveal the mobile editor before its focus frame.
      expandMobileComposer();
    }
    return inserted;
  };
  const insertComposerTextAtEndStable = useStableCallback(insertComposerTextAtEnd);

  const insertComposerFolders = async (
    folders: readonly { readonly name: string; readonly path: string | null }[],
    target: FolderDropTarget,
    draftKey: string,
  ) => {
    let insertedCount = 0;
    for (const folder of folders) {
      const path = folder.path === null ? null : await resolveBackendPath(folder.path, target);
      // ChatView is reused across threads, so a slow conversion must not land in the next draft.
      if (!composerMountedRef.current || attachmentTargetKeyRef.current !== draftKey) return false;
      if (path === null) {
        toastManager.add({
          type: "error",
          title: gt`Couldn't get the path of "${{ name: folder.name }}"`,
          description: gt`Type the folder path with @ instead.`,
        });
        continue;
      }
      const inserted = insertComposerTextAtEndStable(`${serializeComposerFileLink(path)} `, {
        ensureLeadingBoundary: true,
        reservedDraftKey: draftKey,
      });
      if (!inserted) {
        toastManager.add({
          type: "error",
          title: gt`Unable to add folder`,
          description: gt`The composer is busy; try again once it is ready.`,
        });
        break;
      }
      insertedCount += 1;
    }
    // An insert focuses the editor next frame; focusing now would write the old prompt back.
    if (insertedCount === 0) focusComposer();
    return insertedCount === folders.length;
  };

  const addFolderPaths = useStableCallback(
    (
      folders: readonly { readonly name: string; readonly path: string | null }[],
      target: FolderDropTarget,
      draftKey: string,
    ) => {
      if (attachmentTargetKeyRef.current !== draftKey) return;
      // Hold send until every conversion lands, or the folder misses the message.
      void pendingDraftWork.stageAttachment(draftKey, () =>
        insertComposerFolders(folders, target, draftKey).catch(() => false),
      );
    },
  );

  const addComposerFolders = (folders: File[]) => {
    const target = resolveFolderTarget();
    if (target === "remote") {
      toastManager.add({
        type: "error",
        title: gt`Folders can only be referenced on a server running on this computer`,
      });
      return;
    }
    const getPathForFile = window.desktopBridge?.getPathForFile;
    addFolderPaths(
      folders.map((folder) => ({
        name: folder.name,
        path: resolveLocalFilePath(folder, getPathForFile),
      })),
      target,
      attachmentTargetKeyRef.current,
    );
  };
  const addComposerFoldersStable = useStableCallback(addComposerFolders);

  // A synchronous IPC read on desktop; the setting only changes with a restart, so read it once.
  const [localEnvironmentDisabledAtMount] = useState(isLocalEnvironmentDisabled);
  const preparedConnection = usePreparedConnection(environmentId);
  const pickFolder = window.desktopBridge?.pickFolder;
  // The picker returns a path on this computer, so it is offered under the same rule as dropped
  // folders. It refuses to open while the local environment is off, even for a loopback server.
  const canPickLocalFolder =
    pickFolder !== undefined &&
    !localEnvironmentDisabledAtMount &&
    folderDropTarget({
      localEnvironmentDisabled: localEnvironmentDisabledAtMount,
      environmentId,
      primaryEnvironmentId,
      connection: Option.getOrNull(preparedConnection),
      isDesktopRenderer: true,
      // Only "remote" or not matters here; WSL conversion is decided when a folder is picked.
      primaryRunsInWsl: false,
    }) !== "remote";
  const pickComposerFolder = async () => {
    const target = resolveFolderTarget();
    if (!pickFolder || target === "remote") return;
    const draftKey = attachmentTargetKeyRef.current;
    // gitCwd is a path on the backend; it only names a folder here when no WSL conversion applies.
    const initialPath = target === "local" ? gitCwd : null;
    const path = await pickFolder(initialPath ? { initialPath } : undefined).catch(() => {
      toastManager.add({ type: "error", title: gt`Couldn't open the folder picker` });
      return null;
    });
    if (path === null) return;
    addFolderPaths([{ name: path, path }], target, draftKey);
  };
  const pickComposerFolderStable = useStableCallback(pickComposerFolder);

  const offerToStorePastedSecret = (
    clipboard: PastedComposerClipboard,
    data: DataTransfer,
    selection: { readonly start: number; readonly end: number } | null,
  ): boolean => {
    const paste = detectPastedSecrets(readPastedPlainText(data), clipboard.text);
    if (!paste) return false;
    const [first] = paste.secrets;
    if (
      canOperateThread &&
      first &&
      paste.secrets.length === 1 &&
      !paste.text &&
      fillPendingSecretRequest(
        environmentId,
        activeThreadId ?? routeThreadRef.threadId,
        first.value,
      )
    ) {
      return true;
    }
    if (!canStorePastedSecrets) return false;
    setPendingKeys((current) => appendPendingKeys(current, paste.secrets), composerDraftTargetKey);
    const remaining = importPastedComposerText(
      { ...clipboard, text: paste.text },
      importContextFragment,
    );
    if (selection && (remaining || selection.start !== selection.end)) {
      applyPromptReplacement(selection.start, selection.end, remaining);
    } else if (remaining) {
      if (!composerEditorRef.current?.pasteAtCodeBlockEnd(remaining))
        insertComposerTextAtEnd(remaining);
    } else {
      focusComposer();
    }
    return true;
  };
  const removeKey = useStableCallback((id: number) =>
    setPendingKeys((current) => current.filter((key) => key.id !== id)),
  );
  const pastePlainKey = useStableCallback((id: number) => {
    const item = keys.find((key) => key.id === id);
    if (item && insertComposerTextAtEnd(item.text, { ensureLeadingBoundary: true })) removeKey(id);
  });
  const renameKey = useStableCallback((id: number, name: string) => {
    setPendingKeys((current) => current.map((key) => (key.id === id ? { ...key, name } : key)));
  });
  const replaceKey = useStableCallback((id: number) => {
    const item = keys.find((key) => key.id === id);
    if (!item) return;
    const saved = pastedSecretReferenceFiles(promptRef.current).find(
      (ref) => ref.name === item.name,
    );
    if (saved) applyPromptReplacement(saved.start, saved.end, "");
    else {
      const original = keys.find((key) => key.name === item.name);
      if (original && original.id !== id) removeKey(original.id);
    }
  });
  /** `insertAt` places the references where the dialog opened, while the draft is unchanged. */
  const saveKeys = async (
    pending: typeof keys,
    insertAt?: { readonly prompt: string; readonly at: number },
  ) => {
    try {
      const saved = [];
      for (const key of pending) {
        const threadId = activeThreadId ?? routeThreadRef.threadId;
        const result = await storeKey({
          environmentId,
          input:
            key.reference === undefined
              ? { threadId, value: key.value }
              : { threadId, reference: key.reference },
        });
        if (
          !composerMountedRef.current ||
          composerDraftTargetKey !== composerDraftTargetKeyRef.current ||
          !isPendingKey(composerDraftTargetKey, key) ||
          (draftId &&
            useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId !==
              environmentId)
        )
          return;
        if (result._tag !== "Success") {
          toastManager.add({
            type: "error",
            title: gt`Could not secure all keys. Try again.`,
            // A provider read can fail for a reason the user can fix, like a locked vault.
            ...(key.reference !== undefined && !isAtomCommandInterrupted(result)
              ? { description: secretRequestFailureMessage(squashAtomCommandFailure(result), m) }
              : {}),
          });
          break;
        }
        saved.push({ key, file: result.value.file });
      }
      const liveNames = new Set(
        pastedSecretReferenceFiles(promptRef.current).map((ref) => ref.name),
      );
      const ready = saved.filter(({ key }) => !liveNames.has(key.name));
      const references = ready.map(({ key, file }) => pastedSecretReference(key.name, file));
      const insertOptions = { ensureLeadingBoundary: true, reservedDraftKey: attachmentTargetKey };
      const text = references.join(" ") + " ";
      if (
        references.length &&
        (insertAt?.prompt === promptRef.current
          ? insertComposerTextStable(text, insertAt.at, insertOptions)
          : insertComposerTextAtEndStable(text, insertOptions))
      ) {
        const inserted = new Set(ready.map(({ key }) => key));
        setPendingKeys((current) => current.filter((key) => !inserted.has(key)));
      }
    } catch {
      toastManager.add({ type: "error", title: gt`Could not secure all keys. Try again.` });
    }
  };
  // A key added while another save runs is saved right after it instead of being left pending.
  const queuedSave = useRef<{ readonly insertAt?: Parameters<typeof saveKeys>[1] } | null>(null);
  const secureKeys = function secure(
    pending: typeof keys = keys,
    insertAt?: Parameters<typeof saveKeys>[1],
  ) {
    if (!canStorePastedSecrets || duplicateNames) return;
    if (savingRef.current) {
      queuedSave.current = insertAt === undefined ? {} : { insertAt };
      return;
    }
    savingRef.current = true;
    setSavingKeys(true);
    const draftKey = composerDraftTargetKey;
    pendingDraftWork.begin(draftKey);
    void saveKeys(pending, insertAt).finally(() => {
      pendingDraftWork.end(draftKey);
      savingRef.current = false;
      setSavingKeys(false);
      const queued = queuedSave.current;
      queuedSave.current = null;
      if (queued !== null) secure(getPendingKeys(draftKey), queued.insertAt);
    });
  };
  const secureKeysStable = useStableCallback(secureKeys);
  const openAddSecret = useStableCallback(() =>
    startAddingSecret(readLiveComposerSelection().start),
  );
  // An explicitly added key is secured right away, with any keys already waiting beside it.
  const addSecret = (name: string, secret: PastedSecretSource) => {
    const insertAt = addingSecret?.insertAt;
    const key =
      "value" in secret
        ? { name, value: secret.value, text: secret.value }
        : {
            name,
            value: secret.reference.reference,
            text: secret.reference.reference,
            reference: secret.reference,
          };
    setPendingKeys((current) => appendPendingKeys(current, [key]));
    secureKeys(getPendingKeys(attachmentTargetKey), insertAt);
  };

  /** Handles files and keys for focused and unfocused pastes; `handled` means nothing is left to insert as text. */
  const routeComposerPaste = (
    clipboardData: DataTransfer,
    bypassAutoAttachment: boolean,
    readClipboard: (plainTextOnly: boolean) => PastedComposerClipboard,
    options: { readonly appendAtEnd?: boolean; readonly trusted: boolean },
  ): { handled: true } | { handled: false; paste: PastedComposerClipboard } => {
    const appendAtEnd = options.appendAtEnd ?? false;
    const takeImage = !bypassAutoAttachment && wslImagePasteReader(clipboardData, options.trusted);
    if (takeImage) {
      const draftKey = attachmentTargetKeyRef.current;
      void pendingDraftWork.stageAttachment(draftKey, async () => {
        const png = await takeImage().catch(() => null);
        // An empty clipboard is a no-op and must not invalidate an already queued send.
        if (!png) return true;
        if (!composerMountedRef.current || attachmentTargetKeyRef.current !== draftKey)
          return false;
        if (appendAtEnd) composerEditorRef.current?.focusAtEnd();
        const file = new File([Uint8Array.from(png)], "image.png", { type: "image/png" });
        const result = await stageComposerAttachments([file]);
        return result.staged > 0;
      });
      return { handled: true };
    }
    const { files, folders, unreadyImages } = splitTransferredFiles(clipboardData);
    if (clipboardImageNotReady({ types: clipboardData.types, files, folders, unreadyImages })) {
      setThreadError(
        activeThreadId,
        m(msg("The pasted image has not finished copying. Paste again in a moment.")),
      );
      if (appendAtEnd) focusComposer();
      return { handled: true };
    }
    const plainText = clipboardData.getData("text/plain");
    const paste = readClipboard(bypassAutoAttachment);
    const pastedContext = Boolean(paste.context?.records.length);
    // A copied draft brings its pictures and files as records; the clipboard's copies would repeat them.
    const pastedContextHasFiles = Boolean(
      paste.context?.records.some((record) => record.kind === "image" || record.kind === "file"),
    );
    const canAttachFiles = !pastedContextHasFiles && activeThreadId !== null && files.length > 0;
    const htmlImageContent =
      canAttachFiles && plainText.length > 0
        ? clipboardHtmlImageContent(clipboardData.getData("text/html"))
        : "none";
    if (
      folders.length > 0 ||
      (canAttachFiles &&
        !pastedContext &&
        shouldHandleComposerAttachmentPaste({
          files,
          plainText,
          bypassAutoAttachment,
          htmlIsOnlyImage: htmlImageContent === "only-image",
        }))
    ) {
      if (appendAtEnd) composerEditorRef.current?.focusAtEnd();
      if (folders.length > 0) addComposerFoldersStable(folders);
      if (files.length > 0) {
        const draftKey = attachmentTargetKeyRef.current;
        void addComposerAttachments(files, {
          skipImageInlineChip: bypassAutoAttachment,
        }).then((inserted) => {
          if (!appendAtEnd || inserted) return;
          const sameDraft =
            composerMountedRef.current && attachmentTargetKeyRef.current === draftKey;
          if (sameDraft) focusComposer();
        });
      }
      return { handled: true };
    }
    const handledKeys =
      !bypassAutoAttachment &&
      offerToStorePastedSecret(
        paste,
        clipboardData,
        appendAtEnd ? null : readLiveComposerSelection(),
      );
    if (!pastedContextHasFiles) {
      const imagesBesideText = imagesToAttachBesidePastedText({
        files,
        plainText,
        bypassAutoAttachment,
        // Text that resolved to chips is the message, not the URL a Copy Image puts beside its <img>.
        htmlHasImageAndText:
          htmlImageContent === "image-and-text" ||
          (pastedContext && htmlImageContent === "only-image"),
      });
      if (imagesBesideText.length > 0) {
        if (appendAtEnd) composerEditorRef.current?.focusAtEnd();
        void addComposerAttachments(imagesBesideText);
      }
    }
    return handledKeys ? { handled: true } : { handled: false, paste };
  };
  const routeComposerPasteStable = useStableCallback(routeComposerPaste);

  const onComposerPaste = (
    event: React.ClipboardEvent<HTMLElement>,
    readClipboard: (plainTextOnly: boolean) => PastedComposerClipboard,
  ) => {
    const bypassAutoAttachment = consumePasteAsTextShortcut(pasteAsTextShortcutUntilRef);
    const routed = routeComposerPaste(event.clipboardData, bypassAutoAttachment, readClipboard, {
      trusted: event.isTrusted,
    });
    if (routed.handled) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (routed.paste.hasCopiedContext) return;
    if (!foldPastedText(routed.paste.text, bypassAutoAttachment)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  };
  // The editor is memoized; fresh closures here re-render it on every parent
  // render, which during a stream is every delta.
  const onComposerPasteStable = useStableCallback(onComposerPaste);
  const insertContextReferencesAtCaret = (
    references: ReadonlyArray<ComposerContextReference>,
  ): boolean =>
    insertComposerText(`${references.map(formatInlineContextReference).join(" ")} `, "cursor", {
      ensureLeadingBoundary: true,
    });
  const insertContextReferencesAtCaretStable = useStableCallback(insertContextReferencesAtCaret);
  const setContextInsertionHandler = useComposerDraftStore(
    (store) => store.setContextInsertionHandler,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this composer's context insertion handler in the draft store for the current target
  useEffect(() => {
    return setContextInsertionHandler(composerDraftTarget, insertContextReferencesAtCaretStable);
  }, [composerDraftTarget, insertContextReferencesAtCaretStable, setContextInsertionHandler]);

  // Capture drops before the editor; mention handlers own native propagation and moves.
  const composerMentionDragHandlers = makeComposerMentionDragHandlers({
    insertMentionAtEnd: (text) =>
      insertComposerTextAtEndStable(text, { ensureLeadingBoundary: true }),
    insertPullRequestAtEnd: (pullRequest) => {
      const comment = buildPullRequestReferenceContext(pullRequest);
      const inserted = insertComposerTextAtEndStable(
        `${formatInlineContextReference(reviewCommentContextReference(comment))} `,
        { ensureLeadingBoundary: true },
      );
      if (inserted) {
        addComposerDraftReviewComment(composerDraftTarget, comment, { appendReference: false });
      }
      return inserted;
    },
    setDragActive: setIsDragOverComposer,
    onInsertRejected: () => {
      toastManager.add({
        type: "error",
        title: gt`Unable to add to chat`,
        description: gt`The composer is busy; try again once it is ready.`,
      });
    },
  });

  const addQuestionAttachmentsStable = useStableCallback((files: File[]) => {
    void addComposerAttachments(files, { skipImageInlineChip: true });
  });
  const attachDroppedThreadFile = useEffectEvent(
    async (file: File) => (await stageComposerAttachments([file])).staged > 0,
  );
  const importDroppedThread = useEffectEvent(
    async (ref: ScopedThreadRef, isActive: () => boolean) => {
      const targetKey = attachmentTargetKey;
      pendingDraftWork.begin(targetKey);
      const loadingToast = toastManager.add({
        type: "loading",
        title: gt`Loading thread context…`,
        timeout: 0,
        data: { threadRef: routeThreadRef, hideCopyButton: true },
      });
      const importResult = await settlePromise(() =>
        importComposerThreadAttachment({
          targetKey,
          pendingImports: pendingThreadImportsRef.current,
          countReservedAttachments: countReservedAttachmentsStable,
          load: async () => {
            const result = await loadThreadTranscript({
              environmentId: ref.environmentId,
              input: { threadId: ref.threadId },
            });
            if (result._tag !== "Success") {
              throw squashAtomCommandFailure(result);
            }
            return threadContextAttachment(ref.environmentId, result.value);
          },
          isActive,
          attach: attachDroppedThreadFile,
          onLimitReached: () => {
            if (activeThreadId) {
              setThreadError(
                activeThreadId,
                gt`${plural(
                  { count: PROVIDER_SEND_TURN_MAX_ATTACHMENTS },
                  {
                    one: part`You can attach up to ${{ count: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} files per message.`,
                    other: part`You can attach up to ${{ count: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} files per message.`,
                  },
                )}`,
              );
            }
          },
        }),
      );
      if (importResult._tag === "Failure" || !importResult.value)
        invalidatePendingSubmit(targetKey);
      if (importResult._tag === "Failure" && isActive()) {
        const error = squashAtomCommandFailure(importResult);
        toastManager.add({
          type: "error",
          title: gt`Unable to read the dropped thread`,
          description:
            isEnvironmentRequestInvalidError(error) &&
            error.reason === "thread_transcript_too_large"
              ? gt`This thread exceeds the attachment size limit. Try a shorter thread.`
              : gt`Check that its environment is connected and up to date, then try again.`,
        });
      }
      toastManager.close(loadingToast);
      pendingDraftWork.end(targetKey);
    },
  );

  useThreadContextDrop(composerFormRef, environmentId, attachmentTargetKey, (refs, isActive) => {
    const records = refs.flatMap((ref) => {
      // The agent reads a linked machine's thread itself, like the `@` picker's; any other
      // machine's comes in as its transcript.
      if (ref.environmentId !== environmentId && !linkedEnvironments.has(ref.environmentId)) {
        void importDroppedThread(
          ref,
          () => isActive() && attachmentTargetKeyRef.current === attachmentTargetKey,
        );
        return [];
      }
      const record = droppedThreadContextRecord(ref, readThreadShell(ref));
      return record ? [record] : [];
    });
    if (records.length === 0) return;
    addComposerDraftThreadContexts(composerDraftTarget, records);
  });

  const onComposerMentionDragLeaveCapture = (event: React.DragEvent<HTMLFormElement>) => {
    if (!dataTransferHasComposerMention(event.dataTransfer.types)) return;
    event.stopPropagation();
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
    setIsDragOverComposer(false);
  };

  // Escape can cancel without dragleave; clear highlights on bubbling dragend.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window dragend listener clears the drop highlight when a drag is cancelled without dragleave
  useEffect(() => {
    if (!isDragOverComposer) return;
    const onWindowDragEnd = () => {
      setIsDragOverComposer(false);
    };
    window.addEventListener("dragend", onWindowDragEnd);
    return () => window.removeEventListener("dragend", onWindowDragEnd);
  }, [isDragOverComposer]);
  const handleInterruptPrimaryAction = () => {
    void onInterrupt();
  };
  const handleInterruptPrimaryActionStable = useStableCallback(handleInterruptPrimaryAction);
  const scheduleComposerCollapseCheck = () => {
    if (!isMobileViewport || mobileComposerExpandInFlightRef.current) {
      return;
    }
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
    }
    composerBlurFrameRef.current = window.requestAnimationFrame(() => {
      composerBlurFrameRef.current = null;
      if (mobileComposerExpandInFlightRef.current) {
        return;
      }
      const composerSurface = composerSurfaceRef.current;
      const composerForm = composerFormRef.current;
      const activeElement = document.activeElement;
      if (isInsideRestingComposerControlScope(activeElement)) {
        return;
      }
      if (
        activeElement instanceof Node &&
        ((composerSurface && composerSurface.contains(activeElement)) ||
          (composerForm && composerForm.contains(activeElement)))
      ) {
        return;
      }
      setIsComposerFocused(false);
    });
  };
  const scheduleComposerCollapseCheckStable = useStableCallback(scheduleComposerCollapseCheck);

  // Question dismissal unmounts focused controls without firing blur.
  const activePendingUserInputRequestId = activePendingUserInput?.requestId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules the collapse check after a dismissed question unmounts focused controls without a blur
  useEffect(() => {
    if (activePendingUserInputRequestId !== null) return;
    scheduleComposerCollapseCheckStable();
  }, [activePendingUserInputRequestId, scheduleComposerCollapseCheckStable]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels pending blur and mobile expand animation frames when the composer unmounts
  useEffect(() => {
    return () => {
      if (composerBlurFrameRef.current !== null) {
        window.cancelAnimationFrame(composerBlurFrameRef.current);
      }
      if (mobileComposerExpandFrameRef.current !== null) {
        window.cancelAnimationFrame(mobileComposerExpandFrameRef.current);
      }
      if (mobileComposerExpandReleaseFrameRef.current !== null) {
        window.cancelAnimationFrame(mobileComposerExpandReleaseFrameRef.current);
      }
    };
  }, []);

  const openModelPicker = () => {
    if (composerControlsHidden) {
      if (composerBlurFrameRef.current !== null) {
        window.cancelAnimationFrame(composerBlurFrameRef.current);
        composerBlurFrameRef.current = null;
      }
      setIsComposerFocused(true);
    }
    setIsComposerModelPickerOpen(true);
  };
  const openModelPickerStable = useStableCallback(openModelPicker);
  const closeCrossCheckStable = useStableCallback(() => setCrossCheckTarget(null));
  const openCrossCheckStable = useStableCallback((target?: CrossCheckPickerTarget) => {
    if (props.onCrossCheckPick === undefined) return false;
    setCrossCheckTarget(
      target ?? {
        run: null,
        anchor:
          composerFormRef.current?.querySelector("[data-chat-provider-model-picker]") ??
          composerFormRef.current,
      },
    );
    return true;
  });

  const closeConsultationStable = useStableCallback(() => setConsultationTarget(null));
  const resolveConsultationStable = useStableCallback((command: ConsultationCommand) => {
    if (command.mode === "continue") return [];
    const named = offeredParticipants(command.participants, modelOptionsByInstance);
    if (
      !command.unresolved?.length &&
      named.length === command.participants.length &&
      named.length >= consultationMinimum(command.mode)
    ) {
      rememberConsultationPick({ mode: command.mode, participants: named });
      return named;
    }
    setConsultationTarget({
      missing: [
        ...(command.unresolved ?? []),
        ...command.participants
          .filter((item) => !named.includes(item))
          .map((item) => item.instanceId + "/" + item.model),
      ],
      mode: command.mode,
      seed: named,
      anchor:
        composerFormRef.current?.querySelector("[data-chat-provider-model-picker]") ??
        composerFormRef.current,
    });
    return null;
  });

  const composerBelongsToThread = (threadRef: ScopedThreadRef) =>
    threadRef.environmentId === environmentId && threadRef.threadId === activeThreadId;

  useImperativeHandle(
    composerRef,
    () => ({
      focusAtEnd: () => {
        composerEditorRef.current?.focusAtEnd();
      },
      focusAt: (cursor: number) => {
        composerEditorRef.current?.focusAt(cursor);
      },
      addDroppedFiles: addComposerAttachmentsAndFocus,
      acceptsNewAttachments: true,
      attachFilesToThread: (threadRef, files, options) => {
        if (!composerBelongsToThread(threadRef)) return null;
        const draftKey = attachmentTargetKeyRef.current;
        return stageComposerAttachments(files, options).then(({ inserted, staged }) => {
          // Intake can finish after a switch to another chat; leave that chat's caret alone.
          const sameDraft =
            composerMountedRef.current && attachmentTargetKeyRef.current === draftKey;
          if (!inserted && sameDraft && options?.focus !== false) focusComposer();
          return staged > 0;
        });
      },
      getAttachmentTargetKey: () => attachmentTargetKeyRef.current,
      attachmentLimitFor: (threadRef, file) => {
        if (!composerBelongsToThread(threadRef)) return null;
        // Images are compressed during intake, so only the app ceiling applies before reading.
        if (classifyComposerAttachmentFile(file) !== "file") {
          return { maxBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES, indirectRoute: null };
        }
        return fileStagingLimit === null
          ? { error: gt`This server does not support file attachments.` }
          : { maxBytes: fileStagingLimit, indirectRoute: indirectUploadRoute };
      },
      attachLocalFilePathToThread: (threadRef, path) => {
        if (!composerBelongsToThread(threadRef)) return null;
        // The caller can upload instead, so the backend must be known to share this disk.
        if (resolveFolderTarget(false) === "remote") return Promise.resolve(false);
        const draftKey = attachmentTargetKeyRef.current;
        return pendingDraftWork.stageAttachment(draftKey, async () => {
          const result = await insertLocalFileFallbackPathsStable([{ path, fallbackError: "" }], {
            originTargetKey: draftKey,
          });
          return result.insertedCount > 0;
        });
      },
      addDroppedFolders: addComposerFoldersStable,
      hasPendingAttachments: () =>
        countPreparingComposerImages(attachmentTargetKey) > 0 ||
        pendingDraftWork.has(attachmentTargetKey),
      insertTextAtEnd: insertComposerTextAtEndStable,
      pasteTextAtEnd: (clipboardData, options) => {
        if (!canInsertComposerText) return false;
        const shortcutArmed = consumePasteAsTextShortcut(pasteAsTextShortcutUntilRef);
        const bypassAutoAttachment = options.bypassAutoAttachment || shortcutArmed;
        const routed = routeComposerPasteStable(
          clipboardData,
          bypassAutoAttachment,
          (plainTextOnly) => readPastedComposerClipboard(clipboardData, plainTextOnly),
          { appendAtEnd: true, trusted: options.trusted },
        );
        if (routed.handled) return true;
        const paste = routed.paste;
        if (composerEditorRef.current?.pasteAtCodeBlockEnd(readPastedPlainText(clipboardData)))
          return true;
        const promptLength = promptRef.current.length;
        if (
          !paste.hasCopiedContext &&
          foldPastedText(paste.text, bypassAutoAttachment, {
            start: promptLength,
            end: promptLength,
          })
        ) {
          focusComposer();
          return true;
        }
        return insertComposerTextAtEndStable(paste.text, { clipboardPaste: paste });
      },
      citeAssistantText: (citation, sourceAnchor) =>
        insertComposerTextStable(
          formatAssistantCitationForComposer(citation, citation.comment),
          "cursor",
          {
            ensureLeadingBoundary: true,
            ...(sourceAnchor ? { citationCommentAnchor: sourceAnchor } : {}),
          },
        ),
      replyToResponse: (response) => {
        // An open question owns the composer, and its answer would not carry the reply.
        if (pendingUserInputs.length > 0 || projectSelectionRequired) return false;
        setComposerDraftReplyTo(composerDraftTarget, response);
        focusComposer();
        return true;
      },
      openModelPicker: openModelPickerStable,
      stepReasoningEffort: (direction) => {
        if (noProviderAvailable || pendingUserInputs.length > 0 || isEditingQueuedMessage) {
          return;
        }
        const change = getComposerReasoningStep(
          {
            provider: selectedProvider,
            instanceId: selectedInstanceId,
            model: selectedModel,
            models: selectedProviderModels,
            modelOptions: composerModelOptions?.[selectedInstanceId],
            reportedModelSelection,
            prompt: promptRef.current,
            cursor: readComposerSnapshotStable().expandedCursor,
            planModeEnabled: settings.planModeEnabled,
            direction,
          },
          m,
        );
        if (!change) return;
        useComposerDraftStore
          .getState()
          .setProviderModelOptions(composerDraftTarget, selectedProvider, change.modelOptions, {
            instanceId: selectedInstanceId,
            model: selectedModel,
            persistSticky: true,
          });
        applyThreadModelPick(composerDraftTarget);
        if (change.prompt !== promptRef.current) {
          applyPromptReplacementStable(0, promptRef.current.length, change.prompt, {
            expandedCursorAfterReplace: change.cursor,
          });
        }
      },
      runFastModeCommand: (command) => {
        if (noProviderAvailable || pendingUserInputs.length > 0 || isEditingQueuedMessage) {
          return false;
        }
        const modelOptions = getComposerFastModeChange({
          provider: selectedProvider,
          model: selectedModel,
          models: selectedProviderModels,
          modelOptions: composerModelOptions?.[selectedInstanceId],
          planModeEnabled: settings.planModeEnabled,
          command,
        });
        if (!modelOptions) return false;
        useComposerDraftStore
          .getState()
          .setProviderModelOptions(composerDraftTarget, selectedProvider, modelOptions, {
            instanceId: selectedInstanceId,
            model: selectedModel,
            persistSticky: true,
          });
        applyThreadModelPick(composerDraftTarget);
        return true;
      },
      toggleModelPicker: () => {
        if (isComposerModelPickerOpen) {
          setIsComposerModelPickerOpen(false);
        } else {
          openModelPickerStable();
        }
      },
      openCrossCheck: openCrossCheckStable,
      resolveConsultation: resolveConsultationStable,
      openControl: (command) => {
        if (composerBlurFrameRef.current !== null) {
          window.cancelAnimationFrame(composerBlurFrameRef.current);
          composerBlurFrameRef.current = null;
        }
        flushSync(() => setIsComposerFocused(true));
        const shell = composerFormRef.current?.closest('[data-slot="composer-shell"]');
        const trigger = Array.from(
          shell?.querySelectorAll<HTMLButtonElement>(
            `button[data-composer-shortcut~="${command}"]:not(:disabled)`,
          ) ?? [],
        ).find(
          (element) =>
            !element.closest("[inert]") && element.checkVisibility({ visibilityProperty: true }),
        );
        if (!trigger) {
          if (command === "composer.fanOut" && !workDepth && fanOutAvailable) {
            closeOpenPopups();
            openFanOutPanelStable();
          }
          return;
        }
        if (trigger.getAttribute("aria-expanded") !== "true") closeOpenPopups();
        trigger.focus({ preventScroll: true });
        if (command === "composer.mode") markOpenToPermissions(trigger);
        if (command === "composer.effort") markOpenToEffort(trigger);
        trigger.click();
      },
      compactContext: compactThreadContextStable,
      isModelPickerOpen: () => isComposerModelPickerOpen,
      requestStop: () => {
        const stop = (isComposerCollapsedMobile ? collapsedStopRef : footerStopRef).current;
        stop?.requestStop();
        return stop !== null;
      },
      respondToShownApproval: (action, options) => {
        if (!shownApproval?.requestId || hiddenThread) return false;
        const card = composerFormRef.current?.querySelector<HTMLElement>("[data-approval-card]");
        if (!card || card.closest("[inert]")) return false;
        if (options?.repeat) return true;
        const button = card.querySelector<HTMLButtonElement>(
          `button[data-approval-action="${action}"]:not(:disabled)`,
        );
        button?.click();
        return true;
      },
      isCaretAtStart: () => {
        const range = composerEditorRef.current?.readSelectionRange();
        return range !== undefined && range.start === 0 && range.end === 0;
      },
      readSnapshot: () => {
        return readComposerSnapshotStable();
      },
      resetCursorState: (options?: {
        cursor?: number;
        prompt?: string;
        detectTrigger?: boolean;
      }) => {
        const promptForState = options?.prompt ?? promptRef.current;
        const cursor = clampCollapsedComposerCursor(promptForState, options?.cursor ?? 0);
        setComposerHighlightedItemId(null);
        setComposerCursor(cursor);
        resetComposerTrigger(
          options?.detectTrigger
            ? detectComposerTrigger(
                promptForState,
                expandCollapsedComposerCursor(promptForState, cursor),
              )
            : null,
        );
      },
      addTerminalContext: (selection: TerminalContextSelection) => {
        if (!activeThread) return;
        const snapshot = readComposerSnapshotStable();
        const context = {
          id: randomUUID(),
          threadId: activeThread.id,
          createdAt: new Date().toISOString(),
          ...selection,
        };
        const insertion = insertInlineContextReference(
          snapshot.value,
          snapshot.expandedCursor,
          terminalContextReference(context),
        );
        const nextCollapsedCursor = collapseExpandedComposerCursor(
          insertion.prompt,
          insertion.cursor,
        );
        const inserted = insertComposerDraftTerminalContext(
          composerDraftTarget,
          insertion.prompt,
          context,
          composerTerminalContexts.length,
        );
        if (!inserted) return;
        promptRef.current = insertion.prompt;
        setComposerCursor(nextCollapsedCursor);
        setComposerTrigger(detectComposerTrigger(insertion.prompt, insertion.cursor));
        window.requestAnimationFrame(() => {
          composerEditorRef.current?.focusAt(nextCollapsedCursor);
        });
      },
      getSendContext: () => ({
        shownPendingApprovalIds: pendingApprovals
          .map((approval) => approval.requestId)
          .filter((requestId) => !heldRequestIds.has(requestId)),
        shownApprovalId: shownApproval?.requestId ?? null,
        prompt: promptRef.current,
        // An open question's attachments belong to its answer, not to this message.
        images: questionAttachmentTarget ? composerDraft.images : composerImagesRef.current,
        files: questionAttachmentTarget ? composerDraft.files : composerFilesRef.current,
        terminalContexts: composerTerminalContextsRef.current,
        previewAnnotations: composerPreviewAnnotations,
        reviewComments: composerReviewComments,
        threadContexts: composerThreadContexts,
        environmentContexts: composerEnvironmentContexts,
        fanOutLineup,
        depth,
        selectedPromptEffort,
        selectedModelSelection,
        multipleModelSelections: routeKind === "draft" ? multipleModelSelections : null,
        providerAvailable:
          multipleModelSelections !== null ||
          (!noProviderAvailable && providerSendBlockReason === null),
        selectedProvider,
        selectedModel,
        selectedProviderModels,
        interactionMode,
        interactionModeEnabled: planModeUiEnabled,
      }),
      setMultipleModelSelections,
      validateProviderInput: (providerInput: string) => {
        const validationMessage = getComposerSubmissionValidationMessage(
          {
            prompt: promptRef.current,
            providerInput,
            submissionTarget: "provider-turn",
          },
          m,
        );
        providerInputRejectedRef.current = validationMessage !== null;
        setProviderInputSubmissionError(
          validationMessage === null
            ? null
            : {
                message: validationMessage,
                inputs: [
                  composerPreviewAnnotations,
                  composerReviewComments,
                  composerTerminalContexts,
                  promptRef.current,
                  selectedModel,
                  selectedPromptEffort,
                  selectedProvider,
                ] as const,
              },
        );
        return validationMessage === null;
      },
    }),
    [
      activeThread,
      activeThreadId,
      addComposerAttachments,
      stageComposerAttachments,
      fileStagingLimit,
      indirectUploadRoute,
      gt,
      addComposerFoldersStable,
      canInsertComposerText,
      foldPastedText,
      composerDraftTarget,
      composerModelOptions,
      isEditingQueuedMessage,
      composerCursor,
      activePendingProgress,
      pendingApprovals,
      heldRequestIds,
      hiddenThread,
      shownApproval?.requestId,
      composerTerminalContexts,
      insertComposerDraftTerminalContext,
      setComposerDraftReplyTo,
      insertComposerTextStable,
      insertComposerTextAtEndStable,
      promptRef,
      composerImagesRef,
      composerFilesRef,
      composerTerminalContextsRef,
      composerPreviewAnnotations,
      composerReviewComments,
      composerDraft.images,
      composerDraft.files,
      questionAttachmentTarget,
      composerThreadContexts,
      composerEnvironmentContexts,
      fanOutLineup,
      fanOutAvailable,
      workDepth,
      openFanOutPanelStable,
      depth,
      focusComposer,
      environmentId,
      primaryEnvironmentId,
      pendingUserInputs.length,
      projectSelectionRequired,
      applyPromptReplacementStable,
      isComposerModelPickerOpen,
      openModelPickerStable,
      openCrossCheckStable,
      resolveConsultationStable,
      readComposerSnapshotStable,
      resetComposerTrigger,
      setComposerTrigger,
      selectedModel,
      selectedInstanceId,
      reportedModelSelection,
      settings.planModeEnabled,
      selectedModelSelection,
      multipleModelSelections,
      setMultipleModelSelections,
      routeKind,
      noProviderAvailable,
      providerSendBlockReason,
      selectedPromptEffort,
      selectedProvider,
      selectedProviderModels,
      interactionMode,
      planModeUiEnabled,
      compactThreadContextStable,
      isComposerCollapsedMobile,
      routeComposerPasteStable,
    ],
  );

  // Built outside the form's JSX so typing, which rebuilds that JSX, leaves them cached.
  const composerAttachmentMediaRow =
    !isComposerCollapsedMobile &&
    (uncommittedSnapShotIds.length > 0 ||
      composerVideos.length > 0 ||
      standaloneComposerImages.length > 0 ||
      preparingComposerImages.length > 0) ? (
      <ComposerAttachmentMediaRow
        images={composerImages}
        expandedImages={standaloneComposerImages}
        preparingImages={preparingComposerImages}
        videos={composerVideos}
        pendingSnapShotAnimations={pendingSnapShotAnimations}
        pendingSnapShotIds={pendingSnapShotIds}
        uncommittedSnapShotIds={uncommittedSnapShotIds}
        nonPersistedImageIds={nonPersistedComposerImageIds}
        snapShotAnimations={settings.snapShotAnimations}
        supportsAttachmentUploads={supportsAttachmentUploads}
        maxFileAttachmentBytes={maxFileAttachmentBytes}
        environmentId={environmentId}
        attachmentDraftTarget={attachmentDraftTarget}
        canOperateThread={canOperateThread}
        onCopySnapshot={copyComposerSnapshotStable}
        onSaveImageEdit={saveComposerImageEditStable}
        onExpandImage={onExpandImage}
        onFileOpen={onFileOpen}
        onRemoveImage={removeComposerImage}
        onRemoveFile={removeComposerFileFromDraft}
      />
    ) : null;
  const composerAttachmentFileList =
    !isComposerCollapsedMobile && composerOtherFiles.length > 0 ? (
      <ComposerAttachmentFileList
        files={composerOtherFiles}
        resolvedTheme={resolvedTheme}
        supportsAttachmentUploads={supportsAttachmentUploads}
        maxFileAttachmentBytes={maxFileAttachmentBytes}
        fileStagingLimit={fileStagingLimit}
        environmentId={environmentId}
        attachmentDraftTarget={attachmentDraftTarget}
        canOperateThread={canOperateThread}
        onPreviewFile={setPreviewFileId}
        onRemoveFile={removeComposerFileFromDraft}
      />
    ) : null;
  const attachDisabledReason =
    fileStagingLimit !== null && !showComposerAttachAction
      ? supportsQuestionAttachments
        ? gt`This question only accepts the listed choices`
        : gt`Attachments aren't available for this question`
      : null;
  const composerAttachButton =
    fileStagingLimit !== null ? (
      <ComposerAttachButton
        disabledReason={attachDisabledReason}
        onOpenPicker={() => composerAttachInputRef.current?.click()}
        onPickFolder={canPickLocalFolder ? pickComposerFolderStable : undefined}
        onAddSecret={canStorePastedSecrets ? () => openAddSecret() : undefined}
      />
    ) : null;
  const fanOutBlockedReason =
    fanOutLineup === null
      ? gt`Fan-out isn't available with this model or thread`
      : !canOperateThread
        ? gt`This connection can only view this thread.`
        : pendingUserInputs.length > 0
          ? gt`Answer the question first`
          : draftRunsLocally || parseConsultationCommand(prompt) !== null
            ? gt`This command can't fan out`
            : null;
  const fanOutControl = {
    lineup: draftLineup,
    armed: sendsFanOut,
    blockedReason: fanOutBlockedReason,
    open: fanOutPanelOpen,
    onOpenChange: onFanOutPanelOpenChangeStable,
    onArmedChange: onFanOutArmedChangeStable,
    onChange: setFanOutLineupStable,
    environmentId,
    projectId: activeProjectId,
  };
  const workControls = workDepth ? (
    <ComposerWorkControls
      ref={setWorkControlsElement}
      anchor={composerSurfaceRef}
      step={isComposerCollapsedMobile ? 2 : workControlsStep}
      size={isComposerCollapsedMobile || isNarrowComposer ? "xs" : "sm"}
      hidden={hiddenThread}
      fanOut={fanOutControl}
      depth={{
        selection: depthSelection,
        edited: composerDraft.depth,
        settings: settings.depthPolicy,
        job: workJob ?? null,
        onChange: setDepthStable,
        environmentId,
        threadId: activeThreadId,
      }}
    />
  ) : null;
  // Resolved outside the footer's JSX: inline, the prompt becomes a dependency of the whole footer and every typed character rebuilds it.
  const alternateSendShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "composer.sendAlternate",
    {
      context: {
        composerFocus: true,
        draftThreadRoute: isUnsentDraft,
        turnRunning: true,
        composerRequiresModifier: composerRequiresModifier(settings.sendShortcut, prompt),
      },
    },
  );
  const promptHasText = prompt.trim().length > 0;
  const stopShortcutLabel = backgroundThread
    ? null
    : shortcutLabelForCommand(keybindings, "thread.stop", {
        context: { composerEmpty: true, turnRunning: true },
      });
  const approveShortcutLabel = backgroundThread
    ? null
    : shortcutLabelForCommand(keybindings, "composer.approve");
  const declineShortcutLabel = backgroundThread
    ? null
    : shortcutLabelForCommand(keybindings, "composer.decline");
  const composerForm = (
    <form
      ref={composerFormRef}
      onSubmit={submitComposerStable}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          composerSendHeld &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          cancelHeldSend();
        }
      }}
      onFocusCapture={(event) => {
        const activeElement = event.target;
        if (
          activeElement instanceof Element &&
          activeElement.closest('[data-testid="composer-editor"]')
        ) {
          onTypingGuardFocus();
        }
        if (composerControlsCollapsed && isInsideRestingComposerControlScope(activeElement)) {
          return;
        }
        if (isInsideCollapsedComposerControls(activeElement)) {
          return;
        }
        if (composerBlurFrameRef.current !== null) {
          window.cancelAnimationFrame(composerBlurFrameRef.current);
          composerBlurFrameRef.current = null;
        }
        setIsComposerFocused(true);
      }}
      onBlurCapture={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('[data-testid="composer-editor"]')
        ) {
          pendingPromptHistoryRef.current = null;
          onTypingGuardBlur();
        }
        scheduleComposerCollapseCheck();
      }}
      onDragEnterCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        composerMentionDragHandlers.onDragEnter(event);
      }}
      onDragOverCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        composerMentionDragHandlers.onDragOver(event);
      }}
      onDragLeaveCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        onComposerMentionDragLeaveCapture(event);
      }}
      onDropCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        composerMentionDragHandlers.onDrop(event);
      }}
      className="mx-auto w-full min-w-0 max-w-(--chat-content-max-width)"
      data-chat-composer-form="true"
      {...threadContextDropTargetProps()}
    >
      {props.onCrossCheckPick ? (
        <CrossCheckPicker
          target={crossCheckTarget}
          onClose={closeCrossCheckStable}
          environmentId={environmentId}
          workspaceCwd={gitCwd}
          instanceEntries={providerInstanceEntries}
          modelOptionsByInstance={modelOptionsByInstance}
          keybindings={keybindings}
          terminalOpen={terminalOpen}
          planModeEnabled={settings.planModeEnabled}
          threadSelection={selectedModelSelection}
          threadRuntimeMode={runtimeMode}
          onOpenProviderSetup={onOpenProviderSetup}
          getModelDisabledReason={getModelDisabledReason}
          onPick={props.onCrossCheckPick}
        />
      ) : null}
      {props.onConsultationPick ? (
        <ConsultationPicker
          target={consultationTarget}
          onClose={closeConsultationStable}
          environmentId={environmentId}
          workspaceCwd={gitCwd}
          instanceEntries={providerInstanceEntries}
          modelOptionsByInstance={modelOptionsByInstance}
          keybindings={keybindings}
          terminalOpen={terminalOpen}
          planModeEnabled={settings.planModeEnabled}
          threadSelection={selectedModelSelection}
          onOpenProviderSetup={onOpenProviderSetup}
          onPick={props.onConsultationPick}
        />
      ) : null}
      <ComposerBanner.Dock>
        <ComposerBanner.Column>
          <ComposerBannerStack items={shelfItems} />
          {shownApproval ? (
            <ComposerBanner.Attachment>
              <ComposerBanner.Root
                data-chat-composer-top-drawer="true"
                variant="warning"
                density="spacious"
                // Only the card's header is tinted.
                className={cn(
                  "[--chat-composer-attached-tint:transparent]",
                  approvalArrived && CARD_ARRIVAL_CLASS,
                )}
              >
                <ApprovalDock
                  environmentId={environmentId}
                  approvals={shownApprovals}
                  shownRequestId={shownApproval.requestId}
                  besideQuestion={pendingUserInputs.length > 0}
                  onShowRequest={showRequest}
                  hostLabel={hostLabel}
                  threadFolder={threadFolder}
                  respondingRequestIds={respondingRequestIds}
                  blocked={approvalBlock}
                  error={approvalErrors.get(shownApproval.requestId) ?? null}
                  sendLine={approvalLine}
                  onQueueInstead={canQueueInstead ? queueInstead : null}
                  onRespondToApproval={onRespondToApproval}
                  onFocusComposer={focusComposerAfterAnswer}
                  approveShortcut={approveShortcutLabel}
                  declineShortcut={declineShortcutLabel}
                />
              </ComposerBanner.Root>
            </ComposerBanner.Attachment>
          ) : null}
          {pendingUserInputs.length > 0 ? (
            <ComposerBanner.Attachment>
              <ComposerBanner.Root
                data-chat-composer-top-drawer="true"
                variant="info"
                className={cn(questionArrived && CARD_ARRIVAL_CLASS)}
              >
                {/* Shares the window's height with an approval card, so both stay in view. */}
                <div
                  className={cn(
                    shownApproval !== null &&
                      "max-h-[max(6rem,calc((100dvh-22rem)*0.6))] overflow-y-auto overscroll-contain [scrollbar-width:thin]",
                  )}
                >
                  <ComposerPendingUserInputPanel
                    activeRunId={activeThread?.runtime?.activeRunId ?? null}
                    pendingUserInputs={pendingUserInputs}
                    cwd={gitCwd ?? undefined}
                    threadRef={routeThreadRef}
                    disabled={!canOperateThread}
                    respondingRequestIds={
                      activePendingIsResponding && activePendingUserInput
                        ? [...respondingRequestIds, activePendingUserInput.requestId]
                        : respondingRequestIds
                    }
                    answers={activePendingDraftAnswers}
                    questionIndex={activePendingQuestionIndex}
                    attachmentBlockReason={attachmentBlockReason}
                    sendSkipsQuestion={sendSkipsQuestion}
                    onQueueInstead={canQueueInstead ? queueInstead : null}
                    onToggleOption={onSelectActivePendingUserInputOption}
                    onChangeCustomAnswer={onChangeActivePendingUserInputCustomAnswer}
                    onPasteFiles={addQuestionAttachmentsStable}
                    onSelectQuestion={onSelectActivePendingUserInputQuestion}
                    onAdvance={onAdvanceActivePendingUserInput}
                    onDismiss={onDismissActivePendingUserInput}
                  />
                </div>
              </ComposerBanner.Root>
            </ComposerBanner.Attachment>
          ) : null}
          {showPlanBanner ? (
            <ComposerBanner.Attachment>
              <ComposerBanner.Root data-chat-composer-top-drawer="true" variant="info">
                <ComposerPlanFollowUpBanner
                  key={activeProposedPlan.id}
                  planTitle={proposedPlanTitle(activeProposedPlan.planMarkdown) ?? null}
                />
              </ComposerBanner.Root>
            </ComposerBanner.Attachment>
          ) : null}
        </ComposerBanner.Column>
        <ComposerStashBadge
          count={stashQueue.length}
          menuOpen={isStashMenuOpen}
          pulseKey={stashPulseKey}
          onToggleMenu={toggleStashMenuStable}
        />
      </ComposerBanner.Dock>
      {showComposerAttachAction ? (
        <ComposerAttachInput
          ref={composerAttachInputRef}
          onPickFiles={addComposerAttachmentsAndFocus}
        />
      ) : null}
      <div className="relative">
        <div
          data-chat-composer-main-surface="true"
          className={composerMainSurfaceClassName(composerProviderState.composerFrameClassName)}
          ref={composerMainSurfaceRef}
          data-inline-resting-controls="true"
        >
          <div
            ref={composerSurfaceRef}
            data-chat-composer-surface="true"
            data-chat-composer-mobile-collapsed={isComposerCollapsedMobile ? "true" : "false"}
            className={cn(
              "rounded-2xl transition-[background-color] duration-200",
              "in-data-[thread-context-over]:bg-accent/45 in-data-[thread-context-over]:ring-1 in-data-[thread-context-over]:ring-inset in-data-[thread-context-over]:ring-primary/70",
              isDragOverComposer ? "bg-accent/45 ring-1 ring-inset ring-primary/70" : null,
              projectSelectionRequired ? "opacity-75" : null,
              composerProviderState.composerSurfaceClassName,
            )}
          >
            {showCollapsedMobilePromptRow ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <button
                  type="button"
                  data-chat-composer-transition-prompt="true"
                  className={cn(
                    "min-w-0 flex-1 truncate bg-transparent p-0 text-left text-sm focus:outline-none",
                    prompt.trim() ? "text-foreground" : "text-placeholder",
                  )}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={expandMobileComposerStable}
                  aria-label={gt`Expand composer`}
                >
                  {prompt.trim() ? (
                    <CollapsedComposerPromptPreview
                      prompt={prompt}
                      skills={selectedProviderSkills}
                      contextRecords={composerContextRecords}
                      theme={resolvedTheme}
                    />
                  ) : showProviderUnavailable ? (
                    gt`Enable a provider in Settings`
                  ) : prompt.length === 0 && offeredPromptSuggestion !== null ? (
                    <span dir="auto" className="block truncate text-start">
                      {offeredPromptSuggestion}
                    </span>
                  ) : (
                    gt`Ask anything...`
                  )}
                </button>
                {collapsedComposerImagePreviews}
                <CollapsedComposerStopAction
                  key={`${environmentId}:${activeThreadId ?? "new"}`}
                  canOperateThread={canOperateThread}
                  canInterrupt={canInterrupt}
                  stopShortcutLabel={stopShortcutLabel}
                  runId={activeThread?.runtime?.activeRunId ?? null}
                  hasSendableContent={hasMessageToSend}
                  isEditingQueuedMessage={isEditingQueuedMessage}
                  onInterrupt={handleInterruptPrimaryActionStable}
                  stopRef={collapsedStopRef}
                >
                  <button
                    type="button"
                    data-chat-composer-transition-actions="true"
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-message-action text-message-action-foreground hover:bg-message-action-hover disabled:opacity-64"
                    disabled={collapsedComposerPrimaryActionDisabled}
                    aria-label={readCollapsedPrimaryActionLabel()}
                    aria-busy={composerSendHeld || isSendBusy || undefined}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (showResumeAction) onResume();
                      else if (props.resumeCompactionTokens !== null && !props.keepFullHistory)
                        expandMobileComposer();
                      else submitComposer();
                    }}
                  >
                    {composerSendHeld || isSendBusy ? (
                      <Spinner size="sm" aria-hidden="true" />
                    ) : showResumeAction ? (
                      <PlayIcon className="size-4 fill-current" aria-hidden="true" />
                    ) : (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M8 3L8 13M8 3L4 7M8 3L12 7"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </button>
                </CollapsedComposerStopAction>
              </div>
            ) : null}

            <div
              ref={(node) => {
                setComposerMenuAnchor(node);
                const stopObserving = observeWrappedPrompt(node);
                return () => {
                  setComposerMenuAnchor(null);
                  stopObserving?.();
                };
              }}
              data-chat-composer-body="true"
              className={cn(
                "relative px-4 pb-2",
                isNarrowComposer ? "pt-3.5" : "pt-4",
                isComposerCollapsedMobile && "hidden",
              )}
            >
              {isStashMenuOpen && !composerMenuOpen && (
                <ComposerCommandMenuLayer anchor={composerMenuAnchor} canOverflowTop>
                  <ComposerStashMenu
                    environmentId={environmentId}
                    composerFormRef={composerFormRef}
                    entries={stashQueue}
                    stashShortcutLabel={shortcutLabelForCommand(keybindings, "composer.stash", {
                      context: {
                        terminalFocus: false,
                        terminalOpen,
                        modelPickerOpen: false,
                      },
                    })}
                    onRestore={restoreStashEntryStable}
                    onDelete={deleteStashEntryStable}
                    onClose={closeStashMenu}
                  />
                </ComposerCommandMenuLayer>
              )}

              <div role="status" aria-atomic="true" className="sr-only">
                {composerSuggestionsVisible && composerMenuItems.length === 0
                  ? isComposerMenuLoading
                    ? composerTriggerKind === "pull-request"
                      ? gt`Finding pull request...`
                      : composerTriggerKind === "skill" || composerTriggerKind === "slash-command"
                        ? gt`Searching workspace skills...`
                        : gt`Searching workspace files...`
                    : composerMenuEmptyState
                  : ""}
              </div>
              <DeferredComposerCommandMenuLayer
                open={composerSuggestionsVisible}
                anchor={composerMenuAnchor}
                placement="floating"
              >
                <ComposerCommandMenu
                  listId={composerSuggestionListId}
                  composerFormRef={composerFormRef}
                  items={composerMenuItems}
                  resolvedTheme={resolvedTheme}
                  isLoading={isComposerMenuLoading}
                  triggerKind={composerTriggerKind}
                  sectioned={composerMenuSectioned}
                  emptyStateText={composerMenuEmptyState}
                  activeItemId={activeComposerMenuItem?.id ?? null}
                  onHighlightedItemChange={onComposerMenuItemHighlightedStable}
                  onSelect={onSelectComposerItemStable}
                  onDismiss={onDismissComposerMenuStable}
                />
              </DeferredComposerCommandMenuLayer>

              {showFanOutChip ? (
                <div className="mb-2 flex min-w-0">
                  <FanOutChip {...fanOutControl} anchor={composerSurfaceRef} />
                </div>
              ) : null}

              <div className="contents">
                {!isComposerCollapsedMobile && queuedTiles && queuedTiles.length > 0 && (
                  <ComposerQueuedAttachmentRow
                    attachments={queuedTiles}
                    onRemove={onRemoveEditingQueuedAttachment}
                  />
                )}
                {composerAttachmentMediaRow}
                {composerAttachmentFileList}
              </div>

              <div
                className={cn(
                  "relative transition-opacity duration-150",
                  composerSendHeld && "opacity-65",
                )}
              >
                {previewFile ? (
                  <ComposerFilePreviewDialog
                    file={previewFile}
                    onRemove={removeComposerFileFromDraft}
                    onPreviewFileIdChange={setPreviewFileId}
                  />
                ) : null}
                <div>
                  <ComposerContextActionsContext value={composerContextActions}>
                    <ComposerPromptEditor
                      draftKey={composerDraftTargetKey}
                      // Switching threads lands focus here, so the label names the thread.
                      ariaLabel={
                        activeThread
                          ? gt`Message ${{ title: activeThread.title }}`
                          : gt({ context: "noun, label of the message input" })`Message`
                      }
                      suggestionListId={composerSuggestionListId}
                      activeSuggestionId={
                        composerSuggestionListVisible && activeComposerMenuItem
                          ? composerSuggestionOptionId(
                              composerSuggestionListId,
                              activeComposerMenuItem.id,
                            )
                          : undefined
                      }
                      editorRef={composerEditorRef}
                      richTextEnabled={settings.composerRichTextEnabled}
                      isPathQueryActive={isPathQueryActiveStable}
                      value={prompt}
                      cursor={composerCursor}
                      contextRecords={composerContextRecords}
                      buildContextClipboardFragment={buildContextClipboardFragmentStable}
                      importContextFragment={importContextFragmentStable}
                      skills={selectedProviderSkills}
                      onChange={onPromptChangeStable}
                      onCommandKeyDown={onComposerCommandKeyStable}
                      onPageScrollKeyDown={onPageScrollKeyDown}
                      onPageScrollKeyUp={onPageScrollKeyUp}
                      onPageScrollRelease={onPageScrollRelease}
                      onCitationSubmitAndSend={submitCitationAndSendStable}
                      onCitationDraftSave={saveCitationDraftToPromptStable}
                      onPaste={onComposerPasteStable}
                      placeholder={
                        sendAnswersRequests
                          ? sendState === "blocked"
                            ? m(DEFAULT_COMPOSER_PLACEHOLDER)
                            : sendState === "feedback"
                              ? gt`Send feedback to decline this request`
                              : gt`Send a message to decline and redirect the agent`
                          : showPlanFollowUpPrompt && activeProposedPlan
                            ? gt`Add feedback to refine the plan, or leave this blank to implement it`
                            : projectSelectionRequired
                              ? gt`Choose a project above to start a thread`
                              : showProviderUnavailable
                                ? gt`Enable a provider in Settings to send a message`
                                : (offeredPromptSuggestion ?? m(DEFAULT_COMPOSER_PLACEHOLDER))
                      }
                      placeholderSuffix={
                        offeredPromptSuggestion !== null ? (
                          // The placeholder ignores pointer events so clicks reach the editor; only this hint opts back in.
                          <button
                            type="button"
                            tabIndex={-1}
                            aria-label={gt`Use suggested prompt`}
                            className="pointer-events-auto relative ms-2 -top-px inline-flex cursor-pointer rounded pointer-coarse:after:absolute pointer-coarse:after:left-1/2 pointer-coarse:after:top-1/2 pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 pointer-coarse:after:-translate-x-1/2 pointer-coarse:after:-translate-y-1/2 [&:hover_kbd]:text-foreground"
                            onPointerDown={(event) => event.preventDefault()}
                            onClick={() => {
                              const accepted = promptSuggestionToAccept(
                                offeredPromptSuggestion,
                                promptRef.current,
                              );
                              if (accepted !== null) applyPromptReplacementStable(0, 0, accepted);
                            }}
                          >
                            <span className="pointer-coarse:hidden">
                              <Kbd dir="ltr" variant="outline">
                                ⇥ Tab
                              </Kbd>
                            </span>
                            <span
                              aria-hidden="true"
                              className="hidden h-5 items-center justify-center rounded-full border border-foreground/15 px-1.5 text-muted-foreground pointer-coarse:inline-flex"
                            >
                              <ArrowRightIcon className="size-3.5" />
                            </span>
                          </button>
                        ) : undefined
                      }
                      disabled={projectSelectionRequired}
                    />
                  </ComposerContextActionsContext>
                </div>
              </div>
            </div>

            {keys.length > 0 ? (
              <div className="px-3 pb-2">
                <PastedSecretChips
                  items={keys}
                  savedNames={savedNames}
                  busy={savingKeys}
                  onRemove={removeKey}
                  onPlain={pastePlainKey}
                  onRename={renameKey}
                  onReplace={replaceKey}
                />
              </div>
            ) : null}
            <ComposerPromptLengthValidation
              message={providerInputSubmissionError?.message ?? composerSubmissionError}
            />

            {isComposerCollapsedMobile ? null : (
              <div
                data-chat-composer-footer="true"
                className={cn(
                  "flex min-w-0 items-center overflow-visible px-2 pb-2",
                  pendingUserInputs.length > 0 && "pt-2",
                )}
              >
                {composerAttachButton ? (
                  <div className={isNarrowComposer ? "me-1 shrink-0" : "me-2 shrink-0"}>
                    {composerAttachButton}
                  </div>
                ) : null}
                {workControls}
                {keys.length > 0 ? (
                  <Button
                    type="button"
                    size="xs"
                    disabled={duplicateNames || !canStorePastedSecrets || savingKeys}
                    onClick={() => secureKeysStable()}
                  >
                    {keys.length === 1
                      ? gt`Secure key`
                      : gt`Secure all (${{ count: keys.length }})`}
                  </Button>
                ) : null}
                <div
                  data-chat-composer-actions="right"
                  className={cn(
                    "relative flex min-w-0 flex-1 items-center justify-end",
                    isNarrowComposer ? "gap-1.5" : "gap-2",
                  )}
                >
                  <div
                    ref={attachExpandedComposerControls}
                    data-chat-composer-controls="footer"
                    data-chat-composer-footer-controls="true"
                    className={cn(
                      "relative flex min-w-0 flex-1 items-center justify-end gap-0.5",
                      "[&>[data-chat-provider-model-picker]]:min-w-13 sm:[&>[data-chat-provider-model-picker]]:min-w-20 [&>button:has([data-composer-control-label])]:shrink-0",
                    )}
                  >
                    {composerControls}
                  </div>
                  <div
                    data-chat-composer-transition-actions="true"
                    className={cn(
                      "flex shrink-0 items-center",
                      isNarrowComposer ? "gap-1.5" : "gap-2",
                    )}
                  >
                    <ApprovalSendContext value={sendState}>
                      <ComposerFooterPrimaryActions
                        // Stop state belongs to one thread; the composer stays mounted across threads.
                        key={`${environmentId}:${activeThreadId ?? "new"}`}
                        canOperateThread={canOperateThread}
                        isRunning={turnActive && !draftRunsLocally}
                        canInterrupt={canInterrupt}
                        runId={activeThread?.runtime?.activeRunId ?? null}
                        followUpBehavior={followUpBehavior}
                        canSteer={offerSteer}
                        alternateShortcutLabel={alternateSendShortcutLabel}
                        showPlanFollowUpPrompt={
                          pendingUserInputs.length === 0 && showPlanFollowUpPrompt
                        }
                        planFanOut={
                          fanOutLineup === null
                            ? null
                            : {
                                environmentId,
                                projectId: activeProjectId,
                                lineup: fanOutLineup,
                                lead: selectedModelSelection,
                              }
                        }
                        draftFansOutPlan={
                          showPlanFollowUpPrompt &&
                          fanOutLineup !== null &&
                          startsPlanFanOut(prompt, composerDraft.replyTo)
                        }
                        promptHasText={promptHasText || composerDraft.replyTo !== null}
                        stopShortcutLabel={stopShortcutLabel}
                        isSendBusy={isSendBusy}
                        isSendHeld={composerSendHeld}
                        sendDisabledReason={sendDisabledReason}
                        isEnvironmentUnavailable={
                          environmentUnavailable !== null ||
                          noProviderAvailable ||
                          projectSelectionRequired
                        }
                        isPreparingWorktree={isPreparingWorktree}
                        hasSendableContent={hasMessageToSend}
                        canResume={showResumeAction}
                        preserveComposerFocusOnPointerDown={isMobileViewport}
                        isEditingQueuedMessage={isEditingQueuedMessage}
                        onSubmitMessage={handleSubmitMessageStable}
                        onSubmitAlternate={handleSubmitAlternateStable}
                        onResume={onResume}
                        onInterrupt={handleInterruptPrimaryActionStable}
                        onFanOutPlan={onFanOutPlanStable}
                        stopRef={footerStopRef}
                        compactBeforeSendTokens={props.resumeCompactionTokens}
                        hideCompactToggle={false}
                        keepFullHistory={props.keepFullHistory}
                        onToggleKeepFullHistory={props.onToggleKeepFullHistory}
                      />
                    </ApprovalSendContext>
                  </div>
                </div>
              </div>
            )}
            {showInlineRestingControls ? (
              <div className="h-8">
                <div className="absolute bottom-2 inset-x-4 flex min-w-0 items-center">
                  <div data-composer-context-control className="flex shrink-0">
                    {workControls}
                  </div>
                  <div ref={setInlineRestingControlsHost} className="min-w-0 flex-1">
                    <div
                      ref={attachRestingComposerControls}
                      data-chat-composer-resting-controls="true"
                      aria-hidden={restingControlsVisible ? undefined : true}
                      inert={restingControlsVisible ? undefined : true}
                      className={cn(
                        "relative flex w-max min-w-0 max-w-full items-center gap-1 text-muted-foreground/70 [&_button]:text-xs! [&>button:has([data-composer-control-label])]:shrink-0",
                        !restingControlsVisible && "invisible",
                      )}
                    >
                      {composerControls}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </form>
  );
  return (
    <>
      {composerForm}
      {addingSecret ? (
        <AddSecretDialog
          environmentId={environmentId}
          takenNames={addingSecret.takenNames}
          onAdd={addSecret}
          close={() => setAddingSecret(null)}
        />
      ) : null}
      {addProviderRequest ? (
        <Suspense fallback={null}>
          <LazyComposerAddProviderDialog
            environmentId={addProviderRequest.environmentId}
            onClose={() =>
              setAddProviderRequest((current) => (current === addProviderRequest ? null : current))
            }
          />
        </Suspense>
      ) : null}
    </>
  );
});

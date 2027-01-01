// apps/mobile/src/features/threads/ThreadComposer.tsx
// presents the thread composer and native input actions

import { leadingBoundary } from "@456code/client-runtime/composer-editor/inline-context-references";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import type { ComposerTextPaste } from "../../native/T3ComposerEditor.types";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { parseFastModeCommand, resolveFastModeCommand } from "@456code/client-runtime/fast-mode";
import type { EnvironmentThreadShell } from "@456code/client-runtime/state/shell";
import { settlePromise, squashAtomCommandFailure } from "@456code/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { isSkillReloadCommand } from "@456code/client-runtime/providerSkills";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomValue } from "@effect/atom-react";
import { clampFileAttachmentUploadBytes } from "@456code/client-runtime/state/attachments";
import { pastedTextDisposition, replaceTextSelection } from "@456code/client-runtime/text-paste";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type { EnvironmentId, MessageId } from "@456code/contracts/baseSchemas";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
} from "@456code/contracts/chatAttachment";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import {
  isDelegatedAppThread,
  type OrchestrationV2ReportedFastMode,
} from "@456code/contracts/orchestrationV2";
import type { ProviderInteractionMode } from "@456code/contracts/providerPolicy";
import type { UsageLimitsReport } from "@456code/contracts/providerUsageLimits";
import type { ServerConfig as T3ServerConfig } from "@456code/contracts/server";

import {
  approximateTimeUntil,
  collectProviderUsageLimits,
  hasProviderUsageLimits,
  instanceLimitReadings,
  isUsageLimitsCommand,
  limitToWarnAbout,
} from "@456code/shared/usageLimits";
import { isCoralAutoResetOptionId } from "@456code/shared/coralModelSettings";
import { getProviderOptionCurrentLabel } from "@456code/shared/model";
import {
  getPromptControlledTraits,
  isReasoningControl,
} from "@456code/client-runtime/model-traits";
import { ComposerControls } from "../../fincke/composer-controls";
import { readyProposedPlan } from "@456code/client-runtime/proposed-plan";
import { canLeadFanOut } from "../../fincke/consultation";
import { fanOutAggressionLabel } from "@456code/client-runtime/fan-out";
import { ComposerWorkControls } from "../../fincke/ComposerWorkControls";
import { useDraftDepth } from "../../fincke/depth";
import type { DepthSheetParams } from "../../fincke/DepthSheet";
import { draftFanOutNote } from "../../fincke/fanOut";
import { FanOutChip } from "../../fincke/FanOutChip";
import { draftFanOutLineup } from "../../fincke/fanOutSend";
import type { FanOutSheetParams } from "../../fincke/FanOutSheet";
import { useFanOutModels } from "../../fincke/fanOutState";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { resolveEffortSlider } from "./thread-settings-options";
import { isForkComposerCommand } from "@456code/shared/composerTrigger";
import type { ApprovalSendEffect } from "@456code/client-runtime/state/approval-actions";
import type { RuntimeRequestId } from "@456code/contracts/baseSchemas";
import type { PendingApproval } from "@456code/client-runtime/work-log/thread-feed";
import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import type { ComponentProps, ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Keyboard, Platform, useWindowDimensions, View } from "react-native";
import { useNowMinuteMs } from "../../lib/clock";
import { composerImageGallery } from "../../lib/composerImageGallery";
import { filePreviewGallery } from "../../lib/filePreviewGallery";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
  composerAttachmentUploadsAtom,
} from "../../state/composer-attachment-uploads";
import Animated, {
  type AnimatedRef,
  FadeIn,
  FadeOut,
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
} from "react-native-reanimated";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  type ComposerDraftInsertion,
  captureComposerDraftInsertion,
  insertComposerDraftText,
  getComposerDraftSnapshot,
  rememberComposerDraftSelection,
  composerContextImportsAtom,
  getComposerDraftAfterSelection,
  useComposerDraft,
  useComposerDraftResetGeneration,
} from "../../state/use-composer-drafts";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  getQueuedRunEdit,
  keptQueuedEditAttachments,
  type QueuedRunEdit,
} from "../../state/queued-run-edit";
import {
  assistantCitationDraftWithinLimit,
  type ComposerDocumentAttachment,
} from "../../lib/composerContext";
import { useProject, useProjects, useVisibleThreadShells } from "../../state/entities";
import { useMentionableEnvironments } from "../../state/environments";
import { CORAL_TEXT_ONLY } from "../../state/use-composer-attachment-actions";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { useEnvironmentScopeDenied } from "../../state/session";
import { scopeProjectRef } from "@456code/client-runtime/environment";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import { ComposerAddSecretSheet } from "./ComposerAddSecretSheet";
import { useSecurePastedKeys } from "./useSecurePastedKeys";
import { pastedSecretReferenceFiles } from "@456code/client-runtime/secret-request";
import {
  ComposerAttachmentStrip,
  ComposerAttachmentThumbnail,
} from "../../components/ComposerAttachmentStrip";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import {
  COMPOSER_BOTTOM_GUTTER,
  COMPOSER_TRANSITION_DURATION_MS,
  ComposerSurface,
  INLINE_EDITOR_MIN_WIDTH,
  useComposerChrome,
  useCompactComposerEditor,
} from "../../components/ComposerSurface";
import { fileRoutePathSegments } from "../files/filePath";
import { ComposerActionButton, ComposerInlineControl } from "../../components/ComposerToolbar";
import { formatTokens } from "@456code/shared/usageFormat";
import { ComposerModelControl } from "../../components/ComposerModelControl";
import {
  composerStripAttachments,
  type DraftComposerFileAttachment,
  type ComposerMediaSource,
} from "../../lib/composerImages";
import { composerAttachmentUploadKey } from "../../lib/composerAttachmentUploadQueue";
import {
  buildModelOptions,
  isModelSelectionUnavailable,
  serverConfigForCwd,
} from "../../lib/modelOptions";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";
import type { RemoteClientConnectionState } from "../../lib/connection";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { Menu } from "../../components/ui/Menu";
import {
  commandWaitsForTurn,
  composerRunsDraftLocally,
  FORK_UNAVAILABLE,
  type ActiveTurnComposerAction,
  type ForkLatest,
} from "@456code/client-runtime/state/composer-dispatch";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import {
  resolveComposerSendPresentation,
  type ComposerSendPresentation,
} from "./composerSendPresentation";
import { useSubmitAfterNativeImages } from "./useSubmitAfterNativeImages";
import { ComposerCommandPopover } from "./ComposerCommandPopover";
import { ComposerPopoverAnchor } from "./ComposerPopoverAnchor";
import { ComposerQueuedEditAttachments } from "./ComposerQueuedEdit";
import { watchShownPage } from "./threadForkNavigation";
import { useComposerCommandMenu } from "./use-composer-command-menu";
import type { ComposerEnvironmentCandidate } from "@456code/client-runtime/composerThreadItems";
import { offersLinkedEnvironments } from "@456code/client-runtime/link-request";
import type { ExistingThreadSettingsRouteParams } from "./ThreadSettingsSheet";
import { perfProbe } from "../development/perf-probe-hooks";
import {
  useThreadSettingsSheetPresentation,
  type NavigationWithFinishTransitioning,
} from "./use-thread-settings-sheet-presentation";
import {
  useHardwareKeyboardCommand,
  type HardwareKeyboardCommand,
} from "../keyboard/hardwareKeyboardCommands";

export const COMPOSER_COLLAPSED_CHROME = 60;
export const THREAD_COMPOSER_BOTTOM_GUTTER = COMPOSER_BOTTOM_GUTTER;

const NO_MACHINES: ReadonlyArray<ComposerEnvironmentCandidate> = [];
const WORK_COMMANDS: ReadonlyArray<HardwareKeyboardCommand> = ["composer.fanOut", "composer.depth"];
const NO_COMMANDS: ReadonlyArray<HardwareKeyboardCommand> = [];
const TOOLBAR_BUTTON_WIDTH = 44;
/** One row this wide names its send action without growing first. */
const NAMED_SEND_ROW_WIDTH = 500;
/** What the model control keeps before the other way to send shows beside Steer or Queue. */
const ALTERNATE_SEND_MODEL_ROOM = 125;
const NAMED_ALTERNATE_MODEL_ROOM = 230;
const ALTERNATE_SEND_WIDTH = { hidden: 0, icon: 46, named: 64 } as const;
/** Below this the model control keeps the model's name whole & leaves effort to its own chip. */
const NAME_ONLY_MODEL_WIDTH = 170;

/** The requests waiting when Send was pressed. A paste can hold the message back after that. */
export interface ApprovalsAtSend {
  readonly approvals: ReadonlyArray<PendingApproval>;
  /** The one on the card, which feedback answers. */
  readonly shownRequestId: RuntimeRequestId | null;
}

export interface ComposerSendHandle {
  readonly queue: () => void;
}

export interface ThreadComposerProps {
  readonly isDraft?: boolean;
  readonly canOperateThread: boolean;
  readonly placeholder: string;
  /** The provider's predicted next prompt; a space typed into the empty composer inserts it. */
  readonly promptSuggestion?: string | null;
  readonly contentMaxWidth?: number;
  readonly draftControls?: ReactNode;
  readonly commandMenuStyle?: ComponentProps<typeof Animated.View>["style"];
  readonly bottomInset?: number;
  /** The editor row, and its height on the UI thread, which leads the row's layout while it animates. */
  readonly rowRef?: AnimatedRef<Animated.View>;
  readonly rowHeight?: SharedValue<number | null>;
  readonly connectionState: RemoteClientConnectionState;
  readonly threadSyncPhase?: "loading" | "syncing" | null;
  readonly environmentLabel: string | null;
  readonly selectedThread: EnvironmentThreadShell;
  readonly reportedModelSelection?: ModelSelection | null;
  readonly reportedFastMode?: OrchestrationV2ReportedFastMode | null;
  readonly hasCompactableConversation: boolean;
  /** Set while the next send compacts the thread first. */
  readonly compactBeforeSend?: {
    readonly tokens: number;
    readonly keepFullHistory: boolean;
    readonly toggleKeepFullHistory: () => void;
  } | null;
  /** Arms a fresh session for the next message; absent where `/clear` is unavailable. */
  readonly onFreshSession?: () => void;
  readonly onForkLatest?: ForkLatest | undefined;
  readonly offersSideChat?: boolean;
  readonly offersCrossCheck?: boolean;
  readonly offersConsultation?: boolean;
  readonly serverConfig: T3ServerConfig | null;
  readonly queueCount: number;
  readonly activeThreadBusy: boolean;
  /** What a plain send does to the requests on the approval card. */
  readonly approvalEffect: ApprovalSendEffect["kind"];
  readonly approvalsAtSend: ApprovalsAtSend;
  /** Lets the approval card queue the draft through the same checks as Send. */
  readonly sendRef?: RefObject<ComposerSendHandle | null>;
  readonly canStopThread: boolean;
  readonly environmentId: EnvironmentId;
  readonly projectCwd: string | null;
  readonly sendBlockedReason?: string | null;
  readonly interactionLocked?: boolean;
  readonly draftKey?: string;
  readonly queuedEdit?: {
    readonly edit: QueuedRunEdit;
    readonly saving: boolean;
    readonly onRemoveExistingAttachment: (attachmentId: string) => void;
  } | null;
  readonly followUpBehavior: FollowUpBehavior;
  readonly canSteerActiveTurn: boolean;
  readonly hidden: boolean;
  readonly editorRef?: RefObject<ComposerEditorHandle | null>;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onPickDraftMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>) => Promise<boolean>;
  readonly onNativePasteText: (paste: ComposerTextPaste) => Promise<boolean>;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onStopThread: () => void;
  /** Present while the thread's queue is held. */
  readonly onResumeQueue: (() => Promise<void>) | null;
  /** `stillSendable` reports whether the draft is unchanged after any wait before sending. */
  readonly onSendMessage: (
    followUp?: ActiveTurnComposerAction,
    stillSendable?: () => boolean,
    approvalsAtSend?: ApprovalsAtSend,
  ) => Promise<MessageId | null>;
  readonly onShowUsageLimits: (report: UsageLimitsReport | null) => void;
  readonly canSwitchProvider: boolean;
  readonly onUpdateInteractionMode?: (interactionMode: ProviderInteractionMode) => void;
  readonly onSetFastMode: (fastMode: boolean) => void;
  readonly onHeightChange?: (height: number) => void;
  readonly onEditorFocusChange?: (focused: boolean) => void;
}

const COMPOSER_ATTACHMENT_ENTERING =
  Platform.OS === "android"
    ? FadeIn.duration(160)
    : FadeIn.delay(COMPOSER_TRANSITION_DURATION_MS).duration(160).reduceMotion(ReduceMotion.System);

const FOLLOW_UP_ACTION_LABEL = {
  queue: msg({ context: "verb, send after the current turn" })`Queue`,
  steer: msg("Steer now"),
  restart: msg("Restart turn"),
} as const;

const FOLLOW_UP_ACTION_SUBTITLE = {
  queue: msg("Run after the current turn"),
  steer: msg("Interrupt what the agent is doing"),
  restart: msg("Start the turn over with this message"),
} as const;

const FOLLOW_UP_ACTION_NAME = {
  queue: msg({ context: "verb, sends the message after the current turn" })`Queue`,
  steer: msg({ context: "verb, sends the message into the running turn" })`Steer`,
  restart: msg({ context: "verb, restarts the turn with the message" })`Restart`,
} as const;

/** What the send menu & the keyboard call an action, which may answer a waiting request instead. */
const followUpTitle = (
  action: ActiveTurnComposerAction,
  { answerLabel }: ComposerSendPresentation,
  resolve: ReturnType<typeof useMessages>,
) =>
  action !== "queue" && answerLabel !== undefined
    ? answerLabel
    : resolve(FOLLOW_UP_ACTION_LABEL[action]);

function SendActionButton(props: {
  readonly size?: "regular" | "large";
  readonly accessibilityLabel: string;
  /** Names the action on the button where its icon alone could be mistaken for another one. */
  readonly label: string | null;
  /** How the other way to send shows beside the button; it is always in the long-press menu. */
  readonly alternate: "hidden" | "icon" | "named";
  readonly presentation: ComposerSendPresentation;
  readonly disabled: boolean;
  readonly onSend: (followUp?: ActiveTurnComposerAction) => void;
}) {
  const { presentation } = props;
  const gt = useGT();
  const m = useMessages();
  const other = props.alternate === "hidden" || props.disabled ? null : presentation.alternate;
  const button = (
    <ComposerActionButton
      accessibilityLabel={props.accessibilityLabel}
      size={props.size}
      icon={presentation.icon}
      {...(props.label === null ? {} : { label: props.label })}
      {...(other === null ? {} : { half: "end" as const })}
      variant="primary"
      appearance="send"
      disabled={props.disabled}
      onPress={() => props.onSend()}
    />
  );
  if (!presentation.offersFollowUpChoice || presentation.action === null || props.disabled) {
    return button;
  }
  const actions = [presentation.action, presentation.alternate].filter(
    (action): action is ActiveTurnComposerAction => action !== null,
  );
  const menu = (
    <Menu
      accessibilityLabel={gt`Choose how to send this message`}
      shouldOpenOnLongPress
      actions={actions.map((action) => ({
        id: action,
        title: followUpTitle(action, presentation, m),
        ...(action !== "queue" && presentation.answerLabel !== undefined
          ? {}
          : { subtitle: m(FOLLOW_UP_ACTION_SUBTITLE[action]) }),
        state: action === presentation.action ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) =>
        props.onSend(nativeEvent.event as ActiveTurnComposerAction)
      }
    >
      {button}
    </Menu>
  );
  if (other === null) return menu;
  return (
    <View className="shrink-0 flex-row items-center gap-0.5">
      <ComposerActionButton
        accessibilityLabel={m(FOLLOW_UP_ACTION_LABEL[other])}
        accessibilityHint={m(FOLLOW_UP_ACTION_SUBTITLE[other])}
        size={props.size}
        icon={other === "steer" ? "arrow.turn.left.up" : "list.number"}
        {...(props.alternate === "named" ? { label: m(FOLLOW_UP_ACTION_NAME[other]) } : {})}
        half="start"
        variant="secondary"
        onPress={() => props.onSend(other)}
      />
      {menu}
    </View>
  );
}

export const ThreadComposer = function ThreadComposer(props: ThreadComposerProps) {
  const gt = useGT();
  const messages = useMessages();
  const project = useProject(scopeProjectRef(props.environmentId, props.selectedThread.projectId));
  const projects = useProjects();
  const { themeVariables: materialTheme } = useAppearancePreferences();
  const composerPanel = materialTheme["--color-composer-panel"];
  const navigation = useNavigation();
  const { fontScale } = useWindowDimensions();
  const foregroundColor = useUniwindTheme()["--color-foreground"];
  const bodyText = useComposerTextRole();
  const fallbackInputRef = useRef<ComposerEditorHandle>(null);
  const inputRef = props.editorRef ?? fallbackInputRef;
  const { rowRef, rowHeight } = props;
  const acceptedSuggestionRef = useRef<string | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const settingsRoutePresentedRef = useRef(false);
  const settingsSheetPresentation = useThreadSettingsSheetPresentation({
    editorRef: inputRef,
    onPresent: () => {
      if (settingsRoutePresentedRef.current) return;
      settingsRoutePresentedRef.current = true;
      // fincke: the sheet can open onto one picker, and stays read-only while the composer is locked
      const pickerParams = {
        initialDescriptorId: settingsDescriptorRef.current,
        optionsDisabled: controlsDisabled,
      };
      // The draft composer edits the new-task flow, which owns its own settings route.
      navigation.dispatch(
        props.isDraft
          ? StackActions.push("NewTaskThreadSettings", pickerParams)
          : StackActions.push("ThreadSettingsSheet", {
              environmentId: props.environmentId,
              threadId: props.selectedThread.id,
              draftKey: composerDraftKey,
              ...pickerParams,
            } satisfies ExistingThreadSettingsRouteParams),
      );
    },
  });
  const disposeSettingsSheetPresentation = useEffectEvent(settingsSheetPresentation.dispose);
  // fincke: the picker the next settings sheet opens onto (the effort chip's Reasoning page)
  const settingsDescriptorRef = useRef<string | undefined>(undefined);
  const usageReportNow = useNowMinuteMs();
  const wasExpandedBeforePreviewRef = useRef(false);
  const inFlightThreadIdsRef = useRef(new Set<string>());

  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const composerOwnerKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
  const composerDraftKey = props.draftKey ?? composerOwnerKey;
  const readResetGeneration = useComposerDraftResetGeneration(composerDraftKey);
  const {
    text: draftMessage,
    attachments: draftAttachments,
    context: draftContext,
    fanOutLineup: editedFanOutLineup,
    depth: editedDepth,
  } = useComposerDraft(composerDraftKey);
  const queuedEdit = props.queuedEdit ?? null;
  const ownsActiveDraft = () =>
    props.isDraft || getQueuedRunEdit(composerOwnerKey)?.runId === queuedEdit?.edit.runId;
  const queuedEditAttachments =
    queuedEdit === null ? [] : keptQueuedEditAttachments(queuedEdit.edit, draftContext);
  const hasContent =
    draftMessage.trim().length > 0 ||
    draftAttachments.length > 0 ||
    queuedEditAttachments.length > 0;
  const showStopAction = props.canStopThread;
  const showSendAction = hasContent || queuedEdit !== null || !showStopAction;
  const onResumeQueue = props.onResumeQueue;
  const [resumingQueue, setResumingQueue] = useState(false);
  const showResumeAction =
    !hasContent && !showStopAction && queuedEdit === null && onResumeQueue !== null;
  const handleResumeQueue = async () => {
    if (resumingQueue || onResumeQueue === null) return;
    setResumingQueue(true);
    await onResumeQueue();
    setResumingQueue(false);
  };

  const operateDenied = useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const uploadStates = useAtomValue(composerAttachmentUploadsAtom);
  const stripAttachments = composerStripAttachments(
    draftAttachments,
    (attachment) => uploadStates[composerAttachmentUploadKey(props.environmentId, attachment.id)],
  );
  const attachmentsUploading =
    props.connectionState === "connected" &&
    composerAttachmentsStillUploading({
      environmentId: props.environmentId,
      attachments: draftAttachments,
      serverConfig: props.serverConfig,
      states: uploadStates,
    });
  const currentModelSelection = props.selectedThread.modelSelection;
  const workspaceConfig = serverConfigForCwd(props.serverConfig, props.projectCwd);
  const modelUnavailable =
    props.connectionState === "connected" &&
    isModelSelectionUnavailable(
      workspaceConfig,
      currentModelSelection,
      props.selectedThread.projectId,
    );
  const selectedProviderStatus =
    workspaceConfig?.providers.find((p) => p.instanceId === currentModelSelection.instanceId) ??
    null;
  const coralSelected = selectedProviderStatus?.driver === "coral";
  const { selectedThreadCreation, selectedThreadDetailRef } = useThreadSelection();
  // Reading a thread before its creation is delivered would cache it as deleted.
  const coralThreadRef =
    coralSelected && !props.isDraft && selectedThreadCreation === null
      ? selectedThreadDetailRef
      : null;
  const openDraftDocument = (attachment: ComposerDocumentAttachment) => {
    Keyboard.dismiss();
    navigation.navigate("ThreadAttachment", {
      environmentId: String(props.environmentId),
      threadId: String(props.selectedThread.id),
      attachmentId: attachment.attachmentId,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: String(attachment.sizeBytes),
      draftKey: composerDraftKey,
    });
  };
  const threadId = props.isDraft ? null : props.selectedThread.id;
  const threadStructure = useQuietThreadStructure(
    threadId === null ? null : { environmentId: props.environmentId, threadId },
  );
  const activeProviderThread =
    coralThreadRef === null
      ? undefined
      : threadStructure?.projection.providerThreads.find(
          (thread) => thread.id === threadStructure.projection.thread.activeProviderThreadId,
        );
  // The server gives these commands their own turn, so they wait and answer nothing.
  const queuesOwnTurn =
    props.approvalEffect !== "none" &&
    commandWaitsForTurn({ text: draftMessage, attachments: draftAttachments });
  const redirectsApproval =
    !queuesOwnTurn && (props.approvalEffect === "decline" || props.approvalEffect === "feedback");
  // A new `$fan-out` waits for the approval; editing a queued one does not answer it.
  const fanOutConfig =
    !(redirectsApproval && queuedEdit === null) &&
    canLeadFanOut(props.serverConfig, currentModelSelection, {
      lineage: props.selectedThread.lineage,
      projection: threadStructure?.projection,
    })
      ? props.serverConfig
      : null;
  const { last: lastFanOutModels } = useFanOutModels(props.environmentId);
  const fanOutLineup =
    fanOutConfig !== null && draftFanOutNote(draftMessage) !== null
      ? draftFanOutLineup({
          config: fanOutConfig,
          edited: editedFanOutLineup,
          last: lastFanOutModels,
        })
      : null;
  const openFanOut = (blockedReason: string | null) => {
    Keyboard.dismiss();
    navigation.dispatch(
      StackActions.push("FanOut", {
        environmentId: props.environmentId,
        projectId: props.selectedThread.projectId,
        threadId,
        draftKey: composerDraftKey,
        blockedReason,
      } satisfies FanOutSheetParams),
    );
  };
  // Null on servers from before depth, which keep the chip above the input instead of the buttons.
  const draftDepth = useDraftDepth({
    environmentId: props.environmentId,
    threadId,
    edited: editedDepth,
  });
  const depth = isDelegatedAppThread(props.selectedThread) ? null : draftDepth;
  const openDepth = () => {
    Keyboard.dismiss();
    navigation.dispatch(
      StackActions.push("Depth", {
        environmentId: props.environmentId,
        threadId,
        draftKey: composerDraftKey,
      } satisfies DepthSheetParams),
    );
  };
  const { onSendMessage, onChangeDraftMessage, onShowUsageLimits, onSetFastMode } = props;
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  // Updating a queued message saves `/usage-limits` as its text.
  const usageLimitsOffered =
    queuedEdit === null &&
    selectedProviderStatus !== null &&
    hasProviderUsageLimits(
      selectedProviderStatus.driver,
      props.serverConfig?.providers ?? [],
      props.serverConfig?.usageLimitSources ?? [],
    );
  const usageWarning = useMemo(
    () =>
      limitToWarnAbout(
        instanceLimitReadings({
          instanceId: currentModelSelection.instanceId,
          model: currentModelSelection.model,
          providers: props.serverConfig?.providers ?? [],
          sources: props.serverConfig?.usageLimitSources ?? [],
          now: usageReportNow,
        }),
      ),
    [
      currentModelSelection.instanceId,
      currentModelSelection.model,
      props.serverConfig,
      usageReportNow,
    ],
  );
  const handlesFork = queuedEdit === null && !redirectsApproval;
  const draftRunsLocally = composerRunsDraftLocally({
    text: draftMessage,
    holdsOnlyText: draftAttachments.length === 0,
    // A redirect's text answers its approval, so `/side` there is that text.
    crossCheck: !redirectsApproval,
    sideChat: !redirectsApproval,
    usageLimits: usageLimitsOffered,
    fork: handlesFork && draftContext === undefined,
    freshSession: props.onFreshSession !== undefined && draftContext === undefined,
  });
  const fanOutBlockedReason =
    redirectsApproval && queuedEdit === null
      ? gt`Answer the approval before starting a fan-out.`
      : fanOutConfig === null
        ? gt`Fan-out isn't available with this model or thread`
        : operateDenied
          ? gt`This connection can only view this thread.`
          : draftRunsLocally
            ? gt`This command can't fan out`
            : null;
  const sendPresentation = resolveComposerSendPresentation(
    {
      editingQueuedMessage: queuedEdit !== null,
      running: props.activeThreadBusy && !draftRunsLocally,
      canSteer: props.canSteerActiveTurn && !queuesOwnTurn,
      followUpBehavior: props.followUpBehavior,
      deliveryDeferred:
        !draftRunsLocally &&
        (props.connectionState !== "connected" || props.queueCount > 0 || attachmentsUploading),
      ...(redirectsApproval && !draftRunsLocally
        ? {
            approvalEffect:
              props.approvalEffect === "feedback" &&
              (draftAttachments.length > 0 || draftContext !== undefined)
                ? ("blocked" as const)
                : props.approvalEffect,
          }
        : {}),
    },
    messages,
  );
  const implementsPlan =
    fanOutLineup !== null &&
    draftFanOutNote(draftMessage) === "" &&
    draftAttachments.length === 0 &&
    queuedEdit === null &&
    !props.activeThreadBusy &&
    readyProposedPlan({
      projection: threadStructure?.projection,
      latestRunId: props.selectedThread.latestRun?.runId,
      interactionMode: props.selectedThread.interactionMode,
    }) !== null;
  const sendLabel = implementsPlan ? gt`Implement with fan-out` : sendPresentation.label;
  const openUsageLimits = useCallback(() => {
    const report = collectProviderUsageLimits(
      currentModelSelection.instanceId,
      props.serverConfig?.providers ?? [],
      props.serverConfig?.usageLimitSources ?? [],
      Date.now(),
      currentModelSelection.model,
    );
    onShowUsageLimits(report);
    if (!report) {
      Dialog.alert(
        gt`Usage limits unavailable`,
        gt`This provider does not currently report limits.`,
      );
    }
    return report !== null;
  }, [currentModelSelection, props.serverConfig, onShowUsageLimits, gt]);

  const mentionableEnvironments = useMentionableEnvironments();
  // Mentions name any model for the agent, so they aren't limited to models this thread can switch to.
  const mentionModelOptions = buildModelOptions(
    props.serverConfig,
    currentModelSelection,
    undefined,
    props.selectedThread.projectId,
  );
  const supportsPastedSecretFiles = useAtomValue(
    serverEnvironment.configValueAtom(props.environmentId),
    (config) => config?.pastedSecretFiles === true,
  );
  const mayStorePastedSecret = useAtomValue(
    serverEnvironment.storePastedSecret.permissionAtom(props.environmentId),
  );
  const canAddSecret = props.canOperateThread && mayStorePastedSecret && supportsPastedSecretFiles;
  const offerToSecurePastedKeys = useSecurePastedKeys({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    draftKey: composerDraftKey,
    canStore: canAddSecret,
    canFill: props.canOperateThread,
  });
  const [addingSecret, setAddingSecret] = useState<{
    readonly target: ComposerDraftInsertion;
    readonly takenNames: readonly string[];
  } | null>(null);
  // A caret, never a selection: edits made while the sheet is open must not be replaced.
  const openAddSecret = (target: ComposerDraftInsertion) =>
    setAddingSecret({
      target: { ...target, end: target.start },
      takenNames: pastedSecretReferenceFiles(target.text).map((ref) => ref.name),
    });
  const insertSecretReference = (reference: string) => {
    const target = addingSecret?.target;
    if (!target) return;
    const prefix = leadingBoundary(target.text, target.start);
    insertComposerDraftText(composerDraftKey, `${prefix}${reference} `, target);
  };
  const composerMenu = useComposerCommandMenu({
    projects,
    draftMessage: draftMessage,
    ownerKey: composerDraftKey,
    environmentId: props.environmentId,
    threadShells: useVisibleThreadShells(draftMessage.includes("@")),
    environments: offersLinkedEnvironments(props.serverConfig)
      ? mentionableEnvironments
      : NO_MACHINES,
    linkedEnvironments: useLinkedEnvironments(props.environmentId),
    currentThreadId: props.selectedThread.id,
    projectCwd: props.projectCwd,
    pullRequestProjectId: props.serverConfig ? (project?.id ?? null) : null,
    pullRequestRepository: project?.repositoryIdentity?.displayName ?? null,
    threadPullRequests: props.selectedThread.pullRequests,
    selectedProviderStatus,
    hasThread: !props.isDraft,
    hasCompactableConversation: props.hasCompactableConversation,
    onChangeDraftMessage: props.onChangeDraftMessage,
    interactionMode: props.selectedThread.interactionMode,
    onUpdateInteractionMode:
      selectedProviderStatus?.showInteractionModeToggle === false
        ? undefined
        : props.onUpdateInteractionMode,
    offersUsageLimits: usageLimitsOffered,
    onUsageLimits:
      usageLimitsOffered && draftAttachments.length === 0 ? openUsageLimits : undefined,
    onOpenModelPicker: settingsSheetPresentation.open,
    onOpenWrapped: () => (navigation as { navigate: (name: string) => void }).navigate("Wrapped"),
    modelOptions: mentionModelOptions,
    modelProviders: props.serverConfig?.providers,
    ...(props.onFreshSession === undefined ? {} : { onFreshSession: props.onFreshSession }),
    onForkLatest: props.onForkLatest,
    offersSideChat: props.offersSideChat === true,
    offersCrossCheck: props.offersCrossCheck === true,
    offersConsultation: props.offersConsultation === true,
    offersFanOut: fanOutConfig !== null,
    offersCoralCompact:
      activeProviderThread?.providerInstanceId === currentModelSelection.instanceId &&
      activeProviderThread.contextUsage?.coral?.canCompact === true,
    ...(canAddSecret ? { onAddSecret: openAddSecret } : {}),
  });
  const composerLocked = props.interactionLocked === true || queuedEdit?.saving === true;
  useHardwareKeyboardCommand(depth === null ? NO_COMMANDS : WORK_COMMANDS, (command) => {
    if (composerLocked) return false;
    if (command === "composer.fanOut") openFanOut(fanOutBlockedReason);
    else openDepth();
  });
  const isEditorLocked = composerLocked;
  const isSubmissionLocked = composerLocked;
  const isExpanded = isFocused || settingsSheetPresentation.keepsComposerExpanded;
  const showAttachmentStrip = isExpanded;
  const offeredPromptSuggestion =
    draftMessage.length === 0 ? (props.promptSuggestion ?? null) : null;
  const editorPlaceholder = offeredPromptSuggestion ?? props.placeholder;
  const editorPlaceholderHint = offeredPromptSuggestion === null ? undefined : gt`Space to use`;
  const { usesLargeControls, paddingVertical: surfacePaddingVertical } = useComposerChrome();
  const showsCommandMenu =
    !isEditorLocked &&
    composerMenu.trigger !== null &&
    composerMenu.trigger !== undefined &&
    (composerMenu.items.length > 0 || composerMenu.trigger.kind === "pull-request");
  const [compactRowWidth, setCompactRowWidth] = useState(0);
  const compactAttachmentLimit = compactRowWidth >= 500 ? 3 : 1;
  // Animate only while typing; a thread switch or restored draft lands in place.
  const compactEditor = useCompactComposerEditor(
    bodyText,
    draftMessage.length > 0 || offeredPromptSuggestion !== null,
    Platform.OS === "ios" && isFocused,
  );
  useAnimatedReaction(
    () => compactEditor.rowHeight.get(),
    (height) => rowHeight?.set(height),
  );
  // A send held for a paste keeps the requests that were on screen when it was pressed.
  const deferredApprovals = useRef<ApprovalsAtSend | null>(null);
  const nativePasteSubmit = useSubmitAfterNativeImages({
    draftKey: composerDraftKey,
    readResetGeneration,
    blocked: isSubmissionLocked,
    onPasteImages: props.onNativePasteImages,
    onSubmit: (followUp) => {
      if (canSend) void handleSend(followUp, deferredApprovals.current ?? undefined);
    },
  });

  const { pendingImages: pendingNativeImageCount, pendingText: pendingPastedTextAttachmentCount } =
    nativePasteSubmit;
  const hasEditingAttachments =
    queuedEditAttachments.length > 0 || stripAttachments.length > 0 || pendingNativeImageCount > 0;
  const attachmentBlockReason = composerAttachmentUploadBlockReason(
    {
      environmentId: props.environmentId,
      attachments: draftAttachments,
      connected: props.connectionState === "connected",
      serverConfig: props.serverConfig,
      states: uploadStates,
    },
    messages,
  );
  const contextImports = useAtomValue(composerContextImportsAtom);
  const sendBlockedReason =
    (queuedEdit?.saving === true ? gt`Saving…` : null) ??
    props.sendBlockedReason ??
    (pendingPastedTextAttachmentCount > 0 ? gt`Attaching pasted text` : null) ??
    attachmentBlockReason;
  const canSend =
    hasContent &&
    !isSubmissionLocked &&
    (props.canOperateThread || props.connectionState !== "connected") &&
    !contextImports[composerDraftKey] &&
    sendBlockedReason === null &&
    !modelUnavailable;

  // A pending sheet presentation or focus restore has no composer left to act on.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disposes the pending settings sheet presentation and focus restore on unmount
  useEffect(() => () => disposeSettingsSheetPresentation(), []);

  const onPressPreview = (source: FilePreviewSource) => {
    wasExpandedBeforePreviewRef.current = isFocused;
    setPreviewVideo(null);
    setPreviewFile(
      (current) =>
        current ?? {
          ...source,
          gallery: filePreviewGallery(source, composerImageGallery(draftAttachments)),
        },
    );
  };

  const closePreview = () => {
    setPreviewFile(null);
    setPreviewVideo(null);
    if (wasExpandedBeforePreviewRef.current) {
      setTimeout(() => {
        if (navigation.isFocused()) inputRef.current?.focus();
      }, 100);
    }
  };

  const onPressVideo = (attachment: DraftComposerFileAttachment, sourceIdentifier: string) => {
    wasExpandedBeforePreviewRef.current = isFocused;
    setPreviewFile(null);
    setPreviewVideo((current) => current ?? { type: "local", attachment, sourceIdentifier });
  };

  const onEditorFocusChange = props.onEditorFocusChange;
  const handleFocus = () => {
    setIsFocused(true);
    settingsSheetPresentation.onEditorFocusChange(true);
    onEditorFocusChange?.(true);
  };

  const handleBlur = () => {
    setIsFocused(false);
    settingsSheetPresentation.onEditorFocusChange(false);
    onEditorFocusChange?.(false);
  };
  const lockedProviderInstanceId = props.canSwitchProvider
    ? undefined
    : currentModelSelection.instanceId;
  const modelOptions = buildModelOptions(
    serverConfigForCwd(props.serverConfig, props.projectCwd),
    currentModelSelection,
    lockedProviderInstanceId,
    props.selectedThread.projectId,
  );
  const currentModelOption =
    modelOptions.find(
      (option) =>
        option.selection.instanceId === currentModelSelection.instanceId &&
        option.selection.model === currentModelSelection.model,
    ) ?? null;
  const providerOptionDescriptors = resolveProviderOptionDescriptors({
    capabilities: currentModelOption?.capabilities,
    selections: currentModelSelection.options,
  });
  const fastModeCommand =
    queuedEdit === null && draftAttachments.length === 0
      ? parseFastModeCommand(draftMessage)
      : null;
  const nextFastMode =
    fastModeCommand && resolveFastModeCommand(providerOptionDescriptors, fastModeCommand);
  const changesFastMode = nextFastMode !== null;
  const turnsFastModeOn = nextFastMode === true;
  const handleSend = async (
    followUp?: ActiveTurnComposerAction,
    deferredFrom?: ApprovalsAtSend,
  ) => {
    const approvalsAtSend = deferredFrom ?? props.approvalsAtSend;
    if (isSubmissionLocked || sendBlockedReason !== null) return;
    // Native can accept a paste before the render that disables Send.
    if (nativePasteSubmit.deferSend(followUp)) {
      deferredApprovals.current = approvalsAtSend;
      return;
    }
    if (usageLimitsOffered && isUsageLimitsCommand(draftMessage) && draftAttachments.length === 0) {
      if (openUsageLimits()) onChangeDraftMessage("");
      return;
    }
    if (changesFastMode) {
      onSetFastMode(turnsFastModeOn);
      onChangeDraftMessage("");
      return;
    }
    const threadKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
    if (inFlightThreadIdsRef.current.has(threadKey)) return;
    inFlightThreadIdsRef.current.add(threadKey);
    const stillOnSourcePage = watchShownPage();
    const flushed = await inputRef.current?.flushPendingInput();
    const deferred = flushed && ownsActiveDraft() && nativePasteSubmit.deferSend(followUp);
    if (deferred) deferredApprovals.current = approvalsAtSend;
    if (
      !flushed ||
      !ownsActiveDraft() ||
      deferred ||
      appAtomRegistry.get(composerContextImportsAtom)[composerDraftKey]
    ) {
      inFlightThreadIdsRef.current.delete(threadKey);
      return;
    }
    const draftAtSend = getComposerDraftSnapshot(composerDraftKey);
    if (
      handlesFork &&
      draftAtSend.attachments.length === 0 &&
      draftAtSend.context === undefined &&
      isForkComposerCommand(draftAtSend.text)
    ) {
      inFlightThreadIdsRef.current.delete(threadKey);
      if (!stillOnSourcePage()) return;
      if (!props.onForkLatest) {
        Dialog.alert(messages(FORK_UNAVAILABLE));
        return;
      }
      await props.onForkLatest(() => {
        const draft = getComposerDraftSnapshot(composerDraftKey);
        if (
          !ownsActiveDraft() ||
          nativePasteSubmit.isPending() ||
          appAtomRegistry.get(composerContextImportsAtom)[composerDraftKey] ||
          draft.text !== draftAtSend.text ||
          draft.attachments.length > 0 ||
          draft.context !== undefined
        )
          return false;
        onChangeDraftMessage("");
        return true;
      });
      return;
    }
    const stillSendable = () => {
      const draft = getComposerDraftSnapshot(composerDraftKey);
      return (
        !nativePasteSubmit.isPending() &&
        draft.text === draftAtSend.text &&
        draft.attachments.length === draftAtSend.attachments.length &&
        draft.attachments.every(
          (attachment, index) => attachment.id === draftAtSend.attachments[index]?.id,
        )
      );
    };
    const sent = await settlePromise(() => onSendMessage(followUp, stillSendable, approvalsAtSend));
    inFlightThreadIdsRef.current.delete(threadKey);
    if (AsyncResult.isFailure(sent)) {
      console.error("[composer] send failed", squashAtomCommandFailure(sent));
      return;
    }
    if (sent.value === null) return;
    if (isSkillReloadCommand(draftAtSend.text) && props.projectCwd) {
      void refreshProviders({
        environmentId: props.environmentId,
        input: {
          instanceId: currentModelSelection.instanceId,
          cwd: props.projectCwd,
          fresh: true,
        },
      });
    }
  };

  useImperativeHandle(props.sendRef, () => ({
    queue: () => {
      if (canSend) void handleSend("queue");
    },
  }));

  const effortDescriptor = providerOptionDescriptors.find(
    (descriptor) => descriptor.type === "select" && isReasoningControl(descriptor),
  );
  const promptTraits = getPromptControlledTraits(providerOptionDescriptors, draftMessage);
  const effortLabel = effortDescriptor
    ? promptTraits.ultrathinkPromptControlled &&
      promptTraits.primarySelectDescriptor?.id === effortDescriptor.id
      ? "Ultrathink"
      : (getProviderOptionCurrentLabel(
          effortDescriptor,
          currentModelSelection,
          // Coral's Auto has no entry, which must not show the last session's value.
          isCoralAutoResetOptionId(effortDescriptor.id) ? null : props.reportedModelSelection,
        ) ?? effortDescriptor.label)
    : null;
  const effortScale = resolveEffortSlider({
    descriptor: effortDescriptor,
    modelAvailable: true,
    selection: currentModelSelection,
    reportedSelection: props.reportedModelSelection ?? null,
    promptTraits,
  });
  const controlsDisabled = isSubmissionLocked || !props.canOperateThread;
  const openSettings = (initialDescriptorId?: string) => {
    settingsDescriptorRef.current = initialDescriptorId;
    settingsSheetPresentation.open();
  };
  // fincke: the Duo's bar opens these settings through a command
  useHardwareKeyboardCommand("threadSettings", () => {
    if (controlsDisabled) return false;
    openSettings();
  });

  useFocusEffect(() => {
    if (!settingsRoutePresentedRef.current) {
      return;
    }

    settingsRoutePresentedRef.current = false;
    settingsSheetPresentation.onDismissed();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the native stack's finishTransitioning event to restore the keyboard after a sheet dismisses
  useEffect(
    () =>
      // The native-stack patch exposes UIKit dismissal completion; restore the keyboard then.
      (navigation as unknown as NavigationWithFinishTransitioning).addListener(
        "finishTransitioning",
        settingsSheetPresentation.onStackTransitionsFinished,
      ),
    [navigation, settingsSheetPresentation.onStackTransitionsFinished],
  );

  // Removable attachments: inside the card, or above the focused one-row composer.
  const editingAttachments = hasEditingAttachments ? (
    <>
      {queuedEdit !== null && queuedEditAttachments.length > 0 ? (
        <Animated.View
          className="px-[14px] pb-2.5 pt-2"
          entering={COMPOSER_ATTACHMENT_ENTERING}
          exiting={FadeOut.duration(120)}
        >
          <ComposerQueuedEditAttachments
            environmentId={props.environmentId}
            attachments={queuedEditAttachments}
            disabled={isEditorLocked}
            onRemove={queuedEdit.onRemoveExistingAttachment}
          />
        </Animated.View>
      ) : null}
      {stripAttachments.length > 0 || pendingNativeImageCount > 0 ? (
        <Animated.View
          className="px-[14px] pb-2.5 pt-2"
          entering={COMPOSER_ATTACHMENT_ENTERING}
          exiting={FadeOut.duration(120)}
        >
          <ComposerAttachmentStrip
            environmentId={props.environmentId}
            attachments={stripAttachments}
            pendingImageCount={pendingNativeImageCount}
            onRemove={isEditorLocked ? () => undefined : props.onRemoveDraftImage}
            onPressPreview={isEditorLocked ? undefined : onPressPreview}
            onPressVideo={isEditorLocked ? undefined : onPressVideo}
            onPressDocument={
              isEditorLocked
                ? undefined
                : (attachment) =>
                    openDraftDocument({
                      attachmentId: attachment.id,
                      name: attachment.name,
                      mimeType: attachment.mimeType,
                      sizeBytes: attachment.sizeBytes,
                    })
            }
          />
        </Animated.View>
      ) : null}
    </>
  ) : null;

  const compactBeforeSend =
    props.compactBeforeSend && !showResumeAction && queuedEdit === null
      ? props.compactBeforeSend
      : null;
  const compactTokens = compactBeforeSend ? formatTokens(compactBeforeSend.tokens) : null;
  const compactControl =
    compactBeforeSend && compactTokens !== null ? (
      <ComposerInlineControl
        size={usesLargeControls ? "large" : "regular"}
        icon="arrow.down.right.and.arrow.up.left"
        label={compactTokens}
        selected={!compactBeforeSend.keepFullHistory}
        showChevron={false}
        disabled={!props.canOperateThread}
        accessibilityLabel={
          compactBeforeSend.keepFullHistory
            ? gt`Next send keeps all ${{ tokens: compactTokens }} tokens of history`
            : gt`Next send compacts ${{ tokens: compactTokens }} tokens of history first`
        }
        accessibilityHint={
          compactBeforeSend.keepFullHistory ? gt`Compacts first` : gt`Keeps the full history`
        }
        onPress={compactBeforeSend.toggleKeepFullHistory}
      />
    ) : null;
  const compactThumbnails = showAttachmentStrip
    ? 0
    : Math.min(stripAttachments.length, compactAttachmentLimit + 1);
  const answersRequest =
    sendPresentation.answerLabel !== undefined && sendPresentation.action !== "queue";
  const namesSend =
    showSendAction &&
    (compactEditor.isExpanded || compactRowWidth >= NAMED_SEND_ROW_WIDTH) &&
    fontScale < 1.5 &&
    !answersRequest &&
    queuedEdit === null &&
    (sendPresentation.action !== null || sendPresentation.icon === "tray.and.arrow.up");
  const sendName =
    !namesSend || ((redirectsApproval || implementsPlan) && sendPresentation.action === null)
      ? null
      : sendPresentation.label;
  const sendWidth =
    TOOLBAR_BUTTON_WIDTH +
    (showStopAction && showSendAction ? TOOLBAR_BUTTON_WIDTH : 0) +
    (sendName === null ? 0 : 16);
  const roomBesideSend =
    compactRowWidth -
    (usesLargeControls ? 60 : 0) -
    TOOLBAR_BUTTON_WIDTH -
    sendWidth -
    compactThumbnails * 34 -
    (compactControl === null ? 0 : 90) -
    (depth === null ? 0 : 2 * TOOLBAR_BUTTON_WIDTH) -
    (compactEditor.isExpanded ? 0 : compactRowWidth * 0.4);
  const alternateSend =
    sendName === null ||
    sendPresentation.alternate === null ||
    sendPresentation.answerLabel !== undefined
      ? "hidden"
      : roomBesideSend >= NAMED_ALTERNATE_MODEL_ROOM + ALTERNATE_SEND_WIDTH.named
        ? "named"
        : roomBesideSend >= ALTERNATE_SEND_MODEL_ROOM + ALTERNATE_SEND_WIDTH.icon
          ? "icon"
          : "hidden";
  const modelRoom = roomBesideSend - ALTERNATE_SEND_WIDTH[alternateSend];
  // What the row keeps for everything else, so the buttons say less before the draft gets cramped.
  const workControlsRoom =
    compactRowWidth -
    TOOLBAR_BUTTON_WIDTH -
    sendWidth -
    ALTERNATE_SEND_WIDTH[alternateSend] -
    compactThumbnails * 34 -
    (compactControl === null ? 0 : 90) -
    (compactEditor.isExpanded ? 110 : TOOLBAR_BUTTON_WIDTH + compactRowWidth * 0.4);
  const modelControl = (
    // Only the expanded label can truncate; shrinking the icon-only control clips the icon.
    <View className={compactEditor.isExpanded ? "min-w-0 shrink" : "shrink-0"}>
      <ComposerModelControl
        size={usesLargeControls ? "large" : "regular"}
        modelOption={currentModelOption}
        selection={currentModelSelection}
        provider={selectedProviderStatus?.driver}
        reportedSelection={props.reportedModelSelection}
        reportedFastMode={props.reportedFastMode}
        prompt={draftMessage}
        surfaceColor={composerPanel}
        iconOnly={!compactEditor.isExpanded}
        nameOnly={modelRoom < NAME_ONLY_MODEL_WIDTH}
        onPress={() => openSettings()}
      />
    </View>
  );

  return (
    <Animated.View
      onLayout={(event) => props.onHeightChange?.(event.nativeEvent.layout.height)}
      className="px-[12px]"
      style={{
        paddingTop: 6,
        paddingBottom: (props.bottomInset ?? 0) + THREAD_COMPOSER_BOTTOM_GUTTER,
        backgroundColor:
          Platform.OS === "android" ? themeColorWithAlpha(composerPanel, 1) : undefined,
      }}
    >
      <Animated.View
        className="relative w-full self-center"
        style={{ maxWidth: props.contentMaxWidth }}
      >
        {props.draftControls}
        {showsCommandMenu && composerMenu.trigger ? (
          <ComposerPopoverAnchor>
            <Animated.View className="gap-2" style={props.commandMenuStyle}>
              <ComposerCommandPopover
                items={composerMenu.items}
                triggerKind={composerMenu.trigger.kind}
                query={composerMenu.trigger.query}
                isLoading={composerMenu.isLoading}
                error={composerMenu.error}
                onSelect={composerMenu.onSelect}
              />
            </Animated.View>
          </ComposerPopoverAnchor>
        ) : null}

        {selectedProviderStatus?.compatibilityAdvisory?.message &&
        (selectedProviderStatus.compatibilityAdvisory.status === "unsupported" ||
          selectedProviderStatus.compatibilityAdvisory.status === "broken") ? (
          <Text
            accessibilityRole={
              selectedProviderStatus.compatibilityAdvisory.status === "broken" ? "alert" : undefined
            }
            accessibilityLiveRegion={
              selectedProviderStatus.compatibilityAdvisory.status === "broken"
                ? "assertive"
                : "polite"
            }
            className={
              selectedProviderStatus.compatibilityAdvisory.status === "broken"
                ? "bg-danger px-3 py-2 text-xs text-danger-foreground"
                : "px-3 py-2 text-xs text-foreground"
            }
          >
            {selectedProviderStatus.compatibilityAdvisory.message}
          </Text>
        ) : null}
        {modelUnavailable ? (
          <Button
            label={gt`Model unavailable. Open model settings.`}
            tone="text"
            onPress={() => openSettings()}
          />
        ) : null}

        <ComposerControls
          mode={
            props.onUpdateInteractionMode &&
            selectedProviderStatus &&
            selectedProviderStatus.showInteractionModeToggle !== false
              ? {
                  value: props.selectedThread.interactionMode,
                  disabled: controlsDisabled,
                  onChange: (mode) => {
                    if (!controlsDisabled && mode !== props.selectedThread.interactionMode)
                      props.onUpdateInteractionMode?.(mode);
                  },
                }
              : undefined
          }
          effort={
            effortDescriptor && effortLabel
              ? {
                  label: effortLabel,
                  levelIds: effortScale?.choices.map((choice) => choice.id) ?? [],
                  levelId: effortScale?.currentValue ?? null,
                  disabled: controlsDisabled,
                  onPress: () => {
                    if (!controlsDisabled) openSettings(effortDescriptor.id);
                  },
                }
              : undefined
          }
          coralThreadRef={coralThreadRef}
          usage={
            usageWarning
              ? {
                  label: usageWarning.window.label,
                  remaining: usageWarning.remaining,
                  runsOutIn:
                    usageWarning.runsOutAt === null
                      ? null
                      : approximateTimeUntil(usageWarning.runsOutAt, usageReportNow),
                  // fincke: thread settings lists every provider's limits inline
                  onPress: () => {
                    if (!controlsDisabled) openSettings();
                  },
                }
              : undefined
          }
        />

        {fanOutLineup && depth === null ? (
          <FanOutChip
            lineup={fanOutLineup}
            environmentId={props.environmentId}
            projectId={props.selectedThread.projectId}
            disabled={composerLocked}
            onPress={() => openFanOut(fanOutBlockedReason)}
          />
        ) : null}

        <ComposerSurface
          animateLayout={false}
          style={{
            borderRadius: usesLargeControls ? 31 : 27,
            borderCurve: "circular",
            overflow: "hidden",
            paddingVertical: surfacePaddingVertical,
          }}
        >
          {showAttachmentStrip ? editingAttachments : null}
          {attachmentBlockReason !== null ? (
            <View className="flex-row items-center gap-1.5 px-4 py-1.5">
              <SymbolView
                name="exclamationmark.triangle"
                size={13}
                tintColorClassName="accent-warning-foreground"
                type="monochrome"
              />
              <Text
                accessibilityRole="alert"
                className="min-w-0 flex-1 text-xs text-warning-foreground"
              >
                {attachmentBlockReason}
              </Text>
            </View>
          ) : null}
          <View
            onLayout={(event) => {
              compactEditor.onRowLayout(event);
              setCompactRowWidth(event.nativeEvent.layout.width);
            }}
          >
            <View className="flex-row items-end">
              <ComposerAttachmentButton
                size={usesLargeControls ? "large" : "regular"}
                disabled={isEditorLocked}
                supportsFiles={
                  props.serverConfig?.environment.capabilities.fileAttachments !== undefined
                }
                unavailableReason={coralSelected ? messages(CORAL_TEXT_ONLY) : null}
                onPickMedia={props.onPickDraftMedia}
                onPickFiles={props.onPickDraftFiles}
                {...(canAddSecret
                  ? {
                      onAddSecret: () =>
                        openAddSecret(captureComposerDraftInsertion(composerDraftKey)),
                    }
                  : {})}
              />
              {addingSecret ? (
                <ComposerAddSecretSheet
                  environmentId={props.environmentId}
                  threadId={props.selectedThread.id}
                  takenNames={addingSecret.takenNames}
                  onAdded={insertSecretReference}
                  onClose={() => setAddingSecret(null)}
                />
              ) : null}
              {depth ? (
                <ComposerWorkControls
                  fanOut={{
                    level: fanOutLineup
                      ? fanOutAggressionLabel(fanOutLineup.aggression, messages)
                      : null,
                    disabled: composerLocked,
                    onPress: () => openFanOut(fanOutBlockedReason),
                  }}
                  depth={depth}
                  disabled={composerLocked}
                  onDepthPress={openDepth}
                  size={usesLargeControls ? "large" : "regular"}
                  available={workControlsRoom}
                />
              ) : null}
              <Animated.View
                ref={rowRef}
                className="min-w-0 flex-1"
                onLayout={compactEditor.onEditorLayout}
                style={[
                  {
                    minWidth:
                      compactEditor.isExpanded ||
                      stripAttachments.length > 0 ||
                      compactControl !== null ||
                      depth !== null
                        ? 0
                        : INLINE_EDITOR_MIN_WIDTH,
                  },
                  compactEditor.containerStyle,
                  compactEditor.isExpanded ? { flex: 0, width: 0 } : undefined,
                ]}
              ></Animated.View>
              {/* TalkBack orders siblings by position; outside this row the editor reads after Send. */}
              <Animated.View style={compactEditor.editorStyle}>
                <ComposerEditor
                  hidden={props.hidden}
                  draftKey={composerDraftKey}
                  environmentId={props.environmentId}
                  onOpenMention={(path) => {
                    Keyboard.dismiss();
                    if (props.isDraft) {
                      navigation.navigate("NewTaskFile", {
                        environmentId: String(props.environmentId),
                        cwd: props.projectCwd ?? undefined,
                        path: fileRoutePathSegments(path),
                      });
                    } else {
                      navigation.navigate("ThreadFile", {
                        environmentId: String(props.environmentId),
                        threadId: String(props.selectedThread.id),
                        path: fileRoutePathSegments(path),
                      });
                    }
                  }}
                  onOpenAttachment={openDraftDocument}
                  chipsInert={!isExpanded}
                  onInertChipPress={() => inputRef.current?.focus()}
                  ref={inputRef}
                  multiline
                  value={draftMessage}
                  // The save uses a draft snapshot; further typing would be discarded on success.
                  readOnly={isEditorLocked}
                  onContextPasteStart={nativePasteSubmit.beginContextPaste}
                  skills={composerMenu.skills}
                  selection={composerMenu.selection}
                  onChangeText={(text) => {
                    perfProbe?.key();
                    // Native readOnly blocks new input. Events already accepted before a queued send still belong to this draft.
                    if (composerLocked || !ownsActiveDraft()) return;
                    // Mobile has no Tab key; a leading space has no other use in an empty draft.
                    if (offeredPromptSuggestion !== null && (text === " " || text === "\u3000")) {
                      const end = offeredPromptSuggestion.length;
                      props.onChangeDraftMessage(offeredPromptSuggestion);
                      // The typed space's caret is reported next and would be paired with the suggestion.
                      acceptedSuggestionRef.current = offeredPromptSuggestion;
                      // UIKit places its caret after the typed space once this edit returns.
                      requestAnimationFrame(() =>
                        inputRef.current?.setSelection({ start: end, end }),
                      );
                      return;
                    }
                    const previous = getComposerDraftSnapshot(composerDraftKey).text;
                    props.onChangeDraftMessage(text);
                    offerToSecurePastedKeys(previous, text);
                  }}
                  onSelectionChange={(selection) => {
                    const accepted = acceptedSuggestionRef.current;
                    acceptedSuggestionRef.current = null;
                    if (accepted === null) {
                      composerMenu.onSelectionChange(selection);
                      return;
                    }
                    const caret = { start: accepted.length, end: accepted.length };
                    rememberComposerDraftSelection(composerDraftKey, accepted, caret);
                    composerMenu.onSelectionChange(caret);
                  }}
                  onPasteImages={(uris) => {
                    if (isEditorLocked) return;
                    void nativePasteSubmit.pasteImages(uris);
                  }}
                  onPasteImagesPending={nativePasteSubmit.imagesPending}
                  onPasteText={(paste) => {
                    if (composerLocked || !ownsActiveDraft()) return;
                    const insertion = replaceTextSelection({
                      value: paste.value,
                      selection: paste.selection,
                      text: paste.text,
                    });
                    const insertPaste = () => {
                      const selection = { start: insertion.cursor, end: insertion.cursor };
                      props.onChangeDraftMessage(insertion.value);
                      composerMenu.onSelectionChange(selection);
                    };
                    if (coralSelected) {
                      if (assistantCitationDraftWithinLimit(insertion.value)) {
                        insertPaste();
                        return;
                      }
                      // Also cancels a send that was waiting for this paste.
                      nativePasteSubmit.beginTextPaste()(false);
                      Dialog.alert(
                        gt`Pasted text is too large for this message`,
                        gt`Coral can't take it as an attachment. Paste a shorter part.`,
                      );
                      return;
                    }
                    const capabilities = props.serverConfig?.environment.capabilities;
                    const advertisedMax = capabilities?.fileAttachments?.maxUploadBytes;
                    const maxBytes =
                      advertisedMax === undefined
                        ? null
                        : clampFileAttachmentUploadBytes(advertisedMax);
                    const wouldExceedInputLimit =
                      paste.value.length -
                        Math.max(0, paste.selection.end - paste.selection.start) +
                        paste.text.length >
                      PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
                    const retained = getComposerDraftAfterSelection(composerDraftKey, {
                      text: paste.value,
                      ...paste.selection,
                    });
                    const keptCount =
                      queuedEdit === null
                        ? 0
                        : keptQueuedEditAttachments(queuedEdit.edit, retained.context).length;
                    const canAttach =
                      maxBytes !== null &&
                      retained.attachments.length + keptCount <
                        PROVIDER_SEND_TURN_MAX_ATTACHMENTS &&
                      new TextEncoder().encode(paste.text).byteLength <= maxBytes;
                    if (
                      pastedTextDisposition({
                        text: paste.text,
                        wouldExceedInputLimit,
                        canAttach: true,
                      }) === "attachment"
                    ) {
                      if (!canAttach && !wouldExceedInputLimit) {
                        insertPaste();
                        return;
                      }
                      const finish = nativePasteSubmit.beginTextPaste();
                      if (canAttach) {
                        void props.onNativePasteText(paste).then(finish, () => finish(false));
                      } else {
                        finish(false);
                        Dialog.alert(
                          gt`Pasted text is too large for this message`,
                          gt`Remove some text or an attachment, then paste again.`,
                        );
                      }
                      return;
                    }
                    insertPaste();
                  }}
                  placeholder={editorPlaceholder}
                  placeholderHint={editorPlaceholderHint}
                  onFocus={handleFocus}
                  onBlur={handleBlur}
                  onSubmit={(alternate) =>
                    void handleSend(
                      alternate && sendPresentation.alternate !== null
                        ? sendPresentation.alternate
                        : undefined,
                    )
                  }
                  submitTitle={sendLabel}
                  alternateSubmitTitle={
                    sendPresentation.alternate === null
                      ? sendLabel
                      : followUpTitle(sendPresentation.alternate, sendPresentation, messages)
                  }
                  {...compactEditor.editorProps}
                  textStyle={{
                    ...bodyText,
                    color: foregroundColor,
                  }}
                />
              </Animated.View>
              {!showAttachmentStrip && stripAttachments.length > 0 ? (
                <View className="h-[44px] shrink-0 flex-row items-center gap-1 pl-1">
                  {stripAttachments.slice(0, compactAttachmentLimit).map((attachment) => (
                    <ComposerAttachmentThumbnail
                      environmentId={props.environmentId}
                      key={attachment.id}
                      attachment={attachment}
                      size={30}
                      borderRadius={8}
                      compact
                      onPressPreview={isEditorLocked ? undefined : onPressPreview}
                      onPressVideo={isEditorLocked ? undefined : onPressVideo}
                    />
                  ))}
                  {stripAttachments.length > compactAttachmentLimit ? (
                    <View className="size-[30px] items-center justify-center rounded-lg bg-subtle-strong">
                      <Text className="text-foreground-muted text-2xs font-t3-bold">
                        +{stripAttachments.length - compactAttachmentLimit}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
              <View
                className="min-w-0 shrink flex-row items-center"
                style={
                  compactEditor.isExpanded ? { flex: 1, justifyContent: "flex-end" } : undefined
                }
              >
                <Animated.View
                  key={compactEditor.isExpanded ? "expanded" : "compact"}
                  className="min-w-0 shrink flex-row items-center"
                  entering={compactEditor.toolbarControlsEntering}
                >
                  {compactControl}
                  {modelControl}
                </Animated.View>
                {showStopAction ? (
                  <ComposerActionButton
                    size={usesLargeControls ? "large" : "regular"}
                    accessibilityLabel={gt`Stop agent`}
                    icon="stop.fill"
                    variant="danger"
                    appearance="stop"
                    disabled={!props.canOperateThread}
                    onPress={props.onStopThread}
                  />
                ) : null}
                {/* Send keeps the trailing edge, so Stop going away never puts it under a tap. */}
                {showResumeAction ? (
                  <ComposerActionButton
                    size={usesLargeControls ? "large" : "regular"}
                    accessibilityLabel={gt`Resume thread`}
                    icon="play"
                    disabled={!props.canOperateThread || resumingQueue}
                    onPress={() => void handleResumeQueue()}
                  />
                ) : showSendAction ? (
                  <SendActionButton
                    size={usesLargeControls ? "large" : "regular"}
                    accessibilityLabel={sendBlockedReason ?? sendLabel}
                    label={sendName}
                    alternate={alternateSend}
                    presentation={sendPresentation}
                    disabled={!canSend}
                    onSend={(followUp) => handleSend(followUp)}
                  />
                ) : null}
              </View>
            </View>
          </View>
        </ComposerSurface>

        {props.connectionState === "connected" && operateDenied ? (
          <Text className="pt-2 text-xs text-foreground-muted">
            <T>This connection cannot control this task. You can still edit your draft.</T>
          </Text>
        ) : null}
      </Animated.View>

      <VideoPreviewModal source={previewVideo} onRequestClose={closePreview} />
      <FilePreviewModal source={previewFile} onRequestClose={closePreview} />
    </Animated.View>
  );
};

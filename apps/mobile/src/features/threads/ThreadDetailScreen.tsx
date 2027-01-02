// apps/mobile/src/features/threads/ThreadDetailScreen.tsx
// coordinates native thread content and composer presentation

import { leadingBoundary } from "@456code/client-runtime/composer-editor/inline-context-references";
import { FanOutApprovals } from "../../fincke/FanOutLaunchCard";
import { ChildThreadApprovals } from "./ChildThreadApprovals";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { errorDisplayMessage } from "@456code/client-runtime/errors";
import { parseFastModeCommand, resolveFastModeCommand } from "@456code/client-runtime/fast-mode";
import { hasProviderUsageLimits, isUsageLimitsCommand } from "@456code/shared/usageLimits";
import { buildModelOptions, serverConfigForCwd } from "../../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { readThreadIsCurrent, useThreadIsCurrent } from "../../state/thread-freshness";
import { useThreadSelection } from "../../state/use-thread-selection";
import {
  approvalArrivedSince,
  approvalSendEffect,
  approvalSendLine,
  type ApprovalSendEffect,
} from "@456code/client-runtime/state/approval-actions";
import {
  commandWaitsForTurn,
  composerRunsDraftLocally,
  FORK_UNAVAILABLE,
} from "@456code/client-runtime/state/composer-dispatch";
import { isCoralSelection } from "../../state/coral-send";
import { sendQueuesBehindTurn } from "./composerSendPresentation";
import { watchShownPage } from "./threadForkNavigation";
import { useForkFromRun } from "./useForkFromRun";
import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { useSidebarWorkspaceTabs } from "../layout/workspace/useSystemWorkspaceTabBar";
import { WaitingThreadReturnNotice } from "../layout/workspace/WaitingThreadReturnNotice";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Dialog from "../../components/ui/Dialog";
import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { mobilePreferencesAtom } from "../../state/preferences";
import { parseThreadKey, threadKey } from "@456code/client-runtime/state/entities";
import type { ThreadVisitWindow } from "@456code/client-runtime/since-you-left";
import { CHAT_LIST_ANCHOR_OFFSET } from "@456code/shared/chatList";
import { createThreadVisitTracker } from "@456code/client-runtime/state/thread-visits";
import {
  useChildThreadInputs,
  useQuietThreadShellSelector,
  useThreadReportedFastMode,
  useEnvironmentServerConfig,
  useThreadReportedModelSelection,
} from "../../state/entities";
import { MissingWorkspaceCard } from "./ThreadWorkspaceSheet";
import type { useMissingWorkspace } from "./useThreadWorkspace";
import { UsageLimitRecoveryCard } from "./UsageLimitRecoveryCard";
import { threadHandoffClosesComposer } from "@456code/client-runtime/state/peerLinks";
import { ThreadHandoffCard } from "./ThreadHandoffCard";
import { useFocusEffect, useIsFocused, useNavigation } from "@react-navigation/native";
import { useStableCallback } from "../../lib/useStableCallback";
import { subscribeAppState, useAppActive } from "../../lib/appState";
import {
  effectiveSnoozed,
  threadWokeAt,
  isIndefiniteSnooze,
  isThreadWokeUnseen,
  snoozeWakeLabel,
} from "@456code/client-runtime/state/thread-settled";
import type { WorktreeSetupCardProps } from "./worktree-setup-card";
import type { ComposerTextPaste } from "../../native/T3ComposerEditor.types";
import { type EnvironmentConnectionPhase } from "@456code/client-runtime/connection";
import type { ThreadStructureVisibleTurnItem } from "@456code/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@456code/client-runtime/state/shell";
import type { HandoffEndpoints } from "@456code/client-runtime/handoff";
import { hasPendingMergeBack } from "@456code/client-runtime/state/thread-workflows";
import { queuedRunEditBlockedReason } from "@456code/client-runtime/queued-run-edit";
import {
  childThreadInputsTitle,
  resolveLatestForkTarget,
} from "@456code/client-runtime/state/threads";
import { useKeyboardScrollToEnd } from "@legendapp/list/keyboard";
import { resolveProviderMentionSkillsForCwd } from "@456code/client-runtime/providerSkills";
import type { LegendListRef } from "@legendapp/list/react-native";
import { NativeLayoutObserver } from "../../native/NativeLayoutObserver";
import {
  deriveBottomControlInsets,
  deriveContentSideInsets,
  type NativeLayoutMetrics,
} from "../../lib/reserved-regions";
import { htmlRenderFromToolItem } from "@456code/shared/toolOutput";
import type { AssistantCitation } from "@456code/contracts/assistantCitations";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type {
  EnvironmentId,
  MessageId,
  RuntimeRequestId,
  RunId,
} from "@456code/contracts/baseSchemas";
import type { ProviderInteractionMode } from "@456code/contracts/providerPolicy";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import {
  isProviderNativeSubagentThread,
  type OrchestrationV2ProviderSession,
} from "@456code/contracts/orchestrationV2";
import type { UsageLimitsReport } from "@456code/contracts/providerUsageLimits";
import type { ServerConfig as T3ServerConfig } from "@456code/contracts/server";
import {
  codexArtifactTemplatePromptToAppend,
  type CodexArtifactTemplate,
} from "@456code/shared/codexArtifactTemplates";
import {
  declinePendingApprovals,
  sendApprovalFeedback,
  type ApprovalResponder,
  type ThreadUserInputQuestion,
} from "@456code/client-runtime/state/thread-requests";
import { useDeadlinePassed } from "../../lib/clock";
import {
  BACKGROUND_WORK_STOP_RETRY_AFTER_MS,
  type BackgroundWorkStopRequest,
  isBackgroundWorkStopPending,
  threadLimitRecoveryOwnsSnooze,
  compactBackgroundWorkLabels,
  splitPendingBackgroundWork,
  presentProviderGoal,
  providerGoalControls,
} from "@456code/client-runtime/state/thread-execution";
import { resolveSubagentPillSegment } from "@456code/client-runtime/state/thread-subagents";
import {
  formatModelSelectionEffort,
  type ProviderSubagentStatus,
} from "@456code/client-runtime/state/thread-execution";
import { formatModelSlugName, resolveSelectableModel } from "@456code/shared/model";
import { isFanOutHoldTask } from "@456code/shared/orchestrationV2PendingBackgroundWork";
import { getQueuedRunEdit, type QueuedRunEdit } from "../../state/queued-run-edit";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import type { ActiveTurnComposerAction } from "@456code/client-runtime/state/composer-dispatch";
import * as Haptics from "expo-haptics";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type RefObject,
} from "react";
import { useGT, useLocale, useMessages, plural, part } from "gt-react-native";

import {
  AccessibilityInfo,
  AppState,
  Keyboard,
  Platform,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import {
  KeyboardController,
  KeyboardStickyView,
  useKeyboardState,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  measure,
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { Toast } from "../../components/ui/Toast";
import { useBarOverlap, useContentTopInset } from "../../components/ui/useBarInset";
import { useWorkspacePaneState } from "../layout/adaptive-workspace-context";
import {
  useWorkspaceContentWidth,
  WorkspaceSettledContentWidthContext,
  useWorkspaceSettledContentWidth,
} from "../layout/workspace-content-width";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType, useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { collectProviderUsageLimits } from "@456code/shared/usageLimits";
import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import type { StatusTone } from "../../components/StatusPill";
import {
  getComposerDraftSnapshot,
  setFreshSessionPending,
  insertComposerCitation,
  useComposerDraft,
  type ComposerDraft,
} from "../../state/use-composer-drafts";
import type { AttachPreviewFile } from "../../lib/mediaActionsSource";
import type { ComposerMediaSource } from "../../lib/composerImages";
import { RenderErrorBoundary, RenderFailureView } from "../../components/RenderErrorBoundary";
import {
  ANDROID_READING_MAX_WIDTH,
  CHAT_CONTENT_MAX_WIDTH,
  type LayoutVariant,
} from "../../lib/layout";
import { editPendingThreadMessage } from "../../state/edit-pending-thread-message";
import { environmentCatalog } from "../../connection/catalog";
import { useThreadDevicePreviewCount } from "../../state/device";
import { ThreadBrowserFloat } from "../browser/ThreadBrowserFloat";
import { previewEnvironment } from "../../state/preview";
import { readWaitingBrowserTabId, useThreadBrowserSummary } from "../../state/subagentPreviews";
import { useHtmlRenderTheme } from "./HtmlRenderWebView";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  finishThreadMessageJump,
  pendingThreadMessageJump,
  subscribeThreadMessageJump,
} from "@456code/client-runtime/thread-message-jump";
import {
  clearThreadComposerError,
  setThreadComposerError,
  threadComposerErrorsAtom,
} from "../../state/thread-composer-error";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadStreamHaptics } from "./threadStreamHaptics";
import { useAtomCommand } from "../../state/use-atom-command";
import { orchestrationEnvironment } from "../../state/orchestration";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScopeDenied } from "../../state/session";
import type { PendingUserInputDraftAnswer } from "@456code/client-runtime/state/pending-user-input";
import type { RunStopPresentation } from "@456code/client-runtime/state/thread-execution";
import {
  buildThreadFeed,
  createThreadFeedCache,
  threadFeedEntryMatchesSource,
  type PendingApproval,
  type PendingUserInput,
  type ThreadFeedEntry,
  type ThreadFeedLatestRun,
} from "@456code/client-runtime/work-log/thread-feed";
import { acknowledgedThreadMessagesAtom } from "../../state/acknowledged-thread-messages";
import { pendingThreadCreationMessage } from "../../state/pending-thread-creation";
import {
  useQuietThreadStructure,
  useQuietVisibleTurnItemsValue,
  useTimelineVisibleTurnItems,
} from "../../state/use-thread-detail";
import {
  appendAcceptedThreadMessages,
  selectPendingAcknowledgedMessages,
  threadFeedJumpTargets,
  type ThreadFeedJumpDirection,
  type ThreadFeedRow,
} from "./pending-thread-feed";
import { PendingApprovalCard } from "./PendingApprovalCard";
import { ComposerErrorNotice } from "./ComposerErrorNotice";
import { ManagedRuntimeModeNotice } from "./ManagedRuntimeModeNotice";
import { FreshSessionNotice } from "./FreshSessionNotice";
import { ComposerUsageLimits } from "./ComposerUsageLimits";
import { PendingUserInputCard } from "./PendingUserInputCard";
import { ProviderSubagentBar } from "./ProviderSubagentBar";
import { ThreadCreationFailedCard } from "./ThreadCreationFailedCard";
import {
  ThreadStatusStrip,
  ThreadStripInset,
  threadStripHasContent,
  useThreadStripFiles,
  useThreadStripFits,
  useThreadStripInset,
  type ThreadStripContent,
} from "./ThreadStatusStrip";
import {
  type FeedStepControls,
  feedStepAvailability,
  FLOATING_WORKING_CONTROL_COVERAGE,
  FloatingWorkingControl,
} from "./floating-working-control";
import {
  connectionFloatingStatus,
  type FloatingStatusAction,
  type FloatingWorkingStatus,
} from "./floating-working-status";
import { ThreadGoalSheet } from "./ThreadGoalSheet";
import { ThreadStatusLine, type ThreadStatusLineModel } from "./thread-context-divider";
import {
  derivePendingUserInputMaxHeight,
  ESTIMATED_KEYBOARD_HEIGHT,
  USER_INPUT_TOGGLE_DURATION_MS,
} from "./pendingUserInputLayout";
import { useComposerBottomInset } from "../../components/ComposerSurface";
import {
  COMPOSER_COLLAPSED_CHROME,
  ThreadComposer,
  type ApprovalsAtSend,
  type ComposerSendHandle,
  type ThreadComposerProps,
} from "./ThreadComposer";
import { ComposerPopoverHost } from "./ComposerPopoverHost";
import { ThreadFeed, type ThreadFeedHistoryControls, type ThreadFeedJumps } from "./ThreadFeed";
import { WorkspaceMutationIdProvider } from "./WorkspaceMutationIdProvider";
import { useThreadHasSubagents, useThreadTurnSubagents } from "./ThreadAgentsSheet";
import { ComposerQueuedEditBanner } from "./ComposerQueuedEdit";
import { useThreadQueuedCount } from "./ThreadQueueControl";
import { ComposerScrim } from "../../fincke/ComposerScrim";
import { ThreadSideChatsRow } from "./ThreadSideChatsRow";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import { resolveThreadFeedSubmissionAnchor } from "./thread-feed-scroll-position";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { withImplementPlan } from "../../fincke/implement-plan";
import { threadOpens } from "../../state/threadOpens";
import { McpServerIconsProvider } from "./McpServerIconsContext";

export interface ThreadDetailScreenProps {
  readonly draftMode?: {
    /** viewportHeight excludes the composer so draft chrome can resize it without feedback. */
    readonly content: (
      headerInset: number,
      bottomInset: number,
      viewportHeight: number,
    ) => React.ReactNode;
    readonly controls: (viewportHeight: number) => React.ReactNode;
    readonly editorRef: React.RefObject<ComposerEditorHandle | null>;
    readonly sendBlockedReason: string | null;
    readonly interactionLocked: boolean;
  };
  readonly worktreeSetup?: WorktreeSetupCardProps | null;
  readonly canOperateThread: boolean;
  readonly selectedThread: EnvironmentThreadShell;
  /** Use this for detail reads; it stays null until queued creation reaches the server. */
  readonly selectedThreadDetailRef: ScopedThreadRef | null;
  readonly sideChats?: ReadonlyArray<EnvironmentThreadShell>;
  readonly onCloseSideChats?: (() => void) | undefined;
  readonly onCloseBackground?: (() => void) | undefined;
  readonly onOpenAgentsInspector?: () => void;
  readonly onOpenBrowserInspector?: ((tabId?: string) => void) | undefined;
  readonly onOpenChangesInspector?: (path?: string, turnCount?: number) => void;
  readonly contentPresentation: ThreadContentPresentation;
  /** The thread's cached messages are checking in; see `ThreadFeedProps.syncing`. */
  readonly syncing?: boolean;
  readonly screenTone: StatusTone;
  readonly connectionError: string | null;
  readonly environmentLabel: string | null;
  readonly selectedThreadFeed?: ReadonlyArray<ThreadFeedEntry>;
  readonly pendingCreationMessage?: QueuedThreadMessage | null;
  readonly pendingHandoff?: HandoffEndpoints | null;
  readonly activityRun: ThreadFeedLatestRun | null;
  readonly activeWorkStartedAt: string | null;
  readonly runlessWorkActive?: boolean;
  readonly providerSubagentStatus?: ProviderSubagentStatus | null;
  readonly extensionStatuses?: NonNullable<OrchestrationV2ProviderSession["extensionStatuses"]>;
  readonly isCompacting: boolean;
  /** Set while the next send compacts the thread first. */
  readonly compactBeforeSend?: ThreadComposerProps["compactBeforeSend"];
  readonly creationState:
    | {
        readonly kind: "preparing";
        readonly preparingWorktree: boolean;
        readonly serverOwned: boolean;
      }
    | { readonly kind: "failed"; readonly reason: string; readonly onEditTask: () => void }
    | null;
  readonly activePendingApproval: PendingApproval | null;
  readonly activePendingApprovals: ReadonlyArray<PendingApproval>;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly activePendingUserInput: PendingUserInput | null;
  readonly activePendingUserInputDrafts: Record<string, PendingUserInputDraftAnswer>;
  readonly activePendingUserInputAnswers: Record<string, string | ReadonlyArray<string>> | null;
  readonly respondingUserInputId: RuntimeRequestId | null;
  readonly connectionStateLabel: EnvironmentConnectionPhase;
  readonly historyControls?: ThreadFeedHistoryControls;
  readonly activeThreadBusy: boolean;
  readonly canStopThread: boolean;
  readonly queuedRunEdit: QueuedRunEdit | null;
  readonly composerDraftKey: string | null;
  readonly followUpBehavior: FollowUpBehavior;
  readonly canSteerActiveTurn: boolean;
  readonly isSavingQueuedEdit: boolean;
  readonly onCancelQueuedRunEdit: () => void;
  readonly onRemoveQueuedEditAttachment: (attachmentId: string) => void;
  readonly environmentId: EnvironmentId;
  readonly projectWorkspaceRoot: string | null;
  readonly threadCwd: string | null;
  readonly selectedThreadQueueCount: number;
  /** The provider's predicted next prompt, offered while the composer is empty. */
  readonly promptSuggestion?: string | null;
  readonly queuedMessages: ReadonlyArray<QueuedThreadMessage>;
  readonly dispatchingMessageId: MessageId | null;
  readonly serverConfig: T3ServerConfig | null;
  readonly layoutVariant?: LayoutVariant;
  readonly usesAutomaticContentInsets?: boolean;
  readonly onHeaderMaterialVisibilityChange?: (visible: boolean) => void;
  readonly onOpenConnectionEditor: () => void;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onPickDraftMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>) => Promise<boolean>;
  readonly onAttachPreviewFile?: AttachPreviewFile;
  readonly onNativePasteText: (paste: ComposerTextPaste) => Promise<boolean>;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onStopThread: () => void;
  /** Present while the thread's queue is held. */
  readonly onResumeQueue: (() => Promise<void>) | null;
  readonly missingWorkspace?: ReturnType<typeof useMissingWorkspace>;
  readonly offersSideChat: boolean;
  readonly offersCrossCheck: boolean;
  readonly offersConsultation: boolean;
  readonly onSendMessage: (
    followUp?: ActiveTurnComposerAction,
    beforeDispatch?: (
      text: string,
      hasAttachmentsOrContext: boolean,
    ) => Promise<boolean | "responded">,
    onWillEnqueue?: () => void,
  ) => Promise<MessageId | null>;
  /** Queues a standalone text command, such as `/goal clear`, without touching the draft. */
  readonly onSendCommand: (text: string) => Promise<MessageId | null>;
  readonly onReconnectEnvironment: () => void;
  readonly canSwitchThreadProvider: boolean;
  readonly onSetThreadFastMode: (fastMode: boolean) => void;
  readonly onUpdateThreadInteractionMode?: (interactionMode: ProviderInteractionMode) => void;
  readonly onRespondToApproval: ApprovalResponder;
  readonly onSelectUserInputOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => void;
  readonly onChangeUserInputCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onSubmitUserInput: () => Promise<unknown>;
  readonly onDismissUserInput: () => Promise<unknown>;
  readonly showContent?: boolean;
}

// iOS questions overlay the controls; Android questions stack with child approvals.
const ComposerPanels = Platform.OS === "android" ? Animated.ScrollView : Animated.View;

/** Reads the draft here, so typing re-renders the card and not the thread body. */
function ComposerApprovalCard({
  draftKey,
  canSend,
  effectOf,
  runsInApp,
  onQueueInstead,
  ...card
}: Omit<ComponentProps<typeof PendingApprovalCard>, "sendLine"> & {
  readonly draftKey: string;
  readonly canSend: boolean;
  readonly effectOf: (message: ComposerDraft) => ApprovalSendEffect;
  /** Whether the draft is a command the app runs itself, so nothing would be sent. */
  readonly runsInApp: (message: ComposerDraft, queues: boolean) => boolean;
}) {
  const m = useMessages();
  const draft = useComposerDraft(draftKey);
  const { selectedThreadDetailRef } = useThreadSelection();
  const current = useThreadIsCurrent(selectedThreadDetailRef);
  const effect = effectOf(draft);
  const queues = effect.kind === "queue";
  // Out of date only a queued message is taken; a send that answers the request is refused.
  const sendLine =
    canSend && !runsInApp(draft, queues) && (current || queues)
      ? approvalSendLine(effect, draft.text.trim().length > 0 || draft.attachments.length > 0, m)
      : null;
  return (
    <PendingApprovalCard
      {...card}
      sendLine={sendLine}
      onQueueInstead={runsInApp(draft, true) ? null : onQueueInstead}
    />
  );
}

// how many focused screens show a thread: a pane and a pushed copy can overlap as one replaces the other
const shownThreadScreensAtom = Atom.family((key: string) =>
  Atom.make(0).pipe(Atom.keepAlive, Atom.withLabel(`mobile-thread-screens:${key}`)),
);

const appForegroundAtom = Atom.make((get) => {
  const isForeground = () => AppState.currentState !== "background";
  get.addFinalizer(subscribeAppState(() => get.setSelf(isForeground())));
  return isForeground();
}).pipe(Atom.withLabel("mobile-app-foreground"));

const threadOnScreenAtom = Atom.family((key: string) =>
  Atom.make((get) => get(appForegroundAtom) && get(shownThreadScreensAtom(key)) > 0).pipe(
    Atom.withLabel(`mobile-thread-on-screen:${key}`),
  ),
);

/**
 * Whether Details shows its Browser tool, which streams the same tab. The chosen tool alone can't
 * tell: it outlives the sheet.
 */
function useBrowserToolShown(): boolean {
  return useWorkspacePaneState().openInspectorMode === "browser";
}

// A child, so focus and app state changes do not re-render the thread body.
// The native stack keeps covered screens mounted, so gate on focus too.
function ThreadViewEffects(props: { readonly threadRef: ScopedThreadRef | null }) {
  const screenIsFocused = useIsFocused();
  const appIsActive = useAppActive();
  const shownKey = screenIsFocused && props.threadRef !== null ? threadKey(props.threadRef) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the visit tracker, which lives outside React, which thread's screen has focus
  useEffect(() => {
    if (shownKey === null) return;
    const shown = shownThreadScreensAtom(shownKey);
    appAtomRegistry.update(shown, (count) => count + 1);
    return () => appAtomRegistry.update(shown, (count) => count - 1);
  }, [shownKey]);
  const threadRef = screenIsFocused && appIsActive ? props.threadRef : null;
  const config = useEnvironmentServerConfig(threadRef?.environmentId ?? null);
  const theme = useHtmlRenderTheme();
  useAtomMount(threadStreamHaptics(threadRef));
  useAtomMount(
    previewEnvironment.htmlPreviewTheme(
      config?.environment.capabilities.htmlPreviewTheme === true ? threadRef : null,
      theme,
    ),
  );
  return null;
}

/**
 * Hands the feed the screen width measured for a native column; elsewhere keeps the inherited one.
 * Always the same element, so the feed below is not remounted when the width arrives.
 */
function ColumnWidth(props: { readonly width: number | null; readonly children: React.ReactNode }) {
  const inherited = useWorkspaceSettledContentWidth();
  return (
    <WorkspaceSettledContentWidthContext value={props.width ?? inherited}>
      {props.children}
    </WorkspaceSettledContentWidthContext>
  );
}
const USAGE_LIMITS_PANEL_GAP = 12;
const FEED_END_GAP = 12;
const USAGE_LIMITS_PANEL_MIN_HEIGHT = 44;
const QUESTION_BAR_HEIGHT = 44;
const QUESTION_MIN_HEIGHT = 160;
/** The gap between the two cards, and the one under the header. */
const REQUEST_CARD_GAPS = 24;
const APPROVAL_SEND_NOTICE = "approval-send";
const NO_MESSAGE = { text: "", attachments: [] };
// The phone has no typing guard: every waiting request is on the card.
const NO_HELD_REQUESTS: ReadonlySet<string> = new Set();

const USER_INPUT_TOGGLE_TIMING = {
  duration: USER_INPUT_TOGGLE_DURATION_MS,
  easing: Easing.out(Easing.cubic),
};

// A scheduled wake can happen without a newer server update, so the tracker
// is told when one takes effect. The shell's updatedAt ticks while a run
// streams; the tracker follows it outside React.
const wakeAwareVisitShell = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  return Atom.make((get) => {
    const shell = get(environmentThreadShells.threadShellAtom(ref));
    if (shell === null) return null;
    const nowMs = Date.now();
    const wokeAt = threadWokeAt(shell, { now: new Date(nowMs).toISOString() });
    const wakeAtMs = shell.snoozedUntil == null ? NaN : Date.parse(shell.snoozedUntil);
    if (wokeAt === null && wakeAtMs > nowMs) {
      const timer = setTimeout(
        () => get.refreshSelf(),
        Math.min(wakeAtMs - nowMs + 50, 2_147_483_647),
      );
      get.addFinalizer(() => clearTimeout(timer));
    }
    return { ...shell, wokeAt };
  }).pipe(Atom.withLabel(`mobile-thread-visit-shell:${key}`));
});

const threadVisitTracker = createThreadVisitTracker({
  threadOpens,
  threadShellAtom: (ref) => wakeAwareVisitShell(threadKey(ref)),
  sessionGenerationAtom: environmentCatalog.sessionGenerationAtom,
  visit: threadEnvironment.visit,
  viewingAtom: (ref) => threadOnScreenAtom(threadKey(ref)),
  threadDetails: environmentThreadDetails,
});

// Past the composer's 180 ms height animation.
const COMPOSER_HEIGHT_SETTLE_MS = 220;
// Android's default long-press timeout, when a TextView starts its selection.
const ANDROID_LONG_PRESS_MS = 400;
const NO_RUN_STOP_ATOM = Atom.make<RunStopPresentation | null>(null).pipe(
  Atom.withLabel("mobile-thread-run-stop:empty"),
);
const EMPTY_TIMELINE_SEQUENCE_ATOM = Atom.make(0).pipe(
  Atom.withLabel("mobile-thread-timeline-sequence:empty"),
);

const selectHasCompactableMessage = (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) =>
  rows.some(
    ({ item }) =>
      item.type === "user_message" &&
      ((item.attachments?.length ?? 0) > 0 || item.text.trim().toLowerCase() !== "/compact"),
  );

/**
 * Isolated sibling that owns `isolatedTimelineVisibleTurnItemsAtom` and `buildThreadFeed` so
 * tool updates stay inside the timeline instead of cascading through `ThreadDetailScreen`,
 * its header, or `ThreadComposer`, while streamed assistant and reasoning deltas stay inside
 * their individual rows.
 */
function ThreadTimelineFeed(
  props: Omit<ComponentProps<typeof ThreadFeed>, "feed"> & {
    readonly pendingCreationMessage: QueuedThreadMessage | null;
    /** Runs after every commit of the feed, never on a scroll. Must keep its identity. */
    readonly onFeedCommit: (feed: ReadonlyArray<ThreadFeedEntry>) => void;
  },
) {
  const { pendingCreationMessage, onFeedCommit, ...feedProps } = props;
  const resolve = useMessages();
  const locale = useLocale();
  const timelineVisibleTurnItems = useTimelineVisibleTurnItems(feedProps.detailRef);
  const structure = useQuietThreadStructure(feedProps.detailRef);
  const acknowledgedMessages = useAtomValue(acknowledgedThreadMessagesAtom);
  const threadKey = scopedThreadKey(feedProps.environmentId, feedProps.threadId);
  const hasAcknowledgedForThread = acknowledgedMessages.some(
    (entry) =>
      entry.environmentId === feedProps.environmentId && entry.threadId === feedProps.threadId,
  );
  const sequence = useAtomValue(
    feedProps.detailRef === null || !hasAcknowledgedForThread
      ? EMPTY_TIMELINE_SEQUENCE_ATOM
      : environmentThreadDetails.sequenceAtom(feedProps.detailRef),
  );
  const [feedCache] = useState(createThreadFeedCache);
  const projectedMessages = structure?.projection.messages;
  const pendingCreation =
    pendingCreationMessage !== null &&
    !projectedMessages?.some((message) => message.id === pendingCreationMessage.messageId)
      ? [pendingThreadCreationMessage(pendingCreationMessage)]
      : [];
  const baseFeed = buildThreadFeed(timelineVisibleTurnItems, {
    anchoredMessages: pendingCreation,
    attempts: structure?.projection.attempts,
    nodes: structure?.projection.nodes,
    cache: feedCache,
    resolve,
    locale,
  });
  const pendingAcknowledgments = selectPendingAcknowledgedMessages(acknowledgedMessages, {
    threadKey,
    queuedMessages: feedProps.queuedMessages.filter((message) => message.creation === undefined),
    sequence,
    projectedMessages,
  });
  const feed = appendAcceptedThreadMessages(
    baseFeed,
    pendingAcknowledgments,
    pendingCreation.length > 0 ? pendingCreationMessage : null,
  );
  // A message on its way is already taking the merged context along.
  const mergeBackPending =
    feedProps.queuedMessages.length === 0 &&
    pendingAcknowledgments.length === 0 &&
    hasPendingMergeBack(feedProps.threadId, structure?.projection.contextTransfers);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the native list's rows, which only exist once the feed has committed
  useEffect(() => onFeedCommit(feed));
  return <ThreadFeed {...feedProps} feed={feed} mergeBackPending={mergeBackPending} />;
}

const SINCE_YOU_LEFT_ROW = "since-you-left" satisfies ThreadFeedRow["type"];

/** The line's key in the list, or null when this visit has none or its rows aren't shown. */
function sinceYouLeftRowKey(list: LegendListRef | null): string | null {
  const rows: ReadonlyArray<ThreadFeedRow> = list?.getState().data ?? [];
  return rows.findLast((row) => row.type === SINCE_YOU_LEFT_ROW)?.id ?? null;
}

const FEED_STEP_BUSY_DELAY_MS = 250;
const FEED_STEP_NOTICE_MS = 4_000;

/** Previous, next and the since-you-left jump: what the feed has to go to, and how a jump went. */
function useFeedSteps(input: {
  readonly listRef: RefObject<LegendListRef | null>;
  readonly visit: ThreadVisitWindow | null;
  readonly ready: boolean;
  readonly isAtEnd: boolean;
  readonly hasMoreHistory: boolean;
  readonly hidesToolCalls: boolean;
}) {
  const gt = useGT();
  const { listRef, visit, ready, isAtEnd } = input;
  const jumpsRef = useRef<ThreadFeedJumps | null>(null);
  const [hasStops, setHasStops] = useState(false);
  const [hasSinceYouLeft, setHasSinceYouLeft] = useState(false);
  const [seenVisit, setSeenVisit] = useState<ThreadVisitWindow | null>(null);
  const markSinceYouLeftSeen = useStableCallback(() => {
    if (visit !== null) setSeenVisit((current) => (current === visit ? current : visit));
  });
  const [isAtStart, setIsAtStart] = useState(false);
  const [busy, setBusy] = useState<ThreadFeedJumpDirection | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ended, setEnded] = useState<{
    readonly direction: ThreadFeedJumpDirection;
    readonly stops: number;
  } | null>(null);
  // new output can add a stop below, so reaching or leaving the end asks again
  const [endedAtEnd, setEndedAtEnd] = useState(isAtEnd);
  if (endedAtEnd !== isAtEnd) {
    setEndedAtEnd(isAtEnd);
    setEnded(null);
  }
  const timersRef = useRef<{
    busy: ReturnType<typeof setTimeout> | null;
    notice: ReturnType<typeof setTimeout> | null;
  }>({ busy: null, notice: null });
  const stepRef = useRef(0);
  const clearTimers = () => {
    const timers = timersRef.current;
    if (timers.busy !== null) clearTimeout(timers.busy);
    if (timers.notice !== null) clearTimeout(timers.notice);
    timersRef.current = { busy: null, notice: null };
  };
  const dropPending = useStableCallback(() => {
    stepRef.current += 1;
    clearTimers();
    setBusy(null);
    setNotice(null);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the step's timers and ignores its answer once the screen is gone
  useEffect(() => dropPending, [dropPending]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the native list's start edge, which changes outside React
  useEffect(() => {
    const state = ready ? listRef.current?.getState() : undefined;
    if (!state) return;
    setIsAtStart(state.isAtStart);
    return state.listen("isAtStart", setIsAtStart);
  }, [listRef, ready]);

  const onFeedCommit = useStableCallback((feed: ReadonlyArray<ThreadFeedEntry>) => {
    setHasStops(feed.some((entry) => threadFeedJumpTargets([entry]).length > 0));
    setHasSinceYouLeft(visit !== null && sinceYouLeftRowKey(listRef.current) !== null);
    if (ended !== null && jumpsRef.current?.targets().length !== ended.stops) setEnded(null);
  });
  const showNotice = (message: string) => {
    setNotice(message);
    timersRef.current.notice = setTimeout(() => setNotice(null), FEED_STEP_NOTICE_MS);
  };
  const step = async (direction: ThreadFeedJumpDirection) => {
    const jumps = jumpsRef.current;
    if (jumps === null) return;
    dropPending();
    const id = stepRef.current;
    timersRef.current.busy = setTimeout(() => setBusy(direction), FEED_STEP_BUSY_DELAY_MS);
    const result = await jumps.step(direction);
    if (stepRef.current !== id) return;
    clearTimers();
    setBusy(null);
    switch (result.status) {
      case "shown": {
        setEnded(null);
        void Haptics.selectionAsync();
        const { kind } = result.target;
        AccessibilityInfo.announceForAccessibility(
          kind === "user"
            ? gt`Your message`
            : kind === "approval"
              ? gt`Approval`
              : kind === "question"
                ? gt`Question`
                : gt`Failure`,
        );
        return;
      }
      case "hidden":
        return showNotice(
          input.hidesToolCalls && result.target.kind !== "user"
            ? gt`Hidden by the Tool calls in chat setting`
            : gt`That part of the chat can't be shown`,
        );
      case "end":
        setEnded({ direction, stops: jumps.targets().length });
        AccessibilityInfo.announceForAccessibility(
          direction === "previous" ? gt`Nothing further up` : gt`Nothing further down`,
        );
        return;
      case "failed":
        return showNotice(gt`More of this chat didn't load. Try again.`);
      case "cancelled":
        return;
    }
  };
  const showSinceYouLeft = (viewOffset: number) => {
    const list = listRef.current;
    const key = sinceYouLeftRowKey(list);
    if (!list || key === null) return;
    void Haptics.selectionAsync();
    setEnded(null);
    void Promise.resolve(
      list.scrollToKey({ key, viewPosition: 0, viewOffset, animated: false }),
    ).then(() => markSinceYouLeftSeen());
  };
  const controls: FeedStepControls | null =
    ready && hasStops
      ? {
          canStep: feedStepAvailability({
            atStart: isAtStart,
            atEnd: isAtEnd,
            hasMoreHistory: input.hasMoreHistory,
            ended: ended?.direction ?? null,
          }),
          busy,
          onStep: (direction) => void step(direction),
        }
      : null;
  return {
    jumpsRef,
    controls,
    notice,
    hasSinceYouLeft: ready && hasSinceYouLeft && seenVisit !== visit,
    markSinceYouLeftSeen,
    onFeedCommit,
    showSinceYouLeft,
    /** The reader scrolled, so an edge the last step reached no longer holds. */
    handleFeedScroll: () => setEnded(null),
  };
}

// Anchors, the submitted message, follow state and pending scrolls belong to
// one thread, so the body remounts when the thread changes.
export function ThreadDetailScreen(props: ThreadDetailScreenProps) {
  const [statusRequests, setStatusRequests] = useState<
    Record<string, BackgroundWorkStopRequest | undefined>
  >({});
  return (
    <ThreadDetailBody
      key={scopedThreadKey(props.environmentId, props.selectedThread.id)}
      {...props}
      statusRequests={statusRequests}
      setStatusRequests={setStatusRequests}
    />
  );
}

function ThreadDetailBody(
  props: ThreadDetailScreenProps & {
    statusRequests: Record<string, BackgroundWorkStopRequest | undefined>;
    setStatusRequests: React.Dispatch<
      React.SetStateAction<Record<string, BackgroundWorkStopRequest | undefined>>
    >;
  },
) {
  const gt = useGT();
  const messages = useMessages();
  const formattingLocale = useFormattingLocale();
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const deviceType = useDeviceType();
  const workspace = useWorkspaceTabs();
  const sidebarSearchActive =
    deviceType === "duo-unfolded" &&
    workspace?.state.tabs[workspace.state.selectedTab].searchMode === "active";
  // sidebar search and the terminal can take focus without dismissing the keyboard
  const [composerOwnsKeyboard, setComposerOwnsKeyboard] = useState(false);
  if (sidebarSearchActive && composerOwnsKeyboard) setComposerOwnsKeyboard(false);
  const navigation = useNavigation();
  const openLinkedThread = useOpenLinkedThread();
  const openInspector = useOpenThreadInspector();
  const parentId = props.selectedThread.lineage.parentThreadId;
  const parentTitle = useQuietThreadShellSelector(
    parentId === null ? null : { environmentId: props.environmentId, threadId: parentId },
    (thread) => thread?.title ?? null,
  );
  const reportedModelSelection = useThreadReportedModelSelection(props.selectedThreadDetailRef);
  const reportedFastMode = useThreadReportedFastMode(props.selectedThreadDetailRef);
  const deviceSupportEnabled =
    !props.draftMode && props.serverConfig?.settings.enableDeviceSupport === true;
  const devicePreviewCount = useThreadDevicePreviewCount({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    enabled: deviceSupportEnabled,
  });
  const openDevicePreview = () => {
    Keyboard.dismiss();
    if (
      openInspector(
        { environmentId: props.environmentId, threadId: props.selectedThread.id },
        { type: "device", environmentId: props.environmentId, threadId: props.selectedThread.id },
      )
    )
      return;
    navigation.navigate("ThreadDevicePreview", {
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
    });
  };
  const serverBrowserEnabled =
    !props.draftMode && props.serverConfig?.environment.capabilities.serverBrowser === true;
  const browserSummary = useThreadBrowserSummary({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    enabled: serverBrowserEnabled,
  });
  const openBrowserPreview = (tabId?: string) => {
    Keyboard.dismiss();
    if (props.onOpenBrowserInspector) {
      props.onOpenBrowserInspector(tabId);
      return;
    }
    navigation.navigate("ThreadBrowserPreview", {
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
      ...(tabId === undefined ? {} : { tabId }),
    });
  };
  const isKeyboardVisible = useKeyboardState((state) => state.isVisible);
  const liveKeyboardHeight = useKeyboardState((state) => state.height);
  // Android can lose IME hide callbacks on backgrounding. Quarantine translation on resume unless focused input retained its keyboard.
  const [keyboardStateSuspect, setKeyboardStateSuspect] = useState(false);
  const ownedInputFocusedRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState on Android to mark keyboard state suspect when the app resumes
  useEffect(() => {
    if (Platform.OS !== "android") {
      return;
    }
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setKeyboardStateSuspect(!ownedInputFocusedRef.current);
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the suspect flag whenever the native keyboard reports a visibility or height change
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Any native keyboard report clears the suspect flag set when the app resumed.
    setKeyboardStateSuspect(false);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Any keyboard visibility or height report clears the suspect flag set when the app resumed.
  }, [isKeyboardVisible, liveKeyboardHeight]);
  const handleOwnedInputFocusChange = (focused: boolean) => {
    ownedInputFocusedRef.current = focused;
    if (deviceType === "duo-folded" || deviceType === "duo-unfolded") {
      setComposerOwnsKeyboard(focused);
    }
    if (focused) setKeyboardStateSuspect(false);
  };
  const windowHeight = useWindowDimensions().height;
  const navigationHeaderHeight = useBarOverlap();
  const [screenMetrics, setScreenMetrics] = useState<NativeLayoutMetrics | null>(null);
  const columnMetrics = useNativeColumnLayoutMetrics();
  const nativeMetrics = usesNativeWorkspaceColumns ? columnMetrics : screenMetrics;
  const controlInsets = deriveBottomControlInsets(nativeMetrics);
  const selectedThreadKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
  const childThreadInputs = useChildThreadInputs({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
  });
  const composerError = messages(
    useAtomValue(threadComposerErrorsAtom)[selectedThreadKey]?.message ?? null,
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const toolCallVisibility = AsyncResult.isSuccess(preferences)
    ? (preferences.value.toolCallVisibility ?? "showAll")
    : "showAll";
  const openAtLastUserMessage = AsyncResult.isSuccess(preferences)
    ? preferences.value.openThreadsAtLastUserMessage === true
    : false;
  const queuedCount = useThreadQueuedCount(props.selectedThreadDetailRef);
  const hasSubagents = useThreadHasSubagents(props.selectedThreadDetailRef);
  const turnSubagents = useThreadTurnSubagents(props.selectedThreadDetailRef);
  const agentsSegment = hasSubagents ? resolveSubagentPillSegment(turnSubagents, messages) : null;
  const defaultComposerEditorRef = useRef<ComposerEditorHandle>(null);
  const composerEditorRef = props.draftMode?.editorRef ?? defaultComposerEditorRef;
  const isProviderSubagent = isProviderNativeSubagentThread(props.selectedThread.source);
  const editingRunId = props.queuedRunEdit?.runId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the composer editor on the next animation frame when a queued run edit starts
  useEffect(() => {
    if (editingRunId === null) return;
    const frame = requestAnimationFrame(() => composerEditorRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [editingRunId, composerEditorRef]);
  const listRef = useRef<LegendListRef>(null);
  const feedTouchStartRef = useRef<{ pageX: number; pageY: number; timestamp: number } | null>(
    null,
  );
  const feedLongPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Aborted when this thread's body unmounts, so async work started for it
  // stops touching a list or composer that now shows another thread.
  // Aborted when the screen hides or unmounts; a hidden Activity pane keeps its state but re-runs
  // effects when shown, so each show arms a fresh scope.
  const threadScope = useRef(new AbortController());
  const [composerHeight, setComposerHeight] = useState<number | null>(null);
  // The composer animates its height and reports a layout every frame. The feed follows those
  // frames on the UI thread through measureComposerOverlay; this is only an estimate, so committing
  // each frame would re-render the whole screen for the length of the animation.
  const composerHeightSettle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveComposerHeight = useSharedValue(0);
  const handleComposerHeightChange = (height: number) => {
    liveComposerHeight.set(height);
    setComposerHeight((current) => current ?? height);
    if (composerHeightSettle.current !== null) clearTimeout(composerHeightSettle.current);
    composerHeightSettle.current = setTimeout(() => {
      composerHeightSettle.current = null;
      setComposerHeight(height);
    }, COMPOSER_HEIGHT_SETTLE_MS);
  };
  const [anchorMessageId, setAnchorMessageId] = useState<MessageId | null>(null);
  const [isAtEnd, setIsAtEnd] = useState(true);
  const [sendingWithKeyboard, setSendingWithKeyboard] = useState(false);
  if (sendingWithKeyboard && !isKeyboardVisible) setSendingWithKeyboard(false);
  const hasSidebarTabBar = useSidebarWorkspaceTabs() === "picker";
  const composerBottomInset = useComposerBottomInset();
  const composerKeyboardOffset = composerBottomInset;
  const contentPresentationKind = props.contentPresentation.kind;
  const interruptThreadTurn = useAtomCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const unsnoozeThread = useAtomCommand(threadEnvironment.unsnooze, { reportFailure: false });
  const unsettleThread = useAtomCommand(threadEnvironment.unsettle, { reportFailure: false });
  const canTriageThread = !useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const anyRunStop = useAtomValue(
    props.selectedThreadDetailRef === null
      ? NO_RUN_STOP_ATOM
      : environmentThreadDetails.runStopAtom(props.selectedThreadDetailRef),
  );
  // A background Stop matters only while that work is still pending.
  const runStop =
    anyRunStop?.background && props.selectedThread.pendingBackgroundTasks.length === 0
      ? null
      : anyRunStop;
  const forceStopThread = useAtomCommand(orchestrationEnvironment.forceStopThread, {
    reportFailure: false,
  });
  const canForceStop =
    useAtomValue(orchestrationEnvironment.forceStopThread.permissionAtom(props.environmentId)) &&
    props.serverConfig?.environment.capabilities.threadForceStop === true;
  const [forceStoppingKey, setForceStoppingKey] = useState<string | null>(null);
  // The run that ignored Stop, so a confirmation left open cannot hit a newer run.
  const forceStop = async (runId: RunId | undefined) => {
    const threadKey = selectedThreadKey;
    setForceStoppingKey(threadKey);
    const result = await forceStopThread({
      environmentId: props.environmentId,
      input:
        runId === undefined
          ? { threadId: props.selectedThread.id }
          : { threadId: props.selectedThread.id, runId },
    });
    setForceStoppingKey((current) => (current === threadKey ? null : current));
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) Dialog.alert(gt`Could not force stop the agent`);
      return;
    }
    const others = result.value.sharedWithThreadIds.length;
    if (result.value.outcome === "releasing") {
      Dialog.alert(gt`Turn stopped; the agent is still shutting down`);
    }
    if (result.value.outcome === "shared") {
      Dialog.alert(
        gt`Turn stopped; the agent process kept running`,
        gt`${plural(
          { count: others },
          {
            "=0": "It is shared with other working threads. Stop those to free it.",
            one: part`It is shared with ${{ count: others }} working thread. Stop that thread to free it.`,
            other: part`It is shared with ${{ count: others }} working threads. Stop those to free it.`,
          },
        )}`,
      );
    }
  };
  const statusRequest = props.statusRequests[selectedThreadKey] ?? null;
  const statusPending = isBackgroundWorkStopPending(
    statusRequest,
    selectedThreadKey,
    props.selectedThread.pendingBackgroundTasks,
    useDeadlinePassed(statusRequest?.retryAt ?? null),
  );
  const [lifecycleNow, setLifecycleNow] = useState(() => new Date().toISOString());
  useFocusEffect(
    useCallback(() => {
      setLifecycleNow(new Date().toISOString());
      const timer = setInterval(() => setLifecycleNow(new Date().toISOString()), 60_000);
      return () => clearInterval(timer);
    }, []),
  );
  const configLoaded = props.serverConfig !== null;
  const snoozed = configLoaded && effectiveSnoozed(props.selectedThread, { now: lifecycleNow });
  const snoozedUntil = props.selectedThread.snoozedUntil;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- arms a timer that refreshes the lifecycle clock when the thread's snooze expires
  useEffect(() => {
    if (!snoozed || snoozedUntil === null) return;
    const timer = setTimeout(
      () => setLifecycleNow(new Date().toISOString()),
      Math.min(Math.max(0, Date.parse(snoozedUntil) - Date.now()) + 50, 2_147_483_647),
    );
    return () => clearTimeout(timer);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Re-arm if timer clamping fires before the wake time.
  }, [snoozed, snoozedUntil, lifecycleNow]);
  // The usage-limit recovery card shows this snooze and its Wake now.
  const lifecycleSnoozed =
    snoozed && !threadLimitRecoveryOwnsSnooze(props.selectedThread, Date.parse(lifecycleNow));
  const settled = configLoaded && props.selectedThread.settledOverride === "settled";
  const wokeAt = configLoaded ? threadWokeAt(props.selectedThread, { now: lifecycleNow }) : null;
  const woke = isThreadWokeUnseen({
    wokeAt,
    settled,
    lastVisitedAt: props.selectedThread.lastVisitedAt,
    latestRunCompletedAt: props.selectedThread.latestRun?.completedAt ?? null,
  });
  const runStatusAction = async (action: "stop" | "wake" | "unsettle" | "dismiss") => {
    const permitted =
      action === "wake" || action === "unsettle" ? canTriageThread : props.canOperateThread;
    if (statusPending || !permitted) return;
    const request: BackgroundWorkStopRequest = {
      threadKey: selectedThreadKey,
      taskIds:
        action === "stop"
          ? props.selectedThread.pendingBackgroundTasks.map((task) => task.taskId)
          : [],
      retryAt: null,
    };
    props.setStatusRequests((current) => ({ ...current, [request.threadKey]: request }));
    const target = {
      environmentId: props.environmentId,
      input: { threadId: props.selectedThread.id },
    };
    const result =
      action === "stop"
        ? await interruptThreadTurn(target)
        : action === "wake"
          ? await unsnoozeThread({ ...target, input: { ...target.input, reason: "user" } })
          : action === "unsettle"
            ? await unsettleThread({ ...target, input: { ...target.input, reason: "user" } })
            : await visitThread({
                ...target,
                input: { ...target.input, visitedAt: wokeAt ?? lifecycleNow },
              });
    props.setStatusRequests((current) =>
      current[request.threadKey] !== request
        ? current
        : {
            ...current,
            [request.threadKey]:
              action === "stop" && result._tag !== "Failure"
                ? { ...request, retryAt: Date.now() + BACKGROUND_WORK_STOP_RETRY_AFTER_MS }
                : undefined,
          },
    );
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Could not update thread`,
        errorDisplayMessage(error, messages) ?? gt`Try again.`,
      );
    }
  };
  const [goalCommandPending, setGoalCommandPending] = useState(false);
  const [goalSheetThreadKey, setGoalSheetThreadKey] = useState<string | null>(null);
  const runGoalCommand = async (command: string) => {
    if (goalCommandPending || !props.canOperateThread) return;
    setGoalCommandPending(true);
    // No `finally`: React Compiler cannot lower it.
    try {
      await props.onSendCommand(command);
    } catch (error) {
      Dialog.alert(
        gt`Could not update goal`,
        error instanceof Error ? error.message : gt`Try again.`,
      );
    }
    setGoalCommandPending(false);
  };
  const tasks = props.selectedThread.pendingBackgroundTasks;
  const { userAction, background } = splitPendingBackgroundWork(tasks, messages);
  const extensionStatus = props.extensionStatuses?.length
    ? {
        label: `Pi · ${props.extensionStatuses.map((status) => status.text).join(" · ")}`,
        onPress: () =>
          Dialog.alert("Pi", props.extensionStatuses?.map((status) => status.text).join("\n\n")),
      }
    : null;
  // One Stop interrupts the whole run, so only one line offers it.
  const workLine = (
    key: "user-action" | "background",
    work: typeof background,
    showStop: boolean,
  ): ThreadStatusLineModel | null => {
    if (work === null || contentPresentationKind !== "ready") return null;
    return {
      key,
      icon: key === "user-action" ? "user.exclamation" : work.waiting ? "person.2" : "terminal",
      label: work.title,
      // The user's title already names its tasks.
      accessibilityLabel:
        key === "user-action"
          ? work.title
          : `${work.title}: ${compactBackgroundWorkLabels(work.items, messages)
              .map((item) => item.label)
              .join(", ")}`,
      onOpen: () => {
        Keyboard.dismiss();
        props.onCloseBackground?.();
        navigation.navigate("ThreadBackgroundWork", {
          environmentId: props.environmentId,
          threadId: props.selectedThread.id,
        });
      },
      action: showStop
        ? {
            label: statusPending ? gt`Stopping...` : gt({ context: "verb, button" })`Stop`,
            accessibilityLabel: gt`Stop background work`,
            disabled: !props.canOperateThread || statusPending,
            onPress: () => void runStatusAction("stop"),
          }
        : undefined,
    };
  };
  // The background line shows only while its toggle is on; the user's line always shows.
  const backgroundLine = props.onCloseBackground ? workLine("background", background, true) : null;
  const userActionLine = workLine(
    "user-action",
    userAction,
    backgroundLine === null && userAction?.items.every(isFanOutHoldTask) === false,
  );
  const lifecycleLine = ((): ThreadStatusLineModel | null => {
    if (contentPresentationKind !== "ready" || !(lifecycleSnoozed || settled || woke)) return null;
    const actionLabel = lifecycleSnoozed
      ? gt`Wake now`
      : settled
        ? gt({ context: "verb, thread action" })`Unarchive`
        : gt`Dismiss`;
    const wake =
      lifecycleSnoozed &&
      snoozedUntil !== null &&
      !isIndefiniteSnooze(snoozedUntil) &&
      Date.parse(snoozedUntil) > Date.parse(lifecycleNow)
        ? snoozeWakeLabel(snoozedUntil, { now: lifecycleNow }, messages)
        : null;
    return {
      key: "lifecycle",
      icon: settled && !lifecycleSnoozed ? "checkmark.circle" : "alarm",
      label: lifecycleSnoozed
        ? wake === null
          ? gt({ context: "thread state" })`Snoozed`
          : gt`Snoozed, ${{ time: wake }} left`
        : settled
          ? gt({ context: "thread state" })`Archived`
          : gt`Woke from snooze`,
      action: {
        label: statusPending
          ? lifecycleSnoozed
            ? gt`Waking...`
            : settled
              ? gt`Unarchiving...`
              : gt`Dismissing...`
          : actionLabel,
        accessibilityLabel: actionLabel,
        disabled:
          !(lifecycleSnoozed || settled ? canTriageThread : props.canOperateThread) ||
          statusPending,
        onPress: () =>
          void runStatusAction(lifecycleSnoozed ? "wake" : settled ? "unsettle" : "dismiss"),
      },
    };
  })();
  const statusLines = [userActionLine, lifecycleLine].filter((line) => line !== null);
  const goalPresentation =
    props.selectedThread.goal !== null && contentPresentationKind === "ready"
      ? presentProviderGoal(
          props.selectedThread.goal,
          props.activeThreadBusy,
          messages,
          formattingLocale,
        )
      : null;
  const goalControls =
    props.selectedThread.goal !== null
      ? providerGoalControls({
          goal: props.selectedThread.goal,
          driver: props.serverConfig?.providers.find(
            (provider) => provider.instanceId === props.selectedThread.modelSelection.instanceId,
          )?.driver,
          busy: props.activeThreadBusy,
        })
      : null;
  const goalActionsDisabled = !props.canOperateThread || goalCommandPending;
  const canClearGoal = goalControls?.canClear ?? false;
  const canResumeGoal = goalControls?.canResume ?? false;
  if (
    goalSheetThreadKey !== null &&
    (goalPresentation === null || goalSheetThreadKey !== selectedThreadKey)
  ) {
    setGoalSheetThreadKey(null);
  }
  const goalSheetOpen = goalSheetThreadKey === selectedThreadKey && goalPresentation !== null;
  const floatingStatus = ((): FloatingWorkingStatus | null => {
    const connectionStatus = connectionFloatingStatus(
      {
        connectionError: props.connectionError,
        connectionState: props.connectionStateLabel,
        environmentLabel: props.environmentLabel,
        onReconnect: props.onReconnectEnvironment,
      },
      messages,
    );
    if (connectionStatus !== null && !props.draftMode) {
      return connectionStatus;
    }
    // Before the request check: an agent stuck on an approval may also ignore Stop.
    if (runStop !== null && contentPresentationKind === "ready") {
      const unresponsive = runStop.state === "unresponsive";
      return {
        kind: "stop",
        unresponsive,
        label: unresponsive ? gt`Not responding to Stop` : gt`Stopping…`,
        action:
          unresponsive && canForceStop
            ? {
                label:
                  forceStoppingKey === selectedThreadKey ? gt`Force stopping...` : gt`Force stop`,
                accessibilityLabel: gt`Force stop the agent`,
                disabled: forceStoppingKey === selectedThreadKey,
                onPress: () =>
                  Dialog.confirm({
                    title: gt`Force stop the agent?`,
                    message: gt`It has not answered Stop. Force stop ends the turn and kills the agent's processes, unless other working threads share them.`,
                    confirmText: gt`Force stop`,
                    destructive: true,
                    onConfirm: () => void forceStop(runStop.runId),
                  }),
              }
            : null,
      };
    }
    if (props.activePendingApproval !== null || props.activePendingUserInput !== null) {
      return null;
    }
    if (props.creationState?.kind === "preparing") {
      // The feed shows worktree setup in place, so only a plain start needs the pill.
      if (props.worktreeSetup || props.creationState.preparingWorktree) return null;
      return { kind: "preparing", label: gt`Starting…` };
    }
    if (props.creationState?.kind === "failed") {
      return null;
    }
    const childInput = childThreadInputs[0];
    if (childInput && contentPresentationKind === "ready") {
      return {
        kind: "child-input",
        label: childThreadInputsTitle(childThreadInputs, messages),
        accessibilityLabel: childInput.hasPendingApprovals
          ? gt`Open approval from ${{ title: childInput.title }}`
          : gt`Open question from ${{ title: childInput.title }}`,
        onPress: () => {
          Keyboard.dismiss();
          openLinkedThread({ environmentId: childInput.environmentId, threadId: childInput.id });
        },
      };
    }
    // fincke: background work keeps its floating pill above the composer instead of a feed row
    if (background !== null && !props.onCloseBackground && contentPresentationKind === "ready") {
      return {
        kind: "background",
        presentation: background,
        label: background.title,
        accessibilityLabel: `${background.title}: ${compactBackgroundWorkLabels(
          background.items,
          messages,
        )
          .map((item) => item.label)
          .join(", ")}`,
        waiting: background.waiting,
        onPress: () => {
          Keyboard.dismiss();
          navigation.navigate("ThreadBackgroundWork", {
            environmentId: props.environmentId,
            threadId: props.selectedThread.id,
          });
        },
        action: {
          label: statusPending ? gt`Stopping...` : gt({ context: "verb, button" })`Stop`,
          accessibilityLabel: gt`Stop background work`,
          disabled: !props.canOperateThread || statusPending,
          onPress: () => void runStatusAction("stop"),
        },
      };
    }
    if (goalPresentation !== null) {
      const goalAction = (
        label: string,
        accessibilityLabel: string,
        command: string,
      ): FloatingStatusAction => ({
        label,
        accessibilityLabel,
        disabled: goalActionsDisabled,
        onPress: () => void runGoalCommand(command),
      });
      const goalActions = [
        ...(canResumeGoal ? [goalAction(gt`Resume`, gt`Resume goal`, "/goal resume")] : []),
        ...(canClearGoal ? [goalAction(gt`Clear`, gt`Clear goal`, "/goal clear")] : []),
      ];
      return {
        kind: "goal",
        label: goalPresentation.title,
        usage: goalPresentation.usage,
        objective: goalPresentation.objective,
        accessibilityLabel:
          goalPresentation.usage === null
            ? `${goalPresentation.title}: ${goalPresentation.objective}`
            : `${goalPresentation.title}, ${goalPresentation.usage}: ${goalPresentation.objective}`,
        onPress: () => {
          Keyboard.dismiss();
          setGoalSheetThreadKey(selectedThreadKey);
        },
        actions: goalActions,
      };
    }
    if (extensionStatus !== null && contentPresentationKind === "ready") {
      return { kind: "extension", ...extensionStatus };
    }
    return null;
  })();
  const showContent = props.showContent ?? true;
  // Showing the thread counts as viewing it, before its live shell arrives too.
  const visit = useAtomValue(
    threadVisitTracker(
      showContent && !props.draftMode
        ? { environmentId: props.environmentId, threadId: props.selectedThread.id }
        : null,
    ),
  );
  const feedReady = showContent && !props.draftMode && contentPresentationKind === "ready";
  const feedSteps = useFeedSteps({
    listRef,
    visit,
    ready: feedReady,
    isAtEnd,
    hasMoreHistory: props.historyControls?.hasMoreHistory ?? false,
    hidesToolCalls: toolCallVisibility !== "showAll",
  });
  const stripFits = useThreadStripFits() && feedReady;
  // until the thread's own worktree exists its folder is still the project's, with other changes
  const makingWorktree =
    props.selectedThread.worktreePath === null &&
    (props.worktreeSetup != null ||
      (props.creationState?.kind === "preparing" && props.creationState.preparingWorktree));
  const stripFiles = useThreadStripFiles(
    props.environmentId,
    stripFits && props.selectedThreadDetailRef !== null && !makingWorktree ? props.threadCwd : null,
  );
  const stripContent: ThreadStripContent | null = stripFits
    ? {
        files: stripFiles,
        agents:
          agentsSegment === null || turnSubagents === null
            ? null
            : {
                count: turnSubagents.subagents.length,
                activeCount: turnSubagents.liveCount,
                accessibilityLabel: agentsSegment.accessibilityLabel,
              },
        sinceYouLeft: feedSteps.hasSinceYouLeft,
      }
    : null;
  const showStrip = stripContent !== null && threadStripHasContent(stripContent);
  const stripInset = useThreadStripInset(showStrip);
  const feedTopInset = useContentTopInset() + stripInset;
  const pillAgents = stripContent?.agents ? null : agentsSegment;
  const browserToolShown = useBrowserToolShown();
  const showWorkingControl = floatingStatus !== null;
  const showFloatingStatus =
    showWorkingControl ||
    feedSteps.controls !== null ||
    queuedCount > 0 ||
    pillAgents !== null ||
    devicePreviewCount > 0 ||
    browserSummary.count > 0;
  const selectedThreadFeed = props.selectedThreadFeed;
  const rowsRef = selectedThreadFeed === undefined ? props.selectedThreadDetailRef : null;
  // A palette message result opens the thread at that message: earlier
  // history loads until the message is in the feed, which then scrolls to it.
  const jumpMessageId = useSyncExternalStore(subscribeThreadMessageJump, () =>
    pendingThreadMessageJump(selectedThreadKey),
  );
  const selectJumpMessageInRows = useMemo(
    () => (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) =>
      rows.some(({ item }) => {
        if (item.type === "user_message" || item.type === "assistant_message") {
          return item.messageId === jumpMessageId;
        }
        return (
          String(item.id) === String(jumpMessageId) &&
          (item.type === "proposed_plan" ||
            (item.type === "dynamic_tool" &&
              item.status === "completed" &&
              htmlRenderFromToolItem(item) !== undefined))
        );
      }),
    [jumpMessageId],
  );
  const jumpMessageInRows = useQuietVisibleTurnItemsValue(
    jumpMessageId === null ? null : rowsRef,
    selectJumpMessageInRows,
  );
  const jumpMessageLoaded =
    jumpMessageId !== null &&
    (selectedThreadFeed !== undefined
      ? selectedThreadFeed.some((entry) => threadFeedEntryMatchesSource(entry, jumpMessageId))
      : props.pendingCreationMessage?.messageId === jumpMessageId || jumpMessageInRows);
  const historyForJump = props.historyControls;
  // History down to the message in one request; another page if it is not
  // there yet.
  const loadEarlierForJump = useEffectEvent(() => {
    if (jumpMessageId !== null) historyForJump?.onLoadThrough(jumpMessageId);
  });
  // A message the feed lacks is above its top, in a gap an earlier jump left, or inside a deferred turn.
  const jumpHistoryUnloaded =
    historyForJump !== undefined &&
    (historyForJump.hasMoreHistory ||
      historyForJump.gaps.length > 0 ||
      historyForJump.hasDeferredTurnWork);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests earlier history from the server until the jump target message loads, or ends the jump
  useEffect(() => {
    if (jumpMessageId === null || jumpMessageLoaded || contentPresentationKind !== "ready") return;
    if (historyForJump?.loading) return;
    if (!jumpHistoryUnloaded || historyForJump?.error !== null) {
      finishThreadMessageJump(selectedThreadKey);
      return;
    }
    loadEarlierForJump();
  }, [
    contentPresentationKind,
    historyForJump?.error,
    historyForJump?.loading,
    jumpHistoryUnloaded,
    jumpMessageId,
    jumpMessageLoaded,
    selectedThreadKey,
  ]);
  const canRunThreadCommand =
    !props.draftMode &&
    props.canOperateThread &&
    props.queuedRunEdit === null &&
    props.activePendingApproval === null &&
    props.activePendingUserInput === null;
  const { fork, busy: forking } = useForkFromRun(props.environmentId, props.selectedThread.title);
  const forkTargetAtom = environmentThreadDetails.latestForkTargetAtom(
    canRunThreadCommand ? props.selectedThreadDetailRef : null,
  );
  const forkTarget = useAtomValue(forkTargetAtom);
  const forkLatest = async (consumeCommand: () => boolean) => {
    const stillOnSourcePage = watchShownPage();
    const target = await resolveLatestForkTarget(
      appAtomRegistry,
      forkTargetAtom,
      threadEnvironment.loadEarlierHistory,
    );
    if (
      !stillOnSourcePage() ||
      !props.selectedThreadDetailRef ||
      getQueuedRunEdit(selectedThreadKey)
    )
      return;
    const pending = appAtomRegistry.get(
      environmentThreadDetails.pendingRequestsAtom(props.selectedThreadDetailRef),
    );
    if (pending?.approvals.length || pending?.userInputs.length) return;
    if (!target) Dialog.alert(messages(FORK_UNAVAILABLE));
    else if (consumeCommand()) fork(target);
  };
  const freshSessionAvailable =
    canRunThreadCommand &&
    props.selectedThread.latestRun != null &&
    props.serverConfig?.environment.capabilities.freshContext === true;
  const rowsHaveCompactableMessage = useQuietVisibleTurnItemsValue(
    rowsRef,
    selectHasCompactableMessage,
  );
  const hasCompactableConversation =
    (selectedThreadFeed !== undefined
      ? selectedThreadFeed.some(
          (entry) =>
            entry.type === "message" &&
            entry.message.role === "user" &&
            ((entry.message.attachments?.length ?? 0) > 0 ||
              entry.message.text.trim().toLowerCase() !== "/compact"),
        )
      : rowsHaveCompactableMessage) ||
    (props.historyControls?.hasMoreHistory === true &&
      props.selectedThread.latestUserMessageAt !== null);
  const composerOverlapHeight =
    composerHeight ??
    COMPOSER_COLLAPSED_CHROME +
      (!isProviderSubagent && (deviceType === "pad" || hasSidebarTabBar) ? 14 : 0) +
      composerBottomInset;
  // The last collapse toggle; it only applies to the request it was made on.
  const [userInputToggle, setUserInputToggle] = useState<{
    readonly requestId: RuntimeRequestId;
    readonly collapsed: boolean;
  } | null>(null);
  const activeUserInputRequestId = props.activePendingUserInput?.requestId ?? null;
  // Once the shown request is answered, the one that takes its place shows.
  const approvals = props.activePendingApprovals;
  const [shownRequest, setShownRequest] = useState<{
    readonly requestId: RuntimeRequestId;
    readonly index: number;
  } | null>(null);
  const keptIndex = approvals.findIndex((entry) => entry.requestId === shownRequest?.requestId);
  const shownIndex =
    keptIndex >= 0
      ? keptIndex
      : Math.max(0, Math.min(shownRequest?.index ?? 0, approvals.length - 1));
  const shownApproval = approvals[shownIndex] ?? null;
  if (
    shownApproval !== null &&
    (shownRequest?.requestId !== shownApproval.requestId || shownRequest.index !== shownIndex)
  ) {
    setShownRequest({ requestId: shownApproval.requestId, index: shownIndex });
  }
  const questionInFlow = Platform.OS === "android" && activeUserInputRequestId !== null;
  const composerSlotHidden =
    activeUserInputRequestId !== null ||
    props.creationState?.kind === "failed" ||
    threadHandoffClosesComposer(props.selectedThread.handoff);
  const pendingMessageEditBlocked =
    composerSlotHidden ||
    queuedRunEditBlockedReason(
      { openQuestionCount: activeUserInputRequestId === null ? 0 : 1 },
      messages,
    ) !== null;
  const [usageLimitsPanel, setUsageLimitsPanel] = useState<{
    readonly key: string;
    readonly threadKey: string;
    readonly now: number;
  } | null>(null);
  // Approval/question identity invalidates quota: answering on any client resumes spending.
  const usageLimitsKey = [
    selectedThreadKey,
    props.selectedThread.modelSelection.instanceId,
    props.selectedThread.latestRun?.runId ?? "",
    props.activePendingApproval?.requestId ?? props.activePendingUserInput?.requestId ?? "",
  ].join(":");
  if (usageLimitsPanel !== null && usageLimitsPanel.key !== usageLimitsKey) {
    setUsageLimitsPanel(null);
  }
  const usageLimitsReport =
    usageLimitsPanel !== null && usageLimitsPanel.key === usageLimitsKey
      ? collectProviderUsageLimits(
          props.selectedThread.modelSelection.instanceId,
          props.serverConfig?.providers ?? [],
          props.serverConfig?.usageLimitSources ?? [],
          usageLimitsPanel.now,
          props.selectedThread.modelSelection.model,
        )
      : null;
  const showUsageLimits = (report: UsageLimitsReport | null) =>
    setUsageLimitsPanel(
      report === null
        ? null
        : {
            key: usageLimitsKey,
            threadKey: selectedThreadKey,
            now: Date.parse(report.createdAt),
          },
    );
  const dismissUsageLimits = () => setUsageLimitsPanel(null);
  // Late sends clear only their originating thread's limits panel.
  const clearUsageLimitsFor = (threadKey: string) =>
    setUsageLimitsPanel((current) =>
      current !== null && current.threadKey === threadKey ? null : current,
    );
  const implementPlan = {
    thread: props.selectedThread,
    detailRef: props.selectedThreadDetailRef,
    serverConfig: props.serverConfig,
    connected: props.connectionStateLabel === "connected",
    canOperate: props.canOperateThread,
    busy: props.activeThreadBusy || props.queuedMessages.length > 0 || props.creationState !== null,
    awaitingUserInput: props.activePendingUserInput !== null,
    onUpdateInteractionMode: props.onUpdateThreadInteractionMode,
    onSent: () => clearUsageLimitsFor(selectedThreadKey),
  };
  const userInputToggled =
    userInputToggle !== null && userInputToggle.requestId === activeUserInputRequestId;
  const userInputCollapsed = userInputToggled && userInputToggle.collapsed;
  // A height React sets from keyboard state lags the sticky translation by a Yoga pass and
  // flashes over the nav header on the way up, so the usage panel reserves the keyboard instead.
  const [lastKnownKeyboardHeight, setLastKnownKeyboardHeight] = useState(0);
  if (liveKeyboardHeight > 0 && liveKeyboardHeight !== lastKnownKeyboardHeight) {
    setLastKnownKeyboardHeight(liveKeyboardHeight);
  }
  const reservedKeyboardHeight =
    lastKnownKeyboardHeight > 0 ? lastKnownKeyboardHeight : ESTIMATED_KEYBOARD_HEIGHT;
  // Waiting for a visibility render misses the first keyboard frames.
  const keyboardStickyEnabled =
    Platform.OS === "ios"
      ? deviceType !== "duo-unfolded" || (composerOwnsKeyboard && !sidebarSearchActive)
      : !keyboardStateSuspect;
  const estimatedOverlayHeight = composerOverlapHeight;
  const contentInsetEndAdjustment = useSharedValue(estimatedOverlayHeight);
  const composerOverlayRef = useAnimatedRef<Animated.View>();
  const composerRowRef = useAnimatedRef<Animated.View>();
  // Null until the composer publishes it, which can be after the overlay's first layout.
  const composerRowHeight = useSharedValue<number | null>(null);
  // Android lays the screen out below its opaque header and reports a zero
  // header height, so the window height overstates the room by the header.
  const [screenHeight, setScreenHeight] = useState<number | null>(null);
  const [screenWidth, setScreenWidth] = useState<number | null>(null);
  const handleScreenLayout = (event: LayoutChangeEvent) => {
    setScreenHeight(event.nativeEvent.layout.height);
    const width = Math.round(event.nativeEvent.layout.width);
    setScreenWidth((current) =>
      current !== null && Math.abs(current - width) <= 1 ? current : width,
    );
  };
  const screenAreaHeight = screenHeight ?? windowHeight;
  const draftViewportHeight = screenAreaHeight - navigationHeaderHeight - liveKeyboardHeight;
  const { height: keyboardTranslation, progress: keyboardProgress } =
    useReanimatedKeyboardAnimation();
  // Match KeyboardStickyView's translation so the menu stays below the header as the keyboard moves.
  const commandMenuStyle = useAnimatedStyle(() => {
    const keyboardOffset = keyboardStickyEnabled
      ? keyboardTranslation.value + keyboardProgress.value * composerKeyboardOffset
      : 0;
    const composerTop =
      screenAreaHeight + keyboardOffset - controlInsets.bottom - liveComposerHeight.value;
    return { maxHeight: Math.max(0, composerTop - navigationHeaderHeight - 12) };
  });
  // A send keeps the JS thread busy, so the composer's layout events arrive late, and the feed
  // caught up on its collapse in one jump after the keyboard had closed. Follow the editor row's
  // animated height on the UI thread instead; it leads the measured layout by a frame.
  const measureComposerOverlay = () => {
    "worklet";
    const overlay = measure(composerOverlayRef);
    if (overlay === null) return;
    const row = measure(composerRowRef);
    const rowHeight = composerRowHeight.get();
    contentInsetEndAdjustment.set(
      overlay.height + (row === null || rowHeight === null ? 0 : rowHeight - row.height),
    );
  };
  useAnimatedReaction(
    () => composerRowHeight.get(),
    (height, previous) => {
      if (!questionInFlow && previous !== null && height !== previous) measureComposerOverlay();
    },
    [questionInFlow],
  );
  // The question card reads the keyboard frame on the UI thread, in the same frame the sticky
  // view translates, so it gets the full height while the keyboard is closed and never crosses
  // the header while the keyboard moves.
  const pendingUserInputMaxHeight = useDerivedValue(() =>
    derivePendingUserInputMaxHeight({
      windowHeight: screenAreaHeight,
      keyboardHeight: keyboardStickyEnabled ? -keyboardTranslation.value : 0,
      navigationHeaderHeight,
      // An in-flow question shares the room above it with the floating control.
      composerOverlapHeight:
        composerBottomInset +
        (questionInFlow && showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : 0),
    }),
  );
  const requestsShareRoom =
    activeUserInputRequestId !== null && props.activePendingApprovals.length > 0;
  const questionMaxHeight = useDerivedValue(() =>
    requestsShareRoom
      ? Math.min(
          pendingUserInputMaxHeight.value,
          Math.max(
            QUESTION_MIN_HEIGHT,
            (screenAreaHeight -
              (keyboardStickyEnabled ? Math.max(0, -keyboardTranslation.value) : 0) -
              navigationHeaderHeight -
              composerBottomInset) /
              2,
          ),
        )
      : pendingUserInputMaxHeight.value,
  );
  // A question pads itself clear of the bottom inset, below the card's own height limit.
  const questionBottomInset = activeUserInputRequestId !== null ? composerBottomInset : 0;
  const composerPanelsHeightStyle = useAnimatedStyle(() => ({
    maxHeight: pendingUserInputMaxHeight.value + questionBottomInset,
    flexGrow: 0,
  }));
  // The usage panel stacks with the composer and any approval card, so it gets
  // whatever room they leave below the header. Measured only while it is open
  // so typing in the composer does not re-render the screen.
  const usageLimitsOpen = usageLimitsReport !== null && activeUserInputRequestId === null;
  const [usageLimitsLayout, setUsageLimitsLayout] = useState({ overlay: 0, panel: 0 });
  const handleComposerOverlayLayout = (event: LayoutChangeEvent) => {
    if (!questionInFlow) scheduleOnUI(measureComposerOverlay);
    if (!usageLimitsOpen) return;
    const overlay = event.nativeEvent.layout.height;
    setUsageLimitsLayout((current) =>
      current.overlay === overlay ? current : { ...current, overlay },
    );
  };
  const handleUsageLimitsLayout = (event: LayoutChangeEvent) => {
    const panel = event.nativeEvent.layout.height;
    setUsageLimitsLayout((current) => (current.panel === panel ? current : { ...current, panel }));
  };
  const overlayBesideUsageLimits =
    usageLimitsLayout.overlay > 0
      ? usageLimitsLayout.overlay - usageLimitsLayout.panel
      : composerOverlapHeight;
  // The floor keeps the close row on screen when the stack below leaves no room at all.
  const usageLimitsMaxHeight = Math.max(
    USAGE_LIMITS_PANEL_MIN_HEIGHT,
    Math.min(
      Math.round(screenAreaHeight * 0.4),
      screenAreaHeight -
        navigationHeaderHeight -
        reservedKeyboardHeight -
        overlayBesideUsageLimits -
        USAGE_LIMITS_PANEL_GAP * 2,
    ),
  );
  // A toggle animates the card; a new request starts expanded at once.
  const userInputMotion = !userInputToggled
    ? "fresh"
    : userInputCollapsed
      ? "collapsed"
      : "expanded";
  const userInputCardProgress = useDerivedValue<number>(
    () =>
      userInputMotion === "fresh"
        ? 1
        : withTiming(userInputMotion === "collapsed" ? 0 : 1, USER_INPUT_TOGGLE_TIMING),
    [userInputMotion],
  );
  // Collapsing the inset is instant: the sinking card still covers the strip
  // being revealed, and animating the inset downward drifted the short-content
  // end anchor.
  const userInputInsetProgress = useDerivedValue<number>(() => {
    if (userInputMotion === "collapsed") return 0;
    return userInputMotion === "fresh" ? 1 : withTiming(1, USER_INPUT_TOGGLE_TIMING);
  }, [userInputMotion]);
  const userInputCardCoverage = useSharedValue(0);
  // The control already sits above every panel row, so it lifts only by how far the iOS card rises past the top of the panels.
  const userInputPanelsTop = useSharedValue(0);
  const userInputCardTop = useSharedValue(0);
  // An open question card rises over what is above it, so a waiting approval makes room for it
  // and takes what the question leaves. Without a question it gives up the composer's height.
  const questionRise = useDerivedValue(() =>
    requestsShareRoom ? userInputCardProgress.value * userInputCardCoverage.value : 0,
  );
  const approvalMaxHeight = useDerivedValue(() => {
    const keyboardHeight = keyboardStickyEnabled ? Math.max(0, -keyboardTranslation.value) : 0;
    return requestsShareRoom
      ? Math.max(
          0,
          screenAreaHeight -
            keyboardHeight -
            navigationHeaderHeight -
            composerBottomInset -
            QUESTION_BAR_HEIGHT -
            REQUEST_CARD_GAPS -
            questionRise.value,
        )
      : derivePendingUserInputMaxHeight({
          windowHeight: screenAreaHeight,
          keyboardHeight,
          navigationHeaderHeight,
          composerOverlapHeight,
        });
  });
  const reduceMotion = useReducedMotion();
  const [approvalMeasuredHeight, setApprovalMeasuredHeight] = useState(0);
  const [trackedApproval, setTrackedApproval] = useState<{
    readonly threadKey: string;
    readonly approval: PendingApproval;
  } | null>(() =>
    shownApproval ? { threadKey: selectedThreadKey, approval: shownApproval } : null,
  );
  const [exitingApproval, setExitingApproval] = useState<{
    readonly threadKey: string;
    readonly approval: PendingApproval;
    readonly height: number;
  } | null>(null);
  if (shownApproval !== null) {
    if (
      trackedApproval === null ||
      trackedApproval.threadKey !== selectedThreadKey ||
      trackedApproval.approval !== shownApproval
    ) {
      setTrackedApproval({ threadKey: selectedThreadKey, approval: shownApproval });
    }
    if (exitingApproval !== null) setExitingApproval(null);
  } else if (trackedApproval !== null) {
    const previous = trackedApproval;
    setTrackedApproval(null);
    if (previous.threadKey === selectedThreadKey && !reduceMotion && approvalMeasuredHeight > 0) {
      setExitingApproval({
        threadKey: selectedThreadKey,
        approval: previous.approval,
        height: approvalMeasuredHeight,
      });
    } else if (exitingApproval !== null) {
      setExitingApproval(null);
    }
  } else if (
    exitingApproval !== null &&
    (exitingApproval.threadKey !== selectedThreadKey || reduceMotion)
  ) {
    setExitingApproval(null);
  }
  const activeExitingApproval =
    !reduceMotion && exitingApproval !== null && exitingApproval.threadKey === selectedThreadKey
      ? exitingApproval
      : null;
  const renderedApproval = shownApproval ?? activeExitingApproval?.approval ?? null;
  const isApprovalExiting = shownApproval === null && activeExitingApproval !== null;
  const approvalExitOpacity = useSharedValue(1);
  const approvalExitHeight = useSharedValue<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the outgoing approval's fade-then-collapse exit animation and clears it once finished
  useEffect(() => {
    if (activeExitingApproval === null) {
      cancelAnimation(approvalExitOpacity);
      cancelAnimation(approvalExitHeight);
      approvalExitOpacity.set(1);
      approvalExitHeight.set(null);
      return;
    }
    const fadeMs = 140;
    const collapseMs = 140;
    approvalExitOpacity.set(1);
    approvalExitHeight.set(activeExitingApproval.height);
    approvalExitOpacity.set(withTiming(0, { duration: fadeMs, reduceMotion: ReduceMotion.System }));
    approvalExitHeight.set(
      withDelay(
        fadeMs,
        withTiming(0, {
          duration: collapseMs,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        }),
      ),
    );
    const timer = setTimeout(() => {
      setExitingApproval((current) => (current === activeExitingApproval ? null : current));
    }, fadeMs + collapseMs);
    return () => {
      clearTimeout(timer);
      cancelAnimation(approvalExitOpacity);
      cancelAnimation(approvalExitHeight);
    };
  }, [activeExitingApproval, approvalExitHeight, approvalExitOpacity]);
  const approvalHeightStyle = useAnimatedStyle(() => {
    const exitHeight = approvalExitHeight.value;
    return {
      maxHeight: exitHeight !== null ? exitHeight : approvalMaxHeight.value,
      ...(exitHeight !== null ? { height: exitHeight, overflow: "hidden" as const } : {}),
      opacity: approvalExitOpacity.value,
      marginBottom: questionRise.value,
      flexGrow: 0,
    };
  });
  const composerPopoverHeight = useSharedValue(0);
  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef });
  const floatingCoverageTarget = showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : 0;
  const floatingControlCoverage = useDerivedValue(
    () => withTiming(floatingCoverageTarget, { duration: 180, reduceMotion: ReduceMotion.System }),
    [floatingCoverageTarget],
  );
  const userInputCoverageApplies = Platform.OS === "ios" && activeUserInputRequestId !== null;
  // Beside an approval the rise is already part of the measured overlay.
  const userInputInsetApplies = userInputCoverageApplies && !requestsShareRoom;
  const questionStatusSpace = useAnimatedStyle(() => ({ height: floatingControlCoverage.value }));
  const combinedContentInsetEndAdjustment = useSharedValue(estimatedOverlayHeight);
  useAnimatedReaction(
    () =>
      questionInFlow
        ? 0
        : contentInsetEndAdjustment.value +
          // The feed's last row keeps a gap above the composer; the status row grows from it.
          Math.max(FEED_END_GAP, floatingControlCoverage.value) +
          (userInputInsetApplies ? userInputInsetProgress.value * userInputCardCoverage.value : 0),
    (value) => {
      combinedContentInsetEndAdjustment.set(value);
    },
    [questionInFlow, userInputInsetApplies],
  );
  const composerPopoverLift = useDerivedValue(() =>
    withTiming(
      !composerSlotHidden && composerPopoverHeight.value > 0 ? composerPopoverHeight.value + 8 : 0,
      { duration: 180, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System },
    ),
  );
  const floatingControlLift = useDerivedValue(
    () =>
      Math.max(
        userInputCoverageApplies
          ? userInputCardProgress.value * userInputCardCoverage.value -
              userInputPanelsTop.value -
              userInputCardTop.value
          : 0,
        composerPopoverLift.value,
      ),
    [userInputCoverageApplies],
  );
  // A jump this thread never reached lets go when it closes.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts the thread scope, clears its timers and ends a pending message jump when the thread changes
  useEffect(() => {
    if (threadScope.current.signal.aborted) threadScope.current = new AbortController();
    const scope = threadScope.current;
    return () => {
      scope.abort();
      if (composerHeightSettle.current !== null) clearTimeout(composerHeightSettle.current);
      finishThreadMessageJump(selectedThreadKey);
    };
  }, [selectedThreadKey]);
  const handleToggleUserInputCollapsed = () => {
    if (activeUserInputRequestId === null) {
      return;
    }
    if (userInputCollapsed) {
      setUserInputToggle({ requestId: activeUserInputRequestId, collapsed: false });
    } else {
      Keyboard.dismiss();
      setUserInputToggle({ requestId: activeUserInputRequestId, collapsed: true });
    }
  };
  const layoutVariant = props.layoutVariant ?? "compact";
  const isSplitLayout = layoutVariant !== "compact";
  const contentMaxWidth =
    Platform.OS === "android"
      ? ANDROID_READING_MAX_WIDTH
      : isSplitLayout
        ? CHAT_CONTENT_MAX_WIDTH
        : undefined;
  const providerSubagentProvider = props.serverConfig?.providers.find(
    (provider) => provider.instanceId === props.selectedThread.modelSelection.instanceId,
  );
  const providerSubagentModelSlug = providerSubagentProvider
    ? resolveSelectableModel(
        providerSubagentProvider.driver,
        props.selectedThread.modelSelection.model,
        providerSubagentProvider.models,
      )
    : null;
  const providerSubagentCatalogModel = providerSubagentProvider?.models.find(
    (model) => model.slug === providerSubagentModelSlug,
  );
  const workspaceContentWidth = useWorkspaceContentWidth();
  // Clearing animated width can retain the unfolded width after Android resumes folded.
  const composerWidthStyle = useAnimatedStyle(() =>
    isSplitLayout && workspaceContentWidth !== null
      ? {
          width: Math.max(
            0,
            workspaceContentWidth.value - controlInsets.left - controlInsets.right,
          ),
          right: undefined,
        }
      : { width: "auto", right: controlInsets.right },
  );
  // A native column resizes the screen before JS hears of it. The feed and the composer take the
  // measured width in one render, so they change size together rather than the composer first.
  const columnWidth = usesNativeWorkspaceColumns && isSplitLayout ? screenWidth : null;
  const columnComposerWidthStyle =
    columnWidth === null
      ? null
      : { width: Math.max(0, columnWidth - controlInsets.left - controlInsets.right) };
  const selectedInstanceId = props.selectedThread.modelSelection.instanceId;
  const retainedSkillMentions = useAtomValue(
    serverEnvironment.skillMentionsAtom(props.environmentId),
  );
  const selectedProviderSkills = (() => {
    const provider = props.serverConfig?.providers.find(
      (candidate) => candidate.instanceId === selectedInstanceId,
    );
    return provider
      ? resolveProviderMentionSkillsForCwd(
          provider,
          props.threadCwd ?? props.projectWorkspaceRoot,
          retainedSkillMentions,
        )
      : [];
  })();

  const currentPendingApprovals = () =>
    props.selectedThreadDetailRef === null
      ? []
      : (appAtomRegistry.get(
          environmentThreadDetails.pendingRequestsAtom(props.selectedThreadDetailRef),
        )?.approvals ?? []);
  const settingUp = [props.activityRun?.status, props.selectedThread.runtime?.status].some(
    (status) => status === "preparing" || status === "starting",
  );
  const coral = isCoralSelection(props.serverConfig, props.selectedThread.modelSelection);
  const sendQueues = (
    action: ActiveTurnComposerAction,
    message: Parameters<typeof commandWaitsForTurn>[0],
  ) =>
    (props.activeThreadBusy && commandWaitsForTurn(message)) ||
    sendQueuesBehindTurn({
      running: props.activeThreadBusy,
      settingUp,
      coral,
      canSteer: props.canSteerActiveTurn,
      action,
    });
  // A question hides the composer, so nothing can be sent.
  const answersOnScreen = shownApproval !== null && props.activePendingUserInput === null;
  // A plain send redirects the waiting turn instead of queueing behind it.
  const followUpBehavior = answersOnScreen ? "steer" : props.followUpBehavior;
  const approvalsNow: ApprovalsAtSend = {
    approvals,
    shownRequestId: shownApproval?.requestId ?? null,
  };
  const approvalEffectOf = (queues: boolean, hasAttachments: boolean, waiting = approvalsNow) =>
    approvalSendEffect({
      approvals: props.activePendingUserInput === null ? waiting.approvals : [],
      heldRequestIds: NO_HELD_REQUESTS,
      shownRequestId: waiting.shownRequestId,
      queues,
      hasAttachments,
    });
  const plainSendEffect = approvalEffectOf(sendQueues(followUpBehavior, NO_MESSAGE), false).kind;
  const runsInApp = (message: ComposerDraft, queues: boolean) => {
    const text = message.text.trim();
    const holdsOnlyText = message.attachments.length === 0;
    const selection = props.selectedThread.modelSelection;
    const fastMode = holdsOnlyText ? parseFastModeCommand(text) : null;
    if (fastMode !== null) {
      const model = buildModelOptions(
        serverConfigForCwd(props.serverConfig, props.threadCwd ?? props.projectWorkspaceRoot),
        selection,
        undefined,
        props.selectedThread.projectId,
      ).find(
        (option) =>
          option.selection.instanceId === selection.instanceId &&
          option.selection.model === selection.model,
      );
      const descriptors = resolveProviderOptionDescriptors({
        capabilities: model?.capabilities,
        selections: selection.options,
      });
      if (resolveFastModeCommand(descriptors, fastMode) !== null) return true;
    }
    const providers = props.serverConfig?.providers ?? [];
    const driver = providers.find((entry) => entry.instanceId === selection.instanceId)?.driver;
    return composerRunsDraftLocally({
      text,
      holdsOnlyText,
      // A message that answers a request is that answer, whatever command it reads like.
      sideChat: queues,
      crossCheck: queues,
      freshSession: queues,
      fork: queues,
      usageLimits:
        isUsageLimitsCommand(text) &&
        driver !== undefined &&
        hasProviderUsageLimits(driver, providers, props.serverConfig?.usageLimitSources ?? []),
    });
  };
  const composerSendRef = useRef<ComposerSendHandle>(null);
  const handleSendMessage = async (
    followUp?: ActiveTurnComposerAction,
    stillSendable?: () => boolean,
    approvalsAtSend = approvalsNow,
  ) => {
    const scope = threadScope.current.signal;
    const targetThreadKey = selectedThreadKey;
    const hasUserMessage =
      selectedThreadFeed !== undefined
        ? selectedThreadFeed.some(
            (entry) => entry.type === "message" && entry.message.role === "user",
          )
        : props.pendingCreationMessage != null ||
          (props.selectedThreadDetailRef !== null &&
            appAtomRegistry
              .get(
                environmentThreadDetails.quietVisibleTurnItemsAtom(props.selectedThreadDetailRef),
              )
              .some(({ item }) => item.type === "user_message"));
    const draft = getComposerDraftSnapshot(selectedThreadKey);
    const queues = sendQueues(followUp ?? followUpBehavior, draft);
    // Settled on what was on the card when Send was pressed: a request answered during a paste
    // must not turn feedback for it into declining another.
    const effect = approvalEffectOf(
      queues,
      draft.attachments.length > 0 || draft.context !== undefined,
      approvalsAtSend,
    );
    const mayAnswer =
      !props.draftMode && props.queuedRunEdit === null && props.activePendingUserInput === null;
    const idsAtSend = approvalsAtSend.approvals.map((approval) => approval.requestId);
    const approvalArrived = () =>
      !queues && approvalArrivedSince(currentPendingApprovals(), idsAtSend);
    const stillPending = (requestId: RuntimeRequestId) =>
      currentPendingApprovals().some((approval) => approval.requestId === requestId);
    const refuse = (message: string) => {
      setThreadComposerError(selectedThreadKey, message, APPROVAL_SEND_NOTICE);
      return false as const;
    };
    const arrivedNotice = gt`Another approval arrived, so your message wasn't sent. Send again when it's ready.`;
    clearThreadComposerError(selectedThreadKey, APPROVAL_SEND_NOTICE);
    if (mayAnswer && approvalArrived()) {
      refuse(arrivedNotice);
      return null;
    }
    // Runs only once the send path has validated the draft and is about to deliver it, so an
    // empty submit or a queued-message edit leaves approvals alone.
    const answerBeforeDispatch =
      mayAnswer && (effect.kind === "decline" || effect.kind === "feedback")
        ? async (text: string, hasAttachmentsOrContext: boolean) => {
            if (scope.aborted) return false;
            if (stillSendable?.() === false) {
              return refuse(gt`Your message changed, so it wasn't sent.`);
            }
            if (props.connectionStateLabel !== "connected") {
              return refuse(
                props.environmentLabel === null
                  ? gt`Not connected to the agent's computer. Your message wasn't sent. Send it again once it reconnects.`
                  : gt`Not connected to ${{ host: props.environmentLabel }}. Your message wasn't sent. Send it again once it reconnects.`,
              );
            }
            // The card's buttons are off for the same reason.
            if (
              props.selectedThreadDetailRef === null ||
              !readThreadIsCurrent(props.selectedThreadDetailRef)
            ) {
              return refuse(
                gt`This thread isn't up to date yet, so your message wasn't sent. Send it again in a moment.`,
              );
            }
            if (props.respondingApprovalId !== null) {
              return refuse(
                gt`An approval is already being answered, so your message wasn't sent. Send again when it's ready.`,
              );
            }
            if (effect.kind === "feedback" && (effect.blocked || hasAttachmentsOrContext)) {
              return refuse(gt`Send approval feedback without attachments or added context.`);
            }
            if (effect.kind === "feedback" && !stillPending(effect.target.requestId)) {
              return refuse(gt`This request was already answered, so your message wasn't sent.`);
            }
            const answered =
              effect.kind === "feedback"
                ? await sendApprovalFeedback(effect.target, text, props.onRespondToApproval)
                : await declinePendingApprovals(
                    effect.approvals.filter((approval) => stillPending(approval.requestId)),
                    props.onRespondToApproval,
                  );
            if (!answered) {
              // The answer itself usually left the reason there.
              return appAtomRegistry.get(threadComposerErrorsAtom)[selectedThreadKey] === undefined
                ? refuse(gt`A waiting request couldn't be declined, so your message wasn't sent.`)
                : false;
            }
            if (effect.kind === "feedback") return "responded" as const;
            if (scope.aborted) return false;
            if (stillSendable?.() === false) {
              return refuse(gt`Approval declined. Your message changed, so it wasn't sent.`);
            }
            // It would block the redirect. The draft stays, so the next send declines it too.
            return approvalArrived() ? refuse(arrivedNotice) : true;
          }
        : undefined;
    const sendAction =
      answerBeforeDispatch !== undefined
        ? undefined
        : mayAnswer && effect.kind === "queue"
          ? "queue"
          : followUp;
    let dismissingKeyboard = false;
    const messageId = await props.onSendMessage(sendAction, answerBeforeDispatch, () => {
      if (
        scope.aborted ||
        Platform.OS !== "ios" ||
        !hasUserMessage ||
        !isAtEnd ||
        !KeyboardController.isVisible()
      )
        return;
      setSendingWithKeyboard(true);
      dismissingKeyboard = true;
    });
    if (messageId === null || scope.aborted) {
      return messageId;
    }

    clearUsageLimitsFor(targetThreadKey);

    const nextAnchorMessageId = resolveThreadFeedSubmissionAnchor({
      currentAnchorMessageId: anchorMessageId,
      submittedMessageId: messageId,
      hasStartedTurn: props.selectedThread.latestRun !== null,
      hasUserMessage,
      queuedMessageCount: props.selectedThreadQueueCount,
      deliveryDeferred: props.connectionStateLabel !== "connected",
    });
    setAnchorMessageId(nextAnchorMessageId);
    if (!dismissingKeyboard) composerEditorRef.current?.blur();
    const followSubmission =
      contentPresentationKind === "ready" &&
      (dismissingKeyboard || nextAnchorMessageId === messageId);
    if (dismissingKeyboard || followSubmission) {
      // Commit the optimistic row before UIKit chooses the closing scroll offset.
      requestAnimationFrame(() => {
        if (scope.aborted) return;
        // Scrolling freezes the keyboard inset, so wait until dismissal has removed it.
        void KeyboardController.dismiss()
          .then(() => {
            if (!followSubmission || scope.aborted) return;
            return scrollMessageToEnd({ animated: !reduceMotion, closeKeyboard: false });
          })
          .catch(() => {
            if (!scope.aborted) freeze.set(false);
          });
      });
    }
    return messageId;
  };

  const handleEditPendingMessage = async (message: QueuedThreadMessage) => {
    if (pendingMessageEditBlocked) return;
    const scope = threadScope.current.signal;
    const edited = await settlePromise(() => editPendingThreadMessage(message));
    if (AsyncResult.isFailure(edited)) {
      const error = squashAtomCommandFailure(edited);
      Dialog.alert(
        gt`Could not edit message`,
        errorDisplayMessage(error, messages) ?? gt`Please try again.`,
      );
      return;
    }
    if (
      edited.value &&
      !scope.aborted &&
      selectedThreadKey === scopedThreadKey(message.environmentId, message.threadId)
    ) {
      composerEditorRef.current?.focus();
    }
  };

  const collapseComposer = () => {
    composerEditorRef.current?.blur();
  };

  const canCiteInThread =
    props.composerDraftKey !== null &&
    !isProviderSubagent &&
    !composerSlotHidden &&
    !props.draftMode?.interactionLocked;
  const canCiteAssistantText = canCiteInThread && !props.isSavingQueuedEdit;
  const handleCiteAssistantText = useStableCallback((citation: AssistantCitation) => {
    if (!canCiteAssistantText || props.composerDraftKey === null) return false;
    if (!insertComposerCitation(props.composerDraftKey, citation)) {
      Dialog.alert(
        gt`Could not add quote`,
        gt`This quote would make the message too long to send. Shorten the draft or select less text.`,
      );
      return false;
    }
    composerEditorRef.current?.focus();
    return true;
  });

  const handleUseArtifactTemplate = useStableCallback((template: CodexArtifactTemplate) => {
    const draftMessage =
      props.composerDraftKey === null ? "" : getComposerDraftSnapshot(props.composerDraftKey).text;
    const prompt = codexArtifactTemplatePromptToAppend(draftMessage, template);
    const nextDraft =
      prompt === null
        ? draftMessage
        : `${draftMessage}${leadingBoundary(draftMessage, draftMessage.length)}${prompt}`;
    if (nextDraft !== draftMessage) props.onChangeDraftMessage(nextDraft);
    requestAnimationFrame(() => {
      composerEditorRef.current?.focus();
      composerEditorRef.current?.setSelection({ start: nextDraft.length, end: nextDraft.length });
    });
  });

  const handleScrollToEnd = () => {
    void Haptics.selectionAsync();
    void scrollMessageToEnd({ animated: !reduceMotion, closeKeyboard: false }).catch(() => {
      freeze.set(false);
    });
  };

  const showScrollToEndButton = !props.draftMode && contentPresentationKind === "ready" && !isAtEnd;
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDarkMode = themeAppearance === "dark";

  const clearFeedLongPress = () => {
    if (feedLongPressTimerRef.current !== null) clearTimeout(feedLongPressTimerRef.current);
    feedLongPressTimerRef.current = null;
  };

  // Android drops a text selection once its row scrolls away and is recycled, so a long press
  // releases end following as a scroll would. cancelScroll alone re-arms following after a pause
  // in output; the held anchor keeps the row still until a scroll or scroll to end releases it.
  const releaseEndFollowForSelection = () => {
    clearFeedLongPress();
    const list = listRef.current;
    list?.cancelScroll();
    list?.anchorVisibleContent();
  };

  const handleFeedTouchStart = (event: GestureResponderEvent) => {
    feedTouchStartRef.current = {
      pageX: event.nativeEvent.pageX,
      pageY: event.nativeEvent.pageY,
      timestamp: event.nativeEvent.timestamp,
    };
    clearFeedLongPress();
    if (Platform.OS === "android") {
      feedLongPressTimerRef.current = setTimeout(
        releaseEndFollowForSelection,
        ANDROID_LONG_PRESS_MS,
      );
    }
  };

  const handleFeedTouchMove = (event: GestureResponderEvent) => {
    const start = feedTouchStartRef.current;
    if (!start) {
      return;
    }
    const deltaX = event.nativeEvent.pageX - start.pageX;
    const deltaY = event.nativeEvent.pageY - start.pageY;
    if (Math.hypot(deltaX, deltaY) > 8) {
      feedTouchStartRef.current = null;
      clearFeedLongPress();
      feedSteps.handleFeedScroll();
    }
  };

  const handleFeedTouchEnd = (event: GestureResponderEvent) => {
    const start = feedTouchStartRef.current;
    // A busy JS thread can deliver the release before the timer runs; native timestamps still tell.
    if (
      feedLongPressTimerRef.current !== null &&
      start &&
      event.nativeEvent.timestamp - start.timestamp >= ANDROID_LONG_PRESS_MS
    ) {
      releaseEndFollowForSelection();
    }
    clearFeedLongPress();
    if (start) {
      collapseComposer();
    }
    feedTouchStartRef.current = null;
  };

  const handleFeedTouchCancel = () => {
    feedSteps.handleFeedScroll();
    clearFeedLongPress();
    feedTouchStartRef.current = null;
  };

  const openAgents = () => {
    Keyboard.dismiss();
    if (props.onOpenAgentsInspector) {
      props.onOpenAgentsInspector();
      return;
    }
    navigation.navigate("ThreadAgents", {
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
    });
  };
  const openChanges = () => {
    Keyboard.dismiss();
    if (props.onOpenChangesInspector) {
      props.onOpenChangesInspector();
      return;
    }
    navigation.navigate("ThreadReview", {
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
    });
  };

  const contentSideInsets = deriveContentSideInsets(nativeMetrics);
  const feedProps = {
    onOpenChangesInspector: props.onOpenChangesInspector,
    visit,
    jumpsRef: feedSteps.jumpsRef,
    toolCallVisibility,
    windowsHost: props.serverConfig?.environment.platform.os === "windows",
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    detailRef: props.selectedThreadDetailRef,
    workspaceRoot: props.threadCwd,
    childThreadInputs,
    onOpenAgents: hasSubagents ? openAgents : undefined,
    pendingHandoff: props.pendingHandoff,
    statusLines,
    footer: props.missingWorkspace ? (
      <MissingWorkspaceCard thread={props.selectedThread} workspace={props.missingWorkspace} />
    ) : null,
    worktreeSetup: props.worktreeSetup,
    preparingWorktree:
      props.creationState?.kind === "preparing" &&
      props.creationState.preparingWorktree &&
      !props.worktreeSetup,
    queuedMessages: props.queuedMessages,
    dispatchingMessageId: props.dispatchingMessageId,
    // A native subagent has no composer to edit a pending message in;
    // Cancel on the edit banner would discard it.
    onEditPendingMessage:
      isProviderSubagent || pendingMessageEditBlocked ? null : handleEditPendingMessage,
    contentPresentation: props.contentPresentation,
    syncing: props.syncing,
    threadTitle: props.selectedThread.title,
    latestRun: props.activityRun,
    activeWorkStartedAt: props.activeWorkStartedAt,
    runlessWorkActive: props.runlessWorkActive ?? false,
    listRef,
    freeze,
    anchorMessageId,
    openAtLastUserMessage,
    jumpToMessageId: jumpMessageLoaded ? jumpMessageId : null,
    onJumpedToMessage: () => finishThreadMessageJump(selectedThreadKey),
    contentInsetEndAdjustment: combinedContentInsetEndAdjustment,
    keyboardOffset: composerKeyboardOffset,
    sendingWithKeyboard,
    fitShortFeedToViewport: questionInFlow && !isKeyboardVisible,
    contentBottomInset: questionInFlow
      ? 0
      : estimatedOverlayHeight +
        (showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : FEED_END_GAP),
    contentMaxWidth,
    historyControls: props.historyControls,
    contentSideInsets,
    layoutVariant,
    usesAutomaticContentInsets: props.usesAutomaticContentInsets,
    onHeaderMaterialVisibilityChange: props.onHeaderMaterialVisibilityChange,
    onIsAtEndChange: setIsAtEnd,
    onSinceYouLeftSeen: feedSteps.markSinceYouLeftSeen,
    skills: selectedProviderSkills,
    canCiteInThread,
    onCiteAssistantText: canCiteAssistantText ? handleCiteAssistantText : undefined,
    onAttachPreviewFile:
      props.canOperateThread &&
      !isProviderSubagent &&
      !composerSlotHidden &&
      !props.isSavingQueuedEdit &&
      props.composerDraftKey !== null
        ? props.onAttachPreviewFile
        : undefined,
    onUseArtifactTemplate: handleUseArtifactTemplate,
  } satisfies Omit<ComponentProps<typeof ThreadFeed>, "feed">;

  return withImplementPlan(
    implementPlan,
    <View className="flex-1" onLayout={handleScreenLayout}>
      <ThreadViewEffects threadRef={props.selectedThreadDetailRef} />
      {!usesNativeWorkspaceColumns ? <NativeLayoutObserver onChange={setScreenMetrics} /> : null}
      {props.draftMode ? (
        props.draftMode.content(
          navigationHeaderHeight,
          liveKeyboardHeight + estimatedOverlayHeight + 24,
          draftViewportHeight,
        )
      ) : showContent ? (
        <View
          style={{ flex: 1 }}
          onTouchStart={handleFeedTouchStart}
          onTouchMove={handleFeedTouchMove}
          onTouchEnd={handleFeedTouchEnd}
          onTouchCancel={handleFeedTouchCancel}
        >
          <View
            pointerEvents="none"
            className={
              Platform.OS === "android"
                ? "absolute inset-0 bg-thread-canvas"
                : "absolute inset-0 bg-screen"
            }
          />
          <RenderErrorBoundary
            key={selectedThreadKey}
            resetKeys={[props.threadCwd]}
            renderFallback={(fallback) => (
              <RenderFailureView
                {...fallback}
                title={gt`The conversation couldn't be displayed`}
                bottomInset={estimatedOverlayHeight}
              />
            )}
          >
            <WorkspaceMutationIdProvider threadRef={props.selectedThreadDetailRef}>
              <ColumnWidth width={columnWidth}>
                <McpServerIconsProvider environmentId={props.environmentId}>
                  <ThreadStripInset inset={stripInset}>
                    {props.selectedThreadFeed !== undefined ? (
                      <ThreadFeed {...feedProps} feed={props.selectedThreadFeed} />
                    ) : (
                      <ThreadTimelineFeed
                        {...feedProps}
                        pendingCreationMessage={props.pendingCreationMessage ?? null}
                        onFeedCommit={feedSteps.onFeedCommit}
                      />
                    )}
                  </ThreadStripInset>
                </McpServerIconsProvider>
              </ColumnWidth>
            </WorkspaceMutationIdProvider>
          </RenderErrorBoundary>
        </View>
      ) : (
        <View className="flex-1" />
      )}

      {showStrip ? (
        <ThreadStatusStrip
          content={stripContent}
          top={navigationHeaderHeight}
          sideInsets={contentSideInsets}
          maxWidth={contentMaxWidth}
          onOpenChanges={openChanges}
          onOpenAgents={openAgents}
          onShowSinceYouLeft={() =>
            feedSteps.showSinceYouLeft(
              // a native content inset already clears the header and the strip
              (props.usesAutomaticContentInsets ? 0 : feedTopInset) + CHAT_LIST_ANCHOR_OFFSET,
            )
          }
        />
      ) : null}
      {feedSteps.notice !== null ? (
        <View
          pointerEvents="none"
          className="absolute inset-x-4 items-center"
          style={{ top: navigationHeaderHeight + stripInset + 8 }}
        >
          <Toast message={feedSteps.notice} tone="warning" singleLine />
        </View>
      ) : null}

      {showContent ? (
        <ThreadBrowserFloat
          key={selectedThreadKey}
          environmentId={props.environmentId}
          threadId={props.selectedThread.id}
          enabled={serverBrowserEnabled && !browserToolShown}
          top={navigationHeaderHeight + stripInset + 8}
          onOpen={openBrowserPreview}
        />
      ) : null}

      {showContent ? (
        <KeyboardStickyView
          enabled={keyboardStickyEnabled}
          pointerEvents="box-none"
          style={
            questionInFlow
              ? {
                  marginLeft: controlInsets.left,
                  marginRight: controlInsets.right,
                  marginBottom: controlInsets.bottom,
                }
              : { position: "absolute", bottom: 0, left: 0, right: 0, top: 0 }
          }
          offset={{ closed: 0, opened: composerKeyboardOffset }}
        >
          <ComposerPopoverHost
            hidden={composerSlotHidden}
            popoverHeight={composerPopoverHeight}
            inFlow={questionInFlow}
          >
            {/* The fixed sticky host gives this bottom-anchored child a stable
              coordinate space. Its top and height can then animate together
              instead of the auto-sized host jumping to Yoga's destination. */}
            <Animated.View
              pointerEvents="box-none"
              style={
                questionInFlow
                  ? (columnComposerWidthStyle ?? (isSplitLayout ? composerWidthStyle : undefined))
                  : columnComposerWidthStyle
                    ? [
                        {
                          position: "absolute",
                          bottom: controlInsets.bottom,
                          left: controlInsets.left,
                          paddingTop: FLOATING_WORKING_CONTROL_COVERAGE,
                        },
                        columnComposerWidthStyle,
                      ]
                    : [
                        {
                          position: "absolute",
                          bottom: controlInsets.bottom,
                          left: controlInsets.left,
                          right: controlInsets.right,
                          paddingTop: FLOATING_WORKING_CONTROL_COVERAGE,
                        },
                        composerWidthStyle,
                      ]
              }
            >
              {/* Android clips accessibility bounds to the parent, so the floating control's
                space stays inside this host, or TalkBack cannot reach the pill. */}
              {questionInFlow ? (
                <Animated.View pointerEvents="none" style={questionStatusSpace} />
              ) : null}
              {/* No paddingTop here: the overlay's measured height becomes the
                list's bottom inset, so any padding above the pill/composer
                pushes the resting content floor up by the same amount. */}
              <Animated.View
                ref={composerOverlayRef}
                onLayout={handleComposerOverlayLayout}
                className="w-full"
              >
                <ComposerScrim bottomInset={controlInsets.bottom} />
                <View className="w-full self-center" style={{ maxWidth: contentMaxWidth }}>
                  <FloatingWorkingControl
                    colorScheme={isDarkMode ? "dark" : "light"}
                    status={floatingStatus}
                    extensionStatus={
                      floatingStatus !== null &&
                      (floatingStatus.kind === "background" || floatingStatus.kind === "goal")
                        ? extensionStatus
                        : null
                    }
                    lift={floatingControlLift}
                    devicePreview={
                      devicePreviewCount > 0
                        ? { count: devicePreviewCount, onPress: openDevicePreview }
                        : null
                    }
                    browserPreview={
                      browserSummary.count > 0
                        ? {
                            count: browserSummary.count,
                            needsHuman: browserSummary.needsHuman,
                            onPress: () =>
                              openBrowserPreview(
                                readWaitingBrowserTabId({
                                  environmentId: props.environmentId,
                                  threadId: props.selectedThread.id,
                                }) ?? undefined,
                              ),
                          }
                        : null
                    }
                    showScrollToEnd={showScrollToEndButton}
                    onScrollToEnd={handleScrollToEnd}
                    steps={feedSteps.controls}
                    agents={pillAgents}
                    onOpenAgents={openAgents}
                    queuedCount={queuedCount}
                    onOpenQueue={() => {
                      Keyboard.dismiss();
                      navigation.navigate("ThreadQueue", {
                        environmentId: props.environmentId,
                        threadId: props.selectedThread.id,
                      });
                    }}
                  />
                  <ComposerPanels
                    className="w-full"
                    style={Platform.OS === "android" ? composerPanelsHeightStyle : undefined}
                    keyboardShouldPersistTaps="handled"
                    nestedScrollEnabled
                  >
                    {props.queuedRunEdit !== null ? (
                      <Animated.View
                        className="shrink-0"
                        entering={FadeInDown.duration(180)}
                        exiting={FadeOut.duration(120)}
                      >
                        <ComposerQueuedEditBanner
                          saving={props.isSavingQueuedEdit}
                          onCancel={props.onCancelQueuedRunEdit}
                        />
                      </Animated.View>
                    ) : null}
                    <View
                      // With the composer closed, the card pads the home indicator itself.
                      style={
                        threadHandoffClosesComposer(props.selectedThread.handoff)
                          ? { paddingBottom: composerBottomInset }
                          : undefined
                      }
                    >
                      <ThreadHandoffCard thread={props.selectedThread} />
                    </View>
                    <UsageLimitRecoveryCard
                      key={props.selectedThread.latestRun?.runId}
                      thread={props.selectedThread}
                      environmentId={props.environmentId}
                    />
                    {props.selectedThreadDetailRef && props.canOperateThread ? (
                      <FanOutApprovals
                        threadRef={props.selectedThreadDetailRef}
                        maxHeight={pendingUserInputMaxHeight}
                      />
                    ) : null}
                    <ChildThreadApprovals
                      threadRef={props.selectedThreadDetailRef}
                      maxHeight={pendingUserInputMaxHeight}
                    />
                    {props.sideChats?.length ? (
                      <ThreadSideChatsRow
                        sideChats={props.sideChats}
                        onClose={props.onCloseSideChats}
                      />
                    ) : null}
                    {props.onCloseBackground && backgroundLine ? (
                      <ThreadStatusLine
                        line={backgroundLine}
                        iconColor={themeVariables["--color-icon-subtle"]}
                        onClose={props.onCloseBackground}
                      />
                    ) : null}
                    {!isSplitLayout &&
                    !props.draftMode &&
                    !(activeUserInputRequestId !== null && !userInputCollapsed) ? (
                      <WaitingThreadReturnNotice
                        openThreadKey={selectedThreadKey}
                        className="mx-[12px] mb-2"
                      />
                    ) : null}
                    {freshSessionAvailable ? (
                      <FreshSessionNotice threadKey={selectedThreadKey} />
                    ) : null}
                    {props.canOperateThread ? (
                      <ManagedRuntimeModeNotice
                        threadKey={selectedThreadKey}
                        threadRuntimeMode={props.selectedThread.runtimeMode}
                        supportedRuntimeModes={
                          props.serverConfig?.providers.find(
                            (provider) =>
                              provider.instanceId ===
                              props.selectedThread.modelSelection.instanceId,
                          )?.supportedRuntimeModes
                        }
                        policy={props.serverConfig?.managedPolicy}
                      />
                    ) : null}
                    {/* A card fills the room above the keyboard, so it shows the error itself. */}
                    {composerError !== null && shownApproval === null ? (
                      <Animated.View
                        className="shrink-0"
                        entering={FadeInDown.duration(180)}
                        exiting={FadeOut.duration(120)}
                      >
                        <ComposerErrorNotice
                          message={composerError}
                          onDismiss={() => clearThreadComposerError(selectedThreadKey)}
                        />
                      </Animated.View>
                    ) : null}
                    {usageLimitsReport && activeUserInputRequestId === null ? (
                      <Animated.View
                        className="shrink-0 px-4"
                        style={{ paddingBottom: USAGE_LIMITS_PANEL_GAP }}
                        onLayout={handleUsageLimitsLayout}
                        entering={FadeInDown.duration(220)}
                        exiting={FadeOut.duration(140)}
                      >
                        <ComposerUsageLimits
                          report={usageLimitsReport}
                          environmentId={props.environmentId}
                          maxHeight={usageLimitsMaxHeight}
                          onClose={dismissUsageLimits}
                        />
                      </Animated.View>
                    ) : null}
                    {props.creationState?.kind === "failed" ? (
                      <Animated.View
                        className="shrink-0 px-4"
                        style={{ paddingBottom: composerBottomInset }}
                        entering={FadeInDown.duration(220)}
                        exiting={FadeOut.duration(140)}
                      >
                        <ThreadCreationFailedCard
                          reason={props.creationState.reason}
                          onEditTask={props.creationState.onEditTask}
                        />
                      </Animated.View>
                    ) : null}
                    {renderedApproval || props.activePendingUserInput ? (
                      <Animated.View
                        className="shrink-0 gap-3 px-4 pb-3"
                        style={
                          activeUserInputRequestId !== null
                            ? { paddingBottom: composerBottomInset }
                            : undefined
                        }
                        onLayout={
                          Platform.OS === "ios"
                            ? (event) => userInputPanelsTop.set(event.nativeEvent.layout.y)
                            : undefined
                        }
                        entering={reduceMotion ? FadeIn.duration(140) : FadeInDown.duration(180)}
                        exiting={
                          props.activePendingUserInput !== null && !reduceMotion
                            ? FadeOut.duration(140)
                            : undefined
                        }
                      >
                        {renderedApproval ? (
                          <Animated.ScrollView
                            key={renderedApproval.requestId}
                            style={approvalHeightStyle}
                            pointerEvents={isApprovalExiting ? "none" : "auto"}
                            accessibilityElementsHidden={isApprovalExiting}
                            importantForAccessibility={
                              isApprovalExiting ? "no-hide-descendants" : "auto"
                            }
                            onLayout={
                              isApprovalExiting
                                ? undefined
                                : (event) => {
                                    const nextHeight = event.nativeEvent.layout.height;
                                    setApprovalMeasuredHeight((current) =>
                                      current === nextHeight ? current : nextHeight,
                                    );
                                  }
                            }
                            keyboardShouldPersistTaps="handled"
                            nestedScrollEnabled
                          >
                            <ComposerApprovalCard
                              environmentId={props.environmentId}
                              canOperateThread={props.canOperateThread && !isApprovalExiting}
                              approval={renderedApproval}
                              hostLabel={props.environmentLabel}
                              threadFolder={props.threadCwd ?? props.projectWorkspaceRoot}
                              pager={
                                !isApprovalExiting && approvals.length > 1
                                  ? {
                                      index: shownIndex,
                                      count: approvals.length,
                                      onShow: (index) => {
                                        const next = approvals[index];
                                        if (next)
                                          setShownRequest({ requestId: next.requestId, index });
                                      },
                                    }
                                  : undefined
                              }
                              respondingApprovalId={props.respondingApprovalId}
                              onRespond={props.onRespondToApproval}
                              maxHeight={approvalMaxHeight}
                              error={
                                composerError === null || isApprovalExiting
                                  ? null
                                  : {
                                      message: composerError,
                                      onDismiss: () => clearThreadComposerError(selectedThreadKey),
                                    }
                              }
                              draftKey={selectedThreadKey}
                              canSend={
                                !isApprovalExiting &&
                                !composerSlotHidden &&
                                props.canOperateThread &&
                                props.queuedRunEdit === null
                              }
                              effectOf={(message) =>
                                approvalEffectOf(
                                  sendQueues(followUpBehavior, message),
                                  message.attachments.length > 0 || message.context !== undefined,
                                )
                              }
                              runsInApp={runsInApp}
                              onQueueInstead={
                                !isApprovalExiting && props.activeThreadBusy
                                  ? () => composerSendRef.current?.queue()
                                  : null
                              }
                            />
                          </Animated.ScrollView>
                        ) : null}
                        {props.activePendingUserInput ? (
                          <PendingUserInputCard
                            key={props.activePendingUserInput.requestId}
                            environmentId={props.environmentId}
                            threadId={props.selectedThread.id}
                            workspaceRoot={props.threadCwd}
                            canOperateThread={props.canOperateThread}
                            pendingUserInput={props.activePendingUserInput}
                            maxHeight={questionMaxHeight}
                            collapsed={userInputCollapsed}
                            onToggleCollapsed={handleToggleUserInputCollapsed}
                            onStopThread={props.onStopThread}
                            cardProgress={userInputCardProgress}
                            cardCoverage={userInputCardCoverage}
                            onLayout={
                              Platform.OS === "ios"
                                ? (event) => userInputCardTop.set(event.nativeEvent.layout.y)
                                : undefined
                            }
                            onInputFocusChange={handleOwnedInputFocusChange}
                            drafts={props.activePendingUserInputDrafts}
                            answers={props.activePendingUserInputAnswers}
                            respondingUserInputId={props.respondingUserInputId}
                            onSelectOption={props.onSelectUserInputOption}
                            onChangeCustomAnswer={props.onChangeUserInputCustomAnswer}
                            onSubmit={props.onSubmitUserInput}
                            onDismiss={props.onDismissUserInput}
                          />
                        ) : null}
                      </Animated.View>
                    ) : null}
                  </ComposerPanels>
                </View>

                <View style={composerSlotHidden ? { display: "none" } : undefined}>
                  {isProviderSubagent ? (
                    <View
                      className="self-center px-3 pt-1.5"
                      style={{
                        width: "100%",
                        maxWidth: contentMaxWidth,
                        paddingBottom: composerBottomInset + 6,
                      }}
                    >
                      <ProviderSubagentBar
                        parentTitle={parentTitle}
                        pendingRequest={
                          props.activePendingApproval || props.selectedThread.hasPendingApprovals
                            ? "approval"
                            : props.activePendingUserInput ||
                                props.selectedThread.hasPendingUserInput
                              ? "user_input"
                              : null
                        }
                        provider={providerSubagentProvider ?? null}
                        modelLabel={
                          providerSubagentCatalogModel?.name ??
                          formatModelSlugName(props.selectedThread.modelSelection.model)
                        }
                        effortLabel={formatModelSelectionEffort(
                          props.selectedThread.modelSelection,
                          providerSubagentProvider?.models,
                          reportedModelSelection,
                        )}
                        status={props.providerSubagentStatus ?? null}
                        inspect={
                          providerSubagentProvider?.driver === "antigravity"
                            ? {
                                environmentId: props.environmentId,
                                threadId: props.selectedThread.id,
                              }
                            : null
                        }
                        onOpenParent={
                          props.selectedThread.lineage.parentThreadId === null
                            ? null
                            : () =>
                                openLinkedThread({
                                  environmentId: String(props.environmentId),
                                  threadId: String(props.selectedThread.lineage.parentThreadId),
                                })
                        }
                      />
                    </View>
                  ) : (
                    <>
                      <ThreadComposer
                        environmentLabel={props.environmentLabel}
                        isDraft={Boolean(props.draftMode)}
                        canOperateThread={props.canOperateThread}
                        reportedModelSelection={reportedModelSelection}
                        reportedFastMode={reportedFastMode}
                        editorRef={composerEditorRef}
                        promptSuggestion={
                          props.draftMode ||
                          !props.canOperateThread ||
                          props.activePendingApproval !== null ||
                          props.activePendingUserInput !== null
                            ? null
                            : (props.promptSuggestion ?? null)
                        }
                        placeholder={
                          plainSendEffect === "feedback"
                            ? gt`Send feedback to decline this request`
                            : plainSendEffect === "decline"
                              ? gt`Send a message to decline and redirect the agent`
                              : gt`Ask anything`
                        }
                        contentMaxWidth={contentMaxWidth}
                        draftControls={props.draftMode?.controls(draftViewportHeight)}
                        commandMenuStyle={commandMenuStyle}
                        connectionState={props.connectionStateLabel}
                        selectedThread={props.selectedThread}
                        compactBeforeSend={props.compactBeforeSend ?? null}
                        hasCompactableConversation={
                          hasCompactableConversation && !props.isCompacting
                        }
                        onForkLatest={forkTarget && !forking ? forkLatest : undefined}
                        {...(freshSessionAvailable
                          ? {
                              onFreshSession: () => setFreshSessionPending(selectedThreadKey, true),
                            }
                          : {})}
                        offersCrossCheck={props.offersCrossCheck && canRunThreadCommand}
                        offersConsultation={props.offersConsultation && canRunThreadCommand}
                        offersSideChat={props.offersSideChat && canRunThreadCommand}
                        serverConfig={props.serverConfig}
                        queueCount={props.selectedThreadQueueCount}
                        activeThreadBusy={props.activeThreadBusy}
                        approvalEffect={plainSendEffect}
                        approvalsAtSend={approvalsNow}
                        sendRef={composerSendRef}
                        canStopThread={props.canStopThread}
                        environmentId={props.environmentId}
                        projectCwd={props.threadCwd ?? props.projectWorkspaceRoot}
                        // Keep follow-ups in the draft until server creation succeeds, or rejection strands them in the outbox.
                        sendBlockedReason={
                          props.draftMode
                            ? props.draftMode.sendBlockedReason
                            : props.missingWorkspace && props.queuedRunEdit === null
                              ? gt`Workspace folder missing`
                              : props.creationState?.kind === "preparing" &&
                                  !props.creationState.serverOwned
                                ? gt`Starting the thread…`
                                : null
                        }
                        interactionLocked={props.draftMode?.interactionLocked}
                        draftKey={props.composerDraftKey ?? undefined}
                        followUpBehavior={followUpBehavior}
                        canSteerActiveTurn={
                          props.canSteerActiveTurn &&
                          !(plainSendEffect !== "none" && (settingUp || coral))
                        }
                        hidden={composerSlotHidden}
                        queuedEdit={
                          props.queuedRunEdit === null
                            ? null
                            : {
                                edit: props.queuedRunEdit,
                                saving: props.isSavingQueuedEdit,
                                onRemoveExistingAttachment: props.onRemoveQueuedEditAttachment,
                              }
                        }
                        bottomInset={composerBottomInset}
                        rowRef={composerRowRef}
                        rowHeight={composerRowHeight}
                        onChangeDraftMessage={props.onChangeDraftMessage}
                        onPickDraftMedia={props.onPickDraftMedia}
                        onPickDraftFiles={props.onPickDraftFiles}
                        onNativePasteImages={props.onNativePasteImages}
                        onNativePasteText={props.onNativePasteText}
                        onRemoveDraftImage={props.onRemoveDraftImage}
                        onStopThread={props.onStopThread}
                        onResumeQueue={props.onResumeQueue}
                        onSendMessage={handleSendMessage}
                        onShowUsageLimits={showUsageLimits}
                        canSwitchProvider={props.canSwitchThreadProvider}
                        onUpdateInteractionMode={props.onUpdateThreadInteractionMode}
                        onSetFastMode={props.onSetThreadFastMode}
                        onHeightChange={handleComposerHeightChange}
                        onEditorFocusChange={handleOwnedInputFocusChange}
                      />
                    </>
                  )}
                </View>
              </Animated.View>
            </Animated.View>
          </ComposerPopoverHost>
        </KeyboardStickyView>
      ) : null}
      {goalSheetOpen ? (
        <ThreadGoalSheet
          presentation={goalPresentation}
          actionsDisabled={goalActionsDisabled}
          onClose={() => setGoalSheetThreadKey(null)}
          {...(canResumeGoal ? { onResume: () => void runGoalCommand("/goal resume") } : {})}
          {...(canClearGoal ? { onClear: () => void runGoalCommand("/goal clear") } : {})}
        />
      ) : null}
    </View>,
  );
}

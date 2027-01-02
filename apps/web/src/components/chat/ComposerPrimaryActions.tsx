// apps/web/src/components/chat/ComposerPrimaryActions.tsx
// renders composer send actions
import {
  createContext,
  memo,
  use,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type MouseEventHandler,
  type PointerEventHandler,
  type ReactNode,
  type Ref,
} from "react";
import { select, T, useGT } from "gt-react";
import {
  CheckIcon,
  Minimize2Icon,
  PlayIcon,
  CornerUpRightIcon,
  ListPlusIcon,
  SplitIcon,
} from "lucide-react";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useEnvironmentIdentificationMode } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { formatContextWindowTokens } from "@456code/client-runtime/state/context-window";
import { cn, isMacPlatform } from "~/lib/utils";
import { type PlanFanOut, PlanImplementButtons } from "~/fincke/PlanImplementButtons";
import { FinckeStopRing } from "~/fincke/StopRing";
import { useArrival } from "~/fincke/useArrival";
import { EscapeStopArmedContext } from "~/fincke/useEscapeStopArm";
import { useShortcutModifierState } from "../../shortcutModifierState";
import { StageBackdropButtonArt, getSidebarStageBackdropVariant } from "../SidebarStageBackdrop";
import { Menu, MenuItem, MenuPopup } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useComposerMenuProps } from "./composerEventScope";
import { SendArrowIcon } from "./SendArrowIcon";
import type { ApprovalSendState } from "@456code/client-runtime/state/approval-actions";
import {
  alternateComposerDispatchAction,
  resolveComposerDispatchMode,
} from "@456code/client-runtime/state/composer-dispatch";

/** What a plain send does to the requests on the approval card, so Send says the same. */
export const ApprovalSendContext = createContext<ApprovalSendState>("none");

interface ComposerPrimaryActionsProps {
  canOperateThread: boolean;
  isRunning: boolean;
  canInterrupt: boolean;
  runId?: string | null;
  followUpBehavior?: "queue" | "steer";
  canSteer?: boolean;
  alternateShortcutLabel?: string | null;
  stopShortcutLabel?: string | null;
  showPlanFollowUpPrompt: boolean;
  /** Null where this thread cannot lead a fan-out. */
  planFanOut?: PlanFanOut | null;
  /** The draft is only `$fan-out`, so sending implements the plan with one. */
  draftFansOutPlan?: boolean;
  promptHasText: boolean;
  isSendBusy: boolean;
  /** A send is armed and waiting for its attachments to finish preparing or uploading. */
  isSendHeld?: boolean;
  sendDisabledReason: string | null;
  isEnvironmentUnavailable: boolean;
  isPreparingWorktree: boolean;
  hasSendableContent: boolean;
  canResume?: boolean;
  preserveComposerFocusOnPointerDown?: boolean;
  isEditingQueuedMessage?: boolean;
  onSubmitMessage?: MouseEventHandler<HTMLButtonElement>;
  onSubmitAlternate?: (() => void) | undefined;
  onResume?: () => void;
  onInterrupt: () => void;
  onFanOutPlan?: () => void;
  stopRef?: Ref<ComposerStopHandle | null>;
  compactBeforeSendTokens?: number | null;
  hideCompactToggle?: boolean;
  keepFullHistory?: boolean;
  onToggleKeepFullHistory?: () => void;
}

const STOP_PENDING_MAX_MS = 10_000;
// The action that takes Stop's place ignores clicks this long, so repeat Stop clicks can't resume.
const STOP_LANDED_CLICK_GUARD_MS = 500;
const SEND_LONG_PRESS_MS = 400;
const SEND_LONG_PRESS_MOVE_PX = 10;

const SWAPPED_IN_CLASS = "animate-control-swap motion-safe:[--pop-in-from:0.9]";

const preventPointerFocus: PointerEventHandler<HTMLElement> = (event) => {
  event.preventDefault();
};

type StopPhase = "pending" | "timedOut" | "landed" | null;

/** Lets the stop shortcut go through the same pending Stop state as a click. */
export interface ComposerStopHandle {
  requestStop: () => void;
}

function useStopPhase(input: {
  runId: string | null;
  canInterrupt: boolean;
  canOperateThread: boolean;
  onInterrupt: () => void;
  stopRef: Ref<ComposerStopHandle | null> | undefined;
}) {
  const { runId, canInterrupt, canOperateThread, onInterrupt, stopRef } = input;
  const [stopPhase, setStopPhase] = useState<StopPhase>(null);
  // Only a clicked Stop needs the landed guard; a shortcut leaves no pointer over the swapped-in action.
  const [stopClicked, setStopClicked] = useState(false);
  const [stopRunId, setStopRunId] = useState(runId);
  if (runId !== null && stopRunId !== runId) {
    setStopRunId(runId);
    setStopPhase(null);
  } else if (canOperateThread) {
    // Losing permission also clears canInterrupt; it does not acknowledge the stop.
    if ((stopPhase === "pending" || stopPhase === "timedOut") && !canInterrupt)
      setStopPhase(stopClicked ? "landed" : null);
    else if (stopPhase === "landed" && canInterrupt) setStopPhase(null);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timers that re-enable an unsettled Stop and end the landed click guard
  useEffect(() => {
    if (stopPhase === "pending") {
      const timeout = setTimeout(() => setStopPhase("timedOut"), STOP_PENDING_MAX_MS);
      return () => clearTimeout(timeout);
    }
    if (stopPhase === "landed") {
      const timeout = setTimeout(() => setStopPhase(null), STOP_LANDED_CLICK_GUARD_MS);
      return () => clearTimeout(timeout);
    }
  }, [stopPhase]);
  const requestStop = (clicked: boolean) => {
    if (!canOperateThread || !canInterrupt || stopPhase === "pending") return;
    setStopPhase("pending");
    setStopClicked(clicked);
    onInterrupt();
  };
  useImperativeHandle(stopRef, () => ({ requestStop: () => requestStop(false) }));
  return [stopPhase, requestStop] as const;
}

/** Floats over the text above the Stop or Send button, so the controls stay where they are. */
function EscapeStopHint() {
  const escapeArmed = use(EscapeStopArmedContext);
  return (
    <span
      role="status"
      className="pointer-events-none absolute end-0 bottom-full z-10 mb-1.5 whitespace-nowrap"
    >
      {escapeArmed ? (
        <span className="block rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm animate-step-in motion-reduce:animate-pop-in">
          <T>Press Esc again to stop</T>
        </span>
      ) : null}
    </span>
  );
}

function StopGenerationButton({
  stopPhase,
  canOperateThread,
  stopShortcutLabel,
  preserveComposerFocusOnPointerDown,
  arrived,
  onStop,
}: {
  stopPhase: StopPhase;
  canOperateThread: boolean;
  stopShortcutLabel: string | null;
  preserveComposerFocusOnPointerDown: boolean;
  /** Took the place of Send, rather than being there when the thread opened. */
  arrived: boolean;
  onStop: () => void;
}) {
  const gt = useGT();
  const isStopDisabled = stopPhase === "pending";
  return (
    <span className={cn("relative flex shrink-0", arrived && SWAPPED_IN_CLASS)}>
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-(--danger-fill) text-white shadow-xs shadow-(color:--danger-fill)/24 inset-shadow-control-highlight transition-colors duration-150 hover:bg-(--danger-fill)/90 active:inset-shadow-control-pressed active:shadow-none disabled:cursor-default disabled:opacity-64 disabled:hover:bg-(--danger-fill) [&_svg]:pointer-events-none"
            data-slot="composer-stop-button"
            data-stop-phase={stopPhase ?? undefined}
            onPointerDown={preserveComposerFocusOnPointerDown ? preventPointerFocus : undefined}
            disabled={!canOperateThread || isStopDisabled}
            aria-busy={isStopDisabled || undefined}
            onClick={onStop}
            aria-label={stopPhase === "pending" ? gt`Stopping` : gt`Stop generation`}
          />
        }
        label={
          stopPhase === "pending"
            ? gt`Stopping…`
            : stopShortcutLabel
              ? gt`Interrupt (${{ shortcut: stopShortcutLabel }})`
              : gt({ context: "verb, stops the running agent" })`Interrupt`
        }
      >
        <FinckeStopRing />
        <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
          <rect x="2" y="2" width="8" height="8" rx="1.5" />
        </svg>
      </SharedTooltipTrigger>
      {stopPhase === "pending" ? null : <EscapeStopHint />}
    </span>
  );
}

/** The collapsed mobile composer's Stop, shown in place of `children` until there is a draft to send. */
export function CollapsedComposerStopAction({
  children,
  stopShortcutLabel = null,
  canOperateThread,
  canInterrupt,
  runId,
  hasSendableContent,
  isEditingQueuedMessage,
  onInterrupt,
  stopRef,
}: {
  children: ReactNode;
  stopShortcutLabel?: string | null;
  canOperateThread: boolean;
  canInterrupt: boolean;
  runId: string | null;
  hasSendableContent: boolean;
  isEditingQueuedMessage: boolean;
  onInterrupt: () => void;
  stopRef?: Ref<ComposerStopHandle | null>;
}) {
  const [stopPhase, requestStop] = useStopPhase({
    runId,
    canInterrupt,
    canOperateThread,
    onInterrupt,
    stopRef,
  });
  const guardLandedClick: MouseEventHandler = (event) => {
    if (stopPhase === "landed") event.stopPropagation();
  };
  const showStop =
    (canInterrupt || stopPhase === "pending" || stopPhase === "timedOut") &&
    !hasSendableContent &&
    !isEditingQueuedMessage;
  const stopArrived = useArrival("", showStop);
  if (!showStop) {
    return (
      <span className="contents" onClickCapture={guardLandedClick}>
        {children}
      </span>
    );
  }
  return (
    <span
      data-chat-composer-transition-actions="true"
      data-chat-composer-collapsed-controls="true"
      className="flex shrink-0"
    >
      <StopGenerationButton
        stopPhase={stopPhase}
        canOperateThread={canOperateThread}
        stopShortcutLabel={stopShortcutLabel}
        preserveComposerFocusOnPointerDown
        arrived={stopArrived}
        onStop={() => requestStop(true)}
      />
    </span>
  );
}

export const ComposerPrimaryActions = memo(function ComposerPrimaryActions({
  canOperateThread,
  isRunning,
  canInterrupt,
  runId = null,
  followUpBehavior = "steer",
  canSteer = true,
  alternateShortcutLabel = null,
  stopShortcutLabel = null,
  showPlanFollowUpPrompt,
  planFanOut = null,
  draftFansOutPlan = false,
  promptHasText,
  isSendBusy,
  isSendHeld = false,
  sendDisabledReason,
  isEnvironmentUnavailable,
  isPreparingWorktree,
  hasSendableContent,
  canResume = false,
  preserveComposerFocusOnPointerDown = false,
  isEditingQueuedMessage = false,
  onSubmitMessage,
  onSubmitAlternate,
  onResume,
  onInterrupt,
  onFanOutPlan,
  stopRef,
  compactBeforeSendTokens = null,
  hideCompactToggle = false,
  keepFullHistory = false,
  onToggleKeepFullHistory,
}: ComposerPrimaryActionsProps) {
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const [stopPhase, requestStop] = useStopPhase({
    runId,
    canInterrupt,
    canOperateThread,
    onInterrupt,
    stopRef,
  });
  const stopUnsettled = stopPhase === "pending" || stopPhase === "timedOut";
  const implementsPlan = showPlanFollowUpPrompt && !promptHasText && !canResume;
  const showStop =
    (canInterrupt || stopUnsettled) &&
    !hasSendableContent &&
    !implementsPlan &&
    !isEditingQueuedMessage &&
    !isSendHeld;
  const stopArrived = useArrival("", showStop || stopUnsettled);
  const sendReturned = useArrival("", !showStop);
  const pointerFocusProps = preserveComposerFocusOnPointerDown
    ? { onPointerDown: preventPointerFocus }
    : undefined;
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const touch = useMediaQuery("(any-pointer: coarse)") || preserveComposerFocusOnPointerDown;
  const isMac = isMacPlatform(navigator.platform);
  const key = isMac ? "metaKey" : "ctrlKey";
  const keyboard = useShortcutModifierState()[key];
  const [pointer, setPointer] = useState<boolean | null>(null);
  const [followUpMenuOpen, setFollowUpMenuOpen] = useState(false);
  const sendButtonRef = useRef<HTMLButtonElement | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef(false);
  const composerMenuProps = useComposerMenuProps();

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears any pending long-press timer on unmount
  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      longPressOriginRef.current = null;
    };
  }, []);

  // Paste clears shortcut hints for dictation. Over Send, preview what a click would do.
  const syncPointer: PointerEventHandler<HTMLButtonElement> = (event) => {
    const override = event[key] === keyboard ? null : event[key];
    if (override !== pointer) setPointer(override);
  };

  // Send can be replaced by Stop without a pointerleave or a change to the keyboard snapshot.
  const watchModifier = useStableCallback((button: HTMLButtonElement | null) => {
    const view = button?.ownerDocument.defaultView;
    if (!view) return;
    const controller = new AbortController();
    const capture = { capture: true, signal: controller.signal };
    const clear = () => setPointer(null);
    const onKey = (event: KeyboardEvent) => {
      setPointer((current) => (event[key] === current ? current : null));
    };
    view.addEventListener("keydown", onKey, capture);
    view.addEventListener("keyup", onKey, capture);
    view.addEventListener("paste", clear, capture);
    view.addEventListener("blur", clear, { signal: controller.signal });
    return () => {
      controller.abort();
      clear();
    };
  });
  const setSendButtonRef = useStableCallback((button: HTMLButtonElement | null) => {
    sendButtonRef.current = button;
  });
  const setSendButtonWithModifierRef = useStableCallback((button: HTMLButtonElement | null) => {
    sendButtonRef.current = button;
    return watchModifier(button);
  });
  const approvalEffect = use(ApprovalSendContext);
  const isQueuing =
    !isEditingQueuedMessage &&
    (approvalEffect === "queue" ||
      resolveComposerDispatchMode({
        running: isRunning,
        activeTurnDefault: followUpBehavior,
        canSteer,
        alternateModifier: pointer ?? keyboard,
      }) === "queue");
  const declines = approvalEffect === "decline" || approvalEffect === "feedback";
  const alternateAction = alternateComposerDispatchAction(followUpBehavior);
  const isSendDisabled = !canOperateThread || sendDisabledReason !== null;
  const stageBackdropVariant = getSidebarStageBackdropVariant(
    environmentIdentificationMode === "artwork",
  );

  const renderStopGenerationButton = () => (
    <StopGenerationButton
      key="interrupt"
      stopPhase={stopPhase}
      canOperateThread={canOperateThread}
      stopShortcutLabel={stopShortcutLabel}
      preserveComposerFocusOnPointerDown={preserveComposerFocusOnPointerDown}
      arrived={stopArrived}
      onStop={() => requestStop(true)}
    />
  );

  // A clicked Stop stays beside a draft until it settles, so a stop that timed out can be retried.
  const withStopButton = (action: ReactNode) => (
    <>
      {action}
      {stopUnsettled ? renderStopGenerationButton() : null}
    </>
  );

  if (implementsPlan && planFanOut !== null && onFanOutPlan !== undefined) {
    return withStopButton(
      <PlanImplementButtons
        fanOut={planFanOut}
        disabled={isSendBusy || isSendDisabled || isEnvironmentUnavailable}
        busy={isSendBusy}
        {...pointerFocusProps}
        onImplement={(event) => {
          if (stopPhase === "landed") event.preventDefault();
        }}
        onFanOut={() => {
          if (stopPhase !== "landed") onFanOutPlan();
        }}
      />,
    );
  }

  if (showStop) return <>{renderStopGenerationButton()}</>;

  const showResume = canResume && !hasSendableContent && !isEditingQueuedMessage;

  const compactTokens =
    compactBeforeSendTokens !== null &&
    !showResume &&
    !isEditingQueuedMessage &&
    !showPlanFollowUpPrompt
      ? formatContextWindowTokens(compactBeforeSendTokens, formattingLocale)
      : null;
  const compactsBeforeSend = compactTokens !== null && !keepFullHistory;

  const submitLabel = showResume
    ? gt`Resume thread`
    : isEditingQueuedMessage
      ? gt`Update queued message`
      : implementsPlan
        ? gt`Implement`
        : draftFansOutPlan
          ? gt`Implement with fan-out`
          : showPlanFollowUpPrompt
            ? gt`Refine plan`
            : compactsBeforeSend
              ? gt`Compact and send`
              : isQueuing
                ? gt`Queue message`
                : approvalEffect === "blocked"
                  ? gt`Remove attachments to send this as feedback`
                  : approvalEffect === "feedback"
                    ? gt`Decline with feedback`
                    : approvalEffect === "decline"
                      ? gt`Decline and send`
                      : isRunning
                        ? gt`Steer message`
                        : touch
                          ? gt`Send message`
                          : gt`Submit message`;
  const submitStatus = isEnvironmentUnavailable
    ? gt`Environment disconnected`
    : isSendHeld
      ? gt`Sending when ready`
      : (sendDisabledReason ??
        (isPreparingWorktree
          ? gt`Preparing worktree`
          : isSendBusy
            ? isEditingQueuedMessage
              ? gt`Updating queued message`
              : gt`Submitting message`
            : null));
  const modifier = isMac ? "⌘" : "Ctrl";
  const dispatchTooltip = declines
    ? gt`Click to ${select({ approvalEffect }, { feedback: "decline with feedback", other: "decline and send" })}, ${{ modifier }}-click to queue`
    : alternateAction === "queue"
      ? alternateShortcutLabel
        ? gt`Click to steer, ${{ modifier }}-click or ${{ shortcut: alternateShortcutLabel }} to queue`
        : gt`Click to steer, ${{ modifier }}-click to queue`
      : alternateShortcutLabel
        ? gt`Click to queue, ${{ modifier }}-click or ${{ shortcut: alternateShortcutLabel }} to steer`
        : gt`Click to queue, ${{ modifier }}-click to steer`;
  const submitTooltip =
    submitStatus ??
    (compactsBeforeSend
      ? gt`Summarize ${{ tokens: compactTokens }} tokens of history, then send`
      : isRunning &&
          !isEditingQueuedMessage &&
          canSteer &&
          approvalEffect !== "queue" &&
          approvalEffect !== "blocked"
        ? dispatchTooltip
        : submitLabel);

  const isBusyOrHeld = isSendBusy || isSendHeld;
  const disabled =
    isBusyOrHeld ||
    isSendDisabled ||
    isEnvironmentUnavailable ||
    (!hasSendableContent && !showResume && !implementsPlan);
  const plainMessage =
    !showResume &&
    !isEditingQueuedMessage &&
    !showPlanFollowUpPrompt &&
    !draftFansOutPlan &&
    !compactsBeforeSend &&
    (approvalEffect === "none" || approvalEffect === "queue");
  const queueText = gt({ context: "verb, queue a follow-up" })`Queue`;
  const steerText = gt({ context: "verb, redirect a running turn" })`Steer`;
  const queueDescription = gt`Wait for the current turn to finish.`;
  const steerDescription = gt`Send instructions to the current turn.`;
  const canOpenFollowUpMenu =
    !disabled &&
    plainMessage &&
    isRunning &&
    canSteer &&
    approvalEffect === "none" &&
    onSubmitAlternate !== undefined;
  const isFollowUpMenuOpen = followUpMenuOpen && canOpenFollowUpMenu;

  const triggerPrimaryFromMenu = () => {
    if (stopPhase === "landed") return;
    longPressTriggeredRef.current = false;
    sendButtonRef.current?.click();
  };
  const triggerAlternateFromMenu = () => {
    if (stopPhase === "landed") return;
    onSubmitAlternate?.();
  };

  const sendButton = (
    <button
      data-slot="composer-send-button"
      type={showResume ? "button" : "submit"}
      className={cn(
        "relative isolate flex size-8 items-center justify-center overflow-hidden rounded-full shadow-xs transition-all duration-150 enabled:cursor-pointer enabled:inset-shadow-control-highlight hover:scale-105 active:inset-shadow-control-pressed active:shadow-none disabled:pointer-events-none disabled:shadow-none disabled:hover:scale-100 [&_svg]:pointer-events-none",
        stageBackdropVariant
          ? "bg-transparent text-message-action-foreground enabled:shadow-black/24 enabled:hover:brightness-110 disabled:opacity-64"
          : "bg-message-action text-message-action-foreground enabled:shadow-message-action/24 hover:bg-message-action-hover disabled:bg-foreground/12 disabled:text-muted-foreground",
      )}
      ref={pointer === null ? setSendButtonRef : setSendButtonWithModifierRef}
      onPointerEnter={syncPointer}
      onPointerMove={(event) => {
        syncPointer(event);
        const origin = longPressOriginRef.current;
        if (
          origin &&
          Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > SEND_LONG_PRESS_MOVE_PX
        ) {
          clearLongPress();
        }
      }}
      onPointerDownCapture={syncPointer}
      onPointerDown={(event) => {
        if (preserveComposerFocusOnPointerDown) preventPointerFocus(event);
        longPressTriggeredRef.current = false;
        if (!canOpenFollowUpMenu || event.button !== 0) return;
        clearLongPress();
        longPressOriginRef.current = { x: event.clientX, y: event.clientY };
        longPressTimerRef.current = setTimeout(() => {
          longPressTimerRef.current = null;
          longPressOriginRef.current = null;
          longPressTriggeredRef.current = true;
          setFollowUpMenuOpen(true);
        }, SEND_LONG_PRESS_MS);
      }}
      onPointerUp={clearLongPress}
      onPointerCancel={clearLongPress}
      onPointerLeave={() => {
        clearLongPress();
        setPointer(null);
      }}
      onContextMenu={(event) => {
        if (!canOpenFollowUpMenu) return;
        clearLongPress();
        event.preventDefault();
        setFollowUpMenuOpen(true);
      }}
      onKeyDown={(event) => {
        if (
          !canOpenFollowUpMenu ||
          !((event.shiftKey && event.key === "F10") || event.key === "ContextMenu")
        ) {
          return;
        }
        event.preventDefault();
        setFollowUpMenuOpen(true);
      }}
      onClick={(event) => {
        if (longPressTriggeredRef.current) {
          longPressTriggeredRef.current = false;
          event.preventDefault();
          return;
        }
        if (stopPhase === "landed") {
          event.preventDefault();
          return;
        }
        if (showResume) onResume?.();
        else onSubmitMessage?.(event);
      }}
      disabled={disabled}
      aria-haspopup={canOpenFollowUpMenu ? "menu" : undefined}
      aria-expanded={canOpenFollowUpMenu ? isFollowUpMenuOpen : undefined}
      aria-label={submitStatus ?? submitLabel}
      aria-description={
        plainMessage && !submitStatus && isRunning
          ? isQueuing
            ? queueDescription
            : steerDescription
          : undefined
      }
      aria-busy={isBusyOrHeld || undefined}
    >
      {stageBackdropVariant ? (
        <span className="pointer-events-none absolute inset-0 -z-10" aria-hidden="true">
          <StageBackdropButtonArt variant={stageBackdropVariant} />
        </span>
      ) : null}
      {isBusyOrHeld ? (
        <Spinner size="sm" aria-hidden="true" />
      ) : showResume ? (
        <PlayIcon className="size-4 fill-current" aria-hidden="true" />
      ) : isEditingQueuedMessage ? (
        <CheckIcon className="size-4" aria-hidden="true" />
      ) : draftFansOutPlan ? (
        <SplitIcon className="size-4" aria-hidden="true" />
      ) : isQueuing ? (
        <ListPlusIcon className="size-4" aria-hidden="true" />
      ) : isRunning ? (
        <CornerUpRightIcon className="size-4" aria-hidden="true" />
      ) : (
        <SendArrowIcon />
      )}
    </button>
  );

  const submit = (
    <span className="relative flex shrink-0">
      <Tooltip key="submit">
        <TooltipTrigger
          render={<span className={cn("inline-flex", sendReturned && SWAPPED_IN_CLASS)} />}
        >
          {sendButton}
        </TooltipTrigger>
        <TooltipPopup>{submitTooltip}</TooltipPopup>
      </Tooltip>
      {canOpenFollowUpMenu ? (
        <Menu open={isFollowUpMenuOpen} onOpenChange={setFollowUpMenuOpen}>
          <MenuPopup anchor={sendButtonRef} side="top" align="end" {...composerMenuProps}>
            <MenuItem
              onClick={
                followUpBehavior === "steer" ? triggerPrimaryFromMenu : triggerAlternateFromMenu
              }
            >
              <CornerUpRightIcon className="size-4" aria-hidden="true" />
              <span className="flex flex-col">
                <span>{steerText}</span>
                <span className="text-xs text-muted-foreground">{steerDescription}</span>
              </span>
            </MenuItem>
            <MenuItem
              onClick={
                followUpBehavior === "queue" ? triggerPrimaryFromMenu : triggerAlternateFromMenu
              }
            >
              <ListPlusIcon className="size-4" aria-hidden="true" />
              <span className="flex flex-col">
                <span>{queueText}</span>
                <span className="text-xs text-muted-foreground">{queueDescription}</span>
              </span>
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : null}
      {canInterrupt && !stopUnsettled ? <EscapeStopHint /> : null}
    </span>
  );
  if (compactTokens === null || hideCompactToggle) {
    return withStopButton(submit);
  }

  return withStopButton(
    <div data-chat-composer-compact-send="true" className="flex items-center gap-2">
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            className="flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-(--control-radius) px-2 font-medium text-base text-foreground/80 tabular-nums outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-64 sm:text-sm aria-pressed:bg-accent/60 aria-pressed:text-foreground [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:text-muted-foreground"
            {...pointerFocusProps}
            aria-pressed={!keepFullHistory}
            aria-label={gt`Compact ${{ tokens: compactTokens }} tokens of history before sending`}
            disabled={!canOperateThread}
            onClick={onToggleKeepFullHistory}
          />
        }
        label={
          <>
            <div>
              {keepFullHistory
                ? gt`Next send keeps all ${{ tokens: compactTokens }} tokens.`
                : gt`Next send compacts ${{ tokens: compactTokens }} tokens first.`}
            </div>
            <div>
              {keepFullHistory ? gt`Click to compact first` : gt`Click to keep full history`}
            </div>
          </>
        }
      >
        <Minimize2Icon aria-hidden="true" />
        <span className="@max-[480px]/composer-surface:hidden">
          {keepFullHistory
            ? gt({ context: "keep full history instead of compacting" })`Keep`
            : gt({ context: "verb, compact history before sending" })`Compact`}
        </span>
        <span className="text-muted-foreground">{compactTokens}</span>
      </SharedTooltipTrigger>
      {submit}
    </div>,
  );
});

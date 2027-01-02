// apps/web/src/components/chat/ComposerPrimaryActions.tsx
// renders composer send actions
import {
  createContext,
  memo,
  use,
  useEffect,
  useImperativeHandle,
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
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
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
  const escapeArmed = use(EscapeStopArmedContext) && stopPhase !== "pending";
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
      {/* Floats over the text, so the controls stay where they are. */}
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
    </span>
  );
}

/** Keep Stop at the trailing edge while the collapsed composer has a draft. */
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
  const showStop = canInterrupt || stopPhase === "pending" || stopPhase === "timedOut";
  const stopArrived = useArrival("", showStop);
  return (
    <>
      {!showStop || hasSendableContent || isEditingQueuedMessage ? (
        <span className="contents" onClickCapture={guardLandedClick}>
          {children}
        </span>
      ) : null}
      {showStop ? (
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
      ) : null}
    </>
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
  const showStop = canInterrupt || stopPhase === "pending" || stopPhase === "timedOut";
  const stopArrived = useArrival("", showStop);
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

  // keep the clicked target at the right edge even if typing changes the primary action
  const withStopButton = (action: ReactNode) => (
    <>
      {action}
      {showStop ? renderStopGenerationButton() : null}
    </>
  );

  const implementsPlan = showPlanFollowUpPrompt && !promptHasText && !canResume;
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
  // Beside Stop it stays in place while empty, so the first character moves nothing.
  const showActionText = touch && plainMessage && (hasSendableContent || showStop) && !isBusyOrHeld;
  const queueText = gt({ context: "verb, queue a follow-up" })`Queue`;
  const steerText = gt({ context: "verb, redirect a running turn" })`Steer`;
  const actionText = isQueuing
    ? queueText
    : isRunning
      ? steerText
      : gt({ context: "verb, send a message" })`Send`;
  const queueDescription = gt`Wait for the current turn to finish.`;
  const steerDescription = gt`Send instructions to the current turn.`;
  const showAlternate =
    showActionText && isRunning && canSteer && approvalEffect === "none" && !(pointer ?? keyboard);
  const sendButton = (
    <button
      data-slot="composer-send-button"
      type={showResume ? "button" : "submit"}
      className={cn(
        "relative isolate flex h-9 w-9 items-center justify-center overflow-hidden rounded-full shadow-xs transition-all duration-150 enabled:cursor-pointer enabled:inset-shadow-control-highlight hover:scale-105 active:inset-shadow-control-pressed active:shadow-none disabled:pointer-events-none disabled:shadow-none disabled:hover:scale-100 sm:h-8 sm:w-8 [&_svg]:pointer-events-none",
        showActionText && "w-auto px-3 text-xs font-medium sm:w-auto",
        stageBackdropVariant
          ? "bg-transparent text-message-action-foreground enabled:shadow-black/24 enabled:hover:brightness-110 disabled:opacity-64"
          : "bg-message-action text-message-action-foreground enabled:shadow-message-action/24 hover:bg-message-action-hover disabled:bg-foreground/12 disabled:text-muted-foreground",
      )}
      {...pointerFocusProps}
      ref={pointer === null ? undefined : watchModifier}
      onPointerEnter={syncPointer}
      onPointerMove={syncPointer}
      onPointerDownCapture={syncPointer}
      onPointerLeave={() => setPointer(null)}
      onClick={(event) => {
        if (stopPhase === "landed") {
          event.preventDefault();
          return;
        }
        if (showResume) onResume?.();
        else onSubmitMessage?.(event);
      }}
      disabled={disabled}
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
      ) : showActionText ? (
        actionText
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
    <>
      {showAlternate && onSubmitAlternate ? (
        <Button
          size="sm-pill"
          variant="outline"
          {...pointerFocusProps}
          disabled={disabled}
          aria-label={alternateAction === "queue" ? gt`Queue message` : gt`Steer message`}
          aria-description={alternateAction === "queue" ? queueDescription : steerDescription}
          onClick={() => {
            if (stopPhase !== "landed") onSubmitAlternate();
          }}
        >
          {alternateAction === "queue" ? queueText : steerText}
        </Button>
      ) : null}
      <Tooltip key="submit">
        <TooltipTrigger
          render={<span className={cn("inline-flex", sendReturned && SWAPPED_IN_CLASS)} />}
        >
          {sendButton}
        </TooltipTrigger>
        <TooltipPopup>{submitTooltip}</TooltipPopup>
      </Tooltip>
    </>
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

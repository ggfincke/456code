// apps/web/src/components/chat/ComposerPendingUserInputPanel.tsx
// presents collapsible questions with inline answer recovery
import type { RuntimeRequestId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { T, useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import {
  memo,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { flushSync } from "react-dom";
import { BackgroundThreadContext } from "./backgroundThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { type PendingUserInput } from "../../session-logic";
import {
  normalizeSelectedOptionValues,
  resolvePendingUserInputAnswer,
  type PendingUserInputDraftAnswer,
} from "@456code/client-runtime/state/pending-user-input";
import { derivePendingUserInputProgress } from "../../pendingUserInput";
import { CircleHelpFilledIcon } from "../Icons";
import { STATUS_COLOR } from "../Sidebar.logic";
import { Button, InlineButton } from "../ui/button";
import { CheckboxMark } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
import { Kbd } from "../ui/kbd";
import { Textarea } from "../ui/textarea";
import { cn, isMacPlatform } from "~/lib/utils";
import { isEditableFocused } from "~/lib/editableFocus";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { isInSideChatPane } from "~/lib/sideChatPane";
import { ComposerBanner } from "./ComposerBanner";
import ChatMarkdown from "../ChatMarkdown";

// Long enough for the radio and the next step chip to visibly change before the question does.
const SINGLE_SELECT_ADVANCE_DELAY_MS = 300;

interface PendingUserInputPanelProps {
  pendingUserInputs: PendingUserInput[];
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  activeRunId?: string | null;
  disabled?: boolean;
  respondingRequestIds: RuntimeRequestId[];
  answers: Record<string, PendingUserInputDraftAnswer>;
  questionIndex: number;
  attachmentBlockReason: string | null;
  /** The composer holds a message that would interrupt this question instead of answering it. */
  sendSkipsQuestion?: boolean;
  onQueueInstead?: (() => void) | null;
  onToggleOption: (questionId: string, optionValue: string) => void;
  onChangeCustomAnswer: (questionId: string, value: string) => void;
  onPasteFiles: (files: File[]) => void;
  onSelectQuestion: (questionIndex: number) => void;
  onAdvance: () => void;
  onDismiss: (requestId: RuntimeRequestId) => void;
}

export const ComposerPendingUserInputPanel = memo(function ComposerPendingUserInputPanel({
  pendingUserInputs,
  respondingRequestIds,
  ...props
}: PendingUserInputPanelProps) {
  const activePrompt = pendingUserInputs[0];
  if (!activePrompt) return null;

  return (
    <ComposerPendingUserInputCard
      key={activePrompt.requestId}
      prompt={activePrompt}
      isResponding={
        activePrompt.responseCapability !== "not_resumable" &&
        respondingRequestIds.includes(activePrompt.requestId)
      }
      {...props}
    />
  );
});

const ComposerPendingUserInputCard = memo(function ComposerPendingUserInputCard({
  prompt,
  cwd,
  threadRef,
  activeRunId,
  disabled = false,
  isResponding,
  answers,
  questionIndex,
  attachmentBlockReason,
  sendSkipsQuestion = false,
  onQueueInstead = null,
  onToggleOption,
  onChangeCustomAnswer,
  onPasteFiles,
  onSelectQuestion,
  onAdvance,
  onDismiss,
}: Omit<PendingUserInputPanelProps, "pendingUserInputs" | "respondingRequestIds"> & {
  prompt: PendingUserInput;
  isResponding: boolean;
}) {
  const gt = useGT();
  // Message-mode requests remain answerable after their provider turn ends.
  const canRespond = prompt.responseCapability !== "not_resumable";
  const responseDisabled = disabled || isResponding || !canRespond;
  const responseHintId = useId();
  const responseHint = !canRespond
    ? gt`The provider can no longer take this answer.`
    : prompt.responseCapability === "message"
      ? activeRunId === null
        ? gt`Your answer continues this thread in a new message.`
        : gt`Your answer is sent as a follow-up message.`
      : activeRunId != null && prompt.runId === activeRunId
        ? gt`Your answer goes to the current turn.`
        : gt`Your answer goes directly to the waiting agent.`;
  const autoAdvanceTimerRef = useRef<number | null>(null);
  const customAnswerInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [collapsedQuestionId, setCollapsedQuestionId] = useState<string | null>(null);
  const optionsRef = useRef<HTMLDivElement>(null);
  const questionTextId = useId();
  const advance = useStableCallback(onAdvance);
  const [optimisticSingleSelect, setOptimisticSingleSelect] = useState<{
    questionId: string;
    optionValue: string;
  } | null>(null);
  // The question whose single-select click is about to advance, so the next step lights up first.
  const [advancingQuestionId, setAdvancingQuestionId] = useState<string | null>(null);
  // Picking an option clears the custom answer; keep the typed text in the field so it isn't lost.
  const [keptCustomAnswers, setKeptCustomAnswers] = useState<Record<string, string>>({});
  // Keep question identity stable for its shortcut listener.
  const progress = derivePendingUserInputProgress(prompt.questions, answers, questionIndex);
  const activeQuestion = progress.activeQuestion;
  const [lastActiveQuestionId, setLastActiveQuestionId] = useState<string | null>(
    () => activeQuestion?.id ?? null,
  );
  const [leftQuestionIds, setLeftQuestionIds] = useState<ReadonlySet<string>>(() => new Set());
  if (activeQuestion && lastActiveQuestionId !== activeQuestion.id) {
    if (lastActiveQuestionId !== null && !leftQuestionIds.has(lastActiveQuestionId)) {
      const next = new Set(leftQuestionIds);
      next.add(lastActiveQuestionId);
      setLeftQuestionIds(next);
    }
    setLastActiveQuestionId(activeQuestion.id);
  }
  const customAnswerActive = progress.usingCustomAnswer;
  // Read before later hooks to preserve the question's compiler cache.
  const draftSelectedOptions = activeQuestion?.options.map(
    (option) =>
      !customAnswerActive && progress.selectedOptionValues.includes(option.value ?? option.label),
  );
  const isCollapsed = collapsedQuestionId !== null && collapsedQuestionId === activeQuestion?.id;
  const allowsCustomAnswer = activeQuestion?.allowCustomAnswer !== false;
  const canGoNext =
    !responseDisabled &&
    attachmentBlockReason === null &&
    (progress.isLastQuestion ? progress.isComplete : progress.canAdvance);

  if (
    optimisticSingleSelect &&
    activeQuestion &&
    !activeQuestion.multiSelect &&
    (optimisticSingleSelect.questionId !== activeQuestion.id ||
      (!customAnswerActive &&
        progress.selectedOptionValues.includes(optimisticSingleSelect.optionValue)))
  ) {
    setOptimisticSingleSelect(null);
  }
  if (
    advancingQuestionId !== null &&
    (responseDisabled || advancingQuestionId !== activeQuestion?.id)
  ) {
    setAdvancingQuestionId(null);
  }

  const clearAutoAdvance = () => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    setAdvancingQuestionId(null);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the auto-advance timer when the question changes, input is disabled, or the panel unmounts
  useEffect(() => {
    const cancel = () => {
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
    };
    if (responseDisabled || activeQuestion?.id === undefined) cancel();
    return cancel;
  }, [activeQuestion?.id, responseDisabled]);

  // The panel's own window: a thread pop-out has its own keys and focus.
  const ownerDocument = useOwnerWindow().document;

  const handleOptionSelection = (questionId: string, optionValue: string) => {
    if (responseDisabled) return;
    const typed = progress.customAnswer;
    if (typed.trim().length > 0) {
      setKeptCustomAnswers((existing) => ({ ...existing, [questionId]: typed }));
    }
    if (activeQuestion?.multiSelect) {
      onToggleOption(questionId, optionValue);
      return;
    }
    setOptimisticSingleSelect({ questionId, optionValue });
    onToggleOption(questionId, optionValue);
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    // The last question waits for Submit so every answer can be reviewed first.
    if (progress.isLastQuestion) return;
    setAdvancingQuestionId(questionId);
    autoAdvanceTimerRef.current = window.setTimeout(() => {
      autoAdvanceTimerRef.current = null;
      const hadFocus = optionsRef.current?.contains(ownerDocument.activeElement) ?? false;
      flushSync(advance);
      // The next question's options replace the focused one, so focus would fall to <body>.
      const options = optionsRef.current;
      if (!hadFocus || !options || options.contains(ownerDocument.activeElement)) return;
      (
        options.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        options.querySelector<HTMLElement>("button")
      )?.focus();
    }, SINGLE_SELECT_ADVANCE_DELAY_MS);
  };

  const changeCustomAnswer = (value: string) => {
    if (!activeQuestion || responseDisabled) return;
    clearAutoAdvance();
    setKeptCustomAnswers((existing) => {
      if (!(activeQuestion.id in existing)) return existing;
      const next = { ...existing };
      delete next[activeQuestion.id];
      return next;
    });
    onChangeCustomAnswer(activeQuestion.id, value);
  };

  const goNext = () => {
    if (!canGoNext) return;
    clearAutoAdvance();
    onAdvance();
  };

  const selectQuestion = (index: number) => {
    if (index === progress.questionIndex) return;
    clearAutoAdvance();
    onSelectQuestion(index);
  };

  // Enter on the custom answer or an already-chosen option moves on; unselected option buttons
  // keep their native Enter-to-click so keyboard users can select them.
  const handleCardKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.altKey || event.nativeEvent.isComposing) {
      return;
    }
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.closest("[data-pending-user-input-enter]")) {
      return;
    }
    const multiline = target instanceof HTMLTextAreaElement;
    if (multiline !== (event.metaKey || event.ctrlKey)) return;
    const optionButton = target.closest("button[data-pending-user-input-enter]");
    if (optionButton) {
      const selected = optionButton.getAttribute("aria-pressed") === "true";
      if (!activeQuestion?.multiSelect ? !selected : !canGoNext) return;
    }
    // The card sits inside the composer form, so an unhandled Enter would send the message.
    event.preventDefault();
    goNext();
  };

  const selectOptionFromShortcut = useEffectEvent(handleOptionSelection);
  const focusCustomAnswerFromShortcut = useEffectEvent(() => {
    customAnswerInputRef.current?.focus();
  });
  const backgroundThread = use(BackgroundThreadContext);
  const shortcutOptionCount =
    activeQuestion && !responseDisabled && !isCollapsed && !backgroundThread
      ? Math.min(activeQuestion.options.length + (allowsCustomAnswer ? 1 : 0), 9)
      : 0;
  const typingElementFocused = useSyncExternalStore(
    (onChange) => subscribeToDocumentFocus(ownerDocument, onChange),
    () => isTypingElement(ownerDocument.activeElement),
  );
  const shortcutBadgePrefix =
    shortcutOptionCount > 0 && typingElementFocused
      ? isMacPlatform(navigator.platform)
        ? "⌥"
        : "Alt+"
      : "";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes a document keydown listener for digit shortcuts while a question is answerable
  useEffect(() => {
    if (!activeQuestion || shortcutOptionCount === 0) return;
    const handler = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      if (isInSideChatPane(target)) return;
      // The document still hears keys while a panel covers the card.
      if (optionsRef.current?.closest("[inert]")) return;
      // A bare digit types in the composer and the inline answer, so a modifier selects there.
      let digit: number;
      if (isTypingElement(target)) {
        digit = typingShortcutDigit(event);
      } else {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (isEditableFocused(target)) return;
        if (
          target instanceof HTMLElement &&
          target.closest(
            '[role="dialog"], [aria-modal="true"], [role="menu"], [role="combobox"], [data-slot$="popup"]',
          )
        ) {
          return;
        }
        digit = Number.parseInt(event.key, 10);
      }
      if (Number.isNaN(digit) || digit < 1 || digit > 9) return;
      const optionIndex = digit - 1;
      if (optionIndex === activeQuestion.options.length && allowsCustomAnswer) {
        event.preventDefault();
        focusCustomAnswerFromShortcut();
        return;
      }
      const option = activeQuestion.options[optionIndex];
      if (!option) return;
      event.preventDefault();
      if (event.repeat) return;
      selectOptionFromShortcut(activeQuestion.id, option.value ?? option.label);
    };
    ownerDocument.addEventListener("keydown", handler);
    return () => ownerDocument.removeEventListener("keydown", handler);
  }, [activeQuestion, allowsCustomAnswer, optionsRef, shortcutOptionCount, ownerDocument]);

  if (!activeQuestion) {
    return null;
  }

  const promptDirection = markdownProseDirection(
    prompt.questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );
  const questionTextAlign = promptDirection === "rtl" ? "text-right" : "text-left";

  const highlightedStepIndex =
    advancingQuestionId === activeQuestion.id ? progress.questionIndex + 1 : progress.questionIndex;
  const optionRowClassName = (selected: boolean) =>
    cn(
      questionTextAlign,
      "group flex w-full items-start gap-2.5 rounded-md bg-transparent py-1.5 ps-2 sm:ps-1.5 outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary/25",
      selected ? "text-foreground" : "text-foreground/70 hover:bg-muted/30",
      responseDisabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
    );
  const customAnswerValue = customAnswerActive
    ? progress.customAnswer
    : (keptCustomAnswers[activeQuestion.id] ?? progress.customAnswer);
  const customAnswerIndex = activeQuestion.options.length;
  const customAnswerField = {
    ref: (node: HTMLInputElement | HTMLTextAreaElement | null) => {
      customAnswerInputRef.current = node;
    },
    value: customAnswerValue,
    disabled: responseDisabled,
    placeholder: gt`Something else…`,
    "aria-label": gt`Something else`,
    "data-pending-user-input-enter": true,
    onFocus: () => {
      const kept = keptCustomAnswers[activeQuestion.id];
      if (!customAnswerActive && kept) changeCustomAnswer(kept);
    },
    // Pasted files join the question's attachments, like the attach button.
    onPaste: (event: ReactClipboardEvent<HTMLElement>) => {
      const files = Array.from(event.clipboardData.files);
      if (files.length === 0) return;
      event.preventDefault();
      onPasteFiles(files);
    },
  };

  return (
    <Collapsible
      dir={promptDirection}
      open={!isCollapsed}
      onOpenChange={(open) => setCollapsedQuestionId(open ? null : activeQuestion.id)}
      data-pending-user-input-card
      data-pending-user-input-options={shortcutOptionCount > 0 ? shortcutOptionCount : undefined}
      onKeyDown={handleCardKeyDown}
    >
      <ComposerBanner.Row>
        <ComposerBanner.Icon
          className={cn("h-(--composer-banner-icon-column) self-start", STATUS_COLOR.input)}
        >
          <CircleHelpFilledIcon />
        </ComposerBanner.Icon>
        <ComposerBanner.Content>
          {prompt.questions.length > 1 ? (
            <span role="list" aria-label={gt`Questions`} className="flex min-w-0 flex-wrap gap-1">
              {prompt.questions.map((question, index) => {
                const draft = answers[question.id];
                const answered =
                  resolvePendingUserInputAnswer(question, draft) !== null &&
                  (leftQuestionIds.has(question.id) || hasExplicitQuestionAnswer(question, draft));
                const current = index === highlightedStepIndex;
                return (
                  <span role="listitem" key={question.id}>
                    <Button
                      size="xs"
                      variant={current ? "outline" : "ghost-muted"}
                      aria-current={current ? "step" : undefined}
                      aria-label={
                        answered ? gt`${{ header: question.header }}, answered` : question.header
                      }
                      disabled={isResponding}
                      data-pending-user-input-step={answered ? "answered" : "unanswered"}
                      onClick={() => selectQuestion(index)}
                    >
                      {answered ? <CheckIcon /> : null}
                      {question.header}
                    </Button>
                  </span>
                );
              })}
            </span>
          ) : (
            <span
              className={cn(
                "min-w-0 text-muted-foreground",
                isCollapsed ? "max-w-1/2 truncate" : "wrap-anywhere",
              )}
              dir={textDirection(activeQuestion.header)}
            >
              {activeQuestion.header}
            </span>
          )}
          {isCollapsed ? (
            <>
              <ComposerBanner.Separator />
              {/* Waits for the fold below, which still shows the same words. */}
              <span
                className={cn(
                  "min-w-0 flex-1 animate-summary-in truncate text-secondary-label",
                  questionTextAlign,
                )}
                dir={markdownProseDirection(activeQuestion.question)}
              >
                {activeQuestion.question}
              </span>
            </>
          ) : null}
        </ComposerBanner.Content>
        <ComposerBanner.Actions>
          <CollapsibleTrigger
            render={<Button size="icon-xs" variant="ghost" />}
            aria-label={
              isCollapsed
                ? gt`Show the question and its options`
                : gt`Hide the question and its options`
            }
            title={
              isCollapsed
                ? gt`Show the question and its options`
                : gt`Hide the question and its options`
            }
            data-pending-user-input-toggle={isCollapsed ? "collapsed" : "expanded"}
          >
            <ChevronDownIcon className={cn("size-3.5", isCollapsed && "rotate-180")} />
          </CollapsibleTrigger>
          {prompt.dismissible && prompt.responseCapability === "message" ? (
            <ComposerBanner.Dismiss
              aria-label={gt`Dismiss question without answering`}
              title={gt`Dismiss question without answering`}
              disabled={disabled || isResponding}
              data-pending-user-input-dismiss
              onClick={() => onDismiss(prompt.requestId)}
            />
          ) : null}
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
      {sendSkipsQuestion ? (
        <p
          role="status"
          className="ps-8 pe-2 pt-0.5 pb-1 text-xs text-warning-foreground sm:ps-7 [&_[data-slot=inline-button]]:underline"
        >
          <T>Sending skips this question.</T>
          {onQueueInstead ? (
            <>
              {" "}
              <InlineButton touchTarget="padded" onClick={onQueueInstead}>
                <T>Queue it instead</T>
              </InlineButton>
            </>
          ) : null}
        </p>
      ) : null}
      <CollapsiblePanel>
        {/* A new question starts at the top, not at the previous question's scroll offset. */}
        <ComposerBanner.Scroll key={activeQuestion.id}>
          <ComposerBanner.Body className="pe-2 pb-1 wrap-anywhere">
            <div id={questionTextId}>
              <ChatMarkdown
                text={activeQuestion.question}
                cwd={cwd}
                threadRef={threadRef}
                lineBreaks
                className={cn("pt-0.5 text-foreground/85", questionTextAlign)}
              />
            </div>
            {/* Rows span the header row's width so the radios align with the question text and the shortcut column sits under the dismiss button. */}
            <div
              ref={optionsRef}
              role="group"
              aria-labelledby={questionTextId}
              className="-ms-2 mt-1.5 sm:-ms-1.5"
            >
              {activeQuestion.options.map((option, index) => {
                const optionValue = option.value ?? option.label;
                const isOptimisticallySelected =
                  optimisticSingleSelect?.questionId === activeQuestion.id &&
                  optimisticSingleSelect.optionValue === optionValue;
                const isSelected =
                  isOptimisticallySelected || draftSelectedOptions?.[index] === true;
                // The h-5 slots match the label's line box, so the indicator and shortcut stay on its first line.
                // The preview sits outside the button: it can hold links, and a click on a single-select option advances.
                return (
                  <div key={`${activeQuestion.id}:${optionValue}`}>
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      disabled={responseDisabled}
                      data-pending-user-input-enter
                      onClick={() => {
                        handleOptionSelection(activeQuestion.id, optionValue);
                      }}
                      className={optionRowClassName(isSelected)}
                    >
                      <span className="pointer-events-none flex h-5 shrink-0 items-center">
                        {activeQuestion.multiSelect ? (
                          <CheckboxMark checked={isSelected} variant="contrast" />
                        ) : (
                          <OptionRadio checked={isSelected} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                        <span className="text-sm font-medium" dir={textDirection(option.label)}>
                          {option.label}
                        </span>
                        {option.description && option.description !== option.label ? (
                          <span
                            className="text-secondary-label text-2xs"
                            dir={textDirection(option.description)}
                          >
                            {option.description}
                          </span>
                        ) : null}
                      </div>
                      {index < 9 ? (
                        <span className="flex h-5 min-w-7 shrink-0 items-center justify-end pointer-coarse:hidden sm:min-w-6">
                          <Kbd>{`${shortcutBadgePrefix}${index + 1}`}</Kbd>
                        </span>
                      ) : null}
                    </button>
                    {option.preview ? (
                      <ChatMarkdown
                        text={option.preview}
                        cwd={cwd}
                        threadRef={threadRef}
                        lineBreaks
                        className="ps-9 pe-2 pb-1.5 text-xs text-foreground/70 sm:ps-8"
                      />
                    ) : null}
                  </div>
                );
              })}
              {allowsCustomAnswer ? (
                <label className={optionRowClassName(customAnswerActive)}>
                  <span className="pointer-events-none flex h-7 shrink-0 items-center">
                    {activeQuestion.multiSelect ? (
                      <CheckboxMark checked={customAnswerActive} />
                    ) : (
                      <OptionRadio checked={customAnswerActive} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    {activeQuestion.initialAnswer !== undefined ? (
                      <Textarea
                        {...customAnswerField}
                        size="sm"
                        onChange={(event) => changeCustomAnswer(event.target.value)}
                      />
                    ) : (
                      <Input
                        {...customAnswerField}
                        size="sm"
                        nativeInput
                        onChange={(event) => changeCustomAnswer(event.target.value)}
                      />
                    )}
                  </span>
                  {customAnswerIndex < 9 ? (
                    <span className="flex h-7 min-w-7 shrink-0 items-center justify-end pointer-coarse:hidden sm:min-w-6">
                      <Kbd>{`${shortcutBadgePrefix}${customAnswerIndex + 1}`}</Kbd>
                    </span>
                  ) : null}
                </label>
              ) : null}
            </div>
          </ComposerBanner.Body>
        </ComposerBanner.Scroll>
        <div className="flex flex-wrap items-center justify-end gap-2 ps-8 pe-2 pt-1.5 pb-1 sm:ps-7">
          <span
            id={responseHintId}
            role="status"
            className="me-auto min-w-0 flex-[1_1_9rem] text-xs text-muted-foreground wrap-anywhere"
          >
            {canRespond && attachmentBlockReason ? attachmentBlockReason : responseHint}
          </span>
          {progress.questionIndex > 0 ? (
            <Button
              size="xs"
              variant="outline"
              disabled={isResponding}
              onClick={() => selectQuestion(progress.questionIndex - 1)}
            >
              {gt({ context: "button that goes to the previous question" })`Back`}
            </Button>
          ) : null}
          <Button
            size="xs"
            disabled={!canGoNext}
            aria-describedby={responseHintId}
            onClick={goNext}
          >
            {isResponding
              ? gt`Submitting…`
              : progress.isLastQuestion
                ? prompt.responseCapability === "message" && activeRunId === null
                  ? gt`Submit and continue`
                  : gt({ context: "verb, submits answers" })`Submit`
                : gt({ context: "button that goes to the next question" })`Next`}
          </Button>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
});

// Drawn with ui/radio-group's look instead of using its Radio: Radio only checks inside a
// RadioGroup, whose arrow keys select options and would trip the single-select auto-advance.
function OptionRadio({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border border-foreground/55 bg-background not-dark:bg-clip-padding sm:size-4 dark:bg-input/32",
        checked ? "shadow-none" : "shadow-xs/5",
      )}
    >
      {checked ? (
        <span className="-inset-px absolute flex items-center justify-center rounded-full bg-primary before:size-2 before:rounded-full before:bg-primary-foreground sm:before:size-1.5 forced-colors:bg-[Highlight]" />
      ) : null}
    </span>
  );
}

function isTypingElement(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !isInSideChatPane(target) &&
    target.closest(
      '[data-testid="composer-editor"], :is(input, textarea)[data-pending-user-input-enter]',
    ) !== null
  );
}

function subscribeToDocumentFocus(doc: Document, onChange: () => void) {
  doc.addEventListener("focusin", onChange);
  doc.addEventListener("focusout", onChange);
  return () => {
    doc.removeEventListener("focusin", onChange);
    doc.removeEventListener("focusout", onChange);
  };
}

// Option+digit, plus Control+digit on macOS; the digit comes from event.code. Numpad is excluded
// (Alt+numpad enters character codes on Windows). On macOS, Option+digit that types printable
// ASCII (UK `#`, German `[`) keeps typing; AZERTY Alt+Digit1 reports `&` off macOS and still picks.
function typingShortcutDigit(event: globalThis.KeyboardEvent): number {
  if (event.metaKey || event.shiftKey) return Number.NaN;
  const isMac = isMacPlatform(navigator.platform);
  const optionDigit = event.altKey && !event.ctrlKey;
  const controlDigit = event.ctrlKey && !event.altKey && isMac;
  if (!optionDigit && !controlDigit) return Number.NaN;
  if (optionDigit && isMac && /^[!-/:-~]$/.test(event.key)) return Number.NaN;
  const match = /^Digit([1-9])$/.exec(event.code);
  return match ? Number(match[1]) : Number.NaN;
}

function hasExplicitQuestionAnswer(
  question: PendingUserInput["questions"][number],
  draft: PendingUserInputDraftAnswer | undefined,
): boolean {
  if (!draft) return false;
  if (normalizeSelectedOptionValues(question, draft.selectedOptionValues).length > 0) {
    return true;
  }
  if (question.allowCustomAnswer !== false) {
    const customAnswer = draft.customAnswer ?? "";
    if ((question.initialAnswer !== undefined ? customAnswer : customAnswer.trim()).length > 0) {
      return true;
    }
    if ((draft.attachmentCount ?? 0) > 0) return true;
  }
  return false;
}

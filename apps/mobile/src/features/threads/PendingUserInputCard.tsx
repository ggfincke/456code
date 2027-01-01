// apps/mobile/src/features/threads/PendingUserInputCard.tsx
// collects answers and shows how they reach the waiting thread

import { useAtomValue } from "@effect/atom-react";
import {
  isPendingUserInputOptionSelected,
  normalizeSelectedOptionValues,
  type PendingUserInputDraftAnswer,
} from "@456code/client-runtime/state/pending-user-input";
import { Button } from "../../components/ui/Button";
import { QuestionAttachments } from "./QuestionAttachments";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ThreadUserInputQuestion } from "@456code/client-runtime/state/thread-requests";
import {
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@456code/shared/textDirection";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigation } from "@react-navigation/native";
import { T, useGT, plural, part } from "gt-react-native";
import { Platform, Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type DerivedValue,
  type SharedValue,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { ControlPill } from "../../components/ui/ControlPill";
import { cn } from "../../lib/cn";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  fileRoutePathSegments,
  resolveFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { appAtomRegistry } from "../../state/atom-registry";
import { useLiveThreadLinkLabels } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { environmentThreadDetails } from "../../state/threads";
import { usePendingRequestResponse } from "./pending-request-response";
import {
  isPendingUserInputQuestionAnswered,
  type PendingUserInput,
} from "@456code/client-runtime/work-log/thread-feed";

export interface PendingUserInputCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly canOperateThread: boolean;
  readonly pendingUserInput: PendingUserInput;
  readonly maxHeight: DerivedValue<number>;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onStopThread?: () => void;
  readonly cardProgress: SharedValue<number>;
  readonly cardCoverage: SharedValue<number>;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly onInputFocusChange?: (focused: boolean) => void;
  readonly drafts: Record<string, PendingUserInputDraftAnswer>;
  readonly answers: Record<string, string | ReadonlyArray<string>> | null;
  readonly respondingUserInputId: RuntimeRequestId | null;
  readonly onSelectOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => void;
  readonly onChangeCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onSubmit: () => Promise<unknown>;
  readonly onDismiss: () => Promise<unknown>;
}

function proseDirectionStyle(text: string, setDirection: TextDirection | undefined) {
  const direction = textDirection(text);
  return {
    ...(direction ? { direction, writingDirection: direction } : null),
    textAlign: (direction === "rtl") === (setDirection === "rtl") ? "left" : "right",
  } as const;
}

// Long enough for the selection and the next step chip to visibly change before the question does.
const SINGLE_SELECT_ADVANCE_DELAY_MS = 300;

function hasExplicitQuestionAnswer(
  question: ThreadUserInputQuestion,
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

function QuestionText(props: {
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly setDirection: TextDirection | undefined;
  readonly preserveSoftBreaks?: boolean;
}) {
  const styles = useMarkdownPreviewStyles();
  const markdown = useLiveThreadLinkLabels(props.markdown, props.environmentId);
  const navigation = useNavigation();
  const openPullRequest = useOpenPullRequest();
  const openLink = (href: string) => {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind !== "file") {
      void openPullRequest(href);
      return;
    }
    const path = resolveFileLinkPath(
      props.workspaceRoot,
      link.path,
      appAtomRegistry.get(serverEnvironment.configValueAtom(props.environmentId))?.homeDirectory,
    );
    if (path === null) return;
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(
        resolveWorkspaceRelativeFilePath(props.workspaceRoot, path) ?? path,
      ),
      ...(link.line ? { line: String(link.line) } : {}),
    });
  };
  return (
    <SelectableMarkdownText
      markdown={markdown}
      textStyle={styles.nativeTextStyle}
      writingDirection={markdownProseDirection(props.markdown)}
      // Android's renderer aligns relative to each paragraph's direction.
      textAlign={
        Platform.OS === "android" ? undefined : props.setDirection === "rtl" ? "right" : "left"
      }
      onLinkPress={openLink}
      preserveSoftBreaks={props.preserveSoftBreaks}
    />
  );
}

/** Callers key this card by request, so its step starts over for each new request. */
export function PendingUserInputCard(props: PendingUserInputCardProps) {
  const gt = useGT();
  const { colorScheme } = useControlTheme();
  const questions = props.pendingUserInput.questions;
  const questionCount = questions.length;
  const thread = { environmentId: props.environmentId, threadId: props.threadId };
  const { current, sent, send } = usePendingRequestResponse(thread, props.pendingUserInput);
  const activeRunId = useAtomValue(environmentThreadDetails.queueWorkflowAtom(thread), (workflow) =>
    workflow ? (workflow.activeRun?.id ?? null) : undefined,
  );
  const requestCount = useAtomValue(
    environmentThreadDetails.pendingRequestsAtom(thread),
    (requests) => requests?.userInputs.length ?? 0,
  );
  const { requestId, responseCapability, runId, dismissible } = props.pendingUserInput;
  const canRespond = responseCapability !== "not_resumable";
  const isResponding = props.respondingUserInputId === requestId;
  const responseDisabled = !canRespond || !props.canOperateThread || isResponding || sent;
  const continuesThread = current && responseCapability === "message" && activeRunId === null;
  const responseHint = (() => {
    if (sent) return gt`Response sent`;
    if (!canRespond) {
      return gt`The provider can no longer take this answer. Review the thread before continuing.`;
    }
    if (!props.canOperateThread) return gt`This connection cannot submit answers.`;
    if (!current) return gt`Reconnecting. You can answer once this thread is up to date.`;
    if (continuesThread) return gt`Your answer continues this thread in a new message.`;
    if (responseCapability === "message") return gt`Your answer is sent as a follow-up message.`;
    return activeRunId != null && activeRunId === runId
      ? gt`Your answer goes to the current turn.`
      : gt`Your answer goes directly to the waiting agent.`;
  })();
  const isResolved = (index: number) => {
    const question = questions[index];
    return (
      question !== undefined &&
      isPendingUserInputQuestionAnswered(question, props.drafts[question.id])
    );
  };
  const needsAnswer = (question: ThreadUserInputQuestion, index: number) =>
    !isResolved(index) &&
    (question.required !== false || props.drafts[question.id]?.attachmentsBlocked === true);
  const [questionIndex, setQuestionIndex] = useState(() => {
    const unanswered = questions.findIndex(
      (question) =>
        !isPendingUserInputQuestionAnswered(question, props.drafts[question.id]) ||
        !hasExplicitQuestionAnswer(question, props.drafts[question.id]),
    );
    return unanswered === -1 ? Math.max(questionCount - 1, 0) : unanswered;
  });
  const remaining = questions.filter(needsAnswer).length;
  const collapsedLabel = (() => {
    if (sent) return gt`Response sent`;
    if (requestCount > 1) return gt`${{ count: requestCount }} requests`;
    if (!canRespond) return gt`Question unavailable`;
    if (remaining === 0) return gt`Review answers`;
    return gt`${plural(
      { count: remaining },
      {
        one: part`${{ count: remaining }} question left`,
        other: part`${{ count: remaining }} questions left`,
      },
    )}`;
  })();
  // The step that a single-select tap is about to advance to.
  const [advancingTo, setAdvancingTo] = useState<number | null>(null);
  const activeIndex = Math.min(questionIndex, Math.max(questionCount - 1, 0));
  const activeQuestion = questions[activeIndex];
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
  const isAnswered = (index: number) => {
    const question = questions[index];
    if (question === undefined) return false;
    const draft = props.drafts[question.id];
    return (
      isPendingUserInputQuestionAnswered(question, draft) &&
      (leftQuestionIds.has(question.id) || hasExplicitQuestionAnswer(question, draft))
    );
  };
  const isLastQuestion = activeIndex >= questionCount - 1;
  const canGoNext =
    !responseDisabled &&
    (isLastQuestion
      ? current && props.answers !== null
      : activeQuestion !== undefined && !needsAnswer(activeQuestion, activeIndex));
  const goToQuestion = (index: number) => {
    setAdvancingTo(null);
    setQuestionIndex(index);
  };
  const goNext = () => {
    if (!canGoNext) return;
    if (isLastQuestion) {
      void send(props.onSubmit);
      return;
    }
    goToQuestion(activeIndex + 1);
  };
  const selectOption = (question: ThreadUserInputQuestion, value: string) => {
    props.onSelectOption(props.pendingUserInput.requestId, question, value);
    if (question.multiSelect || isLastQuestion) return;
    setAdvancingTo(activeIndex + 1);
  };
  if (advancingTo !== null && (props.collapsed || responseDisabled)) setAdvancingTo(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel the delayed advance when the card closes or a different step takes over
  useEffect(() => {
    if (advancingTo === null) return;
    const timer = setTimeout(() => {
      setAdvancingTo(null);
      setQuestionIndex(advancingTo);
    }, SINGLE_SELECT_ADVANCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [advancingTo]);
  const highlightedStep = advancingTo ?? activeIndex;
  const setDirection = markdownProseDirection(
    props.pendingUserInput.questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );

  const { cardCoverage, cardProgress, maxHeight } = props;
  const barHeightRef = useRef(0);
  const cardHeightRef = useRef(0);
  const cardHeight = useSharedValue(0);
  const notifyCoverage = useCallback(() => {
    if (!cardCoverage) {
      return;
    }
    // The card resizes with the keyboard every frame, so easing each sample would leave the
    // feed inset and floating controls trailing it.
    cardCoverage.set(Math.max(0, cardHeightRef.current - barHeightRef.current));
  }, [cardCoverage]);
  const handleBarLayout = useCallback(
    (event: LayoutChangeEvent) => {
      barHeightRef.current = event.nativeEvent.layout.height;
      notifyCoverage();
    },
    [notifyCoverage],
  );
  const handleCardLayout = useCallback(
    (event: LayoutChangeEvent) => {
      cardHeightRef.current = event.nativeEvent.layout.height;
      cardHeight.set(event.nativeEvent.layout.height);
      notifyCoverage();
    },
    [cardHeight, notifyCoverage],
  );
  const cardAnimatedStyle = useAnimatedStyle(() => {
    const progress = cardProgress.value;
    const travel = Platform.OS === "android" ? cardCoverage.value : cardHeight.value;
    return {
      maxHeight: maxHeight.value,
      opacity:
        Platform.OS === "android"
          ? Math.min(1, (progress * cardHeight.value) / Math.max(1, cardHeight.value - travel))
          : 1,
      transform: [{ translateY: (1 - progress) * travel }],
    };
  });
  // Android hit-tests inside the parent; its height is also the space the card takes below the feed.
  const androidBoundsStyle = useAnimatedStyle(() => ({
    paddingTop: cardCoverage.value * cardProgress.value,
  }));
  const overlayHeightStyle = useAnimatedStyle(() => ({ height: maxHeight.value }));

  const stopButton = (compact: boolean) =>
    props.onStopThread ? (
      <ControlPill
        accessibilityLabel={gt({ context: "verb, stops the thread" })`Stop`}
        icon="stop.fill"
        iconNode={
          compact ? (
            <SymbolView name="stop.fill" size={13} tintColorClassName="accent-danger-foreground" />
          ) : undefined
        }
        variant="danger"
        className={compact ? "bg-transparent" : undefined}
        disabled={!props.canOperateThread}
        onPress={props.onStopThread}
      />
    ) : null;
  const bar = (
    <View
      onLayout={handleBarLayout}
      pointerEvents={props.collapsed ? "auto" : "none"}
      accessibilityElementsHidden={!props.collapsed}
      importantForAccessibility={props.collapsed ? "auto" : "no-hide-descendants"}
      className="flex-row items-center justify-center gap-2"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Expand questions, ${{ status: collapsedLabel }}`}
        accessibilityState={{ expanded: false, busy: isResponding }}
        accessibilityHint={responseHint}
        onPress={props.onToggleCollapsed}
        className="min-h-[44px] shrink justify-center active:opacity-70"
      >
        <Chip glass colorScheme={colorScheme} label={collapsedLabel} trailingIcon="chevron.up" />
      </Pressable>
      {stopButton(false)}
    </View>
  );
  const card = (
    <Animated.View
      onLayout={handleCardLayout}
      pointerEvents={props.collapsed ? "none" : "auto"}
      accessibilityElementsHidden={props.collapsed}
      importantForAccessibility={props.collapsed ? "no-hide-descendants" : "auto"}
      className="overflow-hidden gap-2.5 rounded-[20px] border border-border bg-card-alt p-4"
      style={cardAnimatedStyle}
    >
      <View className="flex-row items-center gap-2">
        {questionCount > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            className="flex-1"
            contentContainerClassName="gap-1.5"
          >
            {questions.map((question, index) => {
              const answered = isAnswered(index);
              const current = index === highlightedStep;
              return (
                <Pressable
                  key={question.id}
                  accessibilityRole="button"
                  accessibilityLabel={
                    answered ? gt`${{ header: question.header }}, answered` : question.header
                  }
                  accessibilityState={{ selected: current, disabled: isResponding }}
                  disabled={isResponding}
                  onPress={() => goToQuestion(index)}
                  className={cn(
                    "min-h-8 flex-row items-center gap-1 rounded-full border px-3",
                    current ? "border-primary bg-primary/10" : "border-border bg-input",
                  )}
                >
                  {answered ? (
                    <SymbolView
                      name="checkmark"
                      size={11}
                      tintColorClassName="accent-icon"
                      type="monochrome"
                    />
                  ) : null}
                  <Text
                    className={cn(
                      "font-t3-bold text-xs",
                      current ? "text-foreground" : "text-foreground-secondary",
                    )}
                  >
                    {question.header}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : (
          <Text className="flex-1 font-t3-bold text-xs uppercase tracking-[1px] text-foreground-muted">
            {activeQuestion?.header ?? gt`Needs answer`}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Collapse user input`}
          accessibilityState={{ expanded: true }}
          onPress={props.onToggleCollapsed}
          className="h-8 w-8 items-center justify-center rounded-full bg-subtle-strong active:opacity-70"
        >
          <SymbolView
            name="chevron.down"
            size={13}
            tintColorClassName={"accent-icon-subtle"}
            type="monochrome"
          />
        </Pressable>
        {stopButton(true)}
      </View>
      <ScrollView
        bounces={false}
        className="min-h-0"
        contentContainerClassName="gap-2.5 pb-1"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator
        style={{ flexShrink: 1 }}
      >
        {requestCount > 1 ? (
          <Text className="font-t3-medium text-xs text-foreground-secondary">
            {gt`Request 1 of ${{ count: requestCount }}`}
          </Text>
        ) : null}
        <Text accessibilityLiveRegion="polite" className="font-sans text-xs text-foreground-muted">
          {responseHint}
        </Text>
        {activeQuestion ? (
          <View key={activeQuestion.id} className="gap-2">
            <QuestionText
              markdown={activeQuestion.question}
              environmentId={props.environmentId}
              threadId={props.threadId}
              workspaceRoot={props.workspaceRoot}
              setDirection={setDirection}
              preserveSoftBreaks
            />
            {activeQuestion.multiSelect ? (
              <Text className="font-sans text-xs text-foreground-muted">
                <T>Select all that apply</T>
              </Text>
            ) : null}
            <View className="gap-2">
              {activeQuestion.options.map((option) => {
                const draft = props.drafts[activeQuestion.id];
                const optionValue = option.value ?? option.label.trim();
                const selected = isPendingUserInputOptionSelected(
                  activeQuestion,
                  draft,
                  optionValue,
                );
                const description =
                  option.description !== option.label ? option.description : undefined;
                return (
                  <View key={optionValue} className="gap-1.5">
                    <Pressable
                      accessibilityRole={activeQuestion.multiSelect ? "checkbox" : "radio"}
                      accessibilityState={{ checked: selected, disabled: responseDisabled }}
                      disabled={responseDisabled}
                      className={cn(
                        "min-h-12 w-full rounded-2xl border px-3.5 py-3",
                        selected ? "border-primary bg-primary/10" : "border-border bg-input",
                      )}
                      onPress={() => selectOption(activeQuestion, optionValue)}
                    >
                      <View className="min-w-0 flex-1 gap-0.5">
                        <Text
                          className={cn(
                            "font-t3-bold text-sm",
                            selected ? "text-foreground" : "text-foreground-secondary",
                          )}
                        >
                          {option.label}
                        </Text>
                        {description ? (
                          <Text
                            className="font-sans text-sm leading-5 text-foreground-muted"
                            style={proseDirectionStyle(description, setDirection)}
                          >
                            {description}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                    {option.preview ? (
                      <View className="px-3.5">
                        <QuestionText
                          markdown={option.preview}
                          environmentId={props.environmentId}
                          threadId={props.threadId}
                          workspaceRoot={props.workspaceRoot}
                          setDirection={setDirection}
                          preserveSoftBreaks
                        />
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
            {activeQuestion.allowCustomAnswer !== false ? (
              <QuestionAttachments
                key={`${props.pendingUserInput.requestId}:${activeQuestion.id}`}
                requestId={props.pendingUserInput.requestId}
                question={activeQuestion}
                questions={questions}
                disabled={responseDisabled}
                value={props.drafts[activeQuestion.id]?.customAnswer ?? ""}
                onChangeText={(value) =>
                  props.onChangeCustomAnswer(
                    props.pendingUserInput.requestId,
                    activeQuestion.id,
                    value,
                  )
                }
                onSubmitEditing={goNext}
                onInputFocusChange={props.onInputFocusChange}
              />
            ) : null}
          </View>
        ) : null}
      </ScrollView>
      <View className="flex-row gap-2">
        {activeIndex > 0 ? (
          <View className="flex-1">
            <Button
              label={gt`Back`}
              fullWidth
              disabled={isResponding}
              onPress={() => goToQuestion(activeIndex - 1)}
            />
          </View>
        ) : null}
        <View className="flex-1">
          <Button
            label={
              isLastQuestion
                ? continuesThread
                  ? gt`Submit and continue`
                  : questionCount > 1
                    ? gt`Submit answers`
                    : gt`Submit answer`
                : gt`Next`
            }
            accessibilityHint={isLastQuestion ? responseHint : undefined}
            fullWidth
            loading={isResponding}
            tone={canGoNext ? "primary" : "secondary"}
            disabled={!canGoNext}
            onPress={goNext}
          />
        </View>
      </View>
      {dismissible && responseCapability === "message" ? (
        <Button
          label={gt`Dismiss without answering`}
          tone="text"
          fullWidth
          disabled={!current || responseDisabled}
          onPress={() => void send(props.onDismiss)}
        />
      ) : null}
    </Animated.View>
  );
  return (
    <Animated.View
      className="relative"
      style={Platform.OS === "android" ? androidBoundsStyle : undefined}
      onLayout={props.onLayout}
    >
      {bar}
      <Animated.View
        pointerEvents={props.collapsed ? "none" : "box-none"}
        className="absolute inset-x-0 bottom-0 justify-end overflow-hidden"
        style={overlayHeightStyle}
      >
        {card}
      </Animated.View>
    </Animated.View>
  );
}

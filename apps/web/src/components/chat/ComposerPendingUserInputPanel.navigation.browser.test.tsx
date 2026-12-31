// apps/web/src/components/chat/ComposerPendingUserInputPanel.navigation.browser.test.tsx
// verifies question navigation and inline answer preservation
import {
  EnvironmentId,
  NodeId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@456code/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@456code/contracts/orchestrationV2";
import {
  derivePendingThreadRequests,
  makeThreadRequestsResolvedAnnouncer,
} from "@456code/client-runtime/state/thread-requests";
import { useLayoutEffect, type ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

vi.mock(import("../ChatMarkdown"), () => ({
  default: (({ text }: { text: string }) => <p>{text}</p>) as never,
}));

import { act, fakeTimers, render } from "../../../test/render";
import { useComposerDraftStore } from "../../composerDraftStore";
import { questionAttachmentDraftId } from "../../questionAttachments";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import { toastManager } from "../ui/toast";
import { pendingDraftWork } from "./pendingDraftWork";
import { usePendingThreadRequests, usePendingUserInputDraft } from "./usePendingThreadRequests";

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

const prompt = {
  requestId: RuntimeRequestId.make("question-navigation"),
  createdAt: "2026-10-09T00:00:00.000Z",
  dismissible: false,
  responseCapability: "live" as const,
  questions: [0, 1, 2].map((index) => ({
    id: `question-${index}`,
    header: `Question ${index + 1}`,
    question: `Choose for question ${index + 1}`,
    options: [{ label: "Incremental", description: "One module at a time" }],
    multiSelect: false,
  })),
};

function questionProjection(
  threadId: ThreadId,
  requestIds = ["first", "second"],
  questions = prompt.questions,
) {
  const projection = makeThreadProjectionFixture();
  return {
    ...projection,
    thread: { ...projection.thread, id: threadId },
    runtimeRequests: requestIds.map((id) => ({
      id: RuntimeRequestId.make(id),
      nodeId: NodeId.make(id),
      providerTurnId: null,
      nativeRequestRef: null,
      kind: "user_input" as const,
      status: "pending" as const,
      responseCapability: { type: "message" as const },
      createdAt: projection.updatedAt,
      resolvedAt: null,
    })),
    turnItems: requestIds.map((id, ordinal) => ({
      id: TurnItemId.make(id),
      threadId,
      runId: null,
      nodeId: NodeId.make(id),
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal,
      status: "completed" as const,
      title: null,
      startedAt: projection.updatedAt,
      completedAt: projection.updatedAt,
      updatedAt: projection.updatedAt,
      type: "user_input_request" as const,
      requestId: RuntimeRequestId.make(id),
      questions,
    })),
  } satisfies OrchestrationV2ThreadProjection;
}

interface ProbeProps {
  environmentId: EnvironmentId;
  projection: OrchestrationV2ThreadProjection;
  loading?: boolean;
}

function useProbeRequests({ environmentId, projection, loading = false }: ProbeProps) {
  const requests = usePendingThreadRequests({
    environmentId,
    activeThreadId: projection.thread.id,
    serverProjection: loading ? null : projection,
    pendingRequests: loading ? null : derivePendingThreadRequests(projection),
    supportsQuestionAttachments: false,
    setThreadError: () => {},
  });
  const draft = usePendingUserInputDraft({
    environmentId,
    activeThreadId: projection.thread.id,
    activePendingUserInput: requests.activePendingUserInput,
    supportsQuestionAttachments: false,
  });
  return { ...requests, ...draft };
}

let requests: ReturnType<typeof useProbeRequests>;

function PendingRequestsProbe(props: ProbeProps) {
  const state = useProbeRequests(props);
  useLayoutEffect(() => {
    requests = state;
  });
  return null;
}

it("retains answers, selections and question position after leaving chat, including while the projection reloads", async () => {
  using _timers = fakeTimers();
  const environmentId = EnvironmentId.make("remount-environment");
  const projection = questionProjection(threadRef.threadId);
  const probe = (loading = false) => (
    <PendingRequestsProbe environmentId={environmentId} projection={projection} loading={loading} />
  );
  await using screen = await render(probe());
  await act(() =>
    requests.onChangeActivePendingUserInputCustomAnswer("question-0", "Keep my text"),
  );
  await act(() => requests.onAdvanceActivePendingUserInput());
  await act(() => requests.onSelectActivePendingUserInputOption("question-1", "Incremental"));
  await act(() => requests.onAdvanceActivePendingUserInput());
  const expected = {
    activePendingQuestionIndex: 2,
    activePendingDraftAnswers: {
      "question-0": { customAnswer: "Keep my text" },
      "question-1": { selectedOptionValues: ["Incremental"] },
    },
  };
  expect(requests).toMatchObject(expected);

  // New thread and Settings both unmount the chat that owns this hook.
  await screen.rerender(null);
  await screen.rerender(probe());
  expect(requests).toMatchObject(expected);

  await screen.rerender(null);
  await screen.rerender(probe(true));
  expect(requests.activePendingUserInput).toBeNull();
  await screen.rerender(probe());
  expect(requests).toMatchObject(expected);
});

it("keeps spare typed text inline when selecting an option and collapsing the question", async () => {
  const environmentId = EnvironmentId.make("displaced-environment");
  const projection = questionProjection(threadRef.threadId, ["only"], [prompt.questions[0]!]);
  const draftTarget = { environmentId, threadId: threadRef.threadId };
  const draftPrompt = () => useComposerDraftStore.getState().getComposerDraft(draftTarget)?.prompt;
  function Card() {
    const state = useProbeRequests({ environmentId, projection });
    return (
      <ComposerPendingUserInputPanel
        pendingUserInputs={state.pendingUserInputs}
        cwd={undefined}
        threadRef={draftTarget}
        respondingRequestIds={[]}
        answers={state.activePendingDraftAnswers}
        questionIndex={state.activePendingQuestionIndex}
        attachmentBlockReason={null}
        onToggleOption={state.onSelectActivePendingUserInputOption}
        onChangeCustomAnswer={state.onChangeActivePendingUserInputCustomAnswer}
        onPasteFiles={() => {}}
        onSelectQuestion={state.onSelectActivePendingUserInputQuestion}
        onAdvance={() => {}}
        onDismiss={() => {}}
      />
    );
  }
  await using screen = await render(<Card />);
  using toast = vi.spyOn(toastManager, "add");
  const answer = screen.getByRole("textbox", { name: "Something else" });
  const option = screen.getByRole("button", { name: /Incremental/ });

  await userEvent.type(answer, "first try");
  await userEvent.click(option);
  await expect.element(option).toHaveAttribute("aria-pressed", "true");
  await expect.element(answer).toHaveValue("first try");
  expect(draftPrompt()).toBeUndefined();
  expect(toast).not.toHaveBeenCalled();

  await userEvent.click(answer);
  await expect.element(option).toHaveAttribute("aria-pressed", "false");
  await userEvent.clear(answer);
  await userEvent.type(answer, "second try");
  await userEvent.click(option);
  await screen.getByTitle("Hide the question and its options").click();
  await expect.element(answer).not.toBeInTheDocument();
  await screen.getByTitle("Show the question and its options").click();
  await expect.element(answer).toHaveValue("second try");
  await expect.element(option).toHaveAttribute("aria-pressed", "true");
  expect(draftPrompt()).toBeUndefined();
  expect(toast).not.toHaveBeenCalled();
});

function QuestionPositionProbe(props: ProbeProps) {
  const state = useProbeRequests(props);
  return (
    <>
      <output>Question {state.activePendingQuestionIndex + 1}</output>
      <button
        type="button"
        onClick={() => state.onSelectActivePendingUserInputOption("question-0", "Incremental")}
      >
        Choose Incremental
      </button>
      <button type="button" onClick={() => state.onAdvanceActivePendingUserInput()}>
        Submit
      </button>
    </>
  );
}

it("stays on an unanswered question or one with pending draft work when the composer submits", async () => {
  const environmentId = EnvironmentId.make("unanswered-environment");
  await using screen = await render(
    <QuestionPositionProbe
      environmentId={environmentId}
      projection={questionProjection(threadRef.threadId)}
    />,
  );
  const submit = screen.getByRole("button", { name: "Submit" });
  await userEvent.click(submit);
  await expect.element(screen.getByRole("status")).toHaveTextContent("Question 1");

  await userEvent.click(screen.getByRole("button", { name: "Choose Incremental" }));
  const questionKey = questionAttachmentDraftId(
    environmentId,
    threadRef.threadId,
    "first",
    "question-0",
  );
  pendingDraftWork.begin(questionKey);
  try {
    await userEvent.click(submit);
    await expect.element(screen.getByRole("status")).toHaveTextContent("Question 1");
  } finally {
    pendingDraftWork.end(questionKey);
  }

  await userEvent.click(submit);
  await expect.element(screen.getByRole("status")).toHaveTextContent("Question 2");
});

function PanelProbe(props: ProbeProps) {
  const state = useProbeRequests(props);
  return (
    <>
      <button type="button">Elsewhere</button>
      <ComposerPendingUserInputPanel
        pendingUserInputs={state.pendingUserInputs}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={state.activePendingDraftAnswers}
        questionIndex={state.activePendingQuestionIndex}
        attachmentBlockReason={null}
        onToggleOption={state.onSelectActivePendingUserInputOption}
        onChangeCustomAnswer={state.onChangeActivePendingUserInputCustomAnswer}
        onPasteFiles={() => {}}
        onSelectQuestion={state.onSelectActivePendingUserInputQuestion}
        onAdvance={state.onAdvanceActivePendingUserInput}
        onDismiss={() => {}}
      />
    </>
  );
}

it("keeps keyboard focus on the options when an answer moves to the next question", async () => {
  await using screen = await render(
    <PanelProbe
      environmentId={EnvironmentId.make("focus-environment")}
      projection={questionProjection(threadRef.threadId)}
    />,
  );
  using _timers = fakeTimers();
  const option = screen.getByRole("button", { name: /Incremental/ });
  option.element().focus();
  await userEvent.keyboard("{Enter}");
  await act(() => vi.advanceTimersByTime(300));
  await expect.element(screen.getByText("Choose for question 2")).toBeVisible();
  await expect.element(option).toHaveFocus();
  await expect
    .element(screen.getByRole("group", { name: "Choose for question 2" }))
    .toContainElement(option.element() as HTMLElement);

  const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
  elsewhere.element().focus();
  await userEvent.keyboard("1");
  await act(() => vi.advanceTimersByTime(300));
  await expect.element(screen.getByText("Choose for question 3")).toBeVisible();
  await expect.element(elsewhere).toHaveFocus();
});

it("isolates drafts by environment, thread and request and discards only resolved requests", async () => {
  using _timers = fakeTimers();
  const environmentId = EnvironmentId.make("scope-environment");
  const projection = questionProjection(threadRef.threadId);
  const scopes = [
    { environmentId, projection },
    { environmentId: EnvironmentId.make("other-environment"), projection },
    { environmentId, projection: questionProjection(ThreadId.make("other-thread")) },
    { environmentId, projection: questionProjection(threadRef.threadId, ["second", "first"]) },
  ];
  await using screen = await render(null);
  const show = (scope: ComponentProps<typeof PendingRequestsProbe>) =>
    screen.rerender(<PendingRequestsProbe {...scope} />);
  for (const [index, scope] of scopes.entries()) {
    await show(scope);
    expect(requests.activePendingQuestionIndex).toBe(0);
    expect(requests.activePendingDraftAnswers["question-0"]?.customAnswer).toBeUndefined();
    await act(() =>
      requests.onChangeActivePendingUserInputCustomAnswer("question-0", `Answer ${index}`),
    );
    await act(() => requests.onAdvanceActivePendingUserInput());
  }

  // "first" was answered on another device.
  await show({
    environmentId,
    projection: {
      ...projection,
      runtimeRequests: projection.runtimeRequests.map((request) =>
        request.id === "first"
          ? { ...request, status: "resolved", resolvedAt: projection.updatedAt }
          : request,
      ),
    },
  });
  expect(requests.activePendingUserInput?.requestId).toBe("second");
  await act(() =>
    makeThreadRequestsResolvedAnnouncer(
      environmentId,
      threadRef.threadId,
    )([
      { id: RuntimeRequestId.make("first"), status: "resolved" },
      { id: RuntimeRequestId.make("second"), status: "pending" },
    ]),
  );
  for (const [index, scope] of scopes.entries()) {
    await show(scope);
    expect(requests.activePendingQuestionIndex).toBe(index === 0 ? 0 : 1);
    expect(requests.activePendingDraftAnswers["question-0"]?.customAnswer).toBe(
      index === 0 ? undefined : `Answer ${index}`,
    );
  }
});

it("submits the answer typed into the card's Something else field", async () => {
  const environmentId = EnvironmentId.make("custom-answer-environment");
  const projection = questionProjection(threadRef.threadId, ["only"], [prompt.questions[0]!]);
  const submitted = vi.fn();
  function Card() {
    const state = useProbeRequests({ environmentId, projection });
    return (
      <ComposerPendingUserInputPanel
        pendingUserInputs={state.pendingUserInputs}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={state.activePendingDraftAnswers}
        questionIndex={state.activePendingQuestionIndex}
        attachmentBlockReason={null}
        onToggleOption={state.onSelectActivePendingUserInputOption}
        onChangeCustomAnswer={state.onChangeActivePendingUserInputCustomAnswer}
        onPasteFiles={() => {}}
        onSelectQuestion={state.onSelectActivePendingUserInputQuestion}
        onAdvance={() => submitted(state.activePendingResolvedAnswers)}
        onDismiss={() => {}}
      />
    );
  }
  await using screen = await render(<Card />);

  await userEvent.type(screen.getByRole("textbox", { name: "Something else" }), "Ship it Friday");
  await userEvent.click(screen.getByRole("button", { name: "Submit" }));

  expect(submitted).toHaveBeenCalledWith({ "question-0": "Ship it Friday" });
});

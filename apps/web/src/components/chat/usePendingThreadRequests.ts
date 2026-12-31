import { useMessages, msg } from "gt-react";
import { thrownErrorMessage } from "@456code/client-runtime/errors";

import { scopeThreadRef } from "@456code/client-runtime/environment";
import { isRequestAlreadyAnswered } from "@456code/client-runtime/state/approval-actions";
import type { ThreadStructure } from "@456code/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@456code/contracts/baseSchemas";
import type {
  ProviderApprovalDecision,
  UserInputAttachments,
} from "@456code/contracts/providerPolicy";
import {
  type PendingThreadRequests,
  questionAnswerModel,
  seedUserInputDraftAnswers,
  userInputDraftKey,
} from "@456code/client-runtime/state/thread-requests";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { type ComposerThreadDraftState, useComposerDraftStore } from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  getUploadedAttachments,
  refreshExpiredAttachmentUploads,
  useAttachmentUploadStore,
} from "../../lib/attachmentUploadQueue";
import { composerDraftContentChanged } from "./composerSend.logic";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@456code/client-runtime/state/pending-user-input";
import { derivePendingUserInputProgress } from "../../pendingUserInput";
import {
  questionAttachmentDraftId,
  usePendingUserInputAnswers,
  usePendingUserInputQuestionIndex,
  useQuestionAttachmentPreparation,
} from "../../questionAttachments";
import {
  derivePendingApprovals,
  derivePendingUserInputs,
  type PendingUserInput,
} from "../../session-logic";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentPresentations } from "../../state/presentation";
import { readEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { toastManager } from "../ui/toast";
import { notifyIfDraftWorkPending } from "./pendingDraftWork";

const EMPTY_PENDING_USER_INPUT_ANSWERS: Record<string, PendingUserInputDraftAnswer> = {};
const NO_PENDING_REQUESTS = { approvals: [], userInputs: [] } as const;
const NO_PENDING_APPROVALS: ReturnType<typeof derivePendingApprovals> = [];
const NO_PENDING_USER_INPUTS: ReturnType<typeof derivePendingUserInputs> = [];

const NO_APPROVAL_ERRORS: ReadonlyMap<RuntimeRequestId, string> = new Map();
const ALREADY_ANSWERED = msg("This request was already answered.");

/** Connected and caught up, so a request shown as waiting really is. */
function threadIsCurrent(environmentId: EnvironmentId, threadId: ThreadId) {
  return (
    appAtomRegistry.get(environmentPresentations.connectionPhaseAtom(environmentId)) ===
      "connected" &&
    appAtomRegistry.get(
      environmentThreadDetails.statusAtom(scopeThreadRef(environmentId, threadId)),
    ) === "live"
  );
}

/** What to say about a decision that didn't go through, or null when there is nothing to say. */
function approvalFailureMessage(
  result: AtomCommandResult<unknown, unknown>,
  requestId: RuntimeRequestId,
  m: ReturnType<typeof useMessages>,
): string | null {
  if (result._tag === "Success") return null;
  // A refusal can cross the socket as a defect, which also reads as an unknown outcome.
  if (isRequestAlreadyAnswered(result, requestId)) return m(ALREADY_ANSWERED);
  if (isAtomCommandOutcomeUnknown(result)) {
    return m(
      msg(
        "Couldn't confirm your decision. If this request is still here once reconnected, answer it again.",
      ),
    );
  }
  if (isAtomCommandInterrupted(result)) return null;
  return (
    thrownErrorMessage(squashAtomCommandFailure(result), m) ??
    m(msg("Failed to submit approval decision."))
  );
}

interface PendingUserInputDraftScope {
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | null;
  readonly activePendingUserInput: PendingUserInput | null;
  readonly supportsQuestionAttachments: boolean;
}

function pendingUserInputDraftKeys(scope: PendingUserInputDraftScope) {
  const { environmentId, activeThreadId, activePendingUserInput } = scope;
  return {
    requestKey: userInputDraftKey(environmentId, activeThreadId, activePendingUserInput?.requestId),
    questionKeys:
      activeThreadId && activePendingUserInput
        ? activePendingUserInput.questions.map((question) =>
            questionAttachmentDraftId(
              environmentId,
              activeThreadId,
              activePendingUserInput.requestId,
              question.id,
            ),
          )
        : [],
  };
}

const selectQuestionComposerDrafts =
  (keys: ReadonlyArray<string>) =>
  (state: { readonly draftsByThreadKey: Record<string, ComposerThreadDraftState> }) =>
    Object.fromEntries(keys.map((key) => [key, state.draftsByThreadKey[key]]));

const selectQuestionUploadsBlocked =
  (
    keys: ReadonlyArray<string>,
    questionComposerDrafts: Record<string, ComposerThreadDraftState | undefined>,
    environmentId: EnvironmentId,
  ) =>
  (state: ReturnType<typeof useAttachmentUploadStore.getState>) =>
    Object.fromEntries(
      keys.map((key) => {
        const draft = questionComposerDrafts[key];
        const attachments = draft ? [...draft.images, ...draft.files] : [];
        return [
          key,
          attachments.some((attachment) => {
            const upload = state.uploadsByImageId[attachment.id];
            return upload?.status !== "ready" || upload.environmentId !== environmentId;
          }),
        ];
      }),
    );

const selectQuestionPreparations =
  (keys: ReadonlyArray<string>) => (state: { readonly counts: Record<string, number> }) =>
    Object.fromEntries(keys.map((key) => [key, state.counts[key] ?? 0]));

function deriveActivePendingDraft(
  scope: PendingUserInputDraftScope,
  storedPendingAnswerDrafts: Record<string, PendingUserInputDraftAnswer>,
  activePendingQuestionIndex: number,
  questionComposerDrafts: Record<string, ComposerThreadDraftState | undefined>,
  questionUploadsBlocked: Record<string, boolean>,
  questionPreparations: Record<string, number>,
) {
  const { environmentId, activeThreadId, activePendingUserInput, supportsQuestionAttachments } =
    scope;
  // Suggested answers are shown until the user edits them; only edits are stored.
  const activePendingAnswerDrafts: Record<string, PendingUserInputDraftAnswer> =
    activePendingUserInput
      ? seedUserInputDraftAnswers(activePendingUserInput.questions, storedPendingAnswerDrafts)
      : storedPendingAnswerDrafts;
  const activePendingDraftAnswers =
    !activePendingUserInput || !activeThreadId
      ? EMPTY_PENDING_USER_INPUT_ANSWERS
      : Object.fromEntries(
          activePendingUserInput.questions.map((question) => {
            const key = questionAttachmentDraftId(
              environmentId,
              activeThreadId,
              activePendingUserInput.requestId,
              question.id,
            );
            const draft = questionComposerDrafts[key];
            const attachments = draft ? [...draft.images, ...draft.files] : [];
            return [
              question.id,
              {
                ...activePendingAnswerDrafts[question.id],
                attachmentCount: attachments.length,
                attachmentsBlocked:
                  (attachments.length > 0 && !supportsQuestionAttachments) ||
                  (questionPreparations[key] ?? 0) > 0 ||
                  questionUploadsBlocked[key] === true,
              },
            ];
          }),
        );
  const activePendingProgress = activePendingUserInput
    ? derivePendingUserInputProgress(
        activePendingUserInput.questions,
        activePendingDraftAnswers,
        activePendingQuestionIndex,
      )
    : null;
  const activePendingResolvedAnswers = activePendingUserInput
    ? buildPendingUserInputAnswers(activePendingUserInput.questions, activePendingDraftAnswers)
    : null;
  return {
    activePendingDraftAnswers,
    activePendingQuestionIndex,
    activePendingProgress,
    activePendingResolvedAnswers,
  };
}

/**
 * The open question's answers, position and progress. These change on every keystroke, so
 * the composer subscribes to them rather than the chat view.
 */
export function usePendingUserInputDraft(scope: PendingUserInputDraftScope) {
  const { requestKey, questionKeys: keys } = pendingUserInputDraftKeys(scope);
  const storedPendingAnswerDrafts = usePendingUserInputAnswers(
    (state) => state[requestKey] ?? EMPTY_PENDING_USER_INPUT_ANSWERS,
  );
  const activePendingQuestionIndex = usePendingUserInputQuestionIndex(
    (state) => state[requestKey] ?? 0,
  );
  const questionComposerDrafts = useComposerDraftStore(
    useShallow(selectQuestionComposerDrafts(keys)),
  );
  const questionUploadsBlocked = useAttachmentUploadStore(
    useShallow(selectQuestionUploadsBlocked(keys, questionComposerDrafts, scope.environmentId)),
  );
  const questionPreparations = useQuestionAttachmentPreparation(
    useShallow(selectQuestionPreparations(keys)),
  );
  return deriveActivePendingDraft(
    scope,
    storedPendingAnswerDrafts,
    activePendingQuestionIndex,
    questionComposerDrafts,
    questionUploadsBlocked,
    questionPreparations,
  );
}

// Request callbacks read drafts when called, so the chat view never subscribes to them.
function readPendingUserInputDraft(scope: PendingUserInputDraftScope) {
  const { requestKey, questionKeys: keys } = pendingUserInputDraftKeys(scope);
  const questionComposerDrafts = selectQuestionComposerDrafts(keys)(
    useComposerDraftStore.getState(),
  );
  return deriveActivePendingDraft(
    scope,
    usePendingUserInputAnswers.getState()[requestKey] ?? EMPTY_PENDING_USER_INPUT_ANSWERS,
    usePendingUserInputQuestionIndex.getState()[requestKey] ?? 0,
    questionComposerDrafts,
    selectQuestionUploadsBlocked(
      keys,
      questionComposerDrafts,
      scope.environmentId,
    )(useAttachmentUploadStore.getState()),
    selectQuestionPreparations(keys)(useQuestionAttachmentPreparation.getState()),
  );
}

export function usePendingThreadRequests(input: {
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | null;
  readonly serverProjection: Pick<ThreadStructure, "thread"> | null;
  /** The thread's pending requests, read apart from `serverProjection` so tool calls leave it be. */
  readonly pendingRequests: PendingThreadRequests | null;
  readonly supportsQuestionAttachments: boolean;
  readonly setThreadError: (threadId: ThreadId, error: string | null) => void;
}) {
  const m = useMessages();
  const {
    environmentId,
    activeThreadId,
    serverProjection,
    pendingRequests: threadPendingRequests,
    supportsQuestionAttachments,
    setThreadError,
  } = input;
  const respondToThreadApproval = useOrchestrationCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToThreadUserInput = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const dismissThreadUserInput = useAtomCommand(threadEnvironment.dismissUserInput, {
    reportFailure: false,
  });
  const userInputResponsesInFlight = useRef(new Set<string>());
  const approvalResponsesInFlight = useRef(new Set<RuntimeRequestId>());
  const [approvalErrors, setApprovalErrors] = useState(NO_APPROVAL_ERRORS);
  const [respondingRequestIds, setRespondingRequestIds] = useState<RuntimeRequestId[]>([]);
  const [respondingUserInputRequestIds, setRespondingUserInputRequestIds] = useState<
    RuntimeRequestId[]
  >([]);
  const setPendingUserInputAnswersByRequestId = usePendingUserInputAnswers.setState;
  const setPendingUserInputQuestionIndexByRequestId = usePendingUserInputQuestionIndex.setState;
  const pendingRequests =
    serverProjection !== null &&
    serverProjection.thread.id === activeThreadId &&
    threadPendingRequests !== null
      ? threadPendingRequests
      : NO_PENDING_REQUESTS;
  // The projection changes on every streamed event, so shared empties keep the
  // composer and approval panel from re-rendering while nothing is pending.
  const pendingApprovals =
    pendingRequests.approvals.length === 0
      ? NO_PENDING_APPROVALS
      : derivePendingApprovals(pendingRequests.approvals);
  const pendingUserInputs =
    pendingRequests.userInputs.length === 0
      ? NO_PENDING_USER_INPUTS
      : derivePendingUserInputs(pendingRequests.userInputs);
  const activePendingUserInput = pendingUserInputs[0] ?? null;
  const activePendingRequestKey = userInputDraftKey(
    environmentId,
    activeThreadId,
    activePendingUserInput?.requestId,
  );
  const draftScope = {
    environmentId,
    activeThreadId,
    activePendingUserInput,
    supportsQuestionAttachments,
  };
  const activePendingIsResponding = activePendingUserInput
    ? activePendingUserInput.responseCapability === "not_resumable" ||
      respondingUserInputRequestIds.includes(activePendingUserInput.requestId)
    : false;
  const activePendingApproval = pendingApprovals[0] ?? null;

  const setApprovalError = (requestId: RuntimeRequestId, error: string | null) =>
    setApprovalErrors((existing) => {
      if ((existing.get(requestId) ?? null) === error) return existing;
      const next = new Map(existing);
      if (error === null) next.delete(requestId);
      else next.set(requestId, error);
      return next;
    });
  // An answer takes a round trip, so its result is read against the requests pending by then.
  const isApprovalPending = useStableCallback((requestId: RuntimeRequestId) =>
    pendingApprovals.some((approval) => approval.requestId === requestId),
  );
  const onRespondToApproval = async (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    feedback?: string,
  ) => {
    if (!activeThreadId || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return;
    if (
      pendingApprovals.find((approval) => approval.requestId === requestId)?.responseCapability !==
      "live"
    )
      return;
    if (approvalResponsesInFlight.current.has(requestId)) return;
    if (!threadIsCurrent(environmentId, activeThreadId)) {
      setApprovalError(
        requestId,
        m(msg("Your decision wasn't sent because this thread isn't up to date. Try again.")),
      );
      return;
    }
    approvalResponsesInFlight.current.add(requestId);
    setApprovalError(requestId, null);
    setRespondingRequestIds((existing) =>
      existing.includes(requestId) ? existing : [...existing, requestId],
    );
    const result = await respondToThreadApproval({
      environmentId,
      input: {
        threadId: activeThreadId,
        requestId,
        decision,
        ...(feedback === undefined ? {} : { feedback }),
      },
    });
    // An accepted answer stays locked until the thread drops the request, so it can't go out twice.
    if (result._tag === "Failure") {
      approvalResponsesInFlight.current.delete(requestId);
      setRespondingRequestIds((existing) => existing.filter((id) => id !== requestId));
    }
    const error = approvalFailureMessage(result, requestId, m);
    if (isApprovalPending(requestId)) setApprovalError(requestId, error);
    else if (isRequestAlreadyAnswered(result, requestId)) {
      toastManager.add({ type: "info", title: m(ALREADY_ANSWERED) });
    }
    return result;
  };
  const onRespondToApprovalStable = useStableCallback(onRespondToApproval);

  const onRespondToUserInput = async (
    requestId: RuntimeRequestId,
    answers: Record<string, unknown>,
  ) => {
    if (!activeThreadId || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return;
    const pendingInput = pendingUserInputs.find((input) => input.requestId === requestId);
    if (!pendingInput || pendingInput.responseCapability === "not_resumable") return;
    const responseKey = JSON.stringify([environmentId, activeThreadId, requestId]);
    if (userInputResponsesInFlight.current.has(responseKey)) return;
    userInputResponsesInFlight.current.add(responseKey);
    const answerDraftKey = userInputDraftKey(environmentId, activeThreadId, requestId);
    const answerDraftBeforePreparation = usePendingUserInputAnswers.getState()[answerDraftKey];
    setRespondingUserInputRequestIds((existing) =>
      existing.includes(requestId) ? existing : [...existing, requestId],
    );
    const prepareAndRespond = async () => {
      const attachmentsByQuestionId = new Map<string, UserInputAttachments[string]>();
      const threadDraft = useComposerDraftStore
        .getState()
        .getComposerDraft({ environmentId, threadId: activeThreadId });
      const pick =
        threadDraft?.modelSelectionExplicit && threadDraft.activeProvider
          ? threadDraft.modelSelectionByProvider[threadDraft.activeProvider]
          : undefined;
      const questionDrafts = pendingInput.questions.map((question) => {
        const target = questionAttachmentDraftId(
          environmentId,
          activeThreadId,
          requestId,
          question.id,
        );
        const draft = useComposerDraftStore.getState().getComposerDraft(target);
        return { question, target, draft };
      });
      for (const { question, target, draft } of questionDrafts) {
        if ((useQuestionAttachmentPreparation.getState().counts[target] ?? 0) > 0) return;
        const attachments = draft ? [...draft.images, ...draft.files] : [];
        if (attachments.length === 0) continue;
        await refreshExpiredAttachmentUploads({
          environmentId,
          images: attachments,
          draftTarget: target,
        });
        if (
          composerDraftContentChanged(
            draft,
            useComposerDraftStore.getState().getComposerDraft(target),
          )
        ) {
          setThreadError(
            activeThreadId,
            m(msg("Answer changed while preparing attachments. Review it and send again.")),
          );
          return;
        }
        const uploaded = getUploadedAttachments({ environmentId, images: attachments });
        if (!uploaded) {
          setThreadError(
            activeThreadId,
            m(msg("Wait for attachments to finish uploading, or remove failed uploads.")),
          );
          return;
        }
        attachmentsByQuestionId.set(question.id, uploaded as UserInputAttachments[string]);
      }
      if (
        usePendingUserInputAnswers.getState()[answerDraftKey] !== answerDraftBeforePreparation ||
        questionDrafts.some(
          ({ target, draft }) =>
            (useQuestionAttachmentPreparation.getState().counts[target] ?? 0) > 0 ||
            composerDraftContentChanged(
              draft,
              useComposerDraftStore.getState().getComposerDraft(target),
            ),
        )
      ) {
        setThreadError(
          activeThreadId,
          m(msg("Answer changed while preparing attachments. Review it and send again.")),
        );
        return;
      }
      if (questionDrafts.some(({ target }) => notifyIfDraftWorkPending(target, m))) return;
      const result = await respondToThreadUserInput({
        environmentId,
        input: {
          threadId: activeThreadId,
          requestId,
          answers,
          ...questionAnswerModel(pendingInput, serverProjection?.thread.modelSelection, pick),
          ...(attachmentsByQuestionId.size > 0
            ? { attachmentsByQuestionId: Object.fromEntries(attachmentsByQuestionId) }
            : {}),
        },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        setThreadError(
          activeThreadId,
          thrownErrorMessage(error, m) ?? m(msg("Failed to submit user input.")),
        );
      }
      return result;
    };
    return prepareAndRespond().finally(() => {
      userInputResponsesInFlight.current.delete(responseKey);
      setRespondingUserInputRequestIds((existing) => existing.filter((id) => id !== requestId));
    });
  };

  const onDismissUserInput = async (requestId: RuntimeRequestId) => {
    if (!activeThreadId) return;

    setRespondingUserInputRequestIds((existing) =>
      existing.includes(requestId) ? existing : [...existing, requestId],
    );
    const result = await dismissThreadUserInput({
      environmentId,
      input: { threadId: activeThreadId, requestId },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      setThreadError(
        activeThreadId,
        thrownErrorMessage(error, m) ?? m(msg("Failed to dismiss the question.")),
      );
    }
    setRespondingUserInputRequestIds((existing) => existing.filter((id) => id !== requestId));
    return result;
  };
  const onDismissUserInputStable = useStableCallback(onDismissUserInput);

  const setActivePendingUserInputQuestionIndex = (nextQuestionIndex: number) => {
    if (!activePendingUserInput) {
      return;
    }
    setPendingUserInputQuestionIndexByRequestId((existing) => ({
      ...existing,
      [activePendingRequestKey]: nextQuestionIndex,
    }));
  };

  const onSelectActivePendingUserInputOption = (questionId: string, optionValue: string) => {
    if (!activePendingUserInput) {
      return;
    }
    setPendingUserInputAnswersByRequestId((existing) => {
      const question = activePendingUserInput.questions.find((entry) => entry.id === questionId);
      if (!question) {
        return existing;
      }

      return {
        ...existing,
        [activePendingRequestKey]: {
          ...existing[activePendingRequestKey],
          [questionId]: togglePendingUserInputOptionSelection(
            question,
            existing[activePendingRequestKey]?.[questionId],
            optionValue,
          ),
        },
      };
    });
  };
  const onSelectActivePendingUserInputOptionStable = useStableCallback(
    onSelectActivePendingUserInputOption,
  );

  const onChangeActivePendingUserInputCustomAnswer = (questionId: string, value: string) => {
    const question = activePendingUserInput?.questions.find((entry) => entry.id === questionId);
    if (!question || question.allowCustomAnswer === false) {
      return;
    }
    setPendingUserInputAnswersByRequestId((existing) => ({
      ...existing,
      [activePendingRequestKey]: {
        ...existing[activePendingRequestKey],
        [questionId]: setPendingUserInputCustomAnswer(
          question,
          existing[activePendingRequestKey]?.[questionId],
          value,
        ),
      },
    }));
  };
  const onChangeActivePendingUserInputCustomAnswerStable = useStableCallback(
    onChangeActivePendingUserInputCustomAnswer,
  );

  const onAdvanceActivePendingUserInput = () => {
    if (!activePendingUserInput || activePendingUserInput.responseCapability === "not_resumable") {
      return;
    }
    const { activePendingProgress, activePendingResolvedAnswers } =
      readPendingUserInputDraft(draftScope);
    if (!activePendingProgress) return;
    if (
      activeThreadId &&
      activePendingProgress.activeQuestion &&
      notifyIfDraftWorkPending(
        questionAttachmentDraftId(
          environmentId,
          activeThreadId,
          activePendingUserInput.requestId,
          activePendingProgress.activeQuestion.id,
        ),
        m,
      )
    ) {
      return;
    }
    if (activePendingProgress.isLastQuestion) {
      if (activePendingResolvedAnswers) {
        void onRespondToUserInput(activePendingUserInput.requestId, activePendingResolvedAnswers);
      }
      return;
    }
    if (!activePendingProgress.canAdvance) return;
    setActivePendingUserInputQuestionIndex(activePendingProgress.questionIndex + 1);
  };
  const onAdvanceActivePendingUserInputStable = useStableCallback(onAdvanceActivePendingUserInput);

  const onSelectActivePendingUserInputQuestionStable = useStableCallback(
    setActivePendingUserInputQuestionIndex,
  );

  return {
    pendingApprovals,
    approvalErrors,
    pendingUserInputs,
    activePendingApproval,
    activePendingUserInput,
    activePendingIsResponding,
    respondingRequestIds,
    onRespondToApproval: onRespondToApprovalStable,
    onDismissUserInput: onDismissUserInputStable,
    onSelectActivePendingUserInputOption: onSelectActivePendingUserInputOptionStable,
    onChangeActivePendingUserInputCustomAnswer: onChangeActivePendingUserInputCustomAnswerStable,
    onAdvanceActivePendingUserInput,
    onAdvanceActivePendingUserInputStable,
    onSelectActivePendingUserInputQuestion: onSelectActivePendingUserInputQuestionStable,
  };
}

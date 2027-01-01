import {
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  withMessageSenderNote,
} from "@456code/contracts/orchestrationV2";
import type { ProviderAdapterSessionRuntime } from "@456code/provider-core/server/ProviderAdapter";
import {
  isAttachmentOnlyBootstrapPrompt,
  projectComposerContextWithBody,
} from "@456code/shared/composerContextReferences";
import { PLAN_IMPLEMENTATION_PROMPT_PREFIX } from "@456code/shared/planImplementation";
import * as Effect from "effect/Effect";

import { isSlashCommandMessage } from "./ContextHandoffDelivery.ts";
import { isLaunchCompletion, withMessageReferences } from "./NotificationMailbox.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { workJobOrigin } from "./workJobOrigin.ts";
import { isProviderCommand } from "./runOutput.ts";

function isHumanRequest(message: OrchestrationV2ConversationMessage) {
  return (
    message.role === "user" &&
    message.createdBy === "user" &&
    (message.creationSource === "web" || message.creationSource === "mobile") &&
    message.scheduledTaskId === undefined &&
    message.senderThreadId === undefined &&
    message.linkedSender === undefined &&
    message.notification === undefined &&
    message.delegatedCompletion === undefined &&
    message.idleCompaction === undefined &&
    !message.id.startsWith("async-answer:") &&
    !message.workflowScript &&
    !isSlashCommandMessage(message) &&
    !isProviderCommand(message) &&
    !message.text.trimStart().startsWith(PLAN_IMPLEMENTATION_PROMPT_PREFIX) &&
    !isAttachmentOnlyBootstrapPrompt(message.text.trim())
  );
}

/**
 * Messages the server sends to carry on the user's work store no depth of their own. Pull request
 * watches, launched threads and other agents' messages are not that work.
 */
const inheritedDepth = Effect.fn("ProviderTurnStartService.inheritedDepth")(function* (
  run: OrchestrationV2Run,
  message: OrchestrationV2ConversationMessage,
) {
  const resumesRun =
    run.restartContinuationOfRunId !== undefined ||
    run.usageLimitContinuationOfRunId !== undefined ||
    run.manualContinuationOfRunId !== undefined;
  const reportsBack =
    message.delegatedCompletion !== undefined ||
    message.id.startsWith("async-answer:") ||
    (message.creationSource === "server" &&
      message.notification !== undefined &&
      message.notification.source.kind !== "monitor" &&
      !isLaunchCompletion(message));
  const store = yield* ProjectionStore.ProjectionStoreV2;
  if (resumesRun || message.delegatedCompletion) {
    const source = yield* workJobOrigin(store.getThreadRecords, message.threadId, run);
    if (
      source?.context?.records.some(
        (record) => record.kind === "consultation" || record.kind === "crosscheck",
      )
    )
      return undefined;
    if (source?.context?.depth?.outsideJob) return source.context.depth;
    return (yield* store.getCurrentJobDepth(message.threadId)) ?? source?.context?.depth;
  }
  if (!reportsBack && !isHumanRequest(message)) return undefined;
  return yield* store.getCurrentJobDepth(message.threadId);
});

export const restartSteerPrompt = Effect.fn("ProviderTurnStartService.restartSteerPrompt")(
  function* (input: {
    readonly delegated: boolean;
    readonly run: OrchestrationV2Run;
    readonly attempt: OrchestrationV2RunAttempt;
    readonly attempts: ReadonlyArray<OrchestrationV2RunAttempt>;
    readonly providerMessage: OrchestrationV2ConversationMessage;
    readonly manualResume: boolean;
    readonly session: ProviderAdapterSessionRuntime;
  }) {
    const { attempt, providerMessage } = input;
    const store = yield* ProjectionStore.ProjectionStoreV2;
    // Read after the interrupt settles so late receipts from the previous turn are visible.
    const carriedSteers =
      attempt.reason === "steering_restart" &&
      input.session.supportsRestartSteerReceipts?.() === true &&
      !input.manualResume &&
      !isSlashCommandMessage(providerMessage) &&
      !isProviderCommand(providerMessage) &&
      input.attempts.some(
        (previous) =>
          previous.runId === attempt.runId &&
          previous.attemptOrdinal === attempt.attemptOrdinal - 1 &&
          previous.providerInstanceId === attempt.providerInstanceId &&
          previous.providerThreadId === attempt.providerThreadId,
      )
        ? (yield* store.getThreadRecords(providerMessage.threadId, ["turnItems"], {
            turnItemTypes: ["user_message"],
            turnItemStatuses: ["pending"],
            turnItemRunIds: [attempt.runId],
          })).turnItems
            .flatMap((item) =>
              item.type === "user_message" &&
              item.providerThreadId === attempt.providerThreadId &&
              item.messageId !== providerMessage.id &&
              !item.textOmitted &&
              !isSlashCommandMessage({ role: "user", text: item.text }) &&
              (item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer")
                ? [withMessageReferences(item, input.session, false)]
                : [],
            )
            .toSorted((a, b) => a.ordinal - b.ordinal)
        : [];
    const promptMessages = [...carriedSteers, providerMessage];
    // A native resume sends no prompt, and it recognizes that by the empty text.
    const takesDepth =
      !input.delegated &&
      !isSlashCommandMessage(providerMessage) &&
      !(input.manualResume && providerMessage.text === "");
    const sentDepth = promptMessages.findLast((part) => part.context?.depth !== undefined)?.context
      ?.depth;
    const depth = takesDepth
      ? (sentDepth ?? (yield* inheritedDepth(input.run, providerMessage)))
      : undefined;
    const parts = promptMessages.map((part, index) => {
      const projected = projectComposerContextWithBody({
        text: part.text,
        records: part.context?.records ?? [],
        // Once per prompt, on the newest message, however many steers ride along.
        depth: index === promptMessages.length - 1 ? depth : undefined,
      });
      const text = withMessageSenderNote(part, projected.text);
      return {
        text:
          part.createdBy === "user" && promptMessages[index - 1]?.createdBy === "agent"
            ? `User message:\n${text}`
            : text,
        bodyLength: projected.bodyLength,
      };
    });
    const promptText = parts.map((part) => part.text).join("\n\n");
    const bodyLength = parts[0]?.bodyLength ?? 0;
    const hasUserGoal =
      parts.length === 1 &&
      !input.manualResume &&
      attempt.reason !== "steering_restart" &&
      isHumanRequest(providerMessage) &&
      promptText.slice(0, bodyLength).trim() !== "";
    const promptAttachments = promptMessages.flatMap((part) => part.attachments);
    return {
      promptText,
      ...(hasUserGoal ? { userGoalSpan: { start: 0, end: bodyLength } } : {}),
      promptAttachments,
      carriedSteerMessageIds: carriedSteers.map((steer) => steer.messageId),
    };
  },
);

// packages/client-runtime/src/state/approvalActions.ts
// decides what a send does to waiting approvals, and how a card names and groups the answers

import type { RunId, RuntimeRequestId } from "@456code/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@456code/contracts/orchestrationV2";
import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
} from "@456code/contracts/providerPolicy";
import { mSource, msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";

import { type AtomCommandResult, squashAtomCommandFailure } from "./runtime.ts";
import {
  PROJECT_APPROVAL_LABEL,
  PUSH_HOOKS_APPROVAL_QUESTION,
  type PendingThreadRequests,
  type ThreadPendingApproval,
} from "./threadRequests.ts";

export interface ApprovalSendInput {
  readonly approvals: ReadonlyArray<ThreadPendingApproval>;
  /** Requests the typing guard still keeps off screen. */
  readonly heldRequestIds: ReadonlySet<string>;
  /** The request on screen. Feedback goes to this one. */
  readonly shownRequestId: RuntimeRequestId | null;
  /** The message waits for the turn instead of redirecting it. */
  readonly queues: boolean;
  /** Attachments or added context, which feedback can't carry. */
  readonly hasAttachments: boolean;
}

export type ApprovalSendEffect =
  | { readonly kind: "none" }
  | { readonly kind: "queue" }
  | {
      readonly kind: "feedback";
      readonly target: ThreadPendingApproval;
      /** Set when the message holds more than text, so it can't go out as feedback. */
      readonly blocked: boolean;
      /** Other requests on screen that stay pending. */
      readonly othersWaiting: number;
    }
  | { readonly kind: "decline"; readonly approvals: ReadonlyArray<ThreadPendingApproval> };

/**
 * What pressing Send does to the waiting requests. The line on the card, the Send label and the
 * send itself all read this, so the card can't promise something the send doesn't do.
 */
export function approvalSendEffect(input: ApprovalSendInput): ApprovalSendEffect {
  const answerable = input.approvals.filter(
    (approval) =>
      approval.responseCapability === "live" && !input.heldRequestIds.has(approval.requestId),
  );
  if (answerable.length === 0) return { kind: "none" };
  if (input.queues) return { kind: "queue" };
  const target = answerable.find((approval) => approval.requestId === input.shownRequestId);
  return target?.supportsFeedback
    ? {
        kind: "feedback",
        target,
        blocked: input.hasAttachments,
        othersWaiting: answerable.length - 1,
      }
    : { kind: "decline", approvals: answerable };
}

/** "blocked" is feedback that can't go out while the message holds more than text. */
export type ApprovalSendState = ApprovalSendEffect["kind"] | "blocked";

/** The effect in one word, for a Send label. */
export const approvalSendState = (effect: ApprovalSendEffect): ApprovalSendState =>
  effect.kind === "feedback" && effect.blocked ? "blocked" : effect.kind;

/** A request the sender couldn't have seen when they pressed Send would block a redirect. */
export function approvalArrivedSince(
  approvals: ReadonlyArray<ThreadPendingApproval>,
  requestIdsAtSend: ReadonlyArray<string>,
): boolean {
  return approvals.some(
    (approval) =>
      approval.responseCapability === "live" && !requestIdsAtSend.includes(approval.requestId),
  );
}

export interface ApprovalSendLine {
  readonly text: string;
  /** Sending now answers or refuses something, so the line stands out and offers the queue. */
  readonly warns: boolean;
}

/** The card's line about Send, or null when a send leaves the requests alone. */
export function approvalSendLine(
  effect: ApprovalSendEffect,
  hasDraft: boolean,
  resolve: M = mSource,
): ApprovalSendLine | null {
  switch (effect.kind) {
    case "none":
      return null;
    case "queue":
      return { text: resolve(msg("Your message waits until you answer.")), warns: false };
    case "decline": {
      const count = effect.approvals.length;
      if (count === 1) {
        return hasDraft
          ? { text: resolve(msg("Sending declines this.")), warns: true }
          : { text: resolve(msg("Sending a message declines this.")), warns: false };
      }
      if (count === 2) {
        return hasDraft
          ? { text: resolve(msg("Sending declines both.")), warns: true }
          : { text: resolve(msg("Sending a message declines both.")), warns: false };
      }
      return hasDraft
        ? { text: resolve(msg`Sending declines all ${{ count }}.`), warns: true }
        : { text: resolve(msg`Sending a message declines all ${{ count }}.`), warns: false };
    }
    case "feedback": {
      if (hasDraft && effect.blocked) {
        return { text: resolve(msg("Remove attachments to send this as feedback.")), warns: true };
      }
      const count = effect.othersWaiting;
      if (count === 0) {
        return hasDraft
          ? { text: resolve(msg("Sending declines this and tells the agent why.")), warns: true }
          : {
              text: resolve(msg("Sending a message declines this and tells the agent why.")),
              warns: false,
            };
      }
      const rest = resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} more keeps waiting.`,
            other: part`${{ count }} more keep waiting.`,
          },
        )}`,
      );
      return hasDraft
        ? {
            text: resolve(msg`Sending declines this one and tells the agent why. ${{ rest }}`),
            warns: true,
          }
        : {
            text: resolve(
              msg`Sending a message declines this one and tells the agent why. ${{ rest }}`,
            ),
            warns: false,
          };
    }
  }
}

export interface ApprovalChoice {
  readonly decision: ProviderApprovalDecision;
  readonly label: string;
  readonly warning?: string;
}

export interface ApprovalChoices {
  readonly decline: ApprovalChoice | null;
  readonly approve: ApprovalChoice | null;
  /** Wider permissions and stopping the turn, in the order the provider gave them. */
  readonly more: ReadonlyArray<ApprovalChoice>;
}

// For providers that send no options. Their `cancel` also ends the turn, so it says so.
const DEFAULT_APPROVAL_CHOICES = [
  {
    decision: "accept",
    label: msg({ context: "verb, response to an approval request" })`Approve`,
  },
  {
    decision: "decline",
    label: msg({ context: "verb, response to an approval request" })`Decline`,
  },
  { decision: "acceptForSession", label: msg("Always allow this session") },
  { decision: "cancel", label: msg("Decline and stop the turn") },
] as const;

/** Every card's answers: Decline, Approve, then the rest. A provider's own labels stay as sent. */
export function groupApprovalOptions(
  options: ReadonlyArray<ProviderApprovalOption> | undefined,
  /** Whether this connection may save a rule that outlives the session. */
  canRemember: boolean,
  resolve: M = mSource,
): ApprovalChoices {
  const choices = options
    ? options
        .filter((option) => option.scope !== "project" || canRemember)
        .map((option): ApprovalChoice => ({
          decision: option.decision,
          label: option.scope === "project" ? resolve(PROJECT_APPROVAL_LABEL) : option.label,
          ...(option.warning === undefined ? {} : { warning: option.warning }),
        }))
    : DEFAULT_APPROVAL_CHOICES.map(({ decision, label }): ApprovalChoice => ({
        decision,
        label: resolve(label),
      }));
  return {
    decline: choices.find((choice) => choice.decision === "decline") ?? null,
    approve: choices.find((choice) => choice.decision === "accept") ?? null,
    more: choices.filter((choice) => choice.decision !== "decline" && choice.decision !== "accept"),
  };
}

/** The question a card asks, in place of the provider's name for the kind of request. */
export function approvalTitle(
  approval: Pick<ThreadPendingApproval, "requestKind" | "appName" | "pushHooks">,
  resolve: M = mSource,
): string {
  if (approval.pushHooks) return resolve(PUSH_HOOKS_APPROVAL_QUESTION);
  switch (approval.requestKind) {
    case "command":
      return resolve(msg("Run this command?"));
    case "file-change":
      return resolve(msg("Make this file change?"));
    case "file-read":
      return resolve(msg("Read this file?"));
    case "permission":
      return resolve(msg("Allow this action?"));
    case "mcp-elicitation":
      return approval.appName
        ? resolve(msg`Allow this request from ${{ appName: approval.appName }}?`)
        : resolve(msg("Allow this app request?"));
  }
}

/**
 * Whether a request is what holds this item up. Codex, Claude and ACP agents give both the same
 * native id; for the others nothing matches, so callers must not name a command.
 */
export function approvalGatesItem(
  approval: Pick<ThreadPendingApproval, "nativeItemRef">,
  item: Pick<OrchestrationV2TurnItem, "type" | "nativeItemRef">,
): boolean {
  const ref = approval.nativeItemRef;
  return (
    ref?.nativeId != null &&
    item.type !== "approval_request" &&
    item.nativeItemRef?.nativeId === ref.nativeId &&
    item.nativeItemRef.driver === ref.driver
  );
}

export type WaitingFor = "approval" | "question";

// A request with no run, such as one from a Claude background subagent, leaves the agent free to
// go on. Until its item loads the run is unknown, and the request counts.
const blocksRun = (
  request: { readonly responseCapability: string; readonly runId?: RunId | null },
  activeRunId: RunId | null,
) =>
  request.responseCapability === "live" &&
  request.runId !== null &&
  (request.runId === undefined || activeRunId === null || request.runId === activeRunId);

/** What the active run has stopped for, or null while the agent can still go on. */
export function waitingForUser(
  requests: PendingThreadRequests,
  activeRunId: RunId | null,
): WaitingFor | null {
  if (requests.approvals.some((approval) => blocksRun(approval, activeRunId))) return "approval";
  return requests.userInputs.some((question) => blocksRun(question, activeRunId))
    ? "question"
    : null;
}

/**
 * True when someone answered `requestId` first. The server refuses a closed request with this
 * text and no code (`dispatchRuntimeRequestRespond`), so only this function reads it.
 */
export function isRequestAlreadyAnswered(
  result: AtomCommandResult<unknown, unknown>,
  requestId: RuntimeRequestId,
): boolean {
  if (result._tag !== "Failure") return false;
  const failure = squashAtomCommandFailure(result);
  return (
    failure instanceof Error && failure.message === `Runtime request ${requestId} is resolved.`
  );
}

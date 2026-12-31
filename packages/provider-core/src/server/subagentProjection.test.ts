// packages/provider-core/src/server/subagentProjection.test.ts
// checks subagent result reporting for declined approvals and empty results

import { assert, describe, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@456code/contracts/baseSchemas";
import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2Run,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
} from "@456code/contracts/orchestrationV2";
import { ProviderInstanceId } from "@456code/contracts/providerInstance";
import * as DateTime from "effect/DateTime";

import {
  DECLINED_APPROVAL_EMPTY_CHILD_RESULT_MESSAGE,
  EMPTY_CHILD_RESULT_MESSAGE,
  isEmptySubagentResult,
  makeSubagentConversationArtifacts,
  SUBAGENT_RESULT_TURN_ITEM_TYPES,
  subagentResultForRun,
  withExecutedModelNote,
} from "./subagentProjection.ts";

const threadId = ThreadId.make("thread:subagent-declined");
const providerInstanceId = ProviderInstanceId.make("antigravity");
const providerThreadId = ProviderThreadId.make("provider-thread:subagent-declined");
const t0 = DateTime.makeUnsafe("2026-12-22T10:00:00.000Z");
const t1 = DateTime.makeUnsafe("2026-12-22T10:01:00.000Z");
const t2 = DateTime.makeUnsafe("2026-12-22T10:02:00.000Z");

function makeRun(
  id: string,
  ordinal: number,
  overrides: Partial<OrchestrationV2Run> = {},
): OrchestrationV2Run {
  return {
    id: RunId.make(id),
    threadId,
    ordinal,
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gemini-4-neon" },
    providerThreadId,
    userMessageId: MessageId.make(`prompt-${id}`),
    rootNodeId: NodeId.make(`root-${id}`),
    activeAttemptId: RunAttemptId.make(`attempt-${id}`),
    status: "completed",
    requestedAt: t0,
    startedAt: ordinal === 1 ? t0 : t1,
    completedAt: ordinal === 1 ? t1 : t2,
    checkpointId: null,
    contextHandoffId: null,
    ...overrides,
  };
}

function makeApprovalItem(
  run: OrchestrationV2Run,
  status: OrchestrationV2TurnItem["status"],
  requestId = RuntimeRequestId.make(`req-${run.id}`),
  nodeId = NodeId.make(`approval-node-${run.id}`),
): Extract<OrchestrationV2TurnItem, { readonly type: "approval_request" }> {
  return {
    id: TurnItemId.make(`approval-item-${run.id}`),
    threadId,
    runId: run.id,
    nodeId,
    providerThreadId,
    providerTurnId: ProviderTurnId.make(`turn-${run.id}`),
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status,
    title: null,
    startedAt: t1,
    completedAt: t2,
    updatedAt: t2,
    type: "approval_request",
    requestId,
    requestKind: "command",
  };
}

function makeDeclinedRequest(
  overrides: Partial<OrchestrationV2RuntimeRequest> = {},
): OrchestrationV2RuntimeRequest {
  return {
    id: RuntimeRequestId.make("req-declined"),
    nodeId: NodeId.make("approval-node-declined"),
    providerTurnId: null,
    nativeRequestRef: null,
    kind: "command",
    status: "resolved",
    responseCapability: { type: "message" },
    createdAt: t1,
    resolvedAt: t2,
    decision: "decline",
    ...overrides,
  };
}

describe("subagentResultForRun declined approvals", () => {
  it("reports a declined-approval empty completion and does not substitute an earlier run's report", () => {
    const earlier = makeRun("run-earlier", 1);
    const run = makeRun("run-declined", 2);
    const earlierReport = makeSubagentConversationArtifacts({
      messageId: MessageId.make("earlier-msg"),
      turnItemId: TurnItemId.make("earlier-item"),
      threadId,
      rootNodeId: earlier.rootNodeId!,
      providerThreadId,
      providerTurnId: null,
      nativeItemRef: null,
      role: "assistant",
      text: "EARLIER-REPORT",
      ordinal: 1,
      now: t1,
    });
    const approvalNodeId = NodeId.make("approval-node");
    const requestId = RuntimeRequestId.make("req-1");
    const approvalItem = makeApprovalItem(run, "cancelled", requestId, approvalNodeId);

    // Matched via runtimeRequests by nodeId
    const byNode = subagentResultForRun(
      {
        runs: [earlier, run],
        messages: [{ ...earlierReport.message, runId: earlier.id }],
        turnItems: [{ ...earlierReport.turnItem, runId: earlier.id }, approvalItem],
        providerTurns: [],
        runtimeRequests: [makeDeclinedRequest({ id: requestId, nodeId: approvalNodeId })],
      },
      run,
    );
    assert.strictEqual(byNode.text, DECLINED_APPROVAL_EMPTY_CHILD_RESULT_MESSAGE);
    assert.isNull(byNode.messageId);
    assert.isNull(byNode.turnItemId);

    // Matched via runtimeRequests by providerTurnId without approval turn items
    const providerTurnId = ProviderTurnId.make("turn-run-declined");
    const providerTurn: OrchestrationV2ProviderTurn = {
      id: providerTurnId,
      providerThreadId,
      nodeId: run.rootNodeId!,
      runAttemptId: run.activeAttemptId,
      nativeTurnRef: null,
      ordinal: 1,
      status: "completed",
      startedAt: t1,
      completedAt: t2,
    };
    const byTurn = subagentResultForRun(
      {
        runs: [earlier, run],
        messages: [{ ...earlierReport.message, runId: earlier.id }],
        turnItems: [{ ...earlierReport.turnItem, runId: earlier.id }],
        providerTurns: [providerTurn],
        runtimeRequests: [makeDeclinedRequest({ providerTurnId })],
      },
      run,
    );
    assert.strictEqual(byTurn.text, DECLINED_APPROVAL_EMPTY_CHILD_RESULT_MESSAGE);

    // Fallback when runtimeRequests is omitted (as in Orchestrator and OrchestratorMcpService)
    assert.include(SUBAGENT_RESULT_TURN_ITEM_TYPES, "approval_request");
    const byFallback = subagentResultForRun(
      {
        runs: [earlier, run],
        messages: [{ ...earlierReport.message, runId: earlier.id }],
        turnItems: [{ ...earlierReport.turnItem, runId: earlier.id }, approvalItem],
        providerTurns: [],
      },
      run,
    );
    assert.strictEqual(byFallback.text, DECLINED_APPROVAL_EMPTY_CHILD_RESULT_MESSAGE);

    // An approved request on a silent run still falls back to the earlier report
    const approvedItem = makeApprovalItem(run, "completed", requestId, approvalNodeId);
    const approved = subagentResultForRun(
      {
        runs: [earlier, run],
        messages: [{ ...earlierReport.message, runId: earlier.id }],
        turnItems: [{ ...earlierReport.turnItem, runId: earlier.id }, approvedItem],
        providerTurns: [],
      },
      run,
    );
    assert.strictEqual(approved.text, "EARLIER-REPORT");
  });

  it("keeps real assistant text after a denial and does not misclassify interrupted runs", () => {
    const run = makeRun("run-answered", 1);
    const approvalItem = makeApprovalItem(run, "cancelled");
    const reply = makeSubagentConversationArtifacts({
      messageId: MessageId.make("reply-msg"),
      turnItemId: TurnItemId.make("reply-item"),
      threadId,
      rootNodeId: run.rootNodeId!,
      providerThreadId,
      providerTurnId: null,
      nativeItemRef: null,
      role: "assistant",
      text: "Skipped the command after approval was declined.",
      ordinal: 2,
      now: t2,
    });
    const answered = subagentResultForRun(
      {
        messages: [{ ...reply.message, runId: run.id }],
        turnItems: [approvalItem, { ...reply.turnItem, runId: run.id }],
        providerTurns: [],
        runtimeRequests: [
          makeDeclinedRequest({ id: approvalItem.requestId, nodeId: approvalItem.nodeId! }),
        ],
      },
      run,
    );
    assert.strictEqual(answered.text, "Skipped the command after approval was declined.");
    assert.strictEqual(answered.messageId, reply.message.id);

    const interrupted = subagentResultForRun(
      {
        messages: [],
        turnItems: [approvalItem],
        providerTurns: [],
        runtimeRequests: [
          makeDeclinedRequest({ id: approvalItem.requestId, nodeId: approvalItem.nodeId! }),
        ],
      },
      { ...run, status: "interrupted" },
    );
    assert.strictEqual(interrupted.text, "Child task ended with status interrupted.");
  });
});

describe("isEmptySubagentResult", () => {
  it("matches empty and declined-empty messages with or without an executed-model note", () => {
    assert.isTrue(isEmptySubagentResult(null));
    assert.isTrue(isEmptySubagentResult(undefined));
    assert.isTrue(isEmptySubagentResult("   "));
    assert.isTrue(isEmptySubagentResult(EMPTY_CHILD_RESULT_MESSAGE));
    assert.isTrue(isEmptySubagentResult(DECLINED_APPROVAL_EMPTY_CHILD_RESULT_MESSAGE));
    assert.isTrue(
      isEmptySubagentResult(
        withExecutedModelNote(EMPTY_CHILD_RESULT_MESSAGE, "gemini-4-neon", "gemini-4-pro"),
      ),
    );
    assert.isTrue(
      isEmptySubagentResult(
        withExecutedModelNote(
          DECLINED_APPROVAL_EMPTY_CHILD_RESULT_MESSAGE,
          "gemini-4-neon",
          "gemini-4-pro",
        ),
      ),
    );
    assert.isFalse(isEmptySubagentResult("Real assistant answer."));
    assert.isFalse(
      isEmptySubagentResult(
        withExecutedModelNote("Real assistant answer.", "gemini-4-neon", "gemini-4-pro"),
      ),
    );
    assert.isFalse(isEmptySubagentResult(`Quoted: ${EMPTY_CHILD_RESULT_MESSAGE}`));
  });
});

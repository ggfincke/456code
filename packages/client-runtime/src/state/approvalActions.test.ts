// packages/client-runtime/src/state/approvalActions.test.ts
// checks what a send does to requests that are waiting for approval

import { RuntimeRequestId } from "@456code/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { approvalArrivedSince, approvalSendEffect, approvalSendLine } from "./approvalActions.ts";
import type { ThreadPendingApproval } from "./threadRequests.ts";

const request = (
  id: string,
  extra: Partial<ThreadPendingApproval> = {},
): ThreadPendingApproval => ({
  requestId: RuntimeRequestId.make(id),
  requestKind: "command",
  createdAt: "2026-12-31T00:00:00Z",
  responseCapability: "live",
  ...extra,
});
const first = request("first", { supportsFeedback: true });
const second = request("second", { supportsFeedback: true });
const send = (extra: Partial<Parameters<typeof approvalSendEffect>[0]> = {}) =>
  approvalSendEffect({
    approvals: [first, second],
    heldRequestIds: new Set(),
    shownRequestId: first.requestId,
    queues: false,
    hasAttachments: false,
    ...extra,
  });

describe("sending while requests wait", () => {
  it("never declines anything when the message queues", () => {
    const effect = send({ queues: true });
    expect(effect).toEqual({ kind: "queue" });
    expect(approvalSendLine(effect, true)?.text).toBe("Your message waits until you answer.");
  });

  it("sends feedback to the request on screen, and holds it back with attachments", () => {
    const effect = send({ shownRequestId: second.requestId });
    expect(effect).toEqual({ kind: "feedback", target: second, blocked: false, othersWaiting: 1 });
    expect(approvalSendLine(effect, true)?.text).toBe(
      "Sending declines this one and tells the agent why. 1 more keeps waiting.",
    );
    expect(send({ hasAttachments: true })).toMatchObject({ kind: "feedback", blocked: true });
  });

  it("leaves out requests held while typing and ones that can't be answered", () => {
    const plain = request("plain");
    const gone = request("gone", { responseCapability: "not_resumable" });
    const effect = send({
      approvals: [plain, second, gone],
      heldRequestIds: new Set([second.requestId]),
      shownRequestId: plain.requestId,
    });
    expect(effect).toEqual({ kind: "decline", approvals: [plain] });
    expect(send({ approvals: [gone], shownRequestId: gone.requestId })).toEqual({ kind: "none" });
  });

  it("stops for a request that arrives after Send", () => {
    const atSend = [first.requestId];
    expect(approvalArrivedSince([first], atSend)).toBe(false);
    expect(approvalArrivedSince([first, second], atSend)).toBe(true);
  });
});

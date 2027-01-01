// apps/mobile/src/features/threads/pending-request-response.ts
// keeps a request from being answered twice before its removal reaches the phone

import type {
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "@456code/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import * as Predicate from "effect/Predicate";
import { useRef, useState } from "react";

import { appAtomRegistry } from "../../state/atom-registry";
import { readEnvironmentScope } from "../../state/session";
import { readThreadIsCurrent, useThreadIsCurrent } from "../../state/thread-freshness";
import { environmentThreadDetails } from "../../state/threads";

/** The cards are keyed by request. A refusal or a local validation failure leaves it open. */
export function usePendingRequestResponse(
  thread: ScopedThreadRef | null,
  request: ThreadPendingApproval | ThreadPendingUserInput,
) {
  const current = useThreadIsCurrent(thread);
  const locked = useRef(false);
  const [sent, setSent] = useState(false);
  const send = async (respond: () => Promise<unknown>) => {
    if (
      locked.current ||
      !thread ||
      !readThreadIsCurrent(thread) ||
      !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    // a native menu can outlive the request, or its live answer can become a follow-up
    const pending = appAtomRegistry.get(environmentThreadDetails.pendingRequestsAtom(thread));
    const requests = "questions" in request ? pending?.userInputs : pending?.approvals;
    const latest = requests?.find((entry) => entry.requestId === request.requestId);
    if (!latest || latest.responseCapability !== request.responseCapability) return;
    locked.current = true;
    try {
      locked.current = Predicate.isTagged(await respond(), "Success");
    } catch (error) {
      locked.current = false;
      throw error;
    }
    if (locked.current) setSent(true);
  };
  return { current, sent, send };
}

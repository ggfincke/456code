import type { ThreadId } from "@456code/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES,
  type OrchestrationV2ThreadShell,
} from "@456code/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@456code/contracts/orchestratorMcp";
import type { PreviewSessionSnapshot } from "@456code/contracts/preview";
import { backgroundWorkHoldsCompletion } from "@456code/shared/orchestrationV2PendingBackgroundWork";
import * as Effect from "effect/Effect";

import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Preview from "../../../preview/Manager.ts";
import { assertSameLink } from "../../linkOrigin.ts";
import { requireThreadMcpCapability } from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";
import { assertTargetWithinLimits, loadCaller, unavailable } from "../../threadAccess.ts";
import { PreviewControlsToolkit } from "./tools.ts";

const BUSY_SHELL_STATUSES: ReadonlySet<OrchestrationV2ThreadShell["status"]> = new Set(
  ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES,
);

// Uniform failure so non-subagent and missing ids do not reveal what exists.
const subagentNotFound = () =>
  new OrchestratorMcpFailure({
    code: "thread_not_found",
    message: "Subagent thread was not found.",
  });

const loadDirectSubagent = Effect.fn("PreviewControlsToolkit.loadDirectSubagent")(function* (
  threads: Pick<ThreadManagement.ThreadManagementService["Service"], "getThreadShell">,
  callerThreadId: ThreadId,
  childThreadId: ThreadId,
) {
  const child = yield* threads.getThreadShell(childThreadId).pipe(Effect.mapError(unavailable));
  if (
    child === null ||
    child.deletedAt !== null ||
    child.lineage.parentThreadId !== callerThreadId ||
    child.lineage.relationshipToParent !== "subagent" ||
    child.lineage.sideChat === true
  ) {
    return yield* subagentNotFound();
  }
  return child;
});

const assertChildIdle = (child: OrchestrationV2ThreadShell) =>
  child.activeRunId === null &&
  (child.activityRunStatus ?? null) === null &&
  child.handoffBlocked !== true &&
  !BUSY_SHELL_STATUSES.has(child.status) &&
  !backgroundWorkHoldsCompletion(child.pendingBackgroundTasks ?? [])
    ? Effect.void
    : Effect.fail(
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The subagent is still working. Wait for it to finish before closing its tab.",
        }),
      );

const assertCloseableSubagentTab = (tab: PreviewSessionSnapshot | undefined) => {
  if (tab === undefined) {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "Preview tab was not found in that subagent thread.",
      }),
    );
  }
  if (tab.runtime !== "server") {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "Only server preview tabs can be closed for a subagent.",
      }),
    );
  }
  if (!tab.automationOwner) {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "This tab has no agent owner. Ask the user to close it in the browser panel.",
      }),
    );
  }
  if (tab.needsHuman !== undefined) {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "This tab waits for the user. Only the user or that subagent can close it.",
      }),
    );
  }
  return Effect.void;
};

const access = Effect.gen(function* () {
  const scope = yield* requireThreadMcpCapability("preview");
  return { scope, manager: yield* Preview.PreviewManager };
});

export const layer = McpToolAccess.toLayer(PreviewControlsToolkit, {
  t3_preview_list: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { scope, manager } = yield* access;
      const targetThreadId =
        input.threadId === undefined || input.threadId === scope.thread.threadId
          ? scope.thread.threadId
          : (yield* loadDirectSubagent(
              yield* ThreadManagement.ThreadManagementService,
              scope.thread.threadId,
              input.threadId,
            )).id;
      const result = yield* manager.list({ threadId: targetThreadId });
      const start = input.cursor ?? 0;
      const end = start + (input.limit ?? 20);
      return {
        ...result,
        sessions: result.sessions.slice(start, end),
        nextCursor: end < result.sessions.length ? end : null,
      };
    }),
  ),
  t3_preview_close: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { scope, manager } = yield* access;
      if (input.threadId === undefined || input.threadId === scope.thread.threadId) {
        const { sessions } = yield* manager.list({ threadId: scope.thread.threadId });
        const tab = sessions.find((session) => session.tabId === input.tabId);
        if (tab === undefined) return {};
        if (tab.runtime === "server") {
          const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
          yield* broker.invoke({ scope, operation: "close", input: {}, tabId: input.tabId });
          return {};
        }
        // Agents only ever open server tabs.
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "This tab belongs to the user's local desktop app. Ask the user to close it there.",
        });
      }
      const childThreadId = input.threadId;
      const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
      const caller = yield* loadCaller();
      // Fresh reads right before closing; taking ThreadCommandExecutor could stall the child.
      const child = yield* loadDirectSubagent(caller.threads, scope.thread.threadId, childThreadId);
      yield* assertTargetWithinLimits(caller.limits, child, caller.scope.client);
      yield* assertSameLink(caller, child);
      yield* assertChildIdle(child);
      const { sessions } = yield* manager.list({ threadId: childThreadId });
      yield* assertCloseableSubagentTab(sessions.find((session) => session.tabId === input.tabId));
      yield* broker.invoke({
        scope: { ...scope, thread: { ...scope.thread, threadId: childThreadId } },
        operation: "close",
        input: { [PreviewAutomationBroker.leftoverClose]: true },
        tabId: input.tabId,
        updateCurrentTab: false,
      });
      return {};
    }),
  ),
});

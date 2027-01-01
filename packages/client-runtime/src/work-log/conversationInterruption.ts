// packages/client-runtime/src/work-log/conversationInterruption.ts
// says what ended a run early, from what the server recorded about it

import {
  RUN_STOPPED_BY_PROVIDER_REASON,
  RUN_STOPPED_BY_USER_REASON,
  type OrchestrationV2TurnItem,
} from "@456code/contracts/orchestrationV2";
import { mSource, msg, type M } from "gt-i18n";

/** `unknown` is any other stop, such as one an agent asked for. Its own row shows the reason. */
export type RunInterruptionCause = "user" | "provider" | "shutdown" | "unknown";

// The item id is the only mark that sets recovery's notice apart from other system notices.
const SERVER_RECOVERY_ID_SUFFIX = ":signal:server-recovery";

/**
 * What ended the run this item belongs to, or null when the item doesn't show that it ended early.
 * A stop request never does: the run can still finish on its own before the stop lands.
 */
export function turnItemInterruptionCause(
  item: OrchestrationV2TurnItem,
  userRequested = false,
): RunInterruptionCause | null {
  if (item.type === "system_notice") {
    return item.id.endsWith(SERVER_RECOVERY_ID_SUFFIX) ? "shutdown" : null;
  }
  // A cancelled result belongs to workspace preparation, which every client hides.
  if (item.type !== "run_interrupt_result" || item.status === "cancelled") return null;
  switch (item.message) {
    case "Force stopped by user":
    case RUN_STOPPED_BY_USER_REASON:
      return "user";
    case "Stopped to send a new message":
    case "Stopped to apply /goal":
    case "Run interrupted before provider start":
      return userRequested ? "user" : "unknown";
    case RUN_STOPPED_BY_PROVIDER_REASON:
      return "provider";
    default:
      return "unknown";
  }
}

/** The label of an interrupted run's fold. `duration` is already formatted. */
export function interruptedRunLabel(
  cause: RunInterruptionCause,
  duration: string | null,
  resolve: M = mSource,
): string {
  switch (cause) {
    case "user":
      return duration
        ? resolve(msg`You stopped after ${{ duration }}`)
        : resolve(msg("You stopped this response"));
    case "provider":
      return duration
        ? resolve(msg`Stopped by the provider after ${{ duration }}`)
        : resolve(msg("Stopped by the provider"));
    // No duration: a run found dead at startup ends when the server came back, not when it died.
    case "shutdown":
      return resolve(msg("Interrupted when the server went down"));
    case "unknown":
      return duration
        ? resolve(msg`Interrupted after ${{ duration }}`)
        : resolve(msg("Interrupted"));
  }
}

// apps/web/src/fincke/crossCheckAvailability.ts
// checks whether a thread can start a cross-check and explains why not
import { hasCrossCheckableRun } from "@456code/client-runtime/cross-check";
import type { OrchestrationV2Run } from "@456code/contracts/orchestrationV2";
import { orchestrationV2WorktreePending } from "@456code/shared/orchestrationV2ThreadError";
import { mSource, msg } from "gt-react";

import type { MessageResolver } from "../i18n/messages";

export type CrossCheckUnavailableReason =
  | "embedded"
  | "side-chat"
  | "subagent"
  | "unsupported"
  | "read-only"
  | "worktree-pending"
  | "no-finished-turn";

export interface CrossCheckAvailabilityInput {
  readonly embedded?: boolean;
  readonly canOperateThread?: boolean;
  readonly isServerThread?: boolean;
  readonly isSideChat?: boolean;
  readonly isSubagent?: boolean;
  readonly supportsCrossCheck: boolean;
  readonly worktreePath: string | null;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
}

const REASON_MESSAGES: Record<CrossCheckUnavailableReason, string> = {
  embedded: msg("Return to the main thread to start a cross-check."),
  "side-chat": msg("Side chats cannot start a cross-check."),
  subagent: msg("Subagent threads cannot start a cross-check."),
  unsupported: msg("Update this environment's 456code server to use cross-check."),
  "read-only": msg("This connection cannot start a cross-check."),
  "worktree-pending": msg("Available once the thread's worktree is set up."),
  "no-finished-turn": msg("Needs a finished turn in this thread."),
};

export function crossCheckUnavailableReason(
  input: CrossCheckAvailabilityInput,
): CrossCheckUnavailableReason | null {
  if (input.embedded) return "embedded";
  if (input.isSideChat) return "side-chat";
  if (input.isSubagent) return "subagent";
  if (!input.supportsCrossCheck) return "unsupported";
  if (input.canOperateThread === false) return "read-only";
  if (input.isServerThread === false) return "no-finished-turn";
  if (orchestrationV2WorktreePending(input.worktreePath, input.runs)) return "worktree-pending";
  if (!hasCrossCheckableRun(input.runs)) return "no-finished-turn";
  return null;
}

export function crossCheckUnavailableText(
  reason: CrossCheckUnavailableReason,
  resolve: MessageResolver = mSource,
): string {
  return resolve(REASON_MESSAGES[reason]);
}

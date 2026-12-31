// apps/mobile/src/fincke/crossCheckOffered.ts
// whether the selected thread can start a cross-check
import { hasCrossCheckableRun } from "@456code/client-runtime/cross-check";
import type { OrchestrationV2Run } from "@456code/contracts/orchestrationV2";
import { orchestrationV2WorktreePending } from "@456code/shared/orchestrationV2ThreadError";

import type { useThreadSelection } from "../state/use-thread-selection";

type ThreadSelection = ReturnType<typeof useThreadSelection>;

// a fork would promote a side chat, & a server w/o the capability drops the prompt
export function crossCheckOffered(
  selection: Pick<
    ThreadSelection,
    "selectedThread" | "selectedThreadCreation" | "selectedEnvironmentRuntime"
  >,
  runs?: ReadonlyArray<OrchestrationV2Run>,
): boolean {
  const thread = selection.selectedThread;
  return (
    thread !== null &&
    selection.selectedThreadCreation === null &&
    selection.selectedEnvironmentRuntime?.serverConfig?.environment.capabilities.crossCheck ===
      true &&
    thread.lineage.sideChat !== true &&
    thread.lineage.relationshipToParent !== "subagent" &&
    (runs === undefined ||
      (!orchestrationV2WorktreePending(thread.worktreePath ?? null, runs) &&
        hasCrossCheckableRun(runs)))
  );
}

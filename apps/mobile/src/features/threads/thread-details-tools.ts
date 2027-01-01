// apps/mobile/src/features/threads/thread-details-tools.ts
// the thread tools the details strip offers inside the inspector
import type { AppSymbolName } from "../../components/ui/AppSymbol";

export type ThreadDetailsToolKey = "details" | "files" | "terminal" | "browser" | "changes";

export interface ThreadDetailsTool {
  readonly key: ThreadDetailsToolKey;
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}

/** A request the thread behind the inspector sheet is waiting on. */
export type ThreadWaitingRequest = "approval" | "question";

/** Whether the thread's own folder is known, so nothing reads or commits the project's instead. */
export type ThreadFolderState = "ready" | "loading" | "making-worktree";

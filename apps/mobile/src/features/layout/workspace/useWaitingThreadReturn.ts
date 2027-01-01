// apps/mobile/src/features/layout/workspace/useWaitingThreadReturn.ts
// the next thread waiting on the user, from wherever the list & its badge are out of sight

import type { EnvironmentThreadShell } from "@456code/client-runtime/state/shell";
import { useAtomValue } from "@effect/atom-react";

import { waitingThreadsAtom } from "../../../fincke/threads-tab-badge";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { useSidebarRowThreadKey } from "../../threads/useSidebarRowThreadKey";
import { useSelectWorkspaceDetail } from "./useSelectWorkspaceDetail";

export interface WaitingThreadReturn {
  /** How many threads besides the open one wait on the user. */
  readonly count: number;
  /** The one `open` shows: the next after the open thread, longest wait first, then around. */
  readonly next: EnvironmentThreadShell;
  /** Selects it as its list row would, so folding & Back behave the same. */
  readonly open: () => void;
}

const threadKey = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(thread.environmentId, thread.id);

/** Null while no other thread waits. `openThreadKey` is the thread on screen, if there is one. */
export function useWaitingThreadReturn(openThreadKey: string | null): WaitingThreadReturn | null {
  const waiting = useAtomValue(waitingThreadsAtom);
  // a subagent's request is listed under its parent, so an open subagent stands for that row
  const openRowKey = useSidebarRowThreadKey(openThreadKey);
  const selectDetail = useSelectWorkspaceDetail();
  const openIndex = waiting.findIndex((thread) => threadKey(thread) === openRowKey);
  const count = waiting.length - (openIndex < 0 ? 0 : 1);
  const next = waiting[(openIndex + 1) % waiting.length];
  if (count === 0 || next === undefined) return null;
  return {
    count,
    next,
    open: () =>
      selectDetail({
        name: "Thread",
        params: { environmentId: next.environmentId, threadId: next.id },
      }),
  };
}

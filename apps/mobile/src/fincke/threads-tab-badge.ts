// apps/mobile/src/fincke/threads-tab-badge.ts
// how many threads wait on the user, for the badge on the threads tab

import { deadlineStore } from "@456code/client-runtime/clock";
import {
  filterVisibleThreadListThreads,
  nextSnoozeWakeAfter,
} from "@456code/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@456code/client-runtime/state/thread-settled";
import { resolveThreadNeedsYouTier } from "@456code/client-runtime/state/thread-status";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react-native";

import { WORKSPACE_TAB_LABELS } from "../features/layout/workspace/navigation-tabs";
import { environmentThreadShells } from "../state/threads";

const waitingThreadCountAtom = Atom.make((get) => {
  // a subagent's request already shows on its parent, so only listed threads count
  const requests = filterVisibleThreadListThreads(
    get(environmentThreadShells.quietThreadShellsAtom),
    { delegatedUnderParent: get(environmentThreadShells.delegatedUnderParentAtom) },
  ).filter(
    (thread) =>
      thread.settledOverride !== "settled" && resolveThreadNeedsYouTier(thread, null) === "request",
  );
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  // a snooze that runs out changes no summary, so the clock has to bring its thread back
  const wakeAt = nextSnoozeWakeAfter(requests, nowMs);
  if (wakeAt !== null) {
    get.addFinalizer(deadlineStore(wakeAt).subscribe(() => get.refreshSelf()));
  }
  return requests.filter((thread) => !effectiveSnoozed(thread, { now })).length;
}).pipe(Atom.withLabel("mobile-waiting-thread-count"));

/** The threads tab's badge and spoken name while something waits on the user, else null. */
export function useThreadsTabBadge() {
  const count = useAtomValue(waitingThreadCountAtom);
  const gt = useGT();
  const m = useMessages();
  if (count === 0) return null;
  const tab = m(WORKSPACE_TAB_LABELS.threads);
  return {
    value: count > 99 ? "99+" : String(count),
    label: gt`${{ tab }}, ${{ count: String(count) }} waiting for you`,
  };
}

// apps/web/src/components/pullRequest/pullRequestAgents.ts
// finds the loaded threads that work on a pull request, without asking the host
import { arrayElementsEqual, threadKey } from "@456code/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@456code/client-runtime/state/shell";
import {
  threadPullRequestKeyOf,
  threadPullRequestsOf,
  visibleThreadPullRequests,
} from "@456code/client-runtime/thread-pull-requests";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";

import { environmentThreadShells } from "~/state/threads";

const NO_AGENTS: ReadonlyArray<EnvironmentThreadShell> = Object.freeze([]);

/** The key `usePullRequestAgents` takes. */
export const pullRequestAgentsKey = (pullRequest: {
  readonly host: string;
  readonly repository: string;
  readonly number: number;
  readonly url?: string;
}) => threadPullRequestKeyOf(pullRequest);

const isSettled = (thread: EnvironmentThreadShell) =>
  thread.settledOverride === "settled" ||
  (thread.settledOverride === null && thread.settledAt !== null);

// one pass over the threads serves every row in the list.
const agentsByPullRequestAtom = Atom.make((get) => {
  const hidden = get(environmentThreadShells.hiddenThreadKeysAtom);
  const agents = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of get(environmentThreadShells.quietThreadShellsAtom)) {
    if (thread.archivedAt !== null || thread.lineage.relationshipToParent === "subagent") continue;
    const links = visibleThreadPullRequests(threadPullRequestsOf(thread));
    if (links.length === 0) continue;
    if (hidden.has(threadKey({ environmentId: thread.environmentId, threadId: thread.id }))) {
      continue;
    }
    for (const key of new Set(links.map(threadPullRequestKeyOf))) {
      const held = agents.get(key);
      if (held === undefined) agents.set(key, [thread]);
      else held.push(thread);
    }
  }
  return agents;
}).pipe(Atom.withLabel("web-pull-request-agents"));

const pullRequestAgentsAtom = Atom.family((key: string) =>
  Atom.make((get) => get(agentsByPullRequestAtom).get(key) ?? NO_AGENTS).pipe(
    Atom.withEquality(arrayElementsEqual<EnvironmentThreadShell>),
    Atom.withLabel(`web-pull-request-agents:${key}`),
  ),
);

/** Open threads linked to a pull request, on any machine. Leaves out ones this app hasn't loaded. */
export function usePullRequestAgents(key: string): ReadonlyArray<EnvironmentThreadShell> {
  return useAtomValue(pullRequestAgentsAtom(key));
}

const needsYou = (thread: EnvironmentThreadShell) =>
  thread.hasPendingApprovals || thread.hasPendingUserInput;

/** The one whose status says most about the pull request. */
export function leadPullRequestAgent(
  agents: ReadonlyArray<EnvironmentThreadShell>,
): EnvironmentThreadShell | null {
  return (
    agents.find(needsYou) ??
    agents.find((thread) => thread.latestRun?.status === "running") ??
    agents.find((thread) => !isSettled(thread)) ??
    agents[0] ??
    null
  );
}

/** A loaded thread in the shape the host's own list of linked threads has. */
export const linkedThreadOf = (thread: EnvironmentThreadShell) => ({
  id: thread.id,
  projectId: thread.projectId,
  title: thread.title,
  archivedAt: thread.archivedAt,
  settled: isSettled(thread),
});

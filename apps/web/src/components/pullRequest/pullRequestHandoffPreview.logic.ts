// apps/web/src/components/pullRequest/pullRequestHandoffPreview.logic.ts
// decides where a pull request task may go & what a new thread for it would use
import type { ThreadId } from "@456code/contracts/baseSchemas";
import type { VcsRef } from "@456code/contracts/git";

import type { PullRequestAgentSelectionInput } from "./PullRequestCodeTab";
import {
  resolvePullRequestFixTarget,
  type PullRequestChatSubject,
  type PullRequestFinding,
  type PullRequestLinkedThread,
} from "./pullRequestDetail.logic";

/** A task waiting for its destination. Nothing is written, drafted or checked out before that. */
export type PullRequestHandoffRequest =
  | { readonly kind: "finding"; readonly finding: PullRequestFinding }
  | { readonly kind: "findings"; readonly checksOnly?: boolean }
  | { readonly kind: "conflicts" }
  | {
      readonly kind: "lines";
      readonly selection: PullRequestAgentSelectionInput;
      readonly keepGuide: boolean;
    }
  | { readonly kind: "comment"; readonly subject: PullRequestChatSubject };

/** Questions & remarks start a plain thread; fixes need the pull request's branch checked out. */
export const pullRequestHandoffChecksOut = (request: PullRequestHandoffRequest) =>
  request.kind !== "lines" && request.kind !== "comment";

/** Where the branch is checked out already, as far as the local refs say. */
export type PullRequestCheckout =
  | { readonly kind: "project" }
  | { readonly kind: "worktree"; readonly path: string };

export type PullRequestHandoffDestination =
  /** The message box next to the panel. */
  | { readonly kind: "beside" }
  | { readonly kind: "thread"; readonly thread: PullRequestLinkedThread }
  | { readonly kind: "new"; readonly mode: "worktree" | "local" | "none" };

export function pullRequestHandoffDestinationKey(destination: PullRequestHandoffDestination) {
  return destination.kind === "thread" ? `thread:${destination.thread.id}` : destination.kind;
}

/** A fork's branch gets another local name, so only a branch of this repository is looked up. */
export function resolvePullRequestCheckout(
  refs: ReadonlyArray<Pick<VcsRef, "name" | "isRemote" | "current" | "worktreePath">>,
  pullRequest: {
    readonly repository: string;
    readonly headBranch: string;
    readonly headRepositoryNameWithOwner?: string | null | undefined;
  },
  checkoutRoot: string,
): PullRequestCheckout | null {
  const headRepository = pullRequest.headRepositoryNameWithOwner;
  if (headRepository && headRepository.toLowerCase() !== pullRequest.repository.toLowerCase()) {
    return null;
  }
  const branch = refs.find((ref) => ref.isRemote !== true && ref.name === pullRequest.headBranch);
  if (branch === undefined) return null;
  if (branch.current || branch.worktreePath === checkoutRoot) return { kind: "project" };
  return branch.worktreePath === null ? null : { kind: "worktree", path: branch.worktreePath };
}

/** The host's linked threads, then the loaded ones it left out. Never an archived one. */
export function pullRequestHandoffThreads(input: {
  readonly linked: ReadonlyArray<PullRequestLinkedThread>;
  readonly loaded: ReadonlyArray<PullRequestLinkedThread>;
  /** The thread whose message box is beside the panel, which is its own choice. */
  readonly besideThreadId: ThreadId | null;
}): ReadonlyArray<PullRequestLinkedThread> {
  const byId = new Map<ThreadId, PullRequestLinkedThread>();
  for (const thread of [...input.linked, ...input.loaded]) {
    if (thread.archivedAt !== null || thread.id === input.besideThreadId) continue;
    if (!byId.has(thread.id)) byId.set(thread.id, thread);
  }
  return [...byId.values()].toSorted(
    (left, right) => Number(left.settled === true) - Number(right.settled === true),
  );
}

export function pullRequestHandoffDestinations(input: {
  readonly request: PullRequestHandoffRequest;
  readonly hasComposerBeside: boolean;
  /** Null until they are read. */
  readonly threads: ReadonlyArray<PullRequestLinkedThread> | null;
  readonly canWriteToThreads: boolean;
  /** Whether this connection may check the branch out for a new thread. */
  readonly canPrepareCheckout: boolean;
  readonly checkout: PullRequestCheckout | null;
}): ReadonlyArray<PullRequestHandoffDestination> {
  const checksOut = pullRequestHandoffChecksOut(input.request);
  return [
    ...(input.hasComposerBeside ? [{ kind: "beside" } as const] : []),
    ...(input.canWriteToThreads
      ? (input.threads ?? []).map((thread) => ({ kind: "thread", thread }) as const)
      : []),
    ...(!checksOut
      ? [{ kind: "new", mode: "none" } as const]
      : input.canPrepareCheckout
        ? [
            {
              kind: "new",
              // the server refuses a worktree for a branch the project itself is on.
              mode: input.checkout?.kind === "project" ? "local" : "worktree",
            } as const,
          ]
        : []),
  ];
}

/** The destination to start on, or null where the user has to pick between several. */
export function defaultPullRequestHandoffDestination(
  destinations: ReadonlyArray<PullRequestHandoffDestination>,
  threads: ReadonlyArray<PullRequestLinkedThread> | null,
): string | null {
  const offered = new Set(destinations.map(pullRequestHandoffDestinationKey));
  const target = resolvePullRequestFixTarget({
    hasComposerBeside: offered.has("beside"),
    linkedThreads: threads,
  });
  if (target.kind === "choose") return null;
  const key = target.kind === "thread" ? `thread:${target.thread.id}` : target.kind;
  return offered.has(key) ? key : null;
}

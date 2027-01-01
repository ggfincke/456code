// apps/web/src/components/pullRequest/usePullRequestHandoffPreview.ts
// holds a pull request task until the user confirms where it goes
import { scopeThreadRef } from "@456code/client-runtime/environment";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import { executeAtomQuery, isAtomCommandInterrupted } from "@456code/client-runtime/state/runtime";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { msg, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import type { DraftId } from "~/composerDraftStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readThreadShell } from "~/state/entities";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { vcsEnvironment } from "~/state/vcs";

import { isOpenLinkedThread, type PullRequestLinkedThread } from "./pullRequestDetail.logic";
import { linkedThreadOf, pullRequestAgentsKey, usePullRequestAgents } from "./pullRequestAgents";
import type {
  PullRequestHandoffPreview,
  PullRequestHandoffSubject,
} from "./PullRequestHandoffDialog";
import {
  defaultPullRequestHandoffDestination,
  pullRequestHandoffChecksOut,
  pullRequestHandoffDestinations,
  pullRequestHandoffThreads,
  resolvePullRequestCheckout,
  type PullRequestHandoffDestination,
  type PullRequestHandoffRequest,
} from "./pullRequestHandoffPreview.logic";

// a read on a lost connection waits for it to come back.
const THREAD_CHECK_TIMEOUT_MS = 15_000;

/** The host's answer about which threads are linked. */
export interface PullRequestHandoffLinkedThreads {
  readonly enabled: boolean;
  readonly target: Parameters<typeof pullRequestEnvironment.linkedThreadsUncached>[0] | null;
  readonly threads: ReadonlyArray<PullRequestLinkedThread> | null;
  readonly error: string | null;
  readonly refresh: () => void;
}

interface PendingHandoff {
  readonly scopeKey: string;
  readonly request: PullRequestHandoffRequest;
  /** Null until the user picks, which leaves the default one selected. */
  readonly picked: string | null;
  readonly checking: boolean;
  readonly error: string | null;
}

export function usePullRequestHandoffPreview({
  scopeKey,
  environmentId,
  actingEnvironmentId,
  subject,
  composerTarget,
  linked,
  checkoutRoot,
  canPrepareWorktree,
  canOperateThread,
}: {
  /** Names the pull request on screen; another one drops a task still waiting. */
  scopeKey: string;
  environmentId: EnvironmentId;
  /** The machine a new thread starts on. Linked threads are only offered on their own. */
  actingEnvironmentId: EnvironmentId;
  subject: (PullRequestHandoffSubject & { readonly url: string }) | null;
  /** The message box beside the panel. */
  composerTarget: ScopedThreadRef | DraftId | null;
  linked: PullRequestHandoffLinkedThreads;
  checkoutRoot: string | null;
  canPrepareWorktree: boolean;
  canOperateThread: boolean;
}) {
  const resolve = useMessages();
  const [pending, setPending] = useState<PendingHandoff | null>(null);
  const checkRef = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts a thread check still running when the pull request changes or the panel unmounts
  useEffect(
    () => () => {
      checkRef.current?.abort(new DOMException(`Left ${scopeKey}`, "AbortError"));
      checkRef.current = null;
    },
    [scopeKey],
  );

  const host = subject && sourceControlClients.parseChangeRequestUrl(subject.url)?.link.host;
  const agents = usePullRequestAgents(
    subject && host ? pullRequestAgentsKey({ ...subject, host }) : "",
  );
  const sameMachine = actingEnvironmentId === environmentId;
  const reading = linked.enabled && linked.threads === null;
  const threads = sameMachine
    ? pullRequestHandoffThreads({
        linked: linked.threads ?? [],
        loaded: agents.filter((agent) => agent.environmentId === environmentId).map(linkedThreadOf),
        besideThreadId:
          typeof composerTarget === "object" && composerTarget !== null
            ? composerTarget.threadId
            : null,
      })
    : [];
  const canPrepareCheckout = canPrepareWorktree && checkoutRoot !== null;
  const canStart =
    composerTarget !== null || canPrepareCheckout || (canOperateThread && threads.length > 0);

  const current = pending?.scopeKey === scopeKey ? pending : null;
  if (pending !== null && current === null) setPending(null);
  const readsCheckout =
    current !== null &&
    subject !== null &&
    canPrepareCheckout &&
    pullRequestHandoffChecksOut(current.request);
  const refsQuery = useEnvironmentQuery(
    readsCheckout
      ? vcsEnvironment.listRefs({
          environmentId: actingEnvironmentId,
          input: { cwd: checkoutRoot, query: subject.headBranch, refKind: "local" },
        })
      : null,
  );
  const checkout = !readsCheckout
    ? null
    : refsQuery.data !== null
      ? resolvePullRequestCheckout(refsQuery.data.refs, subject, checkoutRoot)
      : refsQuery.error === null
        ? undefined
        : null;

  const preview = ((): PullRequestHandoffPreview | null => {
    if (current === null) return null;
    const destinations = pullRequestHandoffDestinations({
      request: current.request,
      hasComposerBeside: composerTarget !== null,
      threads,
      canWriteToThreads: canOperateThread,
      canPrepareCheckout,
      checkout: checkout ?? null,
    });
    return {
      request: current.request,
      destinations,
      // a pick that is no longer offered stays empty, so it never turns into another thread.
      selected:
        current.picked ??
        defaultPullRequestHandoffDestination(destinations, sameMachine && reading ? null : threads),
      checkout,
      threadsNotice: !sameMachine || !reading ? null : linked.error === null ? "loading" : "failed",
      checking: current.checking,
      error: current.error,
    };
  })();

  const open = (request: PullRequestHandoffRequest) =>
    setPending({ scopeKey, request, picked: null, checking: false, error: null });

  const select = (picked: string) => setPending((held) => held && { ...held, picked, error: null });

  const cancel = () => {
    checkRef.current?.abort();
    checkRef.current = null;
    setPending(null);
  };

  /** Why this thread can't take the task now, or null. Undefined once the check was called off. */
  const threadRefusal = async (thread: PullRequestLinkedThread) => {
    const gone = resolve(msg("That thread is archived or no longer linked. Choose another one."));
    const isLinked = linked.threads?.some((entry) => entry.id === thread.id) === true;
    if (!isLinked || linked.target === null) {
      const shell = readThreadShell(scopeThreadRef(environmentId, thread.id));
      return shell === null || shell.archivedAt !== null ? gone : null;
    }
    const controller = new AbortController();
    checkRef.current = controller;
    const fetched = await executeAtomQuery(
      appAtomRegistry,
      pullRequestEnvironment.linkedThreadsUncached(linked.target),
      {
        refresh: true,
        reportFailure: false,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(THREAD_CHECK_TIMEOUT_MS)]),
      },
    );
    if (checkRef.current === controller) checkRef.current = null;
    if (controller.signal.aborted) return undefined;
    if (fetched._tag !== "Success") {
      return isAtomCommandInterrupted(fetched)
        ? resolve(msg("Could not load the linked threads. Try again."))
        : formatEnvironmentQueryError(fetched.cause, resolve);
    }
    if (isOpenLinkedThread(fetched.value.threads, thread.id)) return null;
    linked.refresh();
    return gone;
  };

  /** Closes the preview & returns the task, or keeps it open & returns null. */
  const confirm = async (
    destination: PullRequestHandoffDestination,
  ): Promise<PullRequestHandoffRequest | null> => {
    if (current === null || current.checking) return null;
    if (destination.kind === "thread") {
      const key = `thread:${destination.thread.id}`;
      setPending({ ...current, picked: key, checking: true, error: null });
      const refusal = await threadRefusal(destination.thread);
      if (refusal === undefined) return null;
      if (refusal !== null) {
        setPending((held) => held && { ...held, checking: false, error: refusal });
        return null;
      }
    }
    setPending(null);
    return current.request;
  };

  return { canStart, preview, open, select, cancel, confirm };
}

// apps/mobile/src/features/pull-requests/usePullRequestThreads.ts
// find visible linked threads and stage confirmed agent tasks in the composer
import { errorDisplayMessage } from "@456code/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
import { visibleLinkedThreads } from "@456code/client-runtime/state/threads";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages, useGT, select } from "gt-react-native";
import { settlePromise, squashAtomCommandFailure } from "@456code/client-runtime/state/runtime";
import * as Dialog from "../../components/ui/Dialog";
import {
  StackActions,
  useNavigation,
  useNavigationState,
  useRoute,
} from "@react-navigation/native";
import { threadPullRequestLinkMode } from "@456code/client-runtime/thread-pull-request-compatibility";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
} from "@456code/contracts/auth";
import { ThreadId } from "@456code/contracts/baseSchemas";
import type {
  PullRequestDetail,
  PullRequestLinkedThreadsResult,
} from "@456code/contracts/pullRequest";
import { formatComposerContextReference } from "@456code/shared/composerContextReferences";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { normalizeThreadPullRequestKey } from "@456code/client-runtime/thread-pull-requests";
import { useLayoutEffect, useRef, useState } from "react";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useOpenThread } from "../threads/thread-inspector-navigation";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { environmentThreadShells } from "../../state/threads";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { confirmPullRequestHandoff } from "./pull-request-handoff";
import {
  createNewTaskDraft,
  getComposerDraftSnapshot,
  insertComposerDraftContext,
  setComposerDraftText,
  updateComposerDraftSettings,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { usePullRequestConnected } from "./usePullRequestConnected";
import { pullRequestTarget, type PullRequestParams } from "./usePullRequestDiff";
import {
  appendPullRequestAgentPrompt,
  pullRequestAgentPrompt,
  pullRequestComposerContext,
  type PullRequestAgentTask,
} from "@456code/client-runtime/pull-request-agent-tasks";

type LinkedThread = PullRequestLinkedThreadsResult["threads"][number];

export function usePullRequestLinkedThreads(
  params: PullRequestParams,
  pr: PullRequestDetail | null,
) {
  const target = pullRequestTarget(params);
  const config = useEnvironmentServerConfig(target.environmentId);
  const supported = threadPullRequestLinkMode(config?.environment.capabilities) === "multiple";
  const parsed = pr ? sourceControlClients.parseChangeRequestUrl(pr.url)?.link : undefined;
  const reference = {
    ...target,
    input: { ...target.input, ...(parsed ? normalizeThreadPullRequestKey(parsed) : {}) },
  };
  const key = JSON.stringify(reference);
  const route = useRoute();
  // The iOS synthetic workspace parent's focus differs from the visible detail's focus.
  const focused = useNavigationState((state) => state.routes[state.index]?.key === route.key);
  const relations = useEnvironmentQuery(
    pr && supported && focused ? composerPullRequests.linkedThreads(reference) : null,
  );
  const [lastRelations, setLastRelations] = useState({ key, data: relations.data });
  if (relations.data && (lastRelations.key !== key || relations.data !== lastRelations.data))
    setLastRelations({ key, data: relations.data });
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const hidingAnywhere = useAtomValue(environmentThreadShells.anyEnvironmentHidingAtom);
  const loadedThreadRefs = useAtomValue(
    environmentThreadShells.environmentThreadRefsAtom(target.environmentId),
  );
  const threads = visibleLinkedThreads(
    (relations.data ?? (lastRelations.key === key ? lastRelations.data : null))?.threads ?? [],
    target.environmentId,
    loadedThreadRefs,
    hiddenKeys,
    hidingAnywhere,
  );
  return { relations, threads, key, reference, supported, focused, config };
}

export function usePullRequestThreads(
  params: PullRequestParams,
  pr: PullRequestDetail | null,
  filePath?: string,
) {
  const m = useMessages();
  const target = pullRequestTarget(params);
  const { relations, threads, key, reference, supported, focused, config } =
    usePullRequestLinkedThreads(params, pr);
  const connected = usePullRequestConnected(params.environmentId);
  const canOperate = useEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope);
  const canAsk = !connected || canOperate;
  const canCheckout = useEnvironmentScope(target.environmentId, AuthSourceControlWriteScope);
  const navigation = useNavigation();
  const gt = useGT();
  const pending = useRef<AbortController | null>(null);
  const readLinks = useAtomQueryRunner(composerPullRequests.linkedThreadsUncached, {
    refresh: true,
    reportFailure: false,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidate native alert callbacks when the selected request or its head changes
  useLayoutEffect(
    () => () => {
      pending.current?.abort({
        key,
        focused,
        connected,
        head: pr?.headSha,
        branch: pr?.headBranch,
        state: pr?.state,
      });
    },
    [key, focused, connected, pr?.headSha, pr?.headBranch, pr?.state],
  );
  const previousPrompts = useRef(new Map<string, string>());
  const openExistingThread = useOpenThread();
  const openThread = (thread: LinkedThread) => {
    openExistingThread({ environmentId: params.environmentId, threadId: thread.id });
  };
  const openThreadRoute = (destination: ReactNavigation.RootParamList["Thread"]) => {
    navigation.dispatch(StackActions.push("Thread", destination));
  };
  const [busy, setBusy] = useState(false);
  const ask = async (thread?: LinkedThread, task: PullRequestAgentTask = "ask") => {
    if (!pr || !canAsk || pending.current) return;
    const terminology = sourceControlClients.get(pr.provider).changeRequest;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setBusy(true);
    const result = await settlePromise(async () => {
      if (connected && !thread && !canCheckout)
        throw new Error(
          gt`Starting work from this ${select(
            { term: changeRequestTermKind(terminology) },
            {
              mr: "MR",
              cr: "change request",
              other: "PR",
            },
          )} requires source control write access.`,
        );
      const handoff =
        !thread || task === "feedback" || task === "conflicts"
          ? await confirmPullRequestHandoff({
              environmentId: target.environmentId,
              pr,
              thread,
              connected,
              signal,
              resolve: m,
            })
          : { workspace: undefined };
      if (!handoff || signal.aborted) return;
      if (thread && connected && supported) {
        const linked = await readLinks(reference, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        });
        if (linked._tag === "Failure") throw squashAtomCommandFailure(linked);
        if (!linked.value.threads.some((entry) => entry.id === thread.id && !entry.archivedAt)) {
          relations.refresh();
          throw new Error(gt`That thread is archived or no longer linked. Choose another thread.`);
        }
      }
      await waitForComposerDraftsLoaded();
      if (signal.aborted) return;
      if (
        connected &&
        (!readEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope) ||
          (!thread && !readEnvironmentScope(target.environmentId, AuthSourceControlWriteScope)))
      ) {
        throw new Error(gt`Your permissions changed. Choose another destination.`);
      }
      const draftKey = thread
        ? scopedThreadKey(target.environmentId, ThreadId.make(thread.id))
        : createNewTaskDraft({
            environmentId: target.environmentId,
            projectId: pr.projectId,
          });
      if (handoff.workspace)
        updateComposerDraftSettings(draftKey, {
          workspaceSelection: handoff.workspace,
        });
      const context = pullRequestComposerContext(
        {
          number: pr.number,
          title: pr.title,
          url: pr.url,
          headBranch: pr.headBranch,
          baseBranch: pr.baseBranch,
          state: pr.state,
          isDraft: pr.isDraft,
        },
        uuidv4(),
        filePath,
      );
      const draft = getComposerDraftSnapshot(draftKey);
      const attached = draft.context?.records.some(
        (record) =>
          record.kind === "review-comment" &&
          "pullRequest" in record &&
          record.pullRequest?.url === pr.url &&
          record.filePath === context.filePath,
      );
      if (
        !attached &&
        !insertComposerDraftContext(
          draftKey,
          {
            text: `${formatComposerContextReference(context)} `,
            context: { version: 1, records: [context] },
          },
          { text: draft.text, start: draft.text.length, end: draft.text.length },
        )
      )
        throw new Error(gt`Remove some context from this thread's draft, then try again.`);
      const withContext = getComposerDraftSnapshot(draftKey);
      setComposerDraftText(
        draftKey,
        appendPullRequestAgentPrompt(
          withContext.text,
          task,
          terminology,
          previousPrompts.current.get(draftKey),
        ),
      );
      previousPrompts.current.set(draftKey, pullRequestAgentPrompt(task, terminology));
      if (thread) openThread(thread);
      else
        openThreadRoute({
          draft: { draftId: draftKey, title: gt`Ask about #${{ number: pr.number }}` },
        });
    });
    pending.current = null;
    setBusy(false);
    if (!signal.aborted && AsyncResult.isFailure(result)) {
      const cause = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Couldn't open a thread`,
        cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : gt`Try again.`,
      );
    }
  };
  return {
    ...relations,
    threads,
    canAsk,
    canCreate: canAsk && (!connected || canCheckout),
    canWatch: config?.environment.capabilities.threadPullRequestWatch === true,
    busy,
    ask,
    openThread,
  };
}

// apps/mobile/src/features/pull-requests/pull-request-handoff.ts
// resolve the checkout on the owning host before touching a composer
import { findProjectForChangeRequest } from "@456code/client-runtime/change-request-links";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import { runAtomCommand, squashAtomCommandFailure } from "@456code/client-runtime/state/runtime";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type {
  PullRequestDetail,
  PullRequestLinkedThreadsResult,
} from "@456code/contracts/pullRequest";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import type { MessageResolver } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { readThreadShell } from "../../state/entities";
import { environmentProjects } from "../../state/projects";
import type { ComposerDraftWorkspaceSelection } from "../../state/use-composer-drafts";
import { vcsEnvironment } from "../../state/vcs";
import { workspaceConnections } from "../../state/workspace";

type LinkedThread = PullRequestLinkedThreadsResult["threads"][number];

async function checkedOutPath(
  environmentId: EnvironmentId,
  pr: PullRequestDetail,
  signal: AbortSignal,
) {
  let cursor: number | undefined;
  for (;;) {
    const response = await runAtomCommand(
      appAtomRegistry,
      vcsEnvironment.readRefs,
      {
        environmentId,
        input: {
          cwd: pr.workspaceRoot,
          query: pr.headBranch.slice(0, 256),
          refKind: "local",
          ...(cursor === undefined ? { refresh: true } : { cursor }),
        },
      },
      { reportFailure: false, signal },
    );
    if (response._tag === "Failure") throw squashAtomCommandFailure(response);
    const branch = response.value.refs.find((ref) => !ref.isRemote && ref.name === pr.headBranch);
    if (branch?.current) return pr.workspaceRoot;
    if (branch?.worktreePath)
      return response.value.isAtRepositoryRoot ? branch.worktreePath : undefined;
    if (branch || response.value.nextCursor === null) return null;
    cursor = response.value.nextCursor;
  }
}

export async function confirmPullRequestHandoff(input: {
  readonly environmentId: EnvironmentId;
  readonly pr: PullRequestDetail;
  readonly thread: LinkedThread | undefined;
  readonly connected: boolean;
  readonly signal: AbortSignal;
  readonly resolve: MessageResolver;
}): Promise<{ workspace?: ComposerDraftWorkspaceSelection } | null> {
  const { environmentId, pr, thread, connected, signal, resolve: m } = input;
  const environment = appAtomRegistry
    .get(workspaceConnections.environmentsAtom)
    .find((item) => item.environmentId === environmentId);
  const project = appAtomRegistry.get(
    environmentProjects.projectAtom({
      environmentId,
      projectId: thread?.projectId ?? pr.projectId,
    }),
  );
  const host = environment?.environmentLabel ?? environmentId;
  const head = pr.headRepositoryNameWithOwner ?? pr.repository;
  const isFork = head.toLowerCase() !== pr.repository.toLowerCase();
  const subject = [
    `${pr.repository} #${pr.number}`,
    isFork ? `${head}:${pr.headBranch}` : pr.headBranch,
  ].join(" · ");
  let workspace: ComposerDraftWorkspaceSelection | undefined;
  let destination: string;
  let confirmText: string;
  if (thread) {
    const shell = readThreadShell({ environmentId, threadId: thread.id });
    destination = [
      thread.title || m(msg("Untitled thread")),
      shell?.branch,
      shell ? (shell.worktreePath ?? project?.workspaceRoot) : project?.title,
      m(msg("The agent may need a separate worktree if this thread uses another branch.")),
    ]
      .filter(Boolean)
      .join("\n");
    confirmText = m(msg("Reuse thread"));
  } else {
    const link = sourceControlClients.parseChangeRequestUrl(pr.url)?.link;
    if (
      !project ||
      project.workspaceRoot !== pr.workspaceRoot ||
      (link &&
        project.repositoryIdentity?.provider &&
        !findProjectForChangeRequest([project], link))
    ) {
      throw new Error(m(msg("Open this repository as a project before starting a new thread.")));
    }
    // a fork's same-named branch can be unrelated. only the host knows its local name.
    const path =
      connected && !isFork
        ? await checkedOutPath(
            environmentId,
            pr,
            AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
          )
        : undefined;
    // a reuse choice pins this checkout. a PR reference would let delivery create a different one.
    workspace = path
      ? {
          mode: "local",
          branch: pr.headBranch,
          worktreePath: path === pr.workspaceRoot ? null : path,
          startFromOrigin: false,
        }
      : {
          mode: "worktree",
          branch: pr.headBranch,
          worktreePath: null,
          startFromOrigin: false,
          pullRequestReference: pr.url,
        };
    destination = [
      project.title,
      path ?? project.workspaceRoot,
      path
        ? m(msg("Start a new thread in the current checkout as it is."))
        : path === undefined
          ? m(msg("When you send, the host will reuse a matching worktree or create one."))
          : m(
              msg(
                "When you send, the host will create a worktree unless a matching one is already available.",
              ),
            ),
    ].join("\n");
    confirmText = path ? m(msg("Reuse checkout")) : m(msg("Create worktree draft"));
  }
  if (signal.aborted) return null;
  const confirmed = await new Promise<boolean>((resolve) =>
    Dialog.alert(
      m(msg`Open draft on ${{ host }}?`),
      `${subject}\n\n${destination}`,
      [
        { text: m(msg("Cancel")), style: "cancel", onPress: () => resolve(false) },
        { text: confirmText, onPress: () => resolve(true) },
      ],
      { onDismiss: () => resolve(false) },
    ),
  );
  return confirmed && !signal.aborted ? (workspace ? { workspace } : {}) : null;
}

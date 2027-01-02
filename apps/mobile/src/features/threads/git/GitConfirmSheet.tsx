// apps/mobile/src/features/threads/git/GitConfirmSheet.tsx
// review the host checkout & the steps that will publish it before any write
import {
  resolveDefaultBranchActionDialogCopy,
  type DefaultBranchConfirmableAction,
} from "@456code/client-runtime/state/vcs";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import { resolveAutoFeatureBranchName } from "@456code/shared/git";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { T, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { SheetHeader } from "../../../components/ui/SheetHeader";
import { FitSheet } from "../../../components/ui/FitSheet";
import { SheetIntro } from "../../../components/ui/SheetIntro";
import { useSelectedThreadGitActions } from "../../../state/use-selected-thread-git-actions";
import { useSelectedThreadGitState } from "../../../state/use-selected-thread-git-state";
import { useSelectedThreadWorktree } from "../../../state/use-selected-thread-worktree";
import { useThreadSelection } from "../../../state/use-thread-selection";
import { useEnvironmentQuery } from "../../../state/query";
import {
  gitRepositoryTargetFromRoute,
  type GitRepositoryRouteParams,
} from "../../../state/thread-git-target";
import { vcsEnvironment } from "../../../state/vcs";
import { useReturnToThread } from "../thread-inspector-navigation";
import { SheetActionButton } from "./gitSheetComponents";
import { GitPublishFiles, useGitBranchFiles } from "./GitPublishFiles";

type GitConfirmSheetProps = StaticScreenProps<
  {
    readonly environmentId: string;
    readonly threadId: string;
    readonly confirmAction?: string;
  } & GitRepositoryRouteParams
>;

const CONFIRMABLE_ACTIONS: ReadonlyArray<DefaultBranchConfirmableAction> = [
  "push",
  "create_pr",
  "commit_push",
  "commit_push_pr",
];

export function GitConfirmSheet(props: GitConfirmSheetProps) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const returnToThread = useReturnToThread();
  const params = props.route.params;
  const { environmentId, threadId } = params;
  const repository = gitRepositoryTargetFromRoute(params);
  const gitActions = useSelectedThreadGitActions(repository);
  const { gitOperationLabel, selectedThreadBranches } = useSelectedThreadGitState(repository);
  const { selectedThread, selectedThreadProject } = useThreadSelection();
  const threadWorktree = useSelectedThreadWorktree();
  const cwd = repository?.cwd ?? threadWorktree.selectedThreadCwd;
  const currentThread =
    selectedThread?.environmentId === environmentId && selectedThread.id === threadId
      ? selectedThread
      : null;
  const action = CONFIRMABLE_ACTIONS.find((candidate) => candidate === params.confirmAction);
  const includesCommit = action === "commit_push" || action === "commit_push_pr";
  const createsRequest = action === "create_pr" || action === "commit_push_pr";
  const slim = useEnvironmentQuery(
    currentThread && cwd
      ? vcsEnvironment.status({ environmentId: currentThread.environmentId, input: { cwd } })
      : null,
  );
  const full = useEnvironmentQuery(
    includesCommit && currentThread && cwd
      ? vcsEnvironment.status({
          environmentId: currentThread.environmentId,
          input: { cwd, omitWorkingTreeFiles: false },
        })
      : null,
  );
  const status = slim.data;
  const branch = status?.refName;
  const reviewRefs = useEnvironmentQuery(
    branch && currentThread && cwd
      ? vcsEnvironment.listRefs({
          environmentId: currentThread.environmentId,
          input: { cwd, reviewBranch: branch, limit: 1 },
        })
      : null,
  );
  const publishTarget = reviewRefs.data?.publishTarget;
  const branchLabel = branch ?? gt`Detached HEAD`;
  const compareBranch =
    (status?.aheadCount ?? 0) > 0 ||
    action === "create_pr" ||
    (createsRequest && (status?.aheadOfDefaultCount ?? 0) > 0);
  const comparison = useGitBranchFiles({
    environmentId: currentThread?.environmentId ?? null,
    cwd,
    status: compareBranch ? status : null,
  });
  const identity = repository ? null : selectedThreadProject?.repositoryIdentity;
  const terminology = sourceControlClients.get(
    status?.sourceControlProvider?.kind ?? identity?.provider,
  ).changeRequest;
  const { shortLabel } = terminology;
  const files = full.data?.workingTree;
  const staleFiles =
    includesCommit &&
    (!files ||
      files.filesOmitted ||
      !files.files.length ||
      full.data?.refName !== branch ||
      full.data?.headSha !== status?.headSha ||
      (status?.workingTree.filesDigest !== undefined &&
        files.filesDigest !== undefined &&
        status.workingTree.filesDigest !== files.filesDigest));
  const revision =
    status && !staleFiles && !slim.isPending && !full.isPending
      ? JSON.stringify([
          cwd,
          branch,
          status.headSha,
          status.aheadCount,
          status.pr?.url,
          includesCommit ? status.workingTree.filesDigest : null,
          includesCommit ? files?.files : null,
        ])
      : null;
  const [reviewedRevision, setReviewedRevision] = useState(revision);
  if (reviewedRevision === null && revision !== null) setReviewedRevision(revision);
  const queryError = slim.error ?? full.error;
  const blockState: { readonly kind: "checking" | "problem"; readonly message: string } | null =
    !currentThread || !cwd || !action
      ? { kind: "problem", message: gt`Return to the thread and reopen this action.` }
      : !gitActions.canWriteSourceControl
        ? { kind: "problem", message: gt`This connection cannot change source control.` }
        : queryError
          ? { kind: "problem", message: queryError }
          : gitOperationLabel
            ? { kind: "problem", message: gitOperationLabel }
            : !status ||
                slim.isPending ||
                full.isPending ||
                comparison.pending ||
                // the ref list stays subscribed, so it is pending even once it has answered
                (reviewRefs.isPending && reviewRefs.data === null)
              ? { kind: "checking", message: gt`Checking the checkout…` }
              : !branch ||
                  !status.isRepo ||
                  !status.hasPrimaryRemote ||
                  status.behindCount > 0 ||
                  staleFiles ||
                  revision !== reviewedRevision ||
                  (createsRequest && status.pr?.state === "open")
                ? {
                    kind: "problem",
                    message: gt`The checkout changed. Refresh Git status and review the action again.`,
                  }
                : null;
  const defaultCopy =
    action && branch && status?.isDefaultRef
      ? resolveDefaultBranchActionDialogCopy(
          { action, branchName: branch, includesCommit, terminology },
          messages,
        )
      : null;
  const label =
    action === "commit_push_pr"
      ? gt`Commit, push & create ${{ shortLabel }}`
      : action === "commit_push"
        ? gt`Commit & push`
        : action === "create_pr"
          ? gt`Create ${{ shortLabel }}`
          : gt`Push commits`;
  const checkout = selectedThreadBranches.find((ref) => ref.name === branch);
  const upstream = checkout?.upstreamRef?.replace(/^refs\/remotes\//u, "");
  const destination = [
    status?.sourceControlProvider?.name,
    publishTarget
      ? `${publishTarget.remote}/${publishTarget.head}`
      : (upstream ??
        [checkout?.remoteName ?? identity?.locator.remoteName ?? gt`Configured remote`, branch]
          .filter(Boolean)
          .join(" · ")),
  ]
    .filter(Boolean)
    .join(" · ");
  const submitted = useRef(false);
  const publish = async (featureBranch: boolean) => {
    if (
      submitted.current ||
      blockState !== null ||
      !action ||
      !branch ||
      (featureBranch && !gitActions.canCreateFeatureBranch)
    )
      return;
    submitted.current = true;
    returnToThread({ environmentId, threadId });
    if (featureBranch && !includesCommit) {
      const branches = await gitActions.refreshSelectedThreadBranches();
      if (!branches) return;
      const name = resolveAutoFeatureBranchName(branches.map((ref) => ref.name));
      const created = await gitActions.onCreateSelectedThreadBranch(name);
      if (!created) return;
      await gitActions.onRunSelectedThreadGitAction({ action, expectedBranch: name });
      return;
    }
    await gitActions.onRunSelectedThreadGitAction({
      action,
      expectedBranch: branch,
      ...(featureBranch ? { featureBranch: true } : {}),
      ...(includesCommit && files ? { filePaths: files.files.map((file) => file.path) } : {}),
    });
  };

  return (
    <FitSheet
      header={
        <SheetHeader title={gt`Review before publishing`} onCancel={() => navigation.goBack()} />
      }
    >
      <SheetIntro
        title={defaultCopy?.title ?? label}
        description={
          defaultCopy?.description ??
          (includesCommit
            ? gt`The host will generate the commit message. A local commit can remain if a later step fails.`
            : gt`Uncommitted files stay in this checkout.`)
        }
      />
      {status && currentThread && cwd ? (
        <View className="gap-2">
          <Text className="font-t3-medium text-foreground">
            {publishTarget?.repository ??
              repository?.name ??
              identity?.displayName ??
              selectedThreadProject?.title}
          </Text>
          <Text selectable className="font-mono text-xs text-foreground-muted">
            {status.workingTree.rootPath ?? cwd}
          </Text>
          <Text className="text-sm text-foreground">{gt`Branch: ${{ name: branchLabel }}`}</Text>
          <Text className="text-sm text-foreground">{gt`Destination: ${{ destination }}`}</Text>
          {createsRequest ? (
            <Text className="text-sm text-foreground-muted">
              {publishTarget
                ? gt`Proposed target: ${{ branch: publishTarget.base }}`
                : gt`The host resolves the default branch when creating the ${{ shortLabel }}.`}
            </Text>
          ) : null}
          <Text className="text-sm font-t3-medium text-foreground">
            {[
              includesCommit ? gt`Commit locally` : null,
              action === "create_pr" ? gt`Push if needed` : gt`Push`,
              createsRequest ? gt`Create ${{ shortLabel }}` : null,
            ]
              .filter(Boolean)
              .join(" → ")}
          </Text>
          {includesCommit && !staleFiles && files ? (
            <GitPublishFiles title={gt`Files to commit`} files={files.files} />
          ) : null}
          {compareBranch && !comparison.pending ? (
            comparison.files && !comparison.error ? (
              <GitPublishFiles title={comparison.title} files={comparison.files} />
            ) : (
              <Text className="text-xs text-foreground-muted">{comparison.error}</Text>
            )
          ) : null}
        </View>
      ) : null}
      {blockState?.kind === "checking" ? (
        <View className="flex-row items-center gap-2">
          <AppActivityIndicator size="small" colorClassName="accent-foreground-muted" />
          <Text className="text-sm text-foreground-muted">{blockState.message}</Text>
        </View>
      ) : blockState ? (
        <Text accessibilityRole="alert" className="text-sm text-warning-foreground">
          {blockState.message}
        </Text>
      ) : null}
      <View className="gap-3">
        {revision !== null && reviewedRevision !== revision ? (
          <SheetActionButton
            icon="arrow.clockwise"
            label={gt`Review updated checkout`}
            onPress={() => setReviewedRevision(revision)}
          />
        ) : null}
        <SheetActionButton
          icon="arrow.right.circle"
          label={defaultCopy?.continueLabel ?? label}
          disabled={blockState !== null}
          onPress={() => void publish(false)}
        />
        {defaultCopy ? (
          <>
            <Text className="text-xs text-foreground-muted">
              <T>Choosing a new branch publishes that branch instead.</T>
            </Text>
            <SheetActionButton
              icon="arrow.branch"
              label={gt`Feature branch & continue`}
              disabled={!gitActions.canCreateFeatureBranch || blockState !== null}
              tone="primary"
              onPress={() => void publish(true)}
            />
          </>
        ) : null}
      </View>
    </FitSheet>
  );
}

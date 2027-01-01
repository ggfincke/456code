// apps/mobile/src/features/threads/git/useGitActionMenu.ts
// the git actions a thread's git sheet and details list share, w/ their disabled reasons
import {
  type GitActionRequestInput,
  buildMenuItems,
  getGitActionDisabledReason,
  requiresDefaultBranchConfirmation,
} from "@456code/client-runtime/state/vcs";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { VcsStatusResult } from "@456code/contracts/git";
import { useNavigation } from "@react-navigation/native";
import { select, useGT, useMessages } from "gt-react-native";
import { use } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { changeRequestTermKind } from "../../../lib/changeRequestTerm";
import { useOpenPullRequest } from "../../../native/useOpenPullRequest";
import {
  gitRepositoryRouteParams,
  type GitRepositoryTarget,
} from "../../../state/thread-git-target";
import { useSelectedThreadGitActions } from "../../../state/use-selected-thread-git-actions";
import { useSelectedThreadGitState } from "../../../state/use-selected-thread-git-state";
import { useThreadSelection } from "../../../state/use-thread-selection";
import { InspectorSheetContext } from "../../layout/workspace-inspector-sheet";

export function useGitActionMenu(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly gitStatus: VcsStatusResult | null;
  readonly presentation: "sheet" | "inspector";
  /** A tracked repository instead of the thread's own folder. */
  readonly repository?: GitRepositoryTarget | undefined;
}) {
  const { environmentId, threadId, gitStatus, presentation, repository } = input;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const closeInspectorSheet = use(InspectorSheetContext);
  const presentRoute = (present: () => void) =>
    closeInspectorSheet ? closeInspectorSheet(present) : present();
  const { selectedThread } = useThreadSelection();
  const navigateToPullRequest = useOpenPullRequest({
    replace: presentation === "sheet",
    context: selectedThread ?? undefined,
  });
  const openPullRequest = (url: string) =>
    closeInspectorSheet
      ? new Promise<boolean>((resolve) =>
          closeInspectorSheet(() => resolve(navigateToPullRequest(url))),
        )
      : navigateToPullRequest(url);
  const gitState = useSelectedThreadGitState(repository);
  const gitActions = useSelectedThreadGitActions(repository);
  const { canWriteSourceControl } = gitActions;
  const repositoryParams = gitRepositoryRouteParams(repository);
  const isRepo = gitStatus?.isRepo ?? true;
  const busy = gitState.gitOperationLabel !== null;
  const hasPrimaryRemote = gitStatus?.hasPrimaryRemote ?? false;
  const isDefaultRef = gitStatus?.isDefaultRef ?? false;

  const menuItems = isRepo ? buildMenuItems(gitStatus, busy, hasPrimaryRemote, m) : [];

  const menu = menuItems.map((item) => ({
    item: {
      ...item,
      disabled: item.disabled || (!canWriteSourceControl && item.kind !== "open_pr"),
    },
    disabledReason:
      !canWriteSourceControl && item.kind !== "open_pr"
        ? gt`This connection cannot change source control.`
        : getGitActionDisabledReason(
            {
              item,
              gitStatus,
              isBusy: busy,
              hasOriginRemote: hasPrimaryRemote,
            },
            m,
          ),
  }));

  const term = changeRequestTermKind(
    sourceControlClients.get(gitStatus?.sourceControlProvider?.kind).changeRequest,
  );

  const openExistingPr = async () => {
    const prUrl = gitStatus?.pr?.state === "open" ? gitStatus.pr.url : null;
    if (!prUrl) {
      Dialog.alert(
        gt`${select(
          { term },
          {
            mr: "No open MR",
            cr: "No open change request",
            other: "No open PR",
          },
        )}`,
        gt`${select(
          { term },
          {
            mr: "This branch does not have an open merge request.",
            cr: "This branch does not have an open change request.",
            other: "This branch does not have an open pull request.",
          },
        )}`,
      );
      return;
    }
    if (!(await openPullRequest(prUrl))) {
      Dialog.alert(
        gt`${select(
          { term },
          {
            mr: "Unable to open MR",
            cr: "Unable to open change request",
            other: "Unable to open PR",
          },
        )}`,
        gt`${select(
          { term },
          {
            mr: "The merge request could not be opened.",
            cr: "The change request could not be opened.",
            other: "The pull request could not be opened.",
          },
        )}`,
      );
    }
  };

  const runActionWithPrompt = async (input: GitActionRequestInput) => {
    if (!canWriteSourceControl) return;
    const confirmableAction =
      input.action === "push" ||
      input.action === "create_pr" ||
      input.action === "commit_push" ||
      input.action === "commit_push_pr"
        ? input.action
        : null;
    const branchName = gitStatus?.refName;
    if (
      branchName &&
      confirmableAction &&
      !input.featureBranch &&
      requiresDefaultBranchConfirmation(input.action, isDefaultRef)
    ) {
      presentRoute(() =>
        navigation.navigate("GitConfirm", {
          environmentId: String(environmentId),
          threadId: String(threadId),
          ...repositoryParams,
          confirmAction: confirmableAction,
        }),
      );
      return;
    }

    // Close a sheet so the thread shows the action's progress.
    if (presentation === "sheet") navigation.goBack();
    else closeInspectorSheet?.();
    await gitActions.onRunSelectedThreadGitAction(input);
  };

  const onPressMenuItem = async (item: (typeof menuItems)[number]) => {
    if (item.disabled) return;
    if (item.kind === "open_pr") {
      await openExistingPr();
      return;
    }
    if (!canWriteSourceControl) return;
    if (item.dialogAction === "commit") {
      presentRoute(() =>
        navigation.navigate("GitCommit", {
          environmentId: String(environmentId),
          threadId: String(threadId),
          ...repositoryParams,
        }),
      );
      return;
    }
    if (item.dialogAction === "push") {
      await runActionWithPrompt({ action: "push" });
      return;
    }
    if (item.dialogAction === "create_pr") {
      await runActionWithPrompt({ action: "create_pr" });
    }
  };

  return {
    menu,
    term,
    busy,
    gitActions,
    presentRoute,
    openPullRequest,
    onPressMenuItem,
  };
}

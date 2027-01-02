import type {
  GitActionProgressPhase,
  GitRunStackedActionResult,
  GitStackedAction,
  VcsStatusResult,
} from "@456code/contracts/git";
import type { PullRequestChangeBreakdown } from "@456code/contracts/pullRequest";
import type { ReviewDiffPreviewSource } from "@456code/contracts/review";
import { summarizeChangedFiles } from "@456code/shared/changedFileKind";
import { isTemporaryWorktreeBranch } from "@456code/shared/git";
import { mSource, msg, part, plural, select } from "gt-react";
import type { MessageResolver } from "../i18n/messages";
import { changeRequestTermKind } from "./pullRequest/changeRequestTerm";
import type { ChangeRequestTerminology } from "@456code/client-runtime/source-control-clients";
import {
  changeRequestTerminologyFor,
  type DefaultBranchActionDialogCopy,
  type DefaultBranchConfirmableAction,
  type GitActionIconName,
  type GitDialogAction,
  vcsActionLabelText,
} from "@456code/client-runtime/state/vcs";

export {
  requiresDefaultBranchConfirmation,
  type DefaultBranchConfirmableAction,
  type GitActionIconName,
} from "@456code/client-runtime/state/vcs";

export interface GitActionMenuItem {
  id: "commit" | "push" | "pr";
  label: string;
  disabled: boolean;
  icon: GitActionIconName;
  kind: "open_dialog";
  dialogAction?: GitDialogAction;
}

export interface GitQuickAction {
  label: string;
  disabled: boolean;
  kind: "run_action" | "run_pull" | "open_publish" | "show_hint";
  action?: GitStackedAction;
  hint?: string;
}

export interface GitActionProgressPresentation {
  readonly status: string;
  readonly output: string | null;
  readonly startedAtMs: number | null;
}

export interface GitActionResultToastTiming {
  readonly timeout: 0;
  readonly dismissAfterVisibleMs: number | null;
}

export const GIT_ACTION_SUCCESS_VISIBLE_MS = 10_000;

export function resolveGitActionResultToastTiming(
  type: "error" | "success",
): GitActionResultToastTiming {
  return {
    timeout: 0,
    dismissAfterVisibleMs: type === "success" ? GIT_ACTION_SUCCESS_VISIBLE_MS : null,
  };
}

export function resolveGitActionProgressPresentation(
  input: {
    readonly isRunning: boolean;
    readonly operation: string | null;
    readonly currentLabel: string | null;
    readonly hookName?: string | null;
    readonly lastOutputLine: string | null;
    readonly phaseStartedAtMs: number | null;
    readonly hookStartedAtMs: number | null;
  },
  resolve: MessageResolver = mSource,
): GitActionProgressPresentation | null {
  if (
    !input.isRunning ||
    (input.operation !== "run_change_request" && input.operation !== "pull")
  ) {
    return null;
  }

  const currentLabel = input.currentLabel?.trim();
  const output = input.lastOutputLine?.trim();
  const isPull = input.operation === "pull";
  return {
    status:
      currentLabel && currentLabel !== "Running source control action"
        ? (vcsActionLabelText({ currentLabel, hookName: input.hookName ?? null }, resolve) ??
          currentLabel)
        : isPull
          ? resolve(msg("Pulling latest changes..."))
          : resolve(msg("Starting source control action...")),
    output: !isPull && output ? output : null,
    startedAtMs: isPull
      ? input.phaseStartedAtMs
      : (input.hookStartedAtMs ?? input.phaseStartedAtMs),
  };
}

export function formatGitActionElapsed(
  startedAtMs: number | null,
  nowMs: number,
  resolve: MessageResolver = mSource,
): string | null {
  if (startedAtMs === null) {
    return null;
  }

  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1_000));
  if (elapsedSeconds < 60) {
    return resolve(msg`${{ seconds: elapsedSeconds }}s`);
  }

  const minutes = Math.floor(elapsedSeconds / 60);
  const seconds = elapsedSeconds % 60;
  return resolve(msg`${{ minutes }}m ${{ seconds }}s`);
}

export function buildMenuItems(
  gitStatus: VcsStatusResult | null,
  isBusy: boolean,
  hasPrimaryRemote = true,
  resolve: MessageResolver = mSource,
): GitActionMenuItem[] {
  if (!gitStatus) return [];
  const terminology = changeRequestTerminologyFor(gitStatus);

  const hasBranch = gitStatus.refName !== null;
  const hasChanges = gitStatus.hasWorkingTreeChanges;
  const hasOpenPr = gitStatus.pr?.state === "open";
  const isBehind = gitStatus.behindCount > 0;
  const hasDefaultBranchDelta = (gitStatus.aheadOfDefaultCount ?? gitStatus.aheadCount) > 0;
  const canCommit = !isBusy && hasChanges;
  const canPush = !isBusy && hasBranch && !isBehind && gitStatus.aheadCount > 0 && hasPrimaryRemote;
  const canCreatePr =
    !isBusy && hasBranch && !hasOpenPr && hasDefaultBranchDelta && !isBehind && hasPrimaryRemote;

  const commitItem: GitActionMenuItem = {
    id: "commit",
    label: resolve(msg({ context: "verb, git action" })`Commit`),
    disabled: !canCommit,
    icon: "commit",
    kind: "open_dialog",
    dialogAction: "commit",
  };

  if (!hasPrimaryRemote) {
    return [commitItem];
  }

  const pushItem: GitActionMenuItem = {
    id: "push",
    label: resolve(msg({ context: "verb, git action" })`Push`),
    disabled: !canPush,
    icon: "push",
    kind: "open_dialog",
    dialogAction: "push",
  };

  if (hasOpenPr) {
    return [commitItem, pushItem];
  }

  return [
    commitItem,
    pushItem,
    {
      id: "pr",
      label: resolve(
        msg`Create ${select(
          { term: changeRequestTermKind(terminology) },
          {
            mr: "MR",
            cr: "change request",
            other: "PR",
          },
        )}`,
      ),
      disabled: !canCreatePr,
      icon: "pr",
      kind: "open_dialog",
      dialogAction: "create_pr",
    },
  ];
}

export function getMenuActionDisabledReason(
  {
    item,
    gitStatus,
    isBusy,
    hasPrimaryRemote,
  }: {
    item: GitActionMenuItem;
    gitStatus: VcsStatusResult | null;
    isBusy: boolean;
    hasPrimaryRemote: boolean;
  },
  resolve: MessageResolver = mSource,
): string | null {
  if (!item.disabled) return null;
  if (isBusy) return resolve(msg("Git action in progress."));
  if (!gitStatus) return resolve(msg("Git status is unavailable."));

  const hasBranch = gitStatus.refName !== null;
  const hasChanges = gitStatus.hasWorkingTreeChanges;
  const isAhead = gitStatus.aheadCount > 0;
  const isBehind = gitStatus.behindCount > 0;
  const terminology = changeRequestTerminologyFor(gitStatus);

  if (item.id === "commit") {
    if (!hasChanges) {
      return resolve(msg("Worktree is clean. Make changes before committing."));
    }
    return resolve(msg("Commit is currently unavailable."));
  }

  if (item.id === "push") {
    if (!hasBranch) {
      return resolve(msg("Detached HEAD: check out a branch before pushing."));
    }
    if (isBehind) {
      return resolve(msg("Branch is behind upstream. Pull/rebase before pushing."));
    }
    if (!hasPrimaryRemote) {
      return resolve(msg('Add an "origin" remote before pushing.'));
    }
    if (!isAhead) {
      return resolve(msg("No local commits to push."));
    }
    return resolve(msg("Push is currently unavailable."));
  }

  if (!hasBranch) {
    return resolve(
      msg`Detached HEAD: check out a branch before creating a ${select(
        { term: changeRequestTermKind(terminology) },
        {
          mr: "merge request",
          cr: "change request",
          other: "pull request",
        },
      )}.`,
    );
  }
  if (!hasPrimaryRemote) {
    return resolve(
      msg`Add an "origin" remote before creating a ${select(
        { term: changeRequestTermKind(terminology) },
        {
          mr: "merge request",
          cr: "change request",
          other: "pull request",
        },
      )}.`,
    );
  }
  if ((gitStatus.aheadOfDefaultCount ?? gitStatus.aheadCount) <= 0) {
    return resolve(
      msg`No local commits to include in a ${select(
        { term: changeRequestTermKind(terminology) },
        {
          mr: "merge request",
          cr: "change request",
          other: "pull request",
        },
      )}.`,
    );
  }
  if (isBehind) {
    return resolve(
      msg`Branch is behind upstream. Pull/rebase before creating a ${select(
        { term: changeRequestTermKind(terminology) },
        {
          mr: "merge request",
          cr: "change request",
          other: "pull request",
        },
      )}.`,
    );
  }
  return resolve(
    msg`Create ${select(
      { term: changeRequestTermKind(terminology) },
      {
        mr: "merge request",
        cr: "change request",
        other: "pull request",
      },
    )} is currently unavailable.`,
  );
}

export function hasUsableGitMenuContent(input: {
  readonly menuItems: readonly GitActionMenuItem[];
  readonly canWriteSourceControl: boolean;
  readonly canPublishRepository: boolean;
  readonly hasNotice: boolean;
}): boolean {
  return (
    input.canPublishRepository ||
    input.hasNotice ||
    (input.canWriteSourceControl && input.menuItems.some((item) => !item.disabled))
  );
}

export function resolveQuickAction(
  gitStatus: VcsStatusResult | null,
  isBusy: boolean,
  isDefaultRef = false,
  hasPrimaryRemote = true,
  resolve: MessageResolver = mSource,
): GitQuickAction {
  if (isBusy) {
    return {
      label: resolve(msg({ context: "verb, git action" })`Commit`),
      disabled: true,
      kind: "show_hint",
      hint: resolve(msg("Git action in progress.")),
    };
  }

  if (!gitStatus) {
    return {
      label: resolve(msg({ context: "verb, git action" })`Commit`),
      disabled: true,
      kind: "show_hint",
      hint: resolve(msg("Git status is unavailable.")),
    };
  }

  const hasBranch = gitStatus.refName !== null;
  const hasChanges = gitStatus.hasWorkingTreeChanges;
  const hasOpenPr = gitStatus.pr?.state === "open";
  const isAhead = gitStatus.aheadCount > 0;
  const hasDefaultBranchDelta = (gitStatus.aheadOfDefaultCount ?? gitStatus.aheadCount) > 0;
  const isBehind = gitStatus.behindCount > 0;
  const isDiverged = isAhead && isBehind;
  const terminology = changeRequestTerminologyFor(gitStatus);

  if (!hasBranch) {
    return {
      label: resolve(msg({ context: "verb, git action" })`Commit`),
      disabled: true,
      kind: "show_hint",
      hint: resolve(
        msg`Create and checkout a branch before pushing or opening a ${select(
          { term: changeRequestTermKind(terminology) },
          {
            mr: "merge request",
            cr: "change request",
            other: "pull request",
          },
        )}.`,
      ),
    };
  }

  if (hasChanges) {
    if (isBehind || !hasPrimaryRemote) {
      return {
        label: resolve(msg({ context: "verb, git action" })`Commit`),
        disabled: false,
        kind: "run_action",
        action: "commit",
      };
    }
    if (hasOpenPr || isDefaultRef) {
      return {
        label: resolve(msg("Commit & push")),
        disabled: false,
        kind: "run_action",
        action: "commit_push",
      };
    }
    return {
      label: resolve(
        msg`Commit, push & ${select(
          { term: changeRequestTermKind(terminology) },
          {
            mr: "MR",
            cr: "change request",
            other: "PR",
          },
        )}`,
      ),
      disabled: false,
      kind: "run_action",
      action: "commit_push_pr",
    };
  }

  const openPublishAction = (): GitQuickAction => ({
    label: resolve(msg("Publish repository")),
    disabled: false,
    kind: "open_publish",
  });

  if (!gitStatus.hasUpstream) {
    if (!hasPrimaryRemote) {
      return openPublishAction();
    }
    if (!isAhead) {
      if (hasOpenPr) {
        return {
          label: resolve(msg({ context: "verb, git action" })`Commit`),
          disabled: true,
          kind: "show_hint",
          hint: resolve(msg("Branch is up to date. No action needed.")),
        };
      }
      return {
        label: resolve(msg({ context: "verb, git action" })`Push`),
        disabled: true,
        kind: "show_hint",
        hint: resolve(msg("No local commits to push.")),
      };
    }
    if (hasOpenPr || isDefaultRef) {
      return {
        label: resolve(msg({ context: "verb, git action" })`Push`),
        disabled: false,
        kind: "run_action",
        action: "push",
      };
    }
    return {
      label: resolve(
        msg`Push & create ${select(
          { term: changeRequestTermKind(terminology) },
          {
            mr: "MR",
            cr: "change request",
            other: "PR",
          },
        )}`,
      ),
      disabled: false,
      kind: "run_action",
      action: "create_pr",
    };
  }

  if (isDiverged) {
    return {
      label: resolve(msg("Sync branch")),
      disabled: true,
      kind: "show_hint",
      hint: resolve(msg("Branch has diverged from upstream. Rebase/merge first.")),
    };
  }

  if (isBehind) {
    return {
      label: resolve(msg("Pull")),
      disabled: false,
      kind: "run_pull",
    };
  }

  if (isAhead) {
    if (!hasPrimaryRemote) {
      return openPublishAction();
    }
    if (hasOpenPr || isDefaultRef) {
      return {
        label: resolve(msg({ context: "verb, git action" })`Push`),
        disabled: false,
        kind: "run_action",
        action: "push",
      };
    }
    return {
      label: resolve(
        msg`Push & create ${select(
          { term: changeRequestTermKind(terminology) },
          {
            mr: "MR",
            cr: "change request",
            other: "PR",
          },
        )}`,
      ),
      disabled: false,
      kind: "run_action",
      action: "create_pr",
    };
  }

  if (hasOpenPr && gitStatus.hasUpstream) {
    return {
      label: resolve(msg({ context: "verb, git action" })`Commit`),
      disabled: true,
      kind: "show_hint",
      hint: resolve(msg("Branch is up to date. No action needed.")),
    };
  }

  if (hasDefaultBranchDelta && !isDefaultRef) {
    if (!hasPrimaryRemote) {
      return openPublishAction();
    }
    return {
      label: resolve(
        msg`Create ${select(
          { term: changeRequestTermKind(terminology) },
          {
            mr: "MR",
            cr: "change request",
            other: "PR",
          },
        )}`,
      ),
      disabled: false,
      kind: "run_action",
      action: "create_pr",
    };
  }

  return {
    label: resolve(msg({ context: "verb, git action" })`Commit`),
    disabled: true,
    kind: "show_hint",
    hint: resolve(msg("Branch is up to date. No action needed.")),
  };
}

export interface GitSplitButton {
  label: string;
  /** The whole action in words, where the label is shorter than what a press does. */
  title: string;
  disabledReason: string | null;
  run:
    | { kind: "quick_action" }
    | { kind: "menu_item"; item: GitActionMenuItem }
    | { kind: "view_pr"; url: string }
    | null;
}

/**
 * Splits today's quick action over a commit button and a pull request button. Neither gets an
 * action the quick action or the menu doesn't offer in the same state.
 */
export function resolveGitSplitButtons(
  input: {
    quickAction: GitQuickAction;
    menuItems: readonly GitActionMenuItem[];
    gitStatus: VcsStatusResult | null;
    isBusy: boolean;
    hasPrimaryRemote: boolean;
  },
  resolve: MessageResolver = mSource,
): { main: GitSplitButton; pullRequest: GitSplitButton | null } {
  const { quickAction, menuItems, gitStatus, isBusy, hasPrimaryRemote } = input;
  const reasonFor = (item: GitActionMenuItem) =>
    getMenuActionDisabledReason({ item, gitStatus, isBusy, hasPrimaryRemote }, resolve);
  const quickReason = quickAction.disabled
    ? (quickAction.hint ?? resolve(msg("This action is currently unavailable.")))
    : null;
  const makesPullRequest =
    quickAction.action === "commit_push_pr" || quickAction.action === "create_pr";
  const firstHalf = makesPullRequest
    ? menuItems.find((item) => item.id === (quickAction.action === "create_pr" ? "push" : "commit"))
    : undefined;
  const main: GitSplitButton = firstHalf
    ? {
        label: firstHalf.label,
        title: firstHalf.label,
        disabledReason: reasonFor(firstHalf),
        run: { kind: "menu_item", item: firstHalf },
      }
    : {
        label: quickAction.label,
        title: quickAction.label,
        disabledReason: quickReason,
        run: { kind: "quick_action" },
      };

  // Until a status loads, a missing remote only means that nobody has looked yet.
  if (gitStatus && !hasPrimaryRemote) return { main, pullRequest: null };

  const term = changeRequestTermKind(changeRequestTerminologyFor(gitStatus));
  if (gitStatus?.pr?.state === "open") {
    const label = resolve(
      msg`View ${select({ term }, { mr: "MR", cr: "change request", other: "PR" })}`,
    );
    return {
      main,
      pullRequest: {
        label,
        title: label,
        disabledReason: isBusy ? quickReason : null,
        run: { kind: "view_pr", url: gitStatus.pr.url },
      },
    };
  }

  const label = resolve(msg`${select({ term }, { mr: "MR", cr: "Change request", other: "PR" })}`);
  if (makesPullRequest) {
    return {
      main,
      pullRequest: {
        label,
        title: quickAction.label,
        disabledReason: quickReason,
        run: { kind: "quick_action" },
      },
    };
  }
  const item = menuItems.find((candidate) => candidate.id === "pr");
  if (!item) {
    return { main, pullRequest: { label, title: label, disabledReason: quickReason, run: null } };
  }
  // The menu's item leaves uncommitted files out, so a button that never says so can't run it.
  const leavesOutChanges = gitStatus?.hasWorkingTreeChanges === true;
  return {
    main,
    pullRequest: {
      label,
      title: item.label,
      disabledReason: reasonFor(leavesOutChanges ? { ...item, disabled: true } : item),
      run: { kind: "menu_item", item },
    },
  };
}

export function resolveDefaultBranchActionDialogCopy(
  input: {
    action: DefaultBranchConfirmableAction;
    branchName: string;
    includesCommit: boolean;
    terminology: ChangeRequestTerminology;
  },
  resolve: MessageResolver = mSource,
): DefaultBranchActionDialogCopy {
  const branch = input.branchName;
  const term = changeRequestTermKind(input.terminology);

  if (input.action === "push" || input.action === "commit_push") {
    if (input.includesCommit) {
      return {
        title: resolve(msg("Commit & push to default branch?")),
        description: resolve(
          msg`This action will commit and push changes on "${{ branch }}". You can continue on this branch or create a feature branch and run the same action there.`,
        ),
        continueLabel: resolve(msg`Commit & push to ${{ branch }}`),
      };
    }
    return {
      title: resolve(msg("Push to default branch?")),
      description: resolve(
        msg`This action will push local commits on "${{ branch }}". You can continue on this branch or create a feature branch and run the same action there.`,
      ),
      continueLabel: resolve(msg`Push to ${{ branch }}`),
    };
  }

  if (input.includesCommit) {
    return {
      title: resolve(
        msg`Commit, push & create ${select({ term }, { mr: "MR", cr: "change request", other: "PR" })} from default branch?`,
      ),
      description: resolve(
        msg`This action will commit, push, and create a ${select(
          { term },
          {
            mr: "merge request",
            cr: "change request",
            other: "pull request",
          },
        )} on "${{ branch }}". You can continue on this branch or create a feature branch and run the same action there.`,
      ),
      continueLabel: resolve(
        msg`Commit, push & create ${select({ term }, { mr: "MR", cr: "change request", other: "PR" })}`,
      ),
    };
  }
  return {
    title: resolve(
      msg`Push & create ${select({ term }, { mr: "MR", cr: "change request", other: "PR" })} from default branch?`,
    ),
    description: resolve(
      msg`This action will push local commits and create a ${select(
        { term },
        {
          mr: "merge request",
          cr: "change request",
          other: "pull request",
        },
      )} on "${{ branch }}". You can continue on this branch or create a feature branch and run the same action there.`,
    ),
    continueLabel: resolve(
      msg`Push & create ${select({ term }, { mr: "MR", cr: "change request", other: "PR" })}`,
    ),
  };
}

/** The server names a feature branch from the commit it makes, so the action must commit changes. */
export function resolveFeatureBranchUnavailableReason(
  input: {
    action: DefaultBranchConfirmableAction;
    branchName: string;
    hasWorkingTreeChanges: boolean;
  },
  resolve: MessageResolver = mSource,
): string | null {
  if (!input.hasWorkingTreeChanges) {
    return resolve(
      msg`There are no changes to commit, so a feature branch can't be named. Create a branch yourself or continue on ${{ branch: input.branchName }}.`,
    );
  }
  if (input.action === "push" || input.action === "create_pr") {
    return resolve(
      msg`This action doesn't commit your changes, so a feature branch can't be named. Create a branch yourself or continue on ${{ branch: input.branchName }}.`,
    );
  }
  return null;
}

/** Actions that publish as part of several steps, so they only run from the review. */
export type GitReviewAction = Extract<
  GitStackedAction,
  "create_pr" | "commit_push" | "commit_push_pr"
>;

export function isGitReviewAction(action: GitStackedAction): action is GitReviewAction {
  return action === "create_pr" || action === "commit_push" || action === "commit_push_pr";
}

export function gitActionCommits(action: GitStackedAction): boolean {
  return action === "commit" || action === "commit_push" || action === "commit_push_pr";
}

export interface GitReviewStep {
  readonly id: "commit" | "push" | "pr";
  readonly title: string;
  readonly details: readonly string[];
}

/** An open pull request the push lands on. */
function openChangeRequest(status: VcsStatusResult) {
  return status.pr?.state === "open" ? status.pr : null;
}

/** Whether the branch is already on the remote with nothing left to send. */
function isBranchPublished(status: VcsStatusResult): boolean {
  return status.hasUpstream && status.aheadCount === 0;
}

/** The source control host by name and address. Null when the remote's host is unknown. */
export function resolveGitReviewDestination(status: VcsStatusResult): string | null {
  const provider = status.sourceControlProvider;
  if (!provider) return null;
  const address = provider.baseUrl.replace(/^[a-z+]+:\/\//iu, "").replace(/\/+$/u, "");
  return address && address !== provider.name ? `${provider.name} · ${address}` : provider.name;
}

export function resolveGitReviewCopy(
  input: { action: GitReviewAction; status: VcsStatusResult | null },
  resolve: MessageResolver = mSource,
): { readonly title: string; readonly description: string; readonly confirmLabel: string } {
  const term = changeRequestTermKind(changeRequestTerminologyFor(input.status));
  const description = resolve(
    msg(
      "Nothing is committed or published until you confirm. The steps then run once, in order, and stop if one fails.",
    ),
  );
  if (input.action === "commit_push") {
    return {
      title: resolve(msg("Review commit & push")),
      description,
      confirmLabel: resolve(msg("Commit & push")),
    };
  }
  if (input.action === "commit_push_pr") {
    return {
      title: resolve(
        msg`Review commit, push & ${select({ term }, { mr: "MR", cr: "change request", other: "PR" })}`,
      ),
      description,
      confirmLabel: resolve(
        msg`Commit, push & create ${select({ term }, { mr: "MR", cr: "change request", other: "PR" })}`,
      ),
    };
  }
  return {
    title: resolve(
      msg`Review new ${select({ term }, { mr: "MR", cr: "change request", other: "PR" })}`,
    ),
    description,
    confirmLabel:
      input.status && isBranchPublished(input.status)
        ? resolve(msg`Create ${select({ term }, { mr: "MR", cr: "change request", other: "PR" })}`)
        : resolve(
            msg`Push & create ${select({ term }, { mr: "MR", cr: "change request", other: "PR" })}`,
          ),
  };
}

function resolvePushReviewStep(
  input: { action: GitReviewAction; status: VcsStatusResult },
  resolve: MessageResolver,
): GitReviewStep {
  const { action, status } = input;
  const host = status.sourceControlProvider?.name;
  const openRequest = openChangeRequest(status);
  const term = changeRequestTermKind(changeRequestTerminologyFor(status));
  const details: string[] = [];
  if (!gitActionCommits(action) && isBranchPublished(status)) {
    details.push(
      resolve(msg("The branch is already up to date there, so there is nothing to send.")),
    );
  } else if (status.aheadCount > 0) {
    const count = status.aheadCount;
    details.push(
      gitActionCommits(action)
        ? resolve(
            msg`${plural(
              { count },
              {
                one: part`Publishes the new commit and ${{ count }} earlier commit.`,
                other: part`Publishes the new commit and ${{ count }} earlier commits.`,
              },
            )}`,
          )
        : resolve(
            msg`${plural(
              { count },
              {
                one: part`Publishes ${{ count }} commit.`,
                other: part`Publishes ${{ count }} commits.`,
              },
            )}`,
          ),
    );
  } else {
    details.push(
      gitActionCommits(action)
        ? resolve(msg("Publishes the new commit."))
        : resolve(msg("Publishes the branch.")),
    );
  }
  if (openRequest) {
    details.push(
      resolve(
        msg`${select(
          { term },
          {
            mr: part`This updates the open MR #${{ number: openRequest.number }}.`,
            cr: part`This updates the open change request #${{ number: openRequest.number }}.`,
            other: part`This updates the open PR #${{ number: openRequest.number }}.`,
          },
        )}`,
      ),
    );
  }
  return {
    id: "push",
    title: host
      ? resolve(msg`Push the branch to ${{ host }}`)
      : resolve(msg("Push the branch to its remote")),
    details,
  };
}

/** What a reviewed action will do, in the order the server does it. */
export function resolveGitReviewSteps(
  input: {
    action: GitReviewAction;
    status: VcsStatusResult;
    selectedFileCount: number;
    base?: string | undefined;
  },
  resolve: MessageResolver = mSource,
): readonly GitReviewStep[] {
  const { action, status, selectedFileCount: count } = input;
  const steps: GitReviewStep[] = [];
  if (gitActionCommits(action)) {
    steps.push({
      id: "commit",
      title: resolve(
        msg`${plural(
          { count },
          {
            one: part`Commit ${{ count }} selected file`,
            other: part`Commit ${{ count }} selected files`,
          },
        )}`,
      ),
      details: [resolve(msg("The commit is local to this checkout until the push."))],
    });
  }
  steps.push(resolvePushReviewStep({ action, status }, resolve));
  if (action === "commit_push") return steps;

  const term = changeRequestTermKind(changeRequestTerminologyFor(status));
  const openRequest = openChangeRequest(status);
  steps.push(
    openRequest
      ? {
          id: "pr",
          title: resolve(
            msg`${select(
              { term },
              {
                mr: part`Keep using MR #${{ number: openRequest.number }}`,
                cr: part`Keep using change request #${{ number: openRequest.number }}`,
                other: part`Keep using PR #${{ number: openRequest.number }}`,
              },
            )}`,
          ),
          details: [resolve(msg`It merges into ${{ branch: openRequest.baseRef }}.`)],
        }
      : {
          id: "pr",
          title: resolve(
            msg`Create ${select({ term }, { mr: "MR", cr: "change request", other: "PR" })}`,
          ),
          details: [
            input.base
              ? resolve(
                  msg`Proposed target: ${{ branch: input.base }}. The title and description are written from the commits.`,
                )
              : resolve(
                  msg(
                    "The target branch is picked from the repository when this step runs. The title and description are written from the commits.",
                  ),
                ),
          ],
        },
  );
  return steps;
}

/** Why a reviewed action can't run as shown. Null when it can. */
export function resolveGitReviewBlockedReason(
  input: {
    action: GitReviewAction;
    /** The branch checked out when the review opened. */
    reviewedBranch: string | null;
    status: VcsStatusResult | null;
    filesReady: boolean;
    fileCount: number;
    selectedFileCount: number;
    isBusy: boolean;
    canWrite: boolean;
  },
  resolve: MessageResolver = mSource,
): string | null {
  const { status, reviewedBranch } = input;
  if (!input.canWrite) return resolve(msg("This connection cannot change source control."));
  if (input.isBusy) return resolve(msg("Git action in progress."));
  if (!status) return resolve(msg("Git status is unavailable."));
  if (status.refName === null || reviewedBranch === null) {
    return resolve(msg("No branch is checked out. Create and check out a branch first."));
  }
  if (status.refName !== reviewedBranch) {
    return resolve(
      msg`This checkout moved from ${{ reviewed: reviewedBranch }} to ${{ current: status.refName }}. Cancel and review again.`,
    );
  }
  if (!status.hasPrimaryRemote) {
    return resolve(msg("This repository has no remote to publish to."));
  }
  if (status.behindCount > 0) {
    return resolve(msg("This branch is behind its upstream. Pull or rebase first."));
  }
  if (!gitActionCommits(input.action) || !input.filesReady) return null;
  if (input.fileCount === 0) return resolve(msg("There are no changes left to commit."));
  if (input.selectedFileCount === 0) return resolve(msg("Select at least one file to commit."));
  return null;
}

/** How far an action got before it stopped, as its progress events told it. */
export interface GitActionReach {
  readonly phase: GitActionProgressPhase | null;
  /** False when the connection dropped before the server reported an end. */
  readonly reportedEnd: boolean;
  readonly createdBranch: string | undefined;
}

export function gitActionFinishedCommit(action: GitStackedAction, reach: GitActionReach): boolean {
  return gitActionCommits(action) && (reach.phase === "push" || reach.phase === "pr");
}

/** What a stopped action left behind. Null for single-step actions, whose error says it all. */
export function resolveGitPartialFailureText(
  input: { action: GitStackedAction; status: VcsStatusResult | null; reach: GitActionReach },
  resolve: MessageResolver = mSource,
): string | null {
  const { action, reach } = input;
  if (!isGitReviewAction(action)) return null;
  const term = changeRequestTermKind(changeRequestTerminologyFor(input.status));
  const committed = gitActionFinishedCommit(action, reach);
  if (!reach.reportedEnd) {
    return committed
      ? resolve(
          msg(
            "The commit step finished, but the result of the later steps is unknown. Check the branch before you try again.",
          ),
        )
      : resolve(msg("It is unknown which steps finished. Check the branch before you try again."));
  }
  if (reach.phase === "pr") {
    return resolve(
      msg`${select(
        { term },
        {
          mr: "The branch is pushed, but the MR step failed. You can create the MR again without another commit.",
          cr: "The branch is pushed, but the change request step failed. You can create the change request again without another commit.",
          other:
            "The branch is pushed, but the PR step failed. You can create the PR again without another commit.",
        },
      )}`,
    );
  }
  if (reach.phase === "push") {
    return committed
      ? resolve(
          msg(
            "The commit step finished and the commit is in this checkout, but the push failed. You can push it without another commit.",
          ),
        )
      : resolve(msg("The push failed, so nothing after it ran."));
  }
  if (reach.createdBranch) {
    return resolve(
      msg`The branch ${{ branch: reach.createdBranch }} was created, but the commit did not finish. Nothing was published.`,
    );
  }
  return resolve(msg("It stopped before the push. Nothing was published."));
}

export function resolveThreadBranchUpdate(
  result: GitRunStackedActionResult,
): { branch: string } | null {
  if (result.branch.status !== "created" || !result.branch.name) {
    return null;
  }

  return {
    branch: result.branch.name,
  };
}

export function resolveThreadBranchMetadataPatch(
  branch: string | null,
  expectedBranch: string | null,
): {
  branch: string | null;
  expectedBranch: string | null;
} {
  return { branch, expectedBranch };
}

export function resolveLiveThreadBranchUpdate(input: {
  threadBranch: string | null;
  gitStatus: VcsStatusResult | null;
}): { branch: string | null } | null {
  if (!input.gitStatus) {
    return null;
  }

  if (input.gitStatus.refName === null && input.threadBranch !== null) {
    return null;
  }

  if (input.threadBranch === input.gitStatus.refName) {
    return null;
  }

  if (
    input.threadBranch !== null &&
    input.gitStatus.refName !== null &&
    !isTemporaryWorktreeBranch(input.threadBranch) &&
    isTemporaryWorktreeBranch(input.gitStatus.refName)
  ) {
    return null;
  }

  return {
    branch: input.gitStatus.refName,
  };
}

export type ChangesLineTotals = {
  readonly insertions: number;
  readonly deletions: number;
  /** Ref the counts compare against; `null` means they are uncommitted changes against HEAD. */
  readonly baseRef: string | null;
  /** `null` when the selected totals carry no per-file stats. */
  readonly breakdown: PullRequestChangeBreakdown;
};

// `branchChanges ?? workingTree` treats `{0,0}` as present, so a zero branch total hid a dirty
// working tree and the Changes row read +0 while Diff still showed the work.
// The Diff panel's branch comparison wins when it has file stats, so a remembered base or
// hidden whitespace reads the same in the row as in the panel.
export function resolveChangesTotals(
  status: VcsStatusResult | null | undefined,
  branchPreview?: ReviewDiffPreviewSource | null,
): ChangesLineTotals | null {
  if (branchPreview?.files) {
    let insertions = 0;
    let deletions = 0;
    for (const file of branchPreview.files) {
      insertions += file.additions;
      deletions += file.deletions;
    }
    return {
      insertions,
      deletions,
      baseRef: branchPreview.baseRef,
      breakdown: summarizeChangedFiles(branchPreview.files),
    };
  }
  if (!status) return null;
  const branch = status.branchChanges;
  const tree = { ...status.workingTree, baseRef: null };
  const selected =
    branch && (branch.insertions > 0 || branch.deletions > 0)
      ? branch
      : tree.insertions > 0 || tree.deletions > 0
        ? tree
        : (branch ?? tree);
  return {
    insertions: selected.insertions,
    deletions: selected.deletions,
    baseRef: selected.baseRef,
    breakdown:
      selected === tree && tree.filesOmitted !== true
        ? summarizeChangedFiles(
            tree.files.map((file) => ({
              path: file.path,
              additions: file.insertions,
              deletions: file.deletions,
            })),
          )
        : null,
  };
}

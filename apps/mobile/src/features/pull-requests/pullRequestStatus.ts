// apps/mobile/src/features/pull-requests/pullRequestStatus.ts
// present the provider's lifecycle, checks and review decisions
import { pullRequestReviewerEntries } from "@456code/client-runtime/pull-request-reviewers";
import type {
  PullRequestActivity,
  PullRequestCheck,
  PullRequestChecksState,
  PullRequestDetail,
  PullRequestListEntry,
  PullRequestMergeability,
} from "@456code/contracts/pullRequest";
import { mSource, msg, plural, part, type Msg } from "gt-react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import type { MessageResolver } from "../../i18n/messages";
import { PullRequestGlyph } from "./pullRequestGlyphs";

const STATES = {
  open: {
    label: msg({ context: "pull request state" })`Open`,
    icon: PullRequestGlyph.pullRequest,
    tint: "accent-adaptive-emerald-600-400",
    text: "text-adaptive-emerald-600-400",
    background: "bg-adaptive-emerald-500-a12-a16",
  },
  merged: {
    label: msg({ context: "pull request state" })`Merged`,
    icon: PullRequestGlyph.merged,
    tint: "accent-adaptive-violet-600-400",
    text: "text-adaptive-violet-600-400",
    background: "bg-adaptive-violet-500-a12-a16",
  },
  closed: {
    label: msg({ context: "pull request state" })`Closed`,
    icon: PullRequestGlyph.closed,
    tint: "accent-danger-foreground",
    text: "text-danger-foreground",
    background: "bg-danger",
  },
  draft: {
    label: msg({ context: "pull request state" })`Draft`,
    icon: PullRequestGlyph.draft,
    tint: "accent-icon-muted",
    text: "text-foreground-muted",
    background: "bg-grouped-card",
  },
} satisfies Record<
  string,
  { label: string | Msg; icon: AppSymbolName; tint: string; text: string; background: string }
>;

export function pullRequestStatus(
  pr: Pick<PullRequestListEntry, "state" | "isDraft">,
  resolve: MessageResolver = mSource,
) {
  const status = STATES[pr.isDraft && pr.state === "open" ? "draft" : pr.state];
  return { ...status, label: resolve(status.label) };
}

export function pullRequestConflict(
  pr: {
    readonly state: PullRequestListEntry["state"];
    readonly isDraft: boolean;
    readonly mergeability?: PullRequestMergeability | undefined;
    readonly baseBranch?: string | undefined;
  },
  resolve: MessageResolver = mSource,
) {
  if (pr.state !== "open" || pr.isDraft || pr.mergeability !== "conflicting") return null;
  return {
    label: pr.baseBranch
      ? resolve(msg`Conflicts with ${{ branch: pr.baseBranch }}`)
      : resolve(msg("Has conflicts")),
  };
}

export function checkStatus(check: PullRequestCheck, resolve: MessageResolver = mSource) {
  switch (check.status) {
    case "success":
      return {
        label: resolve(msg({ context: "CI check status" })`Passed`),
        icon: "checkmark.circle",
        tint: "accent-adaptive-emerald-600-400",
      } as const;
    case "failure":
      return {
        label: resolve(msg({ context: "CI check status" })`Failed`),
        icon: "exclamationmark.circle",
        tint: "accent-danger-foreground",
      } as const;
    case "action-required":
      return {
        label: resolve(msg({ context: "CI check status" })`Action required`),
        icon: "exclamationmark.circle",
        tint: "accent-warning-foreground",
      } as const;
    case "pending":
      return {
        label: resolve(msg({ context: "CI check status" })`Pending`),
        icon: "clock",
        tint: "accent-warning-foreground",
      } as const;
    case "cancelled":
      return {
        label: resolve(msg({ context: "CI check status" })`Cancelled`),
        icon: "minus",
        tint: "accent-icon-muted",
      } as const;
    case "skipped":
      return {
        label: resolve(msg({ context: "CI check status" })`Skipped`),
        icon: "slash.circle",
        tint: "accent-icon-muted",
      } as const;
    case "neutral":
      return {
        label: resolve(msg({ context: "CI check status" })`Neutral`),
        icon: "minus",
        tint: "accent-icon-muted",
      } as const;
  }
}

export function isFailingCheck(check: PullRequestCheck) {
  return check.status === "failure" || check.status === "cancelled";
}

function formatChecksBreakdown(
  counts: {
    readonly failed: number;
    readonly required: number;
    readonly pending: number;
    readonly passed: number;
    readonly skipped: number;
    readonly neutral: number;
  },
  resolve: MessageResolver,
) {
  const parts: string[] = [];
  if (counts.failed > 0) parts.push(resolve(msg`${{ count: counts.failed }} failed`));
  if (counts.required > 0) parts.push(resolve(msg`${{ count: counts.required }} awaiting action`));
  if (counts.pending > 0) parts.push(resolve(msg`${{ count: counts.pending }} pending`));
  if (counts.passed > 0) parts.push(resolve(msg`${{ count: counts.passed }} passed`));
  if (counts.skipped > 0) parts.push(resolve(msg`${{ count: counts.skipped }} skipped`));
  if (counts.neutral > 0) parts.push(resolve(msg`${{ count: counts.neutral }} neutral`));
  return parts.join(", ");
}

export function pullRequestChecksSummary(
  pr: Pick<PullRequestDetail, "checks">,
  resolve: MessageResolver = mSource,
) {
  const failed = pr.checks.filter(isFailingCheck).length;
  const required = pr.checks.filter((check) => check.status === "action-required").length;
  const pending = pr.checks.filter((check) => check.status === "pending").length;
  const passed = pr.checks.filter((check) => check.status === "success").length;
  const skipped = pr.checks.filter((check) => check.status === "skipped").length;
  const neutral = pr.checks.filter((check) => check.status === "neutral").length;
  const total = pr.checks.length;
  const breakdown = total
    ? formatChecksBreakdown({ failed, required, pending, passed, skipped, neutral }, resolve)
    : undefined;
  const count =
    total === 0
      ? undefined
      : skipped > 0 || neutral > 0
        ? breakdown
        : resolve(msg`${{ passed }} of ${{ total }}`);
  if (failed) {
    const failing = resolve(
      msg`${plural(
        { count: failed },
        {
          one: part`${{ count: failed }} check failing`,
          other: part`${{ count: failed }} checks failing`,
        },
      )}`,
    );
    return {
      label: skipped > 0 || neutral > 0 ? (breakdown ?? failing) : failing,
      title: failing,
      count,
      icon: "exclamationmark.circle",
      tint: "accent-danger-foreground",
    } as const;
  }
  if (required)
    return {
      label: resolve(
        msg`${plural(
          { count: required },
          {
            one: part`${{ count: required }} needs attention`,
            other: part`${{ count: required }} need attention`,
          },
        )}`,
      ),
      title: resolve(msg("Checks need attention")),
      count: resolve(
        msg`${plural(
          { count: required },
          {
            one: part`${{ count: required }} awaiting action`,
            other: part`${{ count: required }} awaiting action`,
          },
        )}`,
      ),
      icon: "exclamationmark.circle",
      tint: "accent-warning-foreground",
    } as const;
  if (pending)
    return {
      label: resolve(
        msg`${plural(
          { count: pending },
          {
            one: part`${{ count: pending }} pending`,
            other: part`${{ count: pending }} pending`,
          },
        )}`,
      ),
      title: resolve(msg("Checks running")),
      count: resolve(
        msg`${plural(
          { count: pending },
          {
            one: part`${{ count: pending }} pending`,
            other: part`${{ count: pending }} pending`,
          },
        )}`,
      ),
      icon: "clock",
      tint: "accent-warning-foreground",
    } as const;
  if (passed)
    return {
      label:
        passed === total
          ? resolve(msg("All checks passed"))
          : (breakdown ?? resolve(msg`${{ passed }} passed`)),
      title:
        passed === total ? resolve(msg("All checks passed")) : resolve(msg("Checks completed")),
      count,
      icon: "checkmark.circle",
      tint: "accent-adaptive-emerald-600-400",
    } as const;
  return {
    label: total
      ? (breakdown ?? resolve(msg("Checks completed")))
      : resolve(msg("No checks reported")),
    title: total ? resolve(msg("Checks completed")) : resolve(msg("No checks reported")),
    count,
    icon: "minus",
    tint: "accent-icon-muted",
  } as const;
}

export function pullRequestReadiness(pr: PullRequestDetail, resolve: MessageResolver) {
  const checks = pullRequestChecksSummary(pr, resolve);
  const reviews =
    pr.reviewDecision === "changes-requested"
      ? resolve(msg("Changes requested"))
      : pr.reviewDecision === "review-required"
        ? resolve(msg("Review required"))
        : pr.reviewDecision === "approved"
          ? resolve(msg("Reviews approved"))
          : null;
  return [
    pr.state !== "open" || pr.isDraft ? pullRequestStatus(pr, resolve).label : null,
    checks.title,
    (pr.workflowApprovalsRequired ?? 0) > 0 ? resolve(msg("Workflow approval required")) : null,
    reviews,
    pr.unresolvedThreadsBlockMerge ? resolve(msg("Unresolved threads")) : null,
    pr.rebaseRequired ? resolve(msg("Rebase required")) : null,
    pr.mergeability === "unknown" && (pr.baseComparison ?? "unknown") === "unknown"
      ? resolve(msg("Mergeability unknown"))
      : pullRequestBranchSummary(pr, resolve),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function normalizedReviewState(reviewState: string | null) {
  return reviewState?.toUpperCase().replaceAll("-", "_");
}

export function pullRequestReviewSummary(
  pr: Pick<PullRequestDetail, "reviewers">,
  activity: Pick<PullRequestActivity, "comments" | "commits" | "currentApprovers"> | null,
  resolve: MessageResolver = mSource,
) {
  const reviews = pullRequestReviewerEntries(activity);
  const requested = reviews.filter((review) => review.reviewState === "CHANGES_REQUESTED");
  const approved = reviews.filter(
    (review) => review.reviewState === "APPROVED" && !review.outdated,
  );
  if (requested.length)
    return {
      title: resolve(msg("Changes requested")),
      count: resolve(
        msg`${plural(
          { count: requested.length },
          {
            one: part`${{ count: requested.length }} reviewer`,
            other: part`${{ count: requested.length }} reviewers`,
          },
        )}`,
      ),
      icon: "xmark.circle.fill",
      tint: "accent-danger-foreground",
      reviews,
    } as const;
  if (approved.length)
    return {
      title:
        approved.length === 1 && approved[0]?.author
          ? resolve(msg`Approved by ${{ login: approved[0].author.login }}`)
          : resolve(msg("Reviews approved")),
      count: resolve(
        msg`${plural(
          { count: approved.length },
          {
            one: part`${{ count: approved.length }} approved`,
            other: part`${{ count: approved.length }} approved`,
          },
        )}`,
      ),
      icon: "checkmark.circle",
      tint: "accent-adaptive-emerald-600-400",
      reviews,
    } as const;
  const commented = reviews.filter((review) => review.reviewState === "COMMENTED");
  if (commented.length && !pr.reviewers.length)
    return {
      title: resolve(msg("Reviews")),
      count: resolve(
        msg`${plural(
          { count: commented.length },
          {
            one: part`${{ count: commented.length }} commented`,
            other: part`${{ count: commented.length }} commented`,
          },
        )}`,
      ),
      icon: "bubble.left",
      tint: "accent-icon-muted",
      reviews,
    } as const;
  return {
    title: pr.reviewers.length ? resolve(msg("Awaiting review")) : resolve(msg("Request a review")),
    count: pr.reviewers.length
      ? resolve(
          msg`${plural(
            { count: pr.reviewers.length },
            {
              one: part`${{ count: pr.reviewers.length }} requested`,
              other: part`${{ count: pr.reviewers.length }} requested`,
            },
          )}`,
        )
      : resolve(msg("None assigned")),
    icon: "person.2",
    tint: "accent-icon-muted",
    reviews,
  } as const;
}

export function pullRequestBranchSummary(
  pr: Pick<PullRequestDetail, "mergeability" | "baseComparison" | "behindBy" | "baseBranch">,
  resolve: MessageResolver = mSource,
) {
  if (pr.mergeability === "conflicting") return resolve(msg("Has conflicts"));
  if (pr.baseComparison === "behind")
    return pr.behindBy == null
      ? resolve(msg`behind ${{ branch: pr.baseBranch }}`)
      : resolve(
          msg`${plural(
            { count: pr.behindBy },
            {
              one: part`${{ count: pr.behindBy }} behind ${{ branch: pr.baseBranch }}`,
              other: part`${{ count: pr.behindBy }} behind ${{ branch: pr.baseBranch }}`,
            },
          )}`,
        );
  if (pr.baseComparison === "up-to-date") return resolve(msg("Up to date"));
  return pr.mergeability === "mergeable"
    ? resolve(msg("No conflicts"))
    : resolve(msg("Not reported"));
}

export function pullRequestChecksStatus(state: PullRequestChecksState) {
  if (state === "passing")
    return { icon: "checkmark.circle", tint: "accent-adaptive-emerald-600-400" } as const;
  if (state === "failing")
    return { icon: "xmark.circle.fill", tint: "accent-danger-foreground" } as const;
  return { icon: "clock", tint: "accent-warning-foreground" } as const;
}

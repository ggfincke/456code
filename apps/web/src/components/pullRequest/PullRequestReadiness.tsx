// apps/web/src/components/pullRequest/PullRequestReadiness.tsx
// what stands between a pull request & its merge, and the agents working on it
import { scopeThreadRef } from "@456code/client-runtime/environment";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import type {
  PullRequestChecksState,
  PullRequestDetail,
  PullRequestListEntry,
} from "@456code/contracts/pullRequest";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import {
  CircleCheckIcon,
  CircleDotIcon,
  MessagesSquareIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import type { MessageResolver } from "~/i18n/messages";
import { LinkedThreadStatus } from "~/fincke/FailedChecksCard";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { linkedThreadOf, pullRequestAgentsKey, usePullRequestAgents } from "./pullRequestAgents";

const SHOWN_AGENTS = 2;

const READINESS_TONE = {
  ready: { Icon: CircleCheckIcon, className: "text-success-foreground" },
  blocked: { Icon: TriangleAlertIcon, className: "text-warning-foreground" },
  waiting: { Icon: CircleDotIcon, className: "text-muted-foreground" },
} as const;

interface Readiness {
  readonly tone: keyof typeof READINESS_TONE;
  readonly label: string;
}

interface ReadinessInput {
  readonly detail: PullRequestDetail;
  readonly checksState: PullRequestChecksState | null;
  /** The checks on screen belong to older commits. */
  readonly checksStale: boolean;
  /** The list's word on branch rules, which the detail read doesn't report. */
  readonly mergeState: PullRequestListEntry["mergeState"];
  readonly canMerge: boolean;
}

/** The first thing in the way, or null once it is merged or closed. */
function resolveReadiness(input: ReadinessInput, resolve: MessageResolver): Readiness | null {
  const { detail, checksState } = input;
  const blocked = (label: string): Readiness => ({ tone: "blocked", label });
  const waiting = (label: string): Readiness => ({ tone: "waiting", label });
  if (detail.state !== "open") return null;
  if (detail.mergeability === "conflicting") {
    return blocked(resolve(msg`Conflicts with ${{ baseBranch: detail.baseBranch }}`));
  }
  if (input.checksStale) return waiting(resolve(msg("Checks are out of date")));
  if (checksState === "failing") return blocked(resolve(msg("Checks failed")));
  if (detail.isDraft) return waiting(resolve(msg("Draft, not ready to merge")));
  if (detail.reviewDecision === "changes-requested") {
    return blocked(resolve(msg("Changes requested")));
  }
  if (detail.mergeQueue) {
    return detail.mergeQueue.state === "unmergeable"
      ? blocked(resolve(msg("The merge queue can't merge it")))
      : waiting(resolve(msg("In the merge queue")));
  }
  if (detail.unresolvedThreadsBlockMerge) {
    return blocked(resolve(msg("Open threads block the merge")));
  }
  if (checksState === "pending") return waiting(resolve(msg("Waiting on checks")));
  if (detail.reviewDecision === "review-required") {
    return waiting(resolve(msg("Waiting on review")));
  }
  if (detail.rebaseRequired || input.mergeState === "behind") {
    return blocked(resolve(msg`Behind ${{ baseBranch: detail.baseBranch }}`));
  }
  if (input.mergeState === "blocked") {
    return blocked(resolve(msg("Blocked by the repository's rules")));
  }
  if (detail.mergeability !== "mergeable") {
    return waiting(resolve(msg("Checking whether it can merge")));
  }
  if (!input.canMerge) return waiting(resolve(msg("No known blockers, a maintainer can merge it")));
  // only the list read knows the branch rules, so without it this can't promise a merge.
  return input.mergeState === "clear"
    ? { tone: "ready", label: resolve(msg("Ready to merge")) }
    : { tone: "ready", label: resolve(msg("No known blockers")) };
}

export function PullRequestReadiness({
  checks,
  currentThreadRef,
  inDetailsColumn,
  ...input
}: ReadinessInput & {
  readonly checks: ReactNode;
  /** The thread this is drawn beside, which needs no link to itself. */
  readonly currentThreadRef: ScopedThreadRef | null;
  /** The Details column lists the agents itself, but has no breadcrumb to name the repository. */
  readonly inDetailsColumn: boolean;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const readiness = resolveReadiness(input, resolve);
  const tone = readiness === null ? null : READINESS_TONE[readiness.tone];
  return (
    <div
      role="group"
      aria-label={gt`Merge readiness`}
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs",
        !inDetailsColumn && "col-span-2 px-4 pt-1 pb-2",
      )}
    >
      {inDetailsColumn ? (
        <span dir="ltr" className="w-full truncate text-muted-foreground">
          {input.detail.repository}
        </span>
      ) : null}
      {readiness !== null && tone !== null ? (
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
          <tone.Icon aria-hidden className={cn("size-3.5 shrink-0", tone.className)} />
          <span className="truncate">{readiness.label}</span>
        </span>
      ) : null}
      <div className={cn("flex min-w-4", inDetailsColumn ? "w-full" : "flex-1")}>{checks}</div>
      {inDetailsColumn ? null : (
        <ReadinessAgents detail={input.detail} currentThreadRef={currentThreadRef} />
      )}
    </div>
  );
}

function ReadinessAgents({
  detail,
  currentThreadRef,
}: {
  detail: PullRequestDetail;
  currentThreadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const link = sourceControlClients.parseChangeRequestUrl(detail.url)?.link;
  const agents = usePullRequestAgents(
    link === undefined ? "" : pullRequestAgentsKey({ ...link, url: detail.url }),
  ).filter(
    (agent) =>
      agent.id !== currentThreadRef?.threadId ||
      agent.environmentId !== currentThreadRef.environmentId,
  );
  if (agents.length === 0) return null;
  const links = agents.slice(0, SHOWN_AGENTS).map((agent) => {
    const title = agent.title.trim() || gt`Untitled thread`;
    return (
      <SharedTooltipTrigger
        key={`${agent.environmentId}:${agent.id}`}
        render={
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(scopeThreadRef(agent.environmentId, agent.id))}
            className="inline-flex max-w-56 min-w-0 items-center gap-1.5 rounded-sm text-muted-foreground outline-hidden hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
        label={title}
      >
        <MessagesSquareIcon aria-hidden className="size-3.5 shrink-0" />
        <span dir={textDirection(title)} className="truncate">
          {title}
        </span>
        <LinkedThreadStatus environmentId={agent.environmentId} thread={linkedThreadOf(agent)} />
      </SharedTooltipTrigger>
    );
  });
  return <div className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1">{links}</div>;
}

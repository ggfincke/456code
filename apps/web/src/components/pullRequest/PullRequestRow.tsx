// apps/web/src/components/pullRequest/PullRequestRow.tsx
// a pull request and its current merge or review status
import {
  pullRequestBulkCloseKey,
  pullRequestListGroup,
  type PullRequestListCause,
} from "@456code/client-runtime/pull-request-list";
import { textDirection } from "~/textDirection";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import type { PullRequestAction } from "@456code/contracts/pullRequest";
import { type EnvironmentPullRequestEntry } from "@456code/client-runtime/pull-request-list-merge";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { CheckIcon, EyeIcon, MessagesSquareIcon, SearchIcon } from "lucide-react";
import { PullRequestChangeBreakdownStat } from "./PullRequestChangeBreakdownStat";
import { PullRequestStackPopover } from "./PullRequestStackPopover";
import {
  PullRequestSpeedActions,
  type PullRequestSpeedActionResult,
} from "./PullRequestSpeedActions";
import { memo, type RefCallback } from "react";

import { LinkedThreadStatus } from "~/fincke/FailedChecksCard";
import { cn } from "~/lib/utils";
import { getSourceControlPresentationForKind } from "~/sourceControlPresentation";

import {
  leadPullRequestAgent,
  linkedThreadOf,
  pullRequestAgentsKey,
  usePullRequestAgents,
} from "./pullRequestAgents";
import { PullRequestChecksPopover } from "./PullRequestChecksPopover";
import { pullRequestPanelReference } from "./usePullRequestDetail";
import { openOnHostLabel, showPullRequestLinkContextMenu } from "./pullRequestLinkContextMenu";
import { PullRequestRowAuthor, PullRequestRowGlyph } from "./PullRequestListRow";
import { PullRequestGlyph } from "./pullRequestIcons";
import { PullRequestPrivateMark } from "./PullRequestDetailLayout";
import {
  PullRequestLabelChip,
  resolvePullRequestConflict,
  reviewDecisionPresentation,
} from "./pullRequestPresentation";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const LABEL_SLOTS = [
  { overflow: "@xl/pr-row-meta:hidden" },
  { overflow: "@3xl/pr-row-meta:hidden" },
  { overflow: "" },
] as const;

function PullRequestRowLabels({ labels }: { labels: EnvironmentPullRequestEntry["labels"] }) {
  if (labels.length === 0) return null;
  return (
    <span className="flex min-w-0 items-center gap-1">
      {LABEL_SLOTS.map((slot, index) => {
        const label = labels[index];
        if (!label) return null;
        const remaining = labels.length - index - 1;
        return (
          <PullRequestLabelChip
            key={label.name}
            label={label}
            className={
              index === 0
                ? ""
                : index === 1
                  ? "hidden @xl/pr-row-meta:inline-flex"
                  : "hidden @3xl/pr-row-meta:inline-flex"
            }
          >
            {remaining > 0 ? (
              <span className={cn("shrink-0", slot.overflow)}>+{remaining}</span>
            ) : null}
          </PullRequestLabelChip>
        );
      })}
    </span>
  );
}

/** The row's first icon is its checks, so they aren't shown again beside the reason. */
const leadsWithChecks = (cause: PullRequestListCause | undefined) =>
  cause === "checks-failed" ||
  cause === "checks-running" ||
  cause === "checks-waiting" ||
  cause === "ready";

function RowChecks({
  entry,
  checksState,
}: {
  entry: EnvironmentPullRequestEntry;
  checksState: NonNullable<EnvironmentPullRequestEntry["checksState"]>;
}) {
  return (
    <PullRequestChecksPopover
      checksState={checksState}
      environmentId={entry.environmentId}
      reference={{
        ...pullRequestPanelReference({ ...entry, host: entry.host.toLowerCase() }),
        allowStale: false,
      }}
    />
  );
}

/** The agents on this pull request. The row is a button, so they open from its details instead. */
function RowAgents({ entry }: { entry: EnvironmentPullRequestEntry }) {
  const gt = useGT();
  const agents = usePullRequestAgents(pullRequestAgentsKey(entry));
  const lead = leadPullRequestAgent(agents);
  if (lead === null) return null;
  return (
    <SharedTooltipTrigger
      render={<span className="flex min-w-3 items-center gap-1 overflow-hidden" />}
      label={agents.map((agent) => agent.title.trim() || gt`Untitled thread`).join(", ")}
    >
      <MessagesSquareIcon aria-hidden className="size-3 shrink-0" />
      <span className={cn("truncate", agents.length === 1 && "sr-only")}>
        {gt`${plural(
          { count: agents.length },
          {
            one: part`${{ count: agents.length }} linked agent`,
            other: part`${{ count: agents.length }} agents`,
          },
        )}`}
      </span>
      <LinkedThreadStatus environmentId={lead.environmentId} thread={linkedThreadOf(lead)} />
    </SharedTooltipTrigger>
  );
}

function RowStatusIcon({
  entry,
  cause,
}: {
  entry: EnvironmentPullRequestEntry;
  cause: PullRequestListCause | undefined;
}) {
  const resolve = useMessages();
  if (cause === "review-requested") return <EyeIcon aria-hidden className="size-4" />;
  if (cause === "conflicts") {
    const conflict = resolvePullRequestConflict({ ...entry, isDraft: false }, resolve);
    if (conflict) return <conflict.Icon aria-hidden className="size-4 text-warning-foreground" />;
  }
  if (cause === "changes-requested") {
    const review = reviewDecisionPresentation(cause);
    return <review.Icon aria-hidden className={cn("size-4", review.toneClassName)} />;
  }
  if (entry.checksState && leadsWithChecks(cause)) {
    return <RowChecks entry={entry} checksState={entry.checksState} />;
  }
  if (cause === "ready") {
    return <CheckIcon aria-hidden className="size-4 text-success-foreground" />;
  }
  // green means ready in this list, so an open row that isn't gets a quiet icon
  if (entry.state === "open" && !entry.isDraft) {
    return <PullRequestGlyph.pullRequest aria-hidden className="size-4 text-muted-foreground" />;
  }
  return <PullRequestRowGlyph state={entry.state} isDraft={entry.isDraft} />;
}

export type PullRequestRowTarget = Pick<
  EnvironmentPullRequestEntry,
  "environmentId" | "projectId" | "host" | "repository" | "number"
>;

function PullRequestRowImpl({
  entry,
  selected,
  showProjectTitle,
  showProvider,
  environmentLabel,
  matchedElsewhere,
  statsKey,
  statsRef,
  onSelect,
  onIntent,
  hostActions,
  onActed,
  closing = false,
  sweeping = false,
  onCloseSweepStart,
}: {
  entry: EnvironmentPullRequestEntry;
  selected: boolean;
  showProjectTitle: boolean;
  showProvider: boolean;
  environmentLabel?: string;
  matchedElsewhere?: boolean;
  /** Visibility key for deferred line-count reads. */
  statsKey?: string;
  statsRef?: RefCallback<HTMLDivElement>;
  onSelect: (entry: PullRequestRowTarget) => void;
  /** The row the pointer or focus rests on, or null when it leaves. */
  onIntent?: (entry: PullRequestRowTarget | null) => void;
  hostActions: ReadonlySet<PullRequestAction>;
  onActed: (result: PullRequestSpeedActionResult) => void;
  closing?: boolean;
  sweeping?: boolean;
  onCloseSweepStart?: (entry: EnvironmentPullRequestEntry, event: PointerEvent) => void;
}) {
  const m = useMessages();
  const { Icon, providerName, terminology } = getSourceControlPresentationForKind(entry.provider);
  const age = useRelativeTimeState(entry.updatedAt);
  const status = pullRequestListGroup(entry, null);
  const ownerKey = pullRequestBulkCloseKey(entry, null);
  const section = status?.group ?? entry.state;
  const repositoryOwner = entry.repository.slice(0, entry.repository.lastIndexOf("/") + 1);
  // the shared reasons are short enough for a phone, where the icon beside them says the rest.
  const reason =
    status?.cause === "ready"
      ? entry.checksState === "passing"
        ? msg("Ready, checks passed")
        : msg("Ready, no checks")
      : status?.cause === "checks-running"
        ? msg("Checks running")
        : status?.reason;
  const shortReason =
    status?.cause === "ready"
      ? msg("Ready")
      : status?.cause === "checks-running"
        ? msg("Running")
        : (status?.shortReason ?? reason);
  return (
    <div
      ref={statsRef}
      data-pull-request-stats-key={statsKey}
      data-pull-request-key={statsKey}
      data-bulk-close-key={ownerKey ?? undefined}
      className={cn(
        "flex min-w-0 items-center [content-visibility:auto] [contain-intrinsic-block-size:auto_72px] @md/pr-list:[contain-intrinsic-block-size:auto_52px]",
        selected
          ? "bg-sidebar-row-selected [overflow-anchor:none] forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
          : "hover:bg-sidebar-row-hover",
      )}
    >
      <button
        type="button"
        data-sidebar-row={`pull-request:${statsKey}`}
        data-sidebar-parent={`pull-requests:${section}`}
        data-workspace-focus-default={selected ? "" : undefined}
        aria-current={selected ? "true" : undefined}
        onClick={() => onSelect(entry)}
        onPointerEnter={() => onIntent?.(entry)}
        onPointerLeave={(event) => {
          if (event.currentTarget !== document.activeElement) onIntent?.(null);
        }}
        onFocus={() => onIntent?.(entry)}
        onBlur={(event) => {
          if (!event.currentTarget.matches(":hover")) onIntent?.(null);
        }}
        className="@container/pr-row-meta flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-3 py-2 text-left text-sidebar-foreground outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring data-[workspace-auto-focus]:ring-0 pointer-coarse:min-h-[44px]"
      >
        <span className="flex w-4 shrink-0 justify-center">
          <RowStatusIcon entry={entry} cause={status?.cause} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              dir={textDirection(entry.title)}
              className={cn("line-clamp-2 min-w-0 text-sm", selected && "font-medium")}
            >
              {entry.title}
            </span>
            {entry.visibility === "private" ? (
              <PullRequestPrivateMark className="size-3 text-muted-foreground" />
            ) : null}
            {entry.stack ? (
              <PullRequestStackPopover
                environmentId={entry.environmentId}
                reference={{
                  projectId: entry.projectId,
                  host: entry.host,
                  repository: entry.repository,
                  number: entry.number,
                }}
                membership={entry.stack}
                onSelect={(target) =>
                  onSelect({ ...target, host: entry.host, environmentId: entry.environmentId })
                }
              />
            ) : null}

            <span className="ml-auto hidden shrink-0 text-xs @md/pr-row-meta:inline-flex">
              <PullRequestChangeBreakdownStat
                environmentId={entry.environmentId}
                reference={{
                  projectId: entry.projectId,
                  host: entry.host,
                  repository: entry.repository,
                  number: entry.number,
                }}
                additions={entry.additions}
                deletions={entry.deletions}
                className="font-mono"
              />
            </span>
          </span>
          <span
            className={cn(
              "flex min-w-0 items-center gap-1.5 text-xs",
              selected ? "text-(--sidebar-selected-meta)" : "text-muted-foreground",
            )}
          >
            <span
              className="shrink-0 font-mono tabular-nums"
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                void showPullRequestLinkContextMenu({
                  url: entry.url,
                  openLabel: openOnHostLabel(sourceControlClients.get(entry.provider), m),
                  position: { x: event.clientX, y: event.clientY },
                  source: contextMenuSourceOf(event),
                });
              }}
            >
              #{entry.number}
            </span>

            {showProjectTitle ? (
              <SharedTooltipTrigger
                render={<span dir="ltr" className="truncate" />}
                label={entry.repository}
              >
                {repositoryOwner === "" ? null : (
                  <span className="hidden @md/pr-row-meta:inline">{repositoryOwner}</span>
                )}
                {entry.repository.slice(repositoryOwner.length)}
              </SharedTooltipTrigger>
            ) : null}
            {environmentLabel ? (
              <span dir="auto" className="max-w-1/4 truncate">
                {environmentLabel}
              </span>
            ) : null}
            {matchedElsewhere ? (
              <SharedTooltipTrigger
                render={
                  <span className="flex min-w-6 items-center gap-1 overflow-hidden rounded-full border border-border/60 px-1 text-3xs" />
                }
                label={
                  <>
                    <T>Matched in the description</T>
                  </>
                }
              >
                <span className="sr-only">
                  <T>matched in the description</T>
                </span>
                <SearchIcon aria-hidden className="size-3 shrink-0" />
                <span aria-hidden className="hidden truncate @xs/pr-row-meta:block">
                  <T>matched in the description</T>
                </span>
              </SharedTooltipTrigger>
            ) : null}
            {showProvider ? (
              <SharedTooltipTrigger
                render={<span className="inline-flex shrink-0" />}
                label={providerName}
              >
                <Icon aria-label={providerName} className="size-3" />
              </SharedTooltipTrigger>
            ) : null}

            <span className="hidden min-w-0 items-center gap-1.5 @md/pr-row-meta:flex">
              <PullRequestRowAuthor
                actor={entry.author}
                className="min-w-3.5 max-w-40"
                labelClassName="truncate"
              />
              {entry.labels.length > 0 ? <PullRequestRowLabels labels={entry.labels} /> : null}
            </span>
            <RowAgents entry={entry} />
            <span className="ml-auto shrink-0 whitespace-nowrap tabular-nums">
              {age.status === "relative" ? age.value : null}
            </span>
            {status && entry.checksState && !leadsWithChecks(status.cause) ? (
              <RowChecks entry={entry} checksState={entry.checksState} />
            ) : null}
            {status && reason !== undefined ? (
              <span
                className={cn(
                  "max-w-1/2 truncate @md/pr-row-meta:max-w-2/3",
                  status.cause === "checks-failed" && "text-diff-deletion-foreground",
                  (status.cause === "conflicts" || status.cause === "changes-requested") &&
                    "text-warning-foreground",
                  status.cause === "ready" && "text-success-foreground",
                )}
              >
                {shortReason !== undefined && shortReason !== reason ? (
                  <>
                    <span aria-hidden className="@md/pr-row-meta:hidden">
                      {m(shortReason)}
                    </span>
                    <span className="sr-only @md/pr-row-meta:not-sr-only">{m(reason)}</span>
                  </>
                ) : (
                  m(reason)
                )}
              </span>
            ) : null}
          </span>
        </span>
      </button>
      {hostActions.size > 0 ? (
        <PullRequestSpeedActions
          entry={entry}
          hostActions={hostActions}
          terminology={terminology}
          onActed={onActed}
          closing={closing}
          sweeping={sweeping}
          {...(ownerKey !== null && onCloseSweepStart ? { onCloseSweepStart } : {})}
        />
      ) : null}
    </div>
  );
}

export const PullRequestRow = memo(PullRequestRowImpl);

// apps/web/src/components/issue/IssueRow.tsx
// one issue across the hosts that listed it
import type { EnvironmentIssueEntry } from "@456code/client-runtime/issue-list";
import { formatCount } from "@456code/shared/usageFormat";
import { MessageSquareIcon } from "lucide-react";
import { memo } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { RelativeTime } from "../RelativeTime";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { PullRequestRowAuthor } from "../pullRequest/PullRequestListRow";
import {
  PullRequestLabelChip,
  PullRequestActorAvatar,
} from "../pullRequest/pullRequestPresentation";
import { IssueStateGlyph } from "./issuePresentation";

export type IssueRowTarget = Pick<
  EnvironmentIssueEntry,
  "environmentId" | "projectId" | "tracker" | "host" | "scope" | "key" | "url"
>;

function IssueRowImpl({
  entry,
  selected,
  parentRowKey,
  environmentLabel,
  onSelect,
  onIntent,
}: {
  entry: EnvironmentIssueEntry;
  selected: boolean;
  parentRowKey: string;
  environmentLabel?: string | undefined;
  onSelect: (entry: IssueRowTarget) => void;
  onIntent?: (entry: IssueRowTarget | null) => void;
}) {
  const locale = useFormattingLocale();
  return (
    <button
      type="button"
      data-sidebar-row={`issue:${entry.url}`}
      data-sidebar-parent={parentRowKey}
      aria-current={selected ? "true" : undefined}
      data-workspace-focus-default={selected ? "" : undefined}
      onClick={() => onSelect(entry)}
      onPointerEnter={() => onIntent?.(entry)}
      onPointerLeave={(event) => {
        if (event.currentTarget !== document.activeElement) onIntent?.(null);
      }}
      onFocus={() => onIntent?.(entry)}
      onBlur={(event) => {
        if (!event.currentTarget.matches(":hover")) onIntent?.(null);
      }}
      className={cn(
        "@container/issue-row flex w-full min-w-0 cursor-pointer items-center gap-2 px-3 py-2 text-left text-sidebar-foreground outline-hidden [content-visibility:auto] [contain-intrinsic-block-size:auto_64px] @md/issue-row:[contain-intrinsic-block-size:auto_48px] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring data-[workspace-auto-focus]:ring-0 pointer-coarse:min-h-[44px]",
        selected
          ? "bg-sidebar-row-selected [overflow-anchor:none] forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
          : "hover:bg-sidebar-row-hover",
      )}
    >
      <span className="flex w-4 shrink-0 justify-center">
        <IssueStateGlyph state={entry.state} />
      </span>
      <span className="min-w-0 flex-1">
        <span
          dir={textDirection(entry.title)}
          className={cn(
            "line-clamp-2 text-sm @md/issue-row:line-clamp-1",
            selected && "font-medium",
          )}
        >
          {entry.title}
        </span>
        <span
          className={cn(
            "flex min-w-0 items-center gap-1.5 text-xs",
            selected ? "text-(--sidebar-selected-meta)" : "text-muted-foreground",
          )}
        >
          <span className="shrink-0 font-mono tabular-nums">{entry.displayKey}</span>
          <SharedTooltipTrigger
            render={<span dir="ltr" className="truncate" />}
            label={entry.scope}
          >
            {entry.scope}
          </SharedTooltipTrigger>
          {environmentLabel ? (
            <span dir="auto" className="max-w-1/4 truncate">
              {environmentLabel}
            </span>
          ) : null}
          <span className="hidden min-w-0 items-center gap-1.5 @md/issue-row:flex">
            <PullRequestRowAuthor actor={entry.author} />
            {entry.assignees.length > 0 ? (
              <span className="flex items-center -space-x-1">
                {entry.assignees.slice(0, 3).map((assignee) => (
                  <PullRequestActorAvatar
                    key={assignee.login}
                    actor={assignee}
                    className="ring-1 ring-background"
                  />
                ))}
              </span>
            ) : null}
            {entry.labels.length > 0 ? (
              <span className="hidden min-w-0 items-center gap-1 @xl/issue-row:flex">
                {entry.labels.slice(0, 3).map((label, index) => (
                  <PullRequestLabelChip key={label.name} label={label}>
                    {index === 2 && entry.labels.length > 3 ? (
                      <span className="shrink-0">+{entry.labels.length - 3}</span>
                    ) : null}
                  </PullRequestLabelChip>
                ))}
              </span>
            ) : null}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap tabular-nums">
            {entry.commentCount > 0 ? (
              <span className="inline-flex items-center gap-0.5">
                <MessageSquareIcon aria-hidden className="size-3" />
                {formatCount(entry.commentCount, locale)}
              </span>
            ) : null}
            <RelativeTime timestamp={entry.updatedAt} />
          </span>
        </span>
      </span>
    </button>
  );
}

export const IssueRow = memo(IssueRowImpl);

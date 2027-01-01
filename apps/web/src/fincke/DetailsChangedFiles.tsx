// apps/web/src/fincke/DetailsChangedFiles.tsx
// show the working folder's changed files in thread details

import type { ReviewDiffFileStat } from "@456code/contracts/review";
import { buildFileLinkParentSuffixByPath } from "@456code/shared/fileLinks";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { DiffStatLabel } from "~/components/chat/DiffStatLabel";
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { basenameOfPath } from "~/pierre-icons";

const COLLAPSED_LIMIT = 8;
const EXPANDED_LIMIT = 200;
const CONTROL_CLASS = "pointer-coarse:min-h-11 scale-none! will-change-auto!";
const FILE_CLASS = "h-7 sm:h-7";

function ChangedFileRow(props: {
  file: ReviewDiffFileStat;
  theme: "light" | "dark";
  parentSuffix: string | undefined;
  onOpenFile: ((path: string) => void) | undefined;
}) {
  const gt = useGT();
  const { path, previousPath, changeType, additions, deletions } = props.file;
  const { onOpenFile, parentSuffix } = props;
  const name = basenameOfPath(path);
  const folder = parentSuffix ?? (name === path ? "" : path.slice(0, path.lastIndexOf("/")));
  const dot = name.lastIndexOf(".");
  const deleted = changeType === "deleted";
  const label = previousPath
    ? gt`${{ path }} (renamed from ${{ previousPath }})`
    : deleted
      ? gt`${{ path }} (deleted)`
      : changeType === "new"
        ? gt`${{ path }} (added)`
        : path;
  // the preview also uses two zeroes for binary files without line counts
  const hasCounts = additions > 0 || deletions > 0;
  return (
    <SharedTooltipTrigger
      variant="path"
      label={label}
      render={
        onOpenFile ? (
          <ThreadDetailsControl
            dir="ltr"
            className={cn(CONTROL_CLASS, FILE_CLASS)}
            aria-label={
              hasCounts
                ? `${label}, ${gt`${{ additions }} additions, ${{ deletions }} deletions`}`
                : label
            }
            onClick={() => onOpenFile(path)}
          />
        ) : (
          <div
            dir="ltr"
            role="group"
            aria-label={label}
            className={cn(THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS, "flex items-center", FILE_CLASS)}
          />
        )
      }
    >
      <PierreEntryIcon pathValue={path} kind="file" theme={props.theme} className="size-4" />
      <span aria-hidden className="flex min-w-0 flex-1 items-baseline text-xs font-normal">
        <span className={cn("truncate", deleted && "line-through")}>
          {dot > 0 ? name.slice(0, dot) : name}
        </span>
        {dot > 0 ? (
          <span className={cn("max-w-1/2 shrink-0 truncate", deleted && "line-through")}>
            {name.slice(dot)}
          </span>
        ) : null}
        {folder ? (
          // cut from the start, since the last folders tell same-name files apart
          <span
            dir="rtl"
            className={cn(
              "ml-1.5 flex-1 truncate text-left text-muted-foreground",
              parentSuffix && "min-w-[min(40%,9ch)]",
            )}
          >
            <bdi>{folder}</bdi>
          </span>
        ) : null}
      </span>
      {hasCounts ? (
        <DiffStatLabel
          additions={additions}
          deletions={deletions}
          layout="inline"
          className="shrink-0 text-2xs"
        />
      ) : null}
    </SharedTooltipTrigger>
  );
}

// key by environment and cwd so a new folder starts collapsed while live updates keep the choice
export function DetailsChangedFiles(props: {
  files: ReadonlyArray<ReviewDiffFileStat> | null;
  /** The server sends no list at all past its own limit. */
  tooMany: boolean;
  onOpenFile?: ((path: string) => void) | undefined;
  onOpenChanges?: (() => void) | undefined;
}): ReactNode {
  const { files, tooMany, onOpenFile, onOpenChanges } = props;
  const [expanded, setExpanded] = useState(false);
  const { resolvedTheme } = useTheme();
  const gt = useGT();
  if (!files?.length) {
    return tooMany ? (
      <p className="px-2.5 py-1 text-xs text-muted-foreground">
        <T>Too many files to list</T>
      </p>
    ) : null;
  }

  const visible = files.slice(0, expanded ? EXPANDED_LIMIT : COLLAPSED_LIMIT);
  const suffixes = buildFileLinkParentSuffixByPath(visible.map((file) => file.path));
  const capped = files.length > EXPANDED_LIMIT;
  const Chevron = expanded ? ChevronUpIcon : ChevronDownIcon;
  return (
    <div className="flex min-w-0 flex-col">
      {visible.map((file) => (
        <ChangedFileRow
          key={file.path}
          file={file}
          theme={resolvedTheme}
          parentSuffix={suffixes.get(file.path)}
          onOpenFile={onOpenFile}
        />
      ))}
      {files.length > COLLAPSED_LIMIT ? (
        <ThreadDetailsControl
          className={CONTROL_CLASS}
          tone="muted"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <Chevron aria-hidden className={THREAD_DETAILS_PANEL_CHEVRON_CLASS} />
          {expanded
            ? gt`Show less`
            : capped
              ? gt`Show first ${{ count: EXPANDED_LIMIT }}`
              : gt`Show all ${{ count: files.length }}`}
        </ThreadDetailsControl>
      ) : null}
      {expanded && capped && onOpenChanges ? (
        <ThreadDetailsControl className={CONTROL_CLASS} onClick={onOpenChanges}>
          <T>Open diff</T>
        </ThreadDetailsControl>
      ) : null}
    </div>
  );
}

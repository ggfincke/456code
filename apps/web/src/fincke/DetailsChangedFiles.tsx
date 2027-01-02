// apps/web/src/fincke/DetailsChangedFiles.tsx
// show the working folder's changed files in thread details

import type { ReviewDiffFileStat } from "@456code/contracts/review";
import { buildFileLinkParentSuffixByPath } from "@456code/shared/fileLinks";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { DiffStatLabel } from "~/components/chat/DiffStatLabel";
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { DIFF_FILE_TREE_STORAGE_KEY } from "~/diffPanelStore";
import { writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { useTheme } from "~/hooks/useTheme";
import { compareFilePaths } from "~/lib/compare-file-paths";
import { cn } from "~/lib/utils";
import { basenameOfPath } from "~/pierre-icons";

const PREVIEW_LIMIT = 6;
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
                ? gt`${{ label }}, ${{ additions }} additions, ${{ deletions }} deletions`
                : label
            }
            aria-description={gt`Show this file in the checkout diff`}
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

export function DetailsChangedFiles(props: {
  files: ReadonlyArray<ReviewDiffFileStat> | null;
  /** The server sends no list at all past its own limit. */
  tooMany: boolean;
  onOpenFile?: ((path: string) => void) | undefined;
  onOpenChanges?: (() => void) | undefined;
}): ReactNode {
  const { files, tooMany, onOpenFile, onOpenChanges } = props;
  const { resolvedTheme } = useTheme();
  const gt = useGT();
  if (!files?.length) {
    return tooMany ? (
      <p className="px-2.5 py-1 text-xs text-muted-foreground">
        <T>Too many files to list</T>
      </p>
    ) : null;
  }

  const sorted = files.toSorted((a, b) => compareFilePaths(a.path, b.path));
  const visible = sorted.slice(0, PREVIEW_LIMIT);
  const suffixes = buildFileLinkParentSuffixByPath(visible.map((file) => file.path));
  const openAll = () => {
    writeLocalStorageValue(DIFF_FILE_TREE_STORAGE_KEY, true, false, Schema.Boolean, {
      keepRejected: true,
    });
    const first = sorted[0];
    if (first && onOpenFile) onOpenFile(first.path);
    else onOpenChanges?.();
  };
  return (
    <div
      role="group"
      aria-label={gt`Files changed in this checkout`}
      className="flex min-w-0 flex-col"
    >
      {visible.map((file) => (
        <ChangedFileRow
          key={file.path}
          file={file}
          theme={resolvedTheme}
          parentSuffix={suffixes.get(file.path)}
          onOpenFile={onOpenFile}
        />
      ))}
      {files.length > PREVIEW_LIMIT && (onOpenFile || onOpenChanges) ? (
        <ThreadDetailsControl className={CONTROL_CLASS} tone="muted" onClick={openAll}>
          <ArrowUpRightIcon aria-hidden className={THREAD_DETAILS_PANEL_CHEVRON_CLASS} />
          <span className="truncate">{gt`View all ${{ count: files.length }} files in Diff`}</span>
        </ThreadDetailsControl>
      ) : null}
    </div>
  );
}

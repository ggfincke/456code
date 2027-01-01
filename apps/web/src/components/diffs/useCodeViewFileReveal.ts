// apps/web/src/components/diffs/useCodeViewFileReveal.ts
// position a diff viewer as requested files and lines load

import type {
  CodeViewScrollTarget,
  SelectedLineRange,
  FileDiffMetadata,
  SelectionSide,
} from "@pierre/diffs";
import { useEffect, useState } from "react";

interface FileRevealHandle {
  getInstance():
    | {
        getRenderedItems?(): readonly {
          id: string;
          instance: {
            getDiffForSearch?(): FileDiffMetadata | undefined;
            revealLine?(line: number, side?: SelectionSide): boolean;
            expandHunk?(hunkIndex: number, direction: "up" | "down", lineCount: number): void;
            getLinePosition(
              line: number,
              side?: SelectionSide,
            ): { top: number; height: number } | undefined;
          };
        }[];
      }
    | undefined;
  getItem(id: string): { collapsed?: boolean } | undefined;
  scrollTo(target: CodeViewScrollTarget): void;
}

// Mirrors the viewer's `revealLine`, which reads distances from the edges of the collapsed gap.
function expandPartialDiffToLine(
  diff: FileDiffMetadata,
  line: number,
  expandHunk: (hunkIndex: number, direction: "up" | "down", lineCount: number) => void,
): boolean {
  const { hunks } = diff;
  if (
    hunks.some(
      (hunk) => line >= hunk.additionStart && line < hunk.additionStart + hunk.additionCount,
    )
  ) {
    return false;
  }
  const next = hunks.findIndex((hunk) => line < hunk.additionStart);
  const previous = next === -1 ? hunks.at(-1) : hunks[next - 1];
  const fromStart = line - (previous ? previous.additionStart + previous.additionCount : 1) + 1;
  const after = next === -1 ? undefined : hunks[next];
  if (after === undefined) expandHunk(hunks.length, "up", fromStart + REVEAL_CONTEXT_LINES);
  else if (fromStart <= after.additionStart - line) {
    expandHunk(next, "up", fromStart + REVEAL_CONTEXT_LINES);
  } else expandHunk(next, "down", after.additionStart - line + REVEAL_CONTEXT_LINES);
  return true;
}

const REVEAL_CONTEXT_LINES = 10;

/**
 * Scrolls a code view to a file. `attach` is the viewer's ref and `flush` its post-render
 * handler, so a reveal asked before the viewer mounts, or for a file it does not hold yet, is
 * positioned once it does. A reveal belongs to the diff it was asked of, so a viewer remounted for
 * another diff scope, which no longer holds the file, drops it.
 */
export function createCodeViewFileReveal(scopeKey?: string) {
  let viewer: FileRevealHandle | null = null;
  let detachedInstance: object | undefined;
  let pending: {
    id: string;
    range?: SelectedLineRange;
    positionedFile?: boolean;
    loadingFile?: boolean;
    settling?: boolean;
  } | null = null;
  const flush = () => {
    if (pending === null || viewer === null) return;
    const item = viewer.getItem(pending.id);
    if (!viewer.getInstance() || item === undefined) return;
    if (item.collapsed === true) {
      // a deferred patch can fail and leave only its header and retry action
      if (scopeKey !== undefined && !pending.range && !pending.positionedFile) {
        pending.positionedFile = true;
        viewer.scrollTo({ type: "item", id: pending.id, align: "start" });
      }
      return;
    }
    const renderedItems = viewer.getInstance()?.getRenderedItems?.();
    if (pending.range && renderedItems) {
      const rendered = renderedItems.find((entry) => entry.id === pending?.id);
      if (!rendered) {
        if (!pending.positionedFile) {
          pending.positionedFile = true;
          viewer.scrollTo({ type: "item", id: pending.id, align: "start" });
        }
        return;
      }
      const diff = rendered.instance.getDiffForSearch?.();
      const additionLine = (line: number, side: SelectionSide | undefined) => {
        if (side !== "deletions" || !diff) return line;
        const next = diff.hunks.find((hunk) => line < hunk.deletionStart + hunk.deletionCount);
        const last = diff.hunks.at(-1);
        return next
          ? line + next.additionStart - next.deletionStart
          : last
            ? line +
              last.additionStart +
              last.additionCount -
              last.deletionStart -
              last.deletionCount
            : line;
      };
      const { range } = pending;
      const startLine = additionLine(range.start, range.side);
      const endLine = additionLine(range.end, range.endSide ?? range.side);
      // A patch-only diff holds no unchanged lines, and `revealLine` declines to expand it. The
      // viewer's own expander loads the file first, so a line outside every hunk is opened with it.
      if (diff?.isPartial && rendered.instance.expandHunk) {
        // Wait for the file contents the expander asked for.
        if (pending.loadingFile) return;
        const { expandHunk } = rendered.instance;
        // A removed line is always in a hunk, and a deleted file has no contents to load.
        const removed = (line: number, side: SelectionSide | undefined) =>
          side === "deletions" &&
          diff.hunks.some(
            (hunk) => line >= hunk.deletionStart && line < hunk.deletionStart + hunk.deletionCount,
          );
        const outside = [
          ...new Set([
            ...(removed(range.start, range.side) ? [] : [startLine]),
            ...(removed(range.end, range.endSide ?? range.side) ? [] : [endLine]),
          ]),
        ];
        const opened = outside.map((line) => expandPartialDiffToLine(diff, line, expandHunk));
        if (opened.some(Boolean)) {
          pending.loadingFile = true;
          return;
        }
      }
      const startExpanded = rendered.instance.revealLine?.(range.start, range.side);
      const endExpanded = rendered.instance.revealLine?.(range.end, range.endSide ?? range.side);
      if (startExpanded || endExpanded) return;
      if (
        !rendered.instance.getLinePosition(range.start, range.side) ||
        !rendered.instance.getLinePosition(range.end, range.endSide ?? range.side)
      )
        return;
    }
    const target = pending;
    // The diff's first load can remount the viewer or re-render it right after this scroll, which
    // loses it; the range is positioned once more on the next render that can hold it.
    pending = target.range && !target.settling ? { ...target, settling: true } : null;
    viewer.scrollTo(
      target.range
        ? { type: "range", id: target.id, range: target.range, align: "center" }
        : { type: "item", id: target.id, align: "start" },
    );
  };
  return {
    attach(next: FileRevealHandle | null) {
      // unscoped callers use item ids to distinguish a new comparison from a remount
      const previous = viewer?.getInstance() ?? detachedInstance;
      if (next === null) detachedInstance = previous;
      else {
        const instance = next.getInstance();
        if (pending !== null && previous !== undefined && instance !== previous) {
          if (
            scopeKey === undefined &&
            (instance === undefined || next.getItem(pending.id) === undefined)
          ) {
            pending = null;
          } else {
            // A new instance starts at the top and from the patch, so it must position and expand again.
            pending.positionedFile = false;
            pending.loadingFile = false;
          }
        }
        detachedInstance = undefined;
      }
      viewer = next;
      flush();
    },
    request(fileKey: string, range?: SelectedLineRange) {
      pending = { id: fileKey, ...(range ? { range } : {}) };
      flush();
    },
    /** The user scrolled; a reveal still being positioned must not pull them back. */
    cancel() {
      pending = null;
    },
    flush,
  };
}

export function useCodeViewFileReveal(scopeKey?: string) {
  // different comparisons can use the same file key while a lazy patch is loading
  const [current, setCurrent] = useState(() => ({
    scopeKey,
    reveal: createCodeViewFileReveal(scopeKey),
  }));
  if (current.scopeKey !== scopeKey) {
    setCurrent({ scopeKey, reveal: createCodeViewFileReveal(scopeKey) });
  }
  const { reveal } = current;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the viewer calls `flush` only after drawing a file on screen, so a requested file that loads off screen is positioned here
  useEffect(() => reveal.flush());
  return reveal;
}

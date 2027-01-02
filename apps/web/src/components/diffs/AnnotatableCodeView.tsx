import type {
  AnnotationSide,
  CodeViewDiffItem,
  CodeViewItem,
  DiffLineAnnotation,
  FileDiffMetadata,
  SelectedLineRange,
} from "@pierre/diffs";
import type { CodeViewHandle, CodeViewProps } from "@pierre/diffs/react";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { useEffect, useState, type ReactNode, type Ref } from "react";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { fnv1a32, resolveFileDiffPath } from "~/lib/diffRendering";
import {
  buildDiffReviewComment,
  diffReviewSelectionId,
  diffSelectionBottom,
  relocateDiffReviewComment,
  resolveDiffReviewPosition,
  restoreDiffReviewCommentRange,
  type ReviewCommentContext,
} from "~/reviewCommentContext";

import { nextFileCommentId } from "../files/fileCommentAnnotations";
import { AnnotationDraftForm, UnplacedAnnotationDrafts } from "./AnnotationDraftForm";
import {
  type AnnotationDraft,
  beginAnnotationDraft,
  moveAnnotationDrafts,
  removeAnnotationDraft,
  useAnnotationDraftOwner,
  useAnnotationDrafts,
} from "./annotationDrafts";
import { DiffCommentAnnotation } from "./DiffCommentAnnotation";
import { StyledDiffCodeView, type StyledDiffCodeViewOptions } from "./StyledDiffCodeView";

interface DiffCommentAnnotationEntry {
  id: string;
  kind: "draft" | "comment";
  range: SelectedLineRange;
  rangeLabel: string;
  text: string;
}

interface DiffCommentAnnotationGroup {
  entries: DiffCommentAnnotationEntry[];
  imagePath?: string;
}

type DiffCommentLineAnnotation = DiffLineAnnotation<DiffCommentAnnotationGroup>;
export type AnnotatableCodeViewHandle = CodeViewHandle<DiffCommentAnnotationGroup, undefined>;
const EMPTY_REVIEW_COMMENTS: ReadonlyArray<ReviewCommentContext> = [];
const EMPTY_ANNOTATIONS: DiffCommentLineAnnotation[] = [];

interface ViewerSelection {
  /** What the viewer reported, or null when a draft was focused without selecting its lines. */
  readonly lines: { readonly id: string; readonly range: SelectedLineRange } | null;
  /** The draft being written. Its lines are highlighted wherever a refresh moves them. */
  readonly draftId: string | null;
}

function annotationSide(range: SelectedLineRange): AnnotationSide {
  return (range.endSide ?? range.side) === "deletions" ? "deletions" : "additions";
}

function pushAnnotationEntry(
  annotations: DiffCommentLineAnnotation[],
  range: SelectedLineRange,
  entry: DiffCommentAnnotationEntry,
): void {
  const side = annotationSide(range);
  const existing = annotations.find(
    (annotation) => annotation.side === side && annotation.lineNumber === range.end,
  );
  if (existing) {
    existing.metadata.entries.push(entry);
    return;
  }
  annotations.push({
    side,
    lineNumber: range.end,
    metadata: { entries: [entry] },
  });
}

interface AnnotatableCodeViewProps {
  codeViewKey: string;
  files: ReadonlyArray<{
    fileDiff: FileDiffMetadata;
    filePath: string;
    fileKey: string;
    fileVersion: number;
    collapsed: boolean;
    viewed?: boolean;
  }>;
  pendingFiles: ReadonlyArray<FileDiffMetadata>;
  sectionId: string;
  sectionTitle: string;
  composerDraftTarget: ScopedThreadRef | DraftId;
  /**
   * The thread that owns unsent comments. Needed when `composerDraftTarget` can name something
   * else, such as a queued message being edited.
   */
  draftThreadRef?: ScopedThreadRef | null | undefined;
  /** Whether a path missing from `files` is only hidden or not listed yet, so its drafts wait. */
  isFileWithheld?: ((filePath: string) => boolean) | undefined;
  options: StyledDiffCodeViewOptions<DiffCommentAnnotationGroup>;
  viewerRef?: Ref<AnnotatableCodeViewHandle>;
  onScroll?: CodeViewProps<DiffCommentAnnotationGroup, undefined>["onScroll"];
  className?: string;
  renderCodeViewFooter?: () => ReactNode;
  unsafeCSSExtra?: string;
  renderHeaderMetadata?: (fileDiff: FileDiffMetadata, fileKey: string) => ReactNode;
  renderHeaderFilenameSuffix: (fileDiff: FileDiffMetadata) => ReactNode;
  renderHeaderPrefix: (
    fileDiff: FileDiffMetadata,
    fileKey: string,
    collapsed: boolean,
  ) => ReactNode;
  onFileCollapsedChange: (fileKey: string, collapsed: boolean) => void;
  /** Git sends no patch for an image, so its row can show the file at this path instead. */
  imagePreviewPath?: (fileDiff: FileDiffMetadata) => string | null;
  renderImagePreview?: (path: string) => ReactNode;
}

interface PlacedDraft {
  readonly fileKey: string;
  readonly comment: ReviewCommentContext;
}

function placeDrafts(
  drafts: ReadonlyArray<AnnotationDraft>,
  files: AnnotatableCodeViewProps["files"],
  isAwaited: (filePath: string) => boolean,
): { placedDrafts: PlacedDraft[]; unplacedDrafts: AnnotationDraft[] } {
  const placedDrafts: PlacedDraft[] = [];
  const unplacedDrafts: AnnotationDraft[] = [];
  for (const draft of drafts) {
    const { filePath } = draft.comment;
    let placed: PlacedDraft | null = null;
    for (const file of files) {
      if (file.filePath !== filePath) continue;
      // A refresh can move the quoted lines; the draft stays on them, not on their old numbers.
      const comment = relocateDiffReviewComment(file.fileDiff, draft.comment);
      if (comment === null) continue;
      placed = { fileKey: file.fileKey, comment };
      break;
    }
    if (placed) placedDrafts.push(placed);
    else if (draft.hasText && !isAwaited(filePath)) unplacedDrafts.push(draft);
  }
  return { placedDrafts, unplacedDrafts };
}

interface DiffSelectionContext {
  item: CodeViewItem<DiffCommentAnnotationGroup>;
}

export function AnnotatableCodeView({
  codeViewKey,
  files,
  pendingFiles,
  sectionId,
  sectionTitle,
  composerDraftTarget,
  draftThreadRef,
  isFileWithheld,
  options,
  viewerRef,
  onScroll,
  className,
  renderCodeViewFooter,
  unsafeCSSExtra,
  renderHeaderMetadata,
  renderHeaderFilenameSuffix,
  renderHeaderPrefix,
  onFileCollapsedChange,
  imagePreviewPath,
  renderImagePreview,
}: AnnotatableCodeViewProps) {
  const addReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const removeReviewComment = useComposerDraftStore((store) => store.removeReviewComment);
  const setReviewComments = useComposerDraftStore((store) => store.setReviewComments);
  const reviewComments = useComposerDraftStore(
    (store) => store.getComposerDraft(composerDraftTarget)?.reviewComments ?? EMPTY_REVIEW_COMMENTS,
  );
  const draftOwner = useAnnotationDraftOwner(draftThreadRef ?? composerDraftTarget);
  const drafts = useAnnotationDrafts(draftOwner, sectionId);
  const [selection, setSelection] = useState<ViewerSelection | null>(null);
  const [reselectId, setReselectId] = useState<string | null>(null);

  const filesByKey = new Map(files.map((file) => [file.fileKey, file]));
  const { placedDrafts, unplacedDrafts } = placeDrafts(
    drafts,
    files,
    // A file that is still loading shows its drafts once its lines are here.
    (filePath) =>
      pendingFiles.some((file) => resolveFileDiffPath(file) === filePath) ||
      isFileWithheld?.(filePath) === true,
  );
  const draftId = selection?.draftId ?? null;
  const activeDraft = placedDrafts.find((draft) => draft.comment.id === draftId);
  const selectedLines =
    draftId === null
      ? (selection?.lines ?? null)
      : activeDraft?.comment.selection
        ? { id: activeDraft.fileKey, range: activeDraft.comment.selection }
        : null;
  const selectedFileDiff =
    draftId === null && selectedLines ? filesByKey.get(selectedLines.id)?.fileDiff : undefined;
  if (selectedLines && selectedFileDiff && options.diffStyle === "unified") {
    // Pierre pins the + to the lower endpoint. Stacked context rows have no left-side gutter.
    const bottom = diffSelectionBottom(selectedFileDiff, selectedLines.range);
    if (
      bottom.side === "deletions" &&
      resolveDiffReviewPosition(selectedFileDiff, bottom.lineNumber, bottom.side)?.kind !==
        "deleted"
    ) {
      setSelection(null);
    }
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- queued comments live in the composer draft store; a refreshed diff moves the lines they quote, so their label and excerpt follow
  useEffect(() => {
    if (reviewComments.length === 0) return;
    let hasSectionDiffComment = false;
    for (const comment of reviewComments) {
      if (comment.sectionId === sectionId && (comment.fenceLanguage ?? "diff") === "diff") {
        hasSectionDiffComment = true;
        break;
      }
    }
    if (!hasSectionDiffComment) return;
    const filesByPath = new Map<string, (typeof files)[number]>();
    for (const candidate of files) {
      if (!filesByPath.has(candidate.filePath)) filesByPath.set(candidate.filePath, candidate);
    }
    let moved = false;
    const next = reviewComments.map((comment) => {
      if (comment.sectionId !== sectionId || (comment.fenceLanguage ?? "diff") !== "diff") {
        return comment;
      }
      const file = filesByPath.get(comment.filePath);
      if (!file) return comment;
      const relocated = relocateDiffReviewComment(file.fileDiff, comment);
      if (!relocated || relocated.diff === comment.diff) return comment;
      moved = true;
      return { ...comment, ...relocated };
    });
    if (moved) setReviewComments(composerDraftTarget, next);
  }, [composerDraftTarget, files, reviewComments, sectionId, setReviewComments]);

  const commentsByFilePath =
    reviewComments.length === 0 ? null : new Map<string, Array<(typeof reviewComments)[number]>>();
  if (commentsByFilePath !== null) {
    for (const comment of reviewComments) {
      if (
        comment.sectionId !== sectionId ||
        (comment.fenceLanguage ?? "diff") !== "diff" ||
        comment.text.trim().length === 0
      ) {
        continue;
      }
      const existing = commentsByFilePath.get(comment.filePath);
      if (existing) existing.push(comment);
      else commentsByFilePath.set(comment.filePath, [comment]);
    }
  }
  const items: CodeViewDiffItem<DiffCommentAnnotationGroup>[] = files.map(
    ({ fileDiff, filePath, fileKey, fileVersion, collapsed, viewed }) => {
      const fileComments = commentsByFilePath?.get(filePath);
      const fileDrafts = placedDrafts.filter((draft) => draft.fileKey === fileKey);
      const imagePath = imagePreviewPath?.(fileDiff) ?? null;
      let annotations: DiffCommentLineAnnotation[];
      if (fileComments === undefined && fileDrafts.length === 0 && imagePath === null) {
        annotations = EMPTY_ANNOTATIONS;
      } else {
        annotations = [];
        if (fileComments !== undefined) {
          for (const comment of fileComments) {
            const range = restoreDiffReviewCommentRange(fileDiff, comment);
            if (!range) continue;
            pushAnnotationEntry(annotations, range, {
              id: comment.id,
              kind: "comment",
              range,
              rangeLabel: comment.rangeLabel,
              text: comment.text,
            });
          }
        }
        for (const { comment } of fileDrafts) {
          if (!comment.selection) continue;
          pushAnnotationEntry(annotations, comment.selection, {
            id: comment.id,
            kind: "draft",
            range: comment.selection,
            rangeLabel: comment.rangeLabel,
            text: "",
          });
        }
        if (imagePath !== null) {
          annotations.push({
            side: "additions" as const,
            lineNumber: 0,
            metadata: { entries: [], imagePath },
          });
        }
      }
      let versionInput = `${fileVersion}:${collapsed ? "1" : "0"}:${viewed ? "1" : "0"}:${imagePath ?? ""}:`;
      if (annotations.length > 0) {
        let firstEntry = true;
        for (const annotation of annotations) {
          for (const entry of annotation.metadata.entries) {
            versionInput += `${firstEntry ? "" : ":"}${entry.kind}:${entry.id}:${entry.rangeLabel}:${entry.text}`;
            firstEntry = false;
          }
        }
      }
      return {
        id: fileKey,
        type: "diff",
        fileDiff,
        annotations,
        collapsed,
        version: fnv1a32(versionInput),
      };
    },
  );

  const changeSelection = (next: ViewerSelection["lines"]) => {
    setSelection((current) => {
      if (current?.draftId) {
        // Starting a draft reports its lines once more, and a refresh reports none.
        if (next === null) return current;
        if (
          current.lines?.id === next.id &&
          diffReviewSelectionId(next.id, current.lines.range) ===
            diffReviewSelectionId(next.id, next.range)
        ) {
          return current;
        }
      }
      return next === null ? null : { lines: next, draftId: null };
    });
  };
  const changeFocusedDraft = (entryId: string, focused: boolean) => {
    setSelection((current) => {
      if (focused) {
        return current?.draftId === entryId ? current : { lines: null, draftId: entryId };
      }
      return current?.draftId === entryId ? null : current;
    });
  };
  const changeFocusedDraftStable = useStableCallback(changeFocusedDraft);

  const removeEntry = (entryId: string) => {
    setSelection(null);
    if (drafts.some((draft) => draft.comment.id === entryId)) removeAnnotationDraft(entryId);
    else removeReviewComment(composerDraftTarget, entryId);
  };
  const removeEntryStable = useStableCallback(removeEntry);

  const submitEntry = (entryId: string, text: string) => {
    const draft = placedDrafts.find((candidate) => candidate.comment.id === entryId);
    if (!draft) return;
    addReviewComment(composerDraftTarget, { ...draft.comment, text: text.trim() });
    removeAnnotationDraft(entryId);
    setSelection(null);
  };
  const submitEntryStable = useStableCallback(submitEntry);

  const beginComment = (range: SelectedLineRange | null, context: DiffSelectionContext) => {
    if (!range) return;
    const item = context.item;
    if (item.type !== "diff" || !filesByKey.has(item.id)) return;
    const reselected = unplacedDrafts.find((draft) => draft.comment.id === reselectId);
    const comment = buildDiffReviewComment({
      id: reselected?.comment.id ?? nextFileCommentId(),
      sectionId,
      sectionTitle,
      filePath: resolveFileDiffPath(item.fileDiff),
      fileDiff: item.fileDiff,
      range,
      text: "",
    });
    if (!comment) return;
    // Commenting again on lines that already have a draft returns to it.
    const open = placedDrafts.find(
      (draft) =>
        draft.fileKey === item.id &&
        draft.comment.startIndex === comment.startIndex &&
        draft.comment.endIndex === comment.endIndex,
    );
    if (reselected) {
      moveAnnotationDrafts([comment]);
      setReselectId(null);
    } else if (!open) {
      beginAnnotationDraft({ owner: draftOwner, scope: sectionId, comment });
    }
    setSelection({
      lines: { id: item.id, range },
      draftId: reselected || !open ? comment.id : open.comment.id,
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <UnplacedAnnotationDrafts
        drafts={unplacedDrafts}
        focusedId={draftId}
        onFocusedChange={changeFocusedDraft}
        onCancel={removeEntry}
        reselect={{ activeId: reselectId, onChange: setReselectId }}
      />
      <StyledDiffCodeView<DiffCommentAnnotationGroup>
        key={codeViewKey}
        {...(viewerRef ? { viewerRef } : {})}
        {...(onScroll ? { onScroll } : {})}
        {...(className ? { className } : {})}
        {...(unsafeCSSExtra ? { unsafeCSSExtra } : {})}
        {...(renderHeaderMetadata
          ? {
              renderHeaderMetadata: (item: CodeViewItem<DiffCommentAnnotationGroup>) =>
                item.type === "diff" ? renderHeaderMetadata(item.fileDiff, item.id) : null,
            }
          : {})}
        {...(renderCodeViewFooter ? { renderCodeViewFooter } : {})}
        items={items}
        selectedLines={selectedLines}
        onSelectedLinesChange={changeSelection}
        options={{
          ...options,
          enableGutterUtility: true,
          enableLineSelection: true,
          onGutterUtilityClick: beginComment,
          onItemCollapsedChange: (_item, nextItem) =>
            onFileCollapsedChange(nextItem.id, nextItem.collapsed === true),
        }}
        renderHeaderFilenameSuffix={(item) =>
          item.type === "diff" ? renderHeaderFilenameSuffix(item.fileDiff) : null
        }
        renderHeaderPrefix={(item) =>
          item.type === "diff"
            ? renderHeaderPrefix(item.fileDiff, item.id, item.collapsed === true)
            : null
        }
        renderAnnotation={(...[annotation]) => {
          if (annotation.metadata.imagePath !== undefined) {
            return renderImagePreview?.(annotation.metadata.imagePath) ?? null;
          }
          const hasDraft = annotation.metadata.entries.some((entry) => entry.kind === "draft");
          return (
            <div
              className={hasDraft ? "py-1" : "divide-y divide-border/30 border-y border-border/30"}
            >
              {annotation.metadata.entries.map((entry) => {
                if (entry.kind === "draft") {
                  return (
                    <AnnotationDraftForm
                      key={entry.id}
                      draftId={entry.id}
                      rangeLabel={entry.rangeLabel}
                      focused={draftId === entry.id}
                      onFocusedChange={changeFocusedDraftStable}
                      onCancel={removeEntryStable}
                      onSubmit={submitEntryStable}
                    />
                  );
                }
                return (
                  <DiffCommentAnnotation
                    key={entry.id}
                    kind="comment"
                    rangeLabel={entry.rangeLabel}
                    text={entry.text}
                    onCancel={() => removeEntryStable(entry.id)}
                    onComment={(text) => submitEntryStable(entry.id, text)}
                    onDelete={() => removeEntryStable(entry.id)}
                  />
                );
              })}
            </div>
          );
        }}
      />
    </div>
  );
}

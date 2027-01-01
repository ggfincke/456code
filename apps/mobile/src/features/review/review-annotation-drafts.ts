// apps/mobile/src/features/review/review-annotation-drafts.ts
// retain unfinished notes while inspector and comment sheets remount
import { buildReviewCommentContextRecord } from "@456code/shared/reviewCommentFormat";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";

import { retainComposerAttachmentFileForPreview } from "../../lib/composerAttachmentPreviewRetention";
import {
  isFileBackedComposerAttachment,
  type DraftComposerImageAttachment,
} from "../../lib/composerImages";
import { appAtomRegistry } from "../../state/atom-registry";
import type { ReviewCommentTarget } from "./reviewCommentSelection";

interface AnnotationDraft {
  readonly label: string;
  readonly text: string;
  readonly attachments: ReadonlyArray<DraftComposerImageAttachment>;
  readonly release: () => void;
}

const annotationDrafts = Atom.family((_threadKey: string) =>
  Atom.make<ReadonlyMap<string, AnnotationDraft>>(new Map()).pipe(Atom.keepAlive),
);

export function annotationKey(target: ReviewCommentTarget) {
  const { diff } = buildReviewCommentContextRecord(target, "");
  return JSON.stringify([
    target.sectionId,
    target.filePath,
    target.startIndex,
    target.endIndex,
    diff,
  ]);
}

export function useAnnotations(threadKey: string) {
  return useAtomValue(annotationDrafts(threadKey));
}

export function saveAnnotation(
  threadKey: string,
  key: string,
  label: string,
  text: string,
  attachments: ReadonlyArray<DraftComposerImageAttachment>,
) {
  const drafts = new Map(appAtomRegistry.get(annotationDrafts(threadKey)));
  const previous = drafts.get(key);
  if (!text && !attachments.length) {
    drafts.delete(key);
  } else if (previous?.attachments === attachments) {
    drafts.set(key, { ...previous, text });
  } else {
    const releases = attachments.flatMap((attachment) =>
      isFileBackedComposerAttachment(attachment)
        ? [retainComposerAttachmentFileForPreview(attachment)]
        : [],
    );
    drafts.set(key, {
      label,
      text,
      attachments,
      release: () => releases.forEach((release) => release()),
    });
  }
  appAtomRegistry.set(annotationDrafts(threadKey), drafts);
  if (previous && drafts.get(key)?.release !== previous.release) previous.release();
}

import { useGT } from "gt-react";
import { QuoteIcon } from "lucide-react";

import {
  type AnnotationDraft,
  removeAnnotationDraft,
  setAnnotationDraftText,
  useAnnotationDrafts,
  useAnnotationDraftStore,
} from "./annotationDrafts";
import { DiffCommentAnnotation } from "./DiffCommentAnnotation";

interface AnnotationDraftFormProps {
  readonly draftId: string;
  readonly rangeLabel: string;
  /** Takes focus when it opens. A draft that was only restored leaves focus where it is. */
  readonly focused: boolean;
  readonly onFocusedChange: (draftId: string, focused: boolean) => void;
  readonly onCancel: (draftId: string) => void;
  /** Null while the draft has no lines to be added with. */
  readonly onSubmit: ((draftId: string, text: string) => void) | null;
  readonly reselect?: { readonly active: boolean; readonly onToggle: () => void } | undefined;
}

export function AnnotationDraftForm({
  draftId,
  rangeLabel,
  focused,
  onFocusedChange,
  onCancel,
  onSubmit,
  reselect,
}: AnnotationDraftFormProps) {
  const gt = useGT();
  const text = useAnnotationDraftStore((state) => state.texts[draftId] ?? "");
  const secondaryAction = onSubmit
    ? {
        label: gt({ context: "verb, quotes selected code into the prompt" })`Quote`,
        icon: <QuoteIcon className="size-3" aria-hidden="true" />,
        allowEmpty: true,
        onAction: (submitted: string) => onSubmit(draftId, submitted),
      }
    : reselect
      ? {
          label: reselect.active ? gt`Stop selecting` : gt`Select lines again`,
          allowEmpty: true,
          onAction: reselect.onToggle,
        }
      : null;
  return (
    <div
      onFocus={() => onFocusedChange(draftId, true)}
      onBlur={(event) => {
        const form = event.currentTarget;
        form.ownerDocument.defaultView?.requestAnimationFrame(() => {
          // A refresh that redraws the form, or a switch to another window, is not leaving it.
          if (form.isConnected && !form.contains(form.ownerDocument.activeElement)) {
            onFocusedChange(draftId, false);
          }
        });
      }}
    >
      <DiffCommentAnnotation
        kind="draft"
        rangeLabel={rangeLabel}
        text={text}
        focusOnMount={focused}
        submitBlocked={onSubmit === null}
        onTextChange={(next) => setAnnotationDraftText(draftId, next)}
        onCancel={() => onCancel(draftId)}
        onComment={(submitted) => onSubmit?.(draftId, submitted)}
        {...(secondaryAction ? { secondaryAction } : {})}
      />
    </div>
  );
}

interface UnplacedAnnotationDraftsProps {
  readonly drafts: ReadonlyArray<AnnotationDraft>;
  readonly focusedId: string | null;
  readonly onFocusedChange: (draftId: string, focused: boolean) => void;
  readonly onCancel: (draftId: string) => void;
  /** Left out where no lines can be selected; `message` then says why. */
  readonly reselect?:
    | { readonly activeId: string | null; readonly onChange: (draftId: string | null) => void }
    | undefined;
  readonly message?: string | undefined;
}

/** Drafts whose lines changed or went away, kept editable above the code until they get new ones. */
export function UnplacedAnnotationDrafts({
  drafts,
  focusedId,
  onFocusedChange,
  onCancel,
  reselect,
  message,
}: UnplacedAnnotationDraftsProps) {
  const gt = useGT();
  if (drafts.length === 0) return null;
  return (
    <section
      aria-label={gt`Comments that need lines`}
      className="max-h-1/2 shrink-0 divide-y divide-border/30 overflow-auto border-b border-border"
    >
      {drafts.map(({ comment }) => {
        const active = reselect?.activeId === comment.id;
        return (
          <div key={comment.id} className="py-1">
            <p className="px-3 pt-1 text-xs break-all text-foreground">{comment.filePath}</p>
            <p role="status" className="px-3 text-xs text-muted-foreground">
              {message ??
                (active
                  ? gt`Select the lines this comment is about.`
                  : gt`The lines for this comment changed or are gone. Select lines again to add it.`)}
            </p>
            <AnnotationDraftForm
              draftId={comment.id}
              rangeLabel={comment.rangeLabel}
              focused={focusedId === comment.id}
              onFocusedChange={onFocusedChange}
              onCancel={onCancel}
              onSubmit={null}
              reselect={
                reselect
                  ? { active, onToggle: () => reselect.onChange(active ? null : comment.id) }
                  : undefined
              }
            />
          </div>
        );
      })}
    </section>
  );
}

/** The same list for a place that has no code to show, such as a file that cannot be read. */
export function SavedAnnotationDrafts({
  owner,
  scope,
  filePath,
  message,
}: {
  readonly owner: string;
  readonly scope: string;
  readonly filePath?: string | undefined;
  readonly message: string;
}) {
  const drafts = useAnnotationDrafts(owner, scope, filePath);
  return (
    <UnplacedAnnotationDrafts
      drafts={drafts.filter((draft) => draft.hasText)}
      focusedId={null}
      onFocusedChange={() => {}}
      onCancel={removeAnnotationDraft}
      message={message}
    />
  );
}

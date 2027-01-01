import { T, useGT, useMessages } from "gt-react";
import { reviewCommentRangeText } from "~/lib/composerContextRecords";
import { isMacPlatform } from "~/lib/utils";
import { MessageCircle, Trash2 } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import {
  PullRequestMarkdownTextarea,
  type PullRequestCompletionScope,
} from "~/components/pullRequest/PullRequestMarkdownTextarea";
import { markdownProseDirection } from "~/textDirection";

import { isCommentSubmitShortcut } from "./commentSubmitShortcut";

interface DiffCommentSecondaryAction {
  readonly label: string;
  readonly icon?: ReactNode;
  readonly allowEmpty?: boolean;
  readonly onAction: (text: string) => void;
}

interface DiffCommentAnnotationProps {
  kind: "draft" | "comment";
  rangeLabel: string;
  text: string;
  onTextChange?: (text: string) => void;
  onCancel: () => void;
  onComment: (text: string) => void;
  onDelete?: () => void;
  placeholder?: string;
  submitLabel?: string;
  pending?: boolean;
  /** Keeps the text editable while the comment has no lines to be added with. */
  submitBlocked?: boolean;
  secondaryAction?: DiffCommentSecondaryAction;
  focusOnMount?: boolean;
  /** Set only for pull request comments, where `@` completes the repository's users. */
  completionScope?: PullRequestCompletionScope | null;
}

export function DiffCommentAnnotation({
  kind,
  rangeLabel,
  text,
  onTextChange,
  onCancel,
  onComment,
  onDelete,
  placeholder,
  submitLabel,
  pending = false,
  submitBlocked = false,
  secondaryAction,
  focusOnMount = true,
  completionScope = null,
}: DiffCommentAnnotationProps) {
  const gt = useGT();
  const messages = useMessages();
  const [localDraftText, setLocalDraftText] = useState("");
  const displayedText = kind === "draft" && !onTextChange ? localDraftText : text;
  const trimmedText = displayedText.trim();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the draft textarea on the next animation frame after mount
  useLayoutEffect(() => {
    if (kind !== "draft" || !focusOnMount) return;
    const frame = window.requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      const form = textarea?.closest("[data-diff-comment-annotation]");
      // Tabbing back to one of the form's buttons must not jump to its text.
      if (form?.contains(form.ownerDocument.activeElement)) return;
      textarea?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusOnMount, kind]);

  if (kind === "comment") {
    return (
      <div
        data-diff-comment-annotation
        className="group/comment flex min-w-0 items-start gap-2.5 border-s-2 border-primary/55 bg-primary/[0.045] px-3 py-2.5 font-sans text-foreground selection:bg-primary selection:text-primary-foreground"
        contentEditable={false}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <MessageCircle className="size-3.5 h-5 shrink-0 text-primary/70" aria-hidden="true" />
        <p
          className="min-w-0 flex-1 whitespace-pre-wrap text-sm leading-5"
          dir={markdownProseDirection(displayedText)}
        >
          {displayedText}
        </p>
        {onDelete ? (
          <span className="-my-1 -mr-1 flex shrink-0 opacity-0 transition-opacity group-hover/comment:opacity-100 focus-within:opacity-100 max-sm:opacity-100">
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Remove from message`}
              onClick={onDelete}
            >
              <Trash2 className="size-3" />
            </Button>
          </span>
        ) : null}
      </div>
    );
  }

  const submit = (action: (text: string) => void, allowEmpty = false) => {
    if (!pending && (allowEmpty || trimmedText)) action(trimmedText);
  };

  const shortcut = `${isMacPlatform(navigator.platform) ? "⌘" : "Ctrl"} + Enter`;

  // Pierre hides native carets and selection; textarea comments need their own visible feedback.
  return (
    <div
      data-diff-comment-annotation
      className="px-3 py-2 font-sans text-foreground caret-foreground selection:bg-primary selection:text-primary-foreground"
      contentEditable={false}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          !(event.target instanceof Node) ||
          !event.currentTarget.contains(event.target)
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        // Escape leaves a written comment open; only Cancel throws its text away.
        if (trimmedText && event.target instanceof HTMLElement) event.target.blur();
        else onCancel();
      }}
    >
      <PullRequestMarkdownTextarea
        ref={textareaRef}
        completionScope={completionScope}
        autoFocus={focusOnMount}
        size="sm"
        value={displayedText}
        dir={markdownProseDirection(displayedText)}
        placeholder={placeholder ?? gt`Add a comment…`}
        aria-label={gt`Comment on lines ${{ rangeLabel: reviewCommentRangeText(rangeLabel, messages) }}`}
        onValueChange={onTextChange ?? setLocalDraftText}
        onFocus={(event) => {
          const end = event.currentTarget.value.length;
          event.currentTarget.setSelectionRange(end, end);
        }}
        onKeyDown={(event) => {
          // Unclaimed, an IME Escape would close the right panel sheet or leave the pull requests page.
          if (event.nativeEvent.isComposing || event.keyCode === 229) {
            event.stopPropagation();
            return;
          }
          if (isCommentSubmitShortcut(event, trimmedText, pending || submitBlocked)) {
            event.preventDefault();
            submit(onComment);
          }
        }}
      />
      <div className="@container mt-1.5 flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
        <span className="mr-auto text-3xs text-muted-foreground/70 @max-xs:hidden">
          {submitBlocked
            ? null
            : submitLabel === undefined
              ? gt`${{ shortcut }} to add to message`
              : shortcut}
        </span>
        <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1">
          <Button variant="ghost-muted" size="xs" onClick={onCancel}>
            <T>Cancel</T>
          </Button>
          {secondaryAction ? (
            <Button
              size="xs"
              variant="outline"
              disabled={pending || (!secondaryAction.allowEmpty && !trimmedText)}
              onClick={() => submit(secondaryAction.onAction, secondaryAction.allowEmpty)}
            >
              {secondaryAction.icon}
              {secondaryAction.label}
            </Button>
          ) : null}
          <Button
            size="xs"
            disabled={pending || submitBlocked || !trimmedText}
            onClick={() => submit(onComment)}
          >
            {submitLabel ??
              gt({ context: "verb, adds a code comment to the prompt" })`Add to message`}
          </Button>
        </div>
      </div>
    </div>
  );
}

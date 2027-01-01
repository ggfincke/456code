import { useAtomCommand } from "~/state/use-atom-command";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { PullRequestRef, PullRequestReviewVerdict } from "@456code/contracts/pullRequest";
import { CheckIcon, MessageSquareIcon, XCircleIcon } from "lucide-react";
import { getMessages, msg, part, plural, useGT, useMessages, type Msg } from "gt-react";
import { useState, type ReactNode, type RefObject } from "react";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { squashAtomCommandFailure } from "@456code/client-runtime/state/runtime";

import { isCommentSubmitShortcut } from "../diffs/commentSubmitShortcut";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "../ui/select";
import { toastManager } from "../ui/toast";
import { readableFailure } from "./pullRequestDetail.logic";
import {
  pullRequestReviewKey,
  usePendingReviewComments,
  usePullRequestReviewStore,
} from "./pullRequestReviewStore";
import {
  PullRequestMarkdownTextarea,
  type PullRequestCompletionScope,
} from "./PullRequestMarkdownTextarea";

import { ApprovalNote } from "./pullRequestPresentation";

const VERDICTS: ReadonlyArray<{
  readonly value: PullRequestReviewVerdict;
  readonly label: string | Msg;
  readonly sent: () => string | Msg;
  readonly icon: ReactNode;
}> = [
  {
    value: "comment",
    label: msg({ context: "review verdict" })`Comment`,
    sent: () => msg("Review submitted"),
    icon: <MessageSquareIcon className="size-3" />,
  },
  {
    value: "approve",
    label: msg({ context: "review verdict" })`Approve`,
    sent: () => msg("Review submitted"),
    icon: <CheckIcon className="size-3" />,
  },
  {
    value: "request-changes",
    label: msg("Request changes"),
    sent: () => msg("Changes requested"),
    icon: <XCircleIcon className="size-3" />,
  },
];

export function PullRequestReviewForm({
  environmentId,
  reference,
  headSha,
  completionScope,
  verdicts,
  approvalAdvisory,
  textareaRef,
  pending,
  onPendingChange,
  onSubmitted,
  onRefused,
}: {
  environmentId: EnvironmentId;
  reference: PullRequestRef;
  /** The head on screen, which the review is pinned to. */
  headSha: string | undefined;
  completionScope: PullRequestCompletionScope | null;
  verdicts: ReadonlyArray<PullRequestReviewVerdict>;
  approvalAdvisory: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  pending: boolean;
  onPendingChange: (pending: boolean) => void;
  onSubmitted: () => void;
  onRefused: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [requestedVerdict, setRequestedVerdict] = useState<PullRequestReviewVerdict>("comment");
  const comments = usePendingReviewComments(reference);
  const reviewKey = pullRequestReviewKey(reference);
  const body = usePullRequestReviewStore((store) => store.summaries[reviewKey] ?? "");
  const removeComments = usePullRequestReviewStore((store) => store.removeComments);
  const setSummary = usePullRequestReviewStore((store) => store.setSummary);
  const clearSummary = usePullRequestReviewStore((store) => store.clearSummary);
  const submitReview = useAtomCommand(pullRequestEnvironment.submitReview, {
    reportFailure: false,
  });

  const offered = VERDICTS.filter((verdict) => verdicts.includes(verdict.value));
  const selectedVerdict =
    offered.find((verdict) => verdict.value === requestedVerdict) ?? offered[0];
  const commentOnly = offered.length === 1 && selectedVerdict?.value === "comment";

  const submit = async (verdict: (typeof VERDICTS)[number], text: string) => {
    const submittedComments = usePullRequestReviewStore.getState().drafts[reviewKey] ?? [];
    if (pending || !canSubmit(verdict.value, text, submittedComments.length)) return;
    const submittedBody = text;
    onPendingChange(true);
    const result = await submitReview({
      environmentId,
      input: {
        ...reference,
        ...(headSha === undefined ? {} : { expectedHeadSha: headSha }),
        verdict: verdict.value,
        body: submittedBody,
        comments: submittedComments,
      },
    });
    onPendingChange(false);
    const messages = await getMessages();
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: messages(msg("The review could not be submitted")),
        description: readableFailure(
          squashAtomCommandFailure(result),
          messages(msg("The host refused the review. Your draft is still here to try again.")),
        ),
      });
      onRefused();
      return;
    }
    // Preserve comments and summary edits made during submission.
    removeComments(
      reviewKey,
      submittedComments.map((comment) => comment.id),
    );
    clearSummary(reviewKey, submittedBody);
    toastManager.add({ type: "success", title: messages(verdict.sent()) });
    onSubmitted();
  };

  const canSubmit = (verdict: PullRequestReviewVerdict, summary: string, commentCount: number) =>
    verdict === "approve" || summary.trim().length > 0 || commentCount > 0;
  const placeholder =
    selectedVerdict === undefined || canSubmit(selectedVerdict.value, "", comments.length)
      ? gt`Summarize your review (optional)`
      : gt`Summarize your review or add line comments`;

  return (
    <>
      <PullRequestMarkdownTextarea
        ref={textareaRef}
        completionScope={completionScope}
        rows={3}
        value={body}
        placeholder={placeholder}
        aria-label={gt`Review summary`}
        onValueChange={(next) => setSummary(reviewKey, next)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat) return;
          if (
            selectedVerdict !== undefined &&
            isCommentSubmitShortcut(event, body, pending, true)
          ) {
            event.preventDefault();
            event.stopPropagation();
            void submit(selectedVerdict, body);
          }
        }}
      />
      {approvalAdvisory && selectedVerdict?.value === "approve" ? (
        <p className="mt-2 text-muted-foreground text-xs">
          <ApprovalNote />
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
        <p className="min-w-40 flex-1 text-xs text-muted-foreground">
          {commentOnly
            ? comments.length === 0
              ? gt`Sends your summary as one review.`
              : gt`${plural(
                  { count: comments.length },
                  {
                    one: part`Sends your summary and ${{ count: comments.length }} line comment as one review.`,
                    other: part`Sends your summary and ${{ count: comments.length }} line comments as one review.`,
                  },
                )}`
            : comments.length === 0
              ? gt`Sends your verdict and summary as one review.`
              : gt`${plural(
                  { count: comments.length },
                  {
                    one: part`Sends your verdict, summary and ${{ count: comments.length }} line comment as one review.`,
                    other: part`Sends your verdict, summary and ${{ count: comments.length }} line comments as one review.`,
                  },
                )}`}
        </p>
        {offered.length > 1 ? (
          <Select
            value={selectedVerdict?.value ?? null}
            disabled={pending}
            onValueChange={(value) => {
              if (value !== null) setRequestedVerdict(value);
            }}
          >
            <SelectTrigger size="xs" className="w-auto min-w-0" aria-label={gt`Review verdict`}>
              <span className="flex items-center gap-1.5">
                {selectedVerdict?.icon}
                {selectedVerdict ? resolve(selectedVerdict.label) : null}
              </span>
            </SelectTrigger>
            <SelectPopup side="top" alignItemWithTrigger={false}>
              {offered.map((verdict) => (
                <SelectItem key={verdict.value} value={verdict.value}>
                  <span className="flex items-center gap-1.5">
                    {verdict.icon}
                    {resolve(verdict.label)}
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : null}
        <Button
          size="xs"
          disabled={
            pending ||
            selectedVerdict === undefined ||
            !canSubmit(selectedVerdict.value, body, comments.length)
          }
          onClick={() => {
            if (selectedVerdict !== undefined) void submit(selectedVerdict, body);
          }}
        >
          {pending ? gt`Submitting...` : gt`Submit review`}
        </Button>
      </div>
    </>
  );
}

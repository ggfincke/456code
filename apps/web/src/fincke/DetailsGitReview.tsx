// apps/web/src/fincke/DetailsGitReview.tsx
// draws what a combined git action will touch & do before it runs
import { T, useGT } from "gt-react";
import { CloudUploadIcon, GitCommitIcon } from "lucide-react";
import { useId, type ReactNode } from "react";

import type { GitReviewStep } from "~/components/GitActionsControl.logic";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";

const STEP_ICONS = {
  commit: GitCommitIcon,
  push: CloudUploadIcon,
  pr: PullRequestGlyph.pullRequest,
} as const;

export interface DetailsGitReviewPlace {
  readonly repository: string;
  /** The folder on the host the steps run in. */
  readonly checkout: string;
  /** The host that folder is on. Null while its name is unknown. */
  readonly host: string | null;
  readonly branch: string | null;
  readonly isDefaultBranch: boolean;
  /** The source control host & its address. Null without a known provider. */
  readonly destination: string | null;
}

function ReviewRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-medium wrap-anywhere">{children}</dd>
    </div>
  );
}

export function DetailsGitReview(props: {
  place: DetailsGitReviewPlace;
  steps: readonly GitReviewStep[];
  /** Facts about the run that belong to no single step. */
  notes: readonly string[];
}): ReactNode {
  const { place, steps, notes } = props;
  const gt = useGT();
  const stepsHeadingId = useId();
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1">
        <ReviewRow label={<T context="source code repository">Repository</T>}>
          <bdi>{place.repository}</bdi>
        </ReviewRow>
        <ReviewRow label={<T context="the folder Git actions run in">Checkout</T>}>
          <bdi dir="ltr">{place.checkout}</bdi>
          {place.host ? (
            <span className="block font-normal text-muted-foreground">
              {gt`on ${{ host: place.host }}`}
            </span>
          ) : null}
        </ReviewRow>
        <ReviewRow label={<T context="git branch">Branch</T>}>
          <bdi dir="ltr">{place.branch ?? gt`(detached HEAD)`}</bdi>
          {place.isDefaultBranch ? (
            <span className="block text-warning">
              <T>Default branch</T>
            </span>
          ) : null}
        </ReviewRow>
        <ReviewRow label={<T context="where a push goes">Destination</T>}>
          {place.destination ? (
            <bdi dir="ltr">{place.destination}</bdi>
          ) : (
            <T>Remote of this branch</T>
          )}
        </ReviewRow>
      </dl>
      <div className="space-y-1.5">
        <p id={stepsHeadingId} className="text-muted-foreground">
          <T context="heading of an ordered list">Steps</T>
        </p>
        <ol aria-labelledby={stepsHeadingId} className="space-y-2">
          {steps.map((step) => {
            const Icon = STEP_ICONS[step.id];
            return (
              <li key={step.id} className="flex items-start gap-2">
                <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 wrap-anywhere">
                  <p className="font-medium">{step.title}</p>
                  {step.details.map((detail) => (
                    <p key={detail} className="text-xs text-muted-foreground">
                      {detail}
                    </p>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      {notes.map((note) => (
        <p key={note} className="text-xs text-muted-foreground">
          {note}
        </p>
      ))}
    </div>
  );
}

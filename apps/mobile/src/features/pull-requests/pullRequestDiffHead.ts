// apps/mobile/src/features/pull-requests/pullRequestDiffHead.ts
// which commit the diff on screen was read at, & what has to wait until that is known
import { pullRequestReviewKey } from "@456code/client-runtime/pull-request-review-drafts";
import { msg, type Msg } from "gt-react-native";
import { useState } from "react";

import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery, type EnvironmentQueryView } from "../../state/query";
import { pullRequestTarget, type PullRequestDiffParams } from "./usePullRequestDiff";

/** Why nothing may act on the diff on screen: it isn't known to show the newest commit. */
export type PullRequestDiffBlock = "loading" | "stale" | "failed";

export const DIFF_BLOCK_REASONS: Record<PullRequestDiffBlock, string | Msg> = {
  loading: msg("Loading the latest changes…"),
  stale: msg("The branch changed since these files loaded. Reload changes first."),
  failed: msg("Couldn't load the latest changes. Reload changes first."),
};

interface DiffPin {
  /** The diff it belongs to; a reused route must not keep another one's commit. */
  readonly scopeKey: string;
  /** The commit the rows are known to include; null until a read has shown it. */
  readonly sha: string | null;
  readonly read: "loading" | "failed" | "done";
  /** An earlier read came first, so this one was asked for. */
  readonly again?: boolean;
}

export function pullRequestDiffBlock(
  pin: Pick<DiffPin, "sha" | "read"> | null,
  headSha: string | null,
  query: Pick<EnvironmentQueryView<unknown>, "isPending" | "error">,
): PullRequestDiffBlock | null {
  if (pin === null || pin.read === "loading" || query.isPending) return "loading";
  if (pin.sha !== null && pin.sha !== headSha) return "stale";
  return pin.sha === null || pin.read === "failed" || query.error !== null ? "failed" : null;
}

/**
 * The commit a diff was read at. Answers don't name one, and both the phone and the server can
 * hand back an older one, so only a read made after the server dropped its copy counts.
 */
export function usePullRequestDiffHead(input: {
  readonly params: PullRequestDiffParams;
  readonly headSha: string | null;
  readonly opened: boolean;
}) {
  const { params, headSha, opened } = input;
  const ofCommit = Boolean(params.commit);
  const scopeKey = `${pullRequestReviewKey(params)}:${params.commit ?? "all"}`;
  const [held, setHeld] = useState<DiffPin | null>(null);
  const pin = held?.scopeKey === scopeKey ? held : null;
  // one commit's own changes never move, so there is nothing to read again.
  if (ofCommit && pin === null && headSha !== null)
    setHeld({ scopeKey, sha: headSha, read: "done" });
  const query = useEnvironmentQuery(
    opened && !ofCommit ? composerPullRequests.diff(pullRequestTarget(params)) : null,
  );
  const sha = pin?.sha ?? null;
  return {
    sha,
    stale: !ofCommit && sha !== null && headSha !== null && sha !== headSha,
    block: ofCommit ? null : pullRequestDiffBlock(pin, headSha, query),
    reloading: pin?.read === "loading" && pin.again === true,
    unread: !ofCommit && pin === null && headSha !== null,
    /** Starts a read; call the result with the commit it was made at, or null if it failed. */
    startRead: () => {
      const reading: DiffPin = { scopeKey, sha, read: "loading", again: pin !== null };
      setHeld(reading);
      return (readAt: string | null) =>
        setHeld((current) =>
          current !== reading
            ? current
            : readAt === null
              ? { ...reading, read: "failed" }
              : { scopeKey, sha: readAt, read: "done" },
        );
    },
  };
}

export type PullRequestDiffHead = ReturnType<typeof usePullRequestDiffHead>;

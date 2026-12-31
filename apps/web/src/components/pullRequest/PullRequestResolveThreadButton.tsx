import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type {
  PullRequestDetailView,
  PullRequestRef,
  PullRequestConversationThread,
} from "@456code/contracts/pullRequest";
import { canResolvePullRequestThread } from "@456code/client-runtime/pull-request-editing";
import { useMessages, msg, useGT } from "gt-react";
import { useState } from "react";

import { pullRequestEnvironment } from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

/** Shown once, on the first comment of a review thread. */
export function PullRequestResolveThreadButton({
  environmentId,
  reference,
  detail,
  thread,
  onRefresh,
}: {
  environmentId: EnvironmentId;
  reference: PullRequestRef;
  detail: PullRequestDetailView;
  thread: Pick<PullRequestConversationThread, "id" | "isResolved" | "canResolve">;
  onRefresh: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const [pending, setPending] = useState(false);
  const setThreadResolution = useAtomCommand(pullRequestEnvironment.setThreadResolution, {
    reportFailure: false,
  });
  if (!detail.capabilities.review.resolve || !canResolvePullRequestThread(detail, thread)) {
    return null;
  }

  const toggle = async () => {
    setPending(true);
    const result = await setThreadResolution({
      environmentId,
      input: { ...reference, threadId: thread.id, resolved: !thread.isResolved },
    });
    setPending(false);
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: m(msg("The conversation could not be updated")) });
      return;
    }
    onRefresh();
  };

  return (
    <Button
      size="xs"
      variant="ghost"
      className="shrink-0"
      disabled={pending}
      onClick={() => void toggle()}
    >
      {thread.isResolved ? gt`Unresolve` : gt`Resolve`}
    </Button>
  );
}

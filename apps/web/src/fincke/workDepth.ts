// apps/web/src/fincke/workDepth.ts
// which depth a draft sends w/, & how it joins the message
import type { OrchestrationMessageContext } from "@456code/contracts/composerContext";
import type { DepthPolicy, DepthSelection, WorkJobView } from "@456code/contracts/fanOut";

/** The user's edit wins, then the active job, then the setting. The job's id is always the live one. */
export function resolveDepth(input: {
  readonly edited: DepthSelection | null;
  readonly job: Pick<WorkJobView, "id" | "policy"> | null | undefined;
  readonly settings: DepthPolicy;
}): DepthSelection {
  const { edited, job, settings } = input;
  if (edited?.outsideJob) return { policy: edited.policy, outsideJob: true };
  return {
    policy: edited?.policy ?? job?.policy ?? settings,
    ...(job ? { jobId: job.id } : {}),
  };
}

/** A new thread keeps the shown policy, but it has no part in this thread's job. */
export const depthForNewThread = (depth: DepthSelection | null): DepthSelection | null =>
  depth && { policy: depth.policy };

export const withDepth = (
  context: OrchestrationMessageContext | undefined,
  depth: DepthSelection | null,
): OrchestrationMessageContext | undefined =>
  depth ? { version: 1, records: [], ...context, depth } : context;

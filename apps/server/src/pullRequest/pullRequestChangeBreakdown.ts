import type { PullRequestChangeBreakdown } from "@456code/contracts/pullRequest";
import { summarizeChangedFiles } from "@456code/shared/changedFileKind";
import type { ProviderFileStats } from "@456code/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}

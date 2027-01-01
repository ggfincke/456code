// apps/mobile/src/features/usage/usageSection.ts
// the Usage section to open, from a link or from the last visit

import type { UsageChartMetric } from "./usageChartData";

export type UsageSection = UsageChartMetric | "limits";

/** A link that names a section wins; the widgets always open Limits. */
export function usageSectionForTab(tab: string | undefined, last: UsageSection): UsageSection {
  if (tab === "limits") return "limits";
  if (tab === "usage") return last === "tokens" ? "tokens" : "cost";
  return last;
}

// apps/web/src/components/usage/useCostLabel.ts
// writes a cost with the share of its records that have no known price
import { formatPercent, formatUsd } from "@456code/shared/usageFormat";
import { isCostUnknown, type CostRecordCounts } from "@456code/shared/usageMerge";
import { useGT, useLocale } from "gt-react";

type Cost = CostRecordCounts & { readonly costUsd: number };

export function useCostParts() {
  const gt = useGT();
  const locale = useLocale();
  return (cost: Cost): { readonly amount: string; readonly unpriced: string | null } => {
    if (isCostUnknown(cost)) return { amount: gt`Unpriced`, unpriced: null };
    const amount = formatUsd(cost.costUsd, locale);
    if (cost.unpricedRecords === 0) return { amount, unpriced: null };
    const share = formatPercent(cost.unpricedRecords / cost.records, undefined, locale);
    return { amount, unpriced: gt`${{ share }} unpriced` };
  };
}

export function useCostLabel() {
  const costParts = useCostParts();
  return (cost: Cost): string => {
    const { amount, unpriced } = costParts(cost);
    return unpriced === null ? amount : `${amount} · ${unpriced}`;
  };
}

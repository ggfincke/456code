import { Chart, Host, type ChartDataPoint } from "@expo/ui/swift-ui";
import { frame } from "@expo/ui/swift-ui/modifiers";

import type { DailyTotals } from "@t3tools/shared/usageMerge";

import { buildChartDays, type UsageChartMetric } from "./usageChartData";
import { useProviderColors } from "./usageProviders";

export interface UsageDailyChartProps {
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly metric: UsageChartMetric;
  readonly height: number;
}

export function UsageDailyChart({ days, daily, metric, height }: UsageDailyChartProps) {
  const colors = useProviderColors();

  const data: ChartDataPoint[] = buildChartDays(days, daily, metric).flatMap((day) =>
    day.values
      // One zero holds the day's place; the rest would multiply an all-time chart's marks.
      .filter((entry, index) => entry.value > 0 || index === 0)
      .map((entry) => ({
        x: day.day,
        y: entry.value,
        color: colors[entry.provider],
      })),
  );

  return (
    // SwiftUI would push the fixed-height chart down by any safe area the host overlaps (the header).
    <Host ignoreSafeArea="all" style={{ height, width: "100%" }}>
      <Chart
        type="bar"
        data={data}
        animate
        showGrid={false}
        barStyle={{ cornerRadius: 2 }}
        modifiers={[frame({ height })]}
      />
    </Host>
  );
}

// apps/mobile/src/fincke/fanOutReadiness.ts
// a lineup's providers as of now, looked at again when a model's usage resets
import type { FanOutReadinessContext } from "@456code/client-runtime/fan-out";
import type { FanOutLineup } from "@456code/contracts/fanOut";
import { fanOutResetDeadlines, type FanOutModelSource } from "@456code/shared/fanOut";
import { msg, useMessages } from "gt-react-native";
import { useState } from "react";

import type { MessageResolver } from "../i18n/messages";
import { useDeadlinePassed, useNowMinuteMs } from "../lib/clock";

/** Now, read again each time one of `deadlines` (epoch ms) passes. */
function useNowAfterDeadlines(deadlines: readonly number[]): number {
  const [now, setNow] = useState(() => Date.now());
  const upcoming = deadlines.filter((deadline) => deadline > now);
  const next = upcoming.length > 0 ? Math.min(...upcoming) : null;
  const passed = useDeadlinePassed(next);
  if (passed) setNow((current) => Math.max(Date.now(), next ?? current));
  return now;
}

function resetTime(at: number, now: number, resolve: MessageResolver): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const day = new Date(now);
  if (date.toDateString() === day.toDateString()) return time;
  day.setDate(day.getDate() + 1);
  if (date.toDateString() === day.toDateString()) return resolve(msg`tomorrow at ${{ time }}`);
  return `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

/** The minute tick keeps "tomorrow" right; `live` stops it where nothing shows a time. */
export function useFanOutReadinessSource(
  lineup: Pick<FanOutLineup, "workers" | "crossCheck" | "finalReview">,
  source: Omit<FanOutModelSource, "now">,
  live = true,
): Pick<FanOutReadinessContext, "source" | "formatReset"> {
  const m = useMessages();
  const afterReset = useNowAfterDeadlines(
    live ? fanOutResetDeadlines(lineup, source.providers) : [],
  );
  const now = Math.max(afterReset, useNowMinuteMs(live));
  return { source: { ...source, now }, formatReset: (at) => resetTime(at, now, m) };
}

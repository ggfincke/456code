import { toServerClock } from "@456code/client-runtime/clock";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import { formatWholeSecondsDuration } from "@456code/shared/orchestrationTimingCopy";
import type { M } from "gt-react";

export function formatWorkingTimerNow(
  startIso: string,
  environmentId: EnvironmentId,
  m: M,
): string {
  const startedAtMs = Date.parse(startIso);
  return formatWholeSecondsDuration(toServerClock(environmentId, Date.now()) - startedAtMs, m);
}

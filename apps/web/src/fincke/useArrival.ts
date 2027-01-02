// apps/web/src/fincke/useArrival.ts
// tells something that just appeared from something that was there when its thread opened
import { useState } from "react";

/** True while `shown` stays on after turning on within the same `scope`. */
export function useArrival(scope: string, shown: boolean): boolean {
  const [state, setState] = useState({ scope, shown, arrived: false });
  if (state.scope === scope && state.shown === shown) return state.arrived;
  const next = { scope, shown, arrived: state.scope === scope && shown };
  setState(next);
  return next.arrived;
}

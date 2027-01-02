// apps/web/src/fincke/useEscapeStopArm.ts
// remembers the first esc while typing, so the next one soon after stops the agent
import { createContext, useRef, useState } from "react";

const ARMED_MS = 2_500;

/** True while the next Esc stops the agent, so Stop can say so. */
export const EscapeStopArmedContext = createContext(false);

export function useEscapeStopArm(threadKey: string) {
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  return {
    armed: armedKey === threadKey,
    arm: () => {
      clearTimeout(timer.current);
      setArmedKey(threadKey);
      timer.current = setTimeout(() => setArmedKey(null), ARMED_MS);
    },
    disarm: () => {
      clearTimeout(timer.current);
      setArmedKey(null);
    },
  };
}

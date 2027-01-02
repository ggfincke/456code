// apps/web/src/fincke/usePreviewTabCommand.ts
// runs one browser tab command at a time and reports a failure as a toast

import { thrownErrorMessage } from "@456code/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { toastManager } from "../components/ui/toast";

export function usePreviewTabCommand(
  run: () => Promise<AtomCommandResult<unknown, unknown>>,
  failureTitle: string,
) {
  const gt = useGT();
  const messages = useMessages();
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);
  const start = async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    const result = await run();
    pendingRef.current = false;
    setPending(false);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title: failureTitle,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), messages) ?? gt`An error occurred.`,
    });
  };
  return { pending, start };
}

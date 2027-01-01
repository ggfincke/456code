// apps/web/src/cartographer/AnalyzeImpactButton.tsx
// starts permitted impact analysis and opens its review surface
import { useAtomValue } from "@effect/atom-react";
import type { CartographerComparison } from "@456code/contracts/cartographer";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { DropdownMenuItem } from "../components/ui/menu";
import { useRightPanelStore } from "../rightPanelStore";
import { useAtomCommand } from "../state/use-atom-command";
import { formatEnvironmentQueryError } from "../state/query";
import { cartographer } from "./state";

export function AnalyzeImpactButton({
  threadRef,
  comparison,
  variant = "button",
}: {
  threadRef: ScopedThreadRef;
  comparison: CartographerComparison;
  variant?: "button" | "menu-item";
}) {
  const gt = useGT();
  const analyze = useAtomCommand(cartographer.analyze);
  const canAnalyze = useAtomValue(cartographer.analyze.permissionAtom(threadRef.environmentId));
  const [busy, setBusy] = useState(false);
  const m = useMessages();
  const [error, setError] = useState<string | null>(null);
  const label = busy ? gt`Analyzing impact…` : gt`Analyze impact`;
  const runAnalyze = async () => {
    if (busy || !canAnalyze) return;
    setBusy(true);
    setError(null);
    const result = await analyze({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, comparison },
    });
    setBusy(false);
    if (result._tag === "Success")
      useRightPanelStore.getState().open(threadRef, "cartographer-impact");
    else setError(formatEnvironmentQueryError(result.cause, m));
  };
  if (variant === "menu-item") {
    return (
      <>
        <DropdownMenuItem
          disabled={busy || !canAnalyze}
          closeOnClick={false}
          onClick={() => void runAnalyze()}
        >
          <span>{label}</span>
        </DropdownMenuItem>
        {error && (
          <span role="alert" className="block max-w-72 px-2 py-1 text-xs text-destructive">
            {error}
          </span>
        )}
      </>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Button
        size="sm"
        variant="outline"
        disabled={busy || !canAnalyze}
        onClick={() => void runAnalyze()}
      >
        {label}
      </Button>
      {error && (
        <span role="alert" className="max-w-72 text-xs text-destructive">
          {error}
        </span>
      )}
    </div>
  );
}

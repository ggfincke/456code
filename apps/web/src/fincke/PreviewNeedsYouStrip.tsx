// apps/web/src/fincke/PreviewNeedsYouStrip.tsx
// what an agent needs the user to do in a browser tab, and the button that says it is done

import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { PreviewNeedsHuman } from "@456code/contracts/preview";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import type { RefObject } from "react";

import type { ServerBrowserHandle } from "../browser/ServerBrowserSurface";
import { Button } from "../components/ui/button";
import { previewEnvironment } from "../state/preview";
import { useAtomCommand } from "../state/use-atom-command";
import { usePreviewTabCommand } from "./usePreviewTabCommand";

export function PreviewNeedsYouStrip(props: {
  /** The thread that owns the tab. */
  readonly threadRef: ScopedThreadRef;
  readonly tabId: string;
  readonly needsHuman: PreviewNeedsHuman;
  /** The tab's page: Done also gives back control, so the agent can act on it again. */
  readonly surfaceRef: RefObject<ServerBrowserHandle | null>;
}) {
  const { threadRef, tabId, needsHuman, surfaceRef } = props;
  const gt = useGT();
  const canDismiss = useAtomValue(
    previewEnvironment.dismissNeedsHuman.permissionAtom(threadRef.environmentId),
  );
  const dismissNeedsHuman = useAtomCommand(previewEnvironment.dismissNeedsHuman, {
    label: "browser tab request done",
    reportFailure: false,
  });
  const dismiss = usePreviewTabCommand(
    async () => {
      // Another tab's page can replace this one before the answer arrives.
      const surface = surfaceRef.current;
      const result = await dismissNeedsHuman({
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId, tabId, markedAt: needsHuman.markedAt },
      });
      if (result._tag === "Success" && result.value.needsHuman === undefined)
        surface?.releaseControl();
      return result;
    },
    gt`Unable to clear the waiting state`,
  );

  return (
    <div className="flex shrink-0 items-start gap-3 border-b border-warning/32 bg-warning-surface px-3 py-2 text-xs text-warning-foreground">
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          <T>Needs you</T>
        </p>
        {/* A long reason scrolls so the page keeps its room in a short panel. */}
        <p dir="auto" className="max-h-24 overflow-y-auto wrap-anywhere">
          {needsHuman.reason}
        </p>
      </div>
      <Button
        variant="warning-outline"
        size="xs"
        disabled={!canDismiss || dismiss.pending}
        onClick={() => void dismiss.start()}
      >
        <T context="button, finish a browser task">Done</T>
      </Button>
    </div>
  );
}

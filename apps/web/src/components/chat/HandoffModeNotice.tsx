// apps/web/src/components/chat/HandoffModeNotice.tsx
// warns that a move will lower the thread's permission mode

import type { HandoffModeDrop } from "@456code/client-runtime/handoff-request";
import type { RuntimeMode } from "@456code/contracts/providerPolicy";
import { Link } from "@tanstack/react-router";
import { T, useMessages } from "gt-react";
import { ArrowRightIcon } from "lucide-react";

import { useOwnerWindow } from "~/lib/ownerWindow";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { runtimeModeConfig } from "./runtimeModeConfig";

function ModeName({ mode }: { readonly mode: RuntimeMode }) {
  const m = useMessages();
  const { label, icon: Icon } = runtimeModeConfig[mode];
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {m(label)}
    </span>
  );
}

export function HandoffModeNotice({
  drop,
  linked,
  onLeave,
}: {
  readonly drop: HandoffModeDrop;
  /** False while the card itself picks the access of a link not made yet. */
  readonly linked: boolean;
  /** Closes the surface the notice is in when its settings link is followed. */
  readonly onLeave?: () => void;
}) {
  const view = useOwnerWindow();
  return (
    <Alert variant="warning" size="compact" role="status">
      <AlertTitle>
        <span className="flex flex-wrap items-center gap-2">
          <ModeName mode={drop.from} />
          <ArrowRightIcon className="size-3.5 shrink-0" aria-hidden />
          <ModeName mode={drop.to} />
        </span>
      </AlertTitle>
      <AlertDescription>
        <p>
          {drop.reason}{" "}
          {linked ? (
            <Link
              to="/settings/connections"
              hash="linked-environments"
              className="underline"
              onClick={() => {
                if (view !== window) void window.desktopBridge?.revealWindow();
                onLeave?.();
              }}
            >
              <T>Change link access</T>
            </Link>
          ) : null}
        </p>
      </AlertDescription>
    </Alert>
  );
}

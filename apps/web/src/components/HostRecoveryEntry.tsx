// apps/web/src/components/HostRecoveryEntry.tsx
// tell a signed-out page which host it belongs to & how to recover
import { T, useGT, Var } from "gt-react";
import { useState, type ReactNode } from "react";

import { APP_BASE_NAME } from "../branding";
import { readPageHost } from "./HostRecovery.logic";
import { Button } from "./ui/button";
import { StandalonePage, StandalonePageHeader } from "./ui/standalone-page";

function HostEntryFrame({
  children,
  guidance,
}: {
  readonly children: ReactNode;
  readonly guidance: ReactNode;
}) {
  const gt = useGT();
  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <div className="min-h-0 flex-1">{children}</div>
      {/* Below the card: the top of a desktop window holds its native controls. */}
      <aside
        aria-label={gt`About this host`}
        className="max-h-2/5 shrink-0 overflow-y-auto scrollbar-gutter-both border-t border-border/60 px-4 py-4 sm:px-6"
      >
        <div className="mx-auto flex w-full max-w-xl flex-col items-start gap-2 text-xs leading-relaxed text-muted-foreground">
          {guidance}
        </div>
      </aside>
    </div>
  );
}

function PageHostLine() {
  const [host] = useState(readPageHost);
  if (host === null) return null;
  return (
    <p className="text-sm">
      {host.inThisApp ? (
        <T>
          Host:{" "}
          <span dir="ltr" className="font-medium break-all text-foreground">
            <Var>{host.address}</Var>
          </span>{" "}
          (this computer)
        </T>
      ) : (
        <T>
          Host:{" "}
          <span dir="ltr" className="font-medium break-all text-foreground">
            <Var>{host.address}</Var>
          </span>
        </T>
      )}
    </p>
  );
}

/** Wraps the pairing page with the host it pairs with and where to get a token. */
export function HostPairingFrame({ children }: { readonly children: ReactNode }) {
  return (
    <HostEntryFrame
      guidance={
        <>
          <PageHostLine />
          <p>
            <T>
              To get a token, use a device already paired with this host. Open Settings → Hosts &
              devices → Sharing & access → Authorized clients and choose Create link. Or run{" "}
              <code>t3 pair</code> on the host.
            </T>
          </p>
          <p>
            <T>A token works once and expires. If this one is refused, create another.</T>
          </p>
        </>
      }
    >
      {children}
    </HostEntryFrame>
  );
}

/** Wraps an agent's sign-in with the host it is for. Checking again only reloads the request. */
export function HostAgentLinkFrame({ children }: { readonly children: ReactNode }) {
  return (
    <HostEntryFrame
      guidance={
        <>
          <PageHostLine />
          <p>
            <T>
              If the host can't be reached, make sure <Var>{APP_BASE_NAME}</Var> is running there,
              then check again. Checking again doesn't approve anything.
            </T>
          </p>
          <Button size="xs" variant="outline" onClick={() => window.location.reload()}>
            <T>Check again</T>
          </Button>
        </>
      }
    >
      {children}
    </HostEntryFrame>
  );
}

/** The agent sign-in page opened without a request, such as from a bookmark or a cut-off link. */
export function HostAgentLinkMissing() {
  const gt = useGT();
  return (
    <StandalonePage>
      <StandalonePageHeader
        title={gt`No agent sign-in to approve`}
        description={gt`This link has no sign-in request. Start the sign-in again from your agent and open the full link it gives you.`}
      />
      <div className="mt-6">
        <Button size="sm" variant="outline" render={<a href="/" />}>
          <T>Go home</T>
        </Button>
      </div>
    </StandalonePage>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { ConnectAgentSurface } from "../components/auth/ConnectAgentSurface";
import { HostAgentLinkFrame, HostAgentLinkMissing } from "../components/HostRecoveryEntry";

export const Route = createFileRoute("/connect-agent")({
  component: ConnectAgentRouteView,
});

function ConnectAgentRouteView() {
  // The consent page reads the request once too, so a later URL change can't swap it out.
  const [hasRequest] = useState(() => new URL(window.location.href).searchParams.has("client_id"));
  return hasRequest ? (
    <HostAgentLinkFrame>
      <ConnectAgentSurface />
    </HostAgentLinkFrame>
  ) : (
    <HostAgentLinkMissing />
  );
}

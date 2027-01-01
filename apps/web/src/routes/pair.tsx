import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";

import { HostPairingFrame } from "../components/HostRecoveryEntry";
import { PairingPendingSurface, PairingRouteSurface } from "../components/auth/PairingRouteSurface";

export const Route = createFileRoute("/pair")({
  beforeLoad: async ({ context }) => {
    const { authGateState } = context;
    if (authGateState.status === "authenticated" || authGateState.status === "hosted-static") {
      throw redirect({ to: "/", replace: true });
    }
    return {
      authGateState,
    };
  },
  component: PairRouteView,
  pendingComponent: PairRoutePendingView,
});

function PairRouteView() {
  const router = useRouter();
  const { authGateState } = Route.useRouteContext();

  if (!authGateState) {
    return null;
  }

  return (
    <HostPairingFrame>
      <PairingRouteSurface
        auth={authGateState.auth}
        onAuthenticated={() => {
          // Recreate the connection so WebSocket and cached scopes use the new pairing cookie.
          router.history.replace("/");
          router.history.flush();
          window.location.reload();
        }}
        {...(authGateState.errorMessage ? { initialErrorMessage: authGateState.errorMessage } : {})}
      />
    </HostPairingFrame>
  );
}

function PairRoutePendingView() {
  return <PairingPendingSurface />;
}

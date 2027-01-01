import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId } from "@456code/contracts/baseSchemas";
import { deadlineAfter } from "@456code/client-runtime/clock";
import { Navigate, createFileRoute } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useState } from "react";

import { GoHomeButton, HostRecoveryPage, HostRecoveryPending } from "../components/HostRecovery";
import { useDeadlinePassed } from "../hooks/useDeadline";
import { useEnvironmentLabel } from "../state/environments";
import { environmentUnreachableAtom } from "../state/presentation";

const decodeEnvironmentId = Schema.decodeOption(EnvironmentId);
const HOST_LOOKUP_TIMEOUT_MS = 5_000;

// A copied thread link. On the hosted app its chooser shows first; this opens the thread after it.
export const Route = createFileRoute("/threads/$environmentId/$threadId")({
  component: ThreadLinkRouteView,
});

function ThreadLinkRouteView() {
  const { authGateState } = Route.useRouteContext();
  const signedIn =
    authGateState.status === "authenticated" || authGateState.status === "hosted-static";
  // Signed out, the thread route sends this on to pairing.
  return signedIn ? <ThreadLinkTarget /> : <ThreadLinkRedirect />;
}

function ThreadLinkRedirect() {
  const params = Route.useParams();
  return <Navigate to="/$environmentId/$threadId" params={params} search replace />;
}

function ThreadLinkTarget() {
  const gt = useGT();
  const params = Route.useParams();
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const known = useEnvironmentLabel(environmentId) !== null;
  const unreachable = useAtomValue(environmentUnreachableAtom(environmentId));
  const missing = environmentId === null || (!known && unreachable);
  const [deadline] = useState(() => deadlineAfter(HOST_LOOKUP_TIMEOUT_MS));
  const timedOut = useDeadlinePassed(known || missing ? null : deadline);
  // A host that is saved but offline or switched off can still show its cached thread.
  if (known || (timedOut && !missing)) return <ThreadLinkRedirect />;
  if (!missing) return <HostRecoveryPending label={gt`Looking for this thread's host…`} />;
  return (
    <HostRecoveryPage
      title={gt`This thread is on a host you haven't added`}
      description={gt`The link points to a host this device doesn't know. Add that host, then open the link again. Nothing was changed.`}
    >
      <GoHomeButton />
    </HostRecoveryPage>
  );
}

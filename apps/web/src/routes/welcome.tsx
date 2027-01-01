import { useAtomValue } from "@effect/atom-react";
import { deadlineAfter } from "@456code/client-runtime/clock";
import { createFileRoute, Link, redirect, useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";
import { EnvironmentId } from "@456code/contracts/baseSchemas";
import { ProviderInstanceId } from "@456code/contracts/providerInstance";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

import { GoHomeButton, HostRecoveryPage, HostRecoveryPending } from "../components/HostRecovery";
import { NoProjectsHero } from "../components/NoProjectsHero";
import { WelcomePage } from "../components/onboarding/WelcomePage";
import { Button } from "../components/ui/button";
import { useDeadlinePassed } from "../hooks/useDeadline";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import {
  useEnvironment,
  useEnvironmentCatalogReady,
  useEnvironmentLabel,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { environmentUnreachableAtom } from "../state/presentation";

const decodeEnvironmentId = Schema.decodeOption(EnvironmentId);
const decodeProviderInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);

export const Route = createFileRoute("/welcome")({
  beforeLoad: ({ context }) => {
    const { authGateState } = context;
    if (authGateState.status !== "authenticated" && authGateState.status !== "hosted-static") {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  // `setup` names an agent to start setting up, as a chat banner's Set up button asks.
  validateSearch: (raw: Record<string, unknown>): { setup?: ProviderInstanceId | undefined } => ({
    setup: Option.getOrUndefined(decodeProviderInstanceId(raw.setup)),
  }),
  component: WelcomeRouteView,
});

const HOST_LOOKUP_TIMEOUT_MS = 5_000;

function WelcomeRouteView() {
  const gt = useGT();
  const navigate = useNavigate();
  // False after a browser sign-in returns here: the entry before it is the sign-in site.
  const hash = useLocation({ select: (location) => location.hash });
  const { setup: setupInstanceId } = Route.useSearch();
  const reviewProjects = hash.startsWith("projects:");
  const namesHost = reviewProjects || hash.startsWith("agents:");
  // Sign-in and project import shortcuts carry the computer they were opened for.
  const namedEnvironmentId = namesHost
    ? Option.getOrNull(decodeEnvironmentId(hash.slice(hash.indexOf(":") + 1)))
    : null;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const isReady = useEnvironmentCatalogReady();
  // Trust the id only once the catalog has it.
  const namedSaved = useEnvironmentLabel(namedEnvironmentId) !== null;
  const namedUnreachable = useAtomValue(environmentUnreachableAtom(namedEnvironmentId));
  const waitingForCatalog = !isReady && (namesHost || primaryEnvironmentId === null);
  // The catalog can load before this page's own host joins it, so an unknown id gets a moment.
  const lookingForNamed = namedEnvironmentId !== null && !namedSaved && !namedUnreachable;
  const [deadline] = useState(() => deadlineAfter(HOST_LOOKUP_TIMEOUT_MS));
  const lookupTimedOut = useDeadlinePassed(lookingForNamed ? deadline : null);
  // The root can remount this pending outlet after navigation; do not reopen setup.
  const isWelcomeRoute = useLocation({ select: ({ pathname }) => /^\/welcome\/?$/.test(pathname) });
  const [dismissed, setDismissed] = useState(false);
  const openNewThread = useNewThreadHandler();
  if (waitingForCatalog) return null;
  if (!isWelcomeRoute || dismissed) return <NoProjectsHero />;
  // A shortcut made for one computer must never silently continue on another.
  if (namesHost && (!namedSaved || namedUnreachable)) {
    return lookingForNamed && !lookupTimedOut ? (
      <HostRecoveryPending label={gt`Looking for this shortcut's host…`} />
    ) : (
      <WelcomeHostRecovery environmentId={namedEnvironmentId} reviewProjects={reviewProjects} />
    );
  }
  const environmentId = namesHost ? namedEnvironmentId : primaryEnvironmentId;
  if (environmentId === null) return <NoProjectsHero />;
  return (
    <WelcomePage
      key={environmentId}
      environmentId={environmentId}
      reviewProjects={reviewProjects}
      setupInstanceId={setupInstanceId}
      onCancel={
        reviewProjects
          ? () => void navigate({ to: "/settings/projects", replace: true })
          : undefined
      }
      onDone={async (projectRef) => {
        setDismissed(true);
        if (projectRef !== undefined) {
          await openNewThread(projectRef, { replace: true }).catch(() =>
            navigate({ to: "/", replace: true }),
          );
          return;
        }
        await navigate({ to: "/", replace: true });
      }}
    />
  );
}

/** The shortcut's host is unknown, switched off or unsupported: say so & let the user pick another. */
function WelcomeHostRecovery({
  environmentId,
  reviewProjects,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly reviewProjects: boolean;
}) {
  const gt = useGT();
  const named = useEnvironment(environmentId);
  const { environments } = useEnvironments();
  const connected = environments.filter(({ connection }) => connection.phase === "connected");
  return (
    <HostRecoveryPage
      title={
        named === null
          ? gt`This shortcut is for a host you haven't added`
          : gt`${{ host: named.label }} isn't available here`
      }
      description={
        reviewProjects
          ? gt`Nothing was imported. Restore that host in Hosts & devices, or choose a connected host to import from.`
          : gt`No setup was started. Restore that host in Hosts & devices, or choose a connected host to set up.`
      }
      hosts={named === null ? [] : [named]}
    >
      {connected.map((host) => (
        <Button
          key={host.environmentId}
          size="sm"
          render={
            // Without `setup`: an agent picked for one computer never starts on another.
            <Link
              to="/welcome"
              search={{}}
              hash={`${reviewProjects ? "projects" : "agents"}:${host.environmentId}`}
              replace
            />
          }
        >
          {reviewProjects
            ? gt`Import from ${{ host: host.label }}`
            : gt`Set up ${{ host: host.label }}`}
        </Button>
      ))}
      <GoHomeButton />
    </HostRecoveryPage>
  );
}

// apps/web/src/components/HostRecovery.tsx
// name the host behind a link that can't open & offer a safe way back
import { connectionStatusTitle } from "@456code/client-runtime/connection";
import { resolveEnvironmentMachineKind } from "@456code/contracts/server";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState, type ReactNode } from "react";

import { environmentCatalog } from "../connection/catalog";
import { isElectron } from "../env";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import type { EnvironmentPresentation } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";
import { textDirection } from "../textDirection";
import { EnvironmentMachineIcon } from "./EnvironmentMachineIcon";
import { readPageHost } from "./HostRecovery.logic";
import { useConnectionDiagnosis } from "./settings/ConnectionDiagnosisDetails";
import { Button } from "./ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty";
import { RefreshIcon } from "./ui/refresh-icon";
import { SidebarInset } from "./ui/sidebar";
import { Spinner } from "./ui/spinner";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

function HostRecoveryFrame({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt({ context: "the home screen" })`Home`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto bg-background">
        {isElectron ? <WorkspacePageHeader electron /> : null}
        {children}
      </div>
    </SidebarInset>
  );
}

/** Shown while the app still can't tell whether a link's host or project exists. */
export function HostRecoveryPending({ label }: { readonly label: string }) {
  return (
    <HostRecoveryFrame>
      <div className="flex flex-1 items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
        <Spinner size="md" />
        {label}
      </div>
    </HostRecoveryFrame>
  );
}

interface HostRecoveryContent {
  readonly title: string;
  readonly description: ReactNode;
  readonly hosts?: ReadonlyArray<EnvironmentPresentation>;
  /** Actions shown before the link to Hosts & devices. */
  readonly children?: ReactNode;
}

/** A link that can't open: what is missing, the hosts involved and what to do next. */
export function HostRecoveryPage(content: HostRecoveryContent) {
  return (
    <HostRecoveryFrame>
      <HostRecoveryPanel {...content} />
    </HostRecoveryFrame>
  );
}

function HostRecoveryPanel({ title, description, hosts, children }: HostRecoveryContent) {
  return (
    <Empty className="flex-1">
      <EmptyHeader className="max-w-md">
        <EmptyTitle>
          <h1 dir={textDirection(title)}>{title}</h1>
        </EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {hosts && hosts.length > 0 ? <HostRecoveryList hosts={hosts} /> : null}
      <EmptyContent className="max-w-md">
        <div className="flex flex-wrap justify-center gap-2">
          {children}
          <Button size="sm" variant="outline" render={<Link to="/settings/connections" />}>
            <T>Open Hosts & devices</T>
          </Button>
        </div>
      </EmptyContent>
    </Empty>
  );
}

export function GoHomeButton() {
  return (
    <Button size="sm" variant="outline" render={<Link to="/" replace />}>
      <T>Go home</T>
    </Button>
  );
}

/** One row per host: its name, why it is unavailable, and a retry when one can help. */
export function HostRecoveryList({
  hosts,
}: {
  readonly hosts: ReadonlyArray<EnvironmentPresentation>;
}) {
  const gt = useGT();
  return (
    <ul
      aria-label={gt`Hosts that aren't connected`}
      className="w-full max-w-md divide-y divide-border/60 rounded-xl border border-border/60 text-start text-wrap"
    >
      {hosts.map((host) => (
        <HostRecoveryRow key={host.environmentId} host={host} />
      ))}
    </ul>
  );
}

function HostRecoveryRow({ host }: { readonly host: EnvironmentPresentation }) {
  const gt = useGT();
  const m = useMessages();
  const { diagnosis, state } = useConnectionDiagnosis(host);
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const { enabled } = host.entry;
  const unsupported = host.connection.phase === "unsupported";
  const nextStep = diagnosis?.steps[0];
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <EnvironmentMachineIcon
        aria-hidden
        kind={resolveEnvironmentMachineKind(host.serverConfig)}
        className="size-4 shrink-0 text-muted-foreground"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" dir={textDirection(host.label)}>
          {host.label}
        </p>
        <p className="text-xs text-muted-foreground">
          {unsupported
            ? connectionStatusTitle(host.connection, m)
            : enabled
              ? (diagnosis?.headline ?? connectionStatusTitle(host.connection, m))
              : gt`Switched off on this device`}
        </p>
        {nextStep ? <p className="text-xs text-muted-foreground">{nextStep}</p> : null}
      </div>
      {enabled && !unsupported ? (
        <Button
          size="sm"
          variant="outline"
          aria-label={gt`Retry the connection to ${{ host: host.label }}`}
          onClick={() => void retryNow(host.environmentId)}
        >
          <RefreshIcon refreshing={state.phase === "connecting"} />
          <T>Retry</T>
        </Button>
      ) : null}
    </li>
  );
}

/** No saved host answers, so an empty project list would be misleading. */
export function HostRecoveryHome({
  hosts,
}: {
  readonly hosts: ReadonlyArray<EnvironmentPresentation>;
}) {
  const gt = useGT();
  const only = hosts.length === 1 ? hosts[0]!.label : null;
  return (
    <HostRecoveryPage
      title={only === null ? gt`No host is connected` : gt`${{ host: only }} isn't connected`}
      description={gt`Projects and threads stay on their host. Losing this connection doesn't cancel work there.`}
      hosts={hosts}
    />
  );
}

/** The host serving this page never reported in, so nothing about it is known yet. */
export function HostRecoveryPageHost() {
  const gt = useGT();
  const [pageHost] = useState(readPageHost);
  return (
    <HostRecoveryPage
      title={gt`Still looking for this page's host`}
      description={
        pageHost === null ? (
          gt`The host hasn't answered yet. This page continues on its own once it does.`
        ) : (
          <T>
            <bdi dir="ltr">
              <Var>{pageHost.address}</Var>
            </bdi>{" "}
            hasn't answered yet. This page continues on its own once it does.
          </T>
        )
      }
    >
      <Button size="sm" onClick={() => window.location.reload()}>
        <RefreshIcon />
        <T>Reload</T>
      </Button>
    </HostRecoveryPage>
  );
}

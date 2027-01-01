// apps/web/src/components/settings/ConnectionsActiveRoute.tsx
// show which host this device is on & the route it uses right now
import { connectionRoutes, connectionStatusTitle } from "@456code/client-runtime/connection";
import { resolveEnvironmentMachineKind } from "@456code/contracts/server";
import { Link } from "@tanstack/react-router";
import { T, part, plural, useGT, useMessages } from "gt-react";
import * as Option from "effect/Option";

import { environmentCatalog } from "~/connection/catalog";
import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import type { EnvironmentPresentation } from "~/state/environments";
import { usePreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { useConnectionDiagnosis } from "./ConnectionDiagnosisDetails";
import { resolveActiveConnectionRoute } from "./ConnectionsSettings.logic";
import { SettingsRow, SettingsSection } from "./settingsLayout";

/** What is in use now, apart from who else may connect and which addresses are saved. */
export function ConnectionsActiveRoute({
  environments,
  linksToSavedAddresses = false,
}: {
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
  readonly linksToSavedAddresses?: boolean;
}) {
  const gt = useGT();
  return (
    <SettingsSection
      id="active-connection"
      title={environments.length > 1 ? gt`This device's connections` : gt`This device's connection`}
    >
      {environments.map((environment) => (
        <ActiveRouteRows
          key={environment.environmentId}
          environment={environment}
          linksToSavedAddresses={linksToSavedAddresses}
        />
      ))}
    </SettingsSection>
  );
}

function ActiveRouteRows({
  environment,
  linksToSavedAddresses,
}: {
  readonly environment: EnvironmentPresentation;
  readonly linksToSavedAddresses: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const { diagnosis, state } = useConnectionDiagnosis(environment);
  const prepared = Option.getOrNull(usePreparedConnection(environment.environmentId));
  const { entry, connection, label } = environment;
  const active = resolveActiveConnectionRoute(
    { entry, connected: connection.phase === "connected", prepared },
    m,
  );
  const canRetry =
    entry.enabled && connection.phase !== "connected" && connection.phase !== "unsupported";
  const savedCount = connectionRoutes(entry).length;
  const hasSavedAddresses =
    entry.target._tag !== "PrimaryConnectionTarget" &&
    !isDesktopLocalConnectionTarget(entry.target);
  return (
    <>
      <SettingsRow
        title={
          <span className="flex min-w-0 items-center gap-2">
            <EnvironmentMachineIcon
              aria-hidden
              kind={resolveEnvironmentMachineKind(environment.serverConfig)}
              className="size-4 shrink-0"
            />
            <span className="min-w-0 wrap-anywhere" dir={textDirection(label)}>
              {label}
            </span>
          </span>
        }
        description={
          active !== null ? (
            <>
              {gt`Connected through ${{ route: active.label }}`}
              <span dir="ltr" className="block break-all">
                {active.address}
              </span>
            </>
          ) : entry.enabled ? (
            (diagnosis?.headline ?? connectionStatusTitle(connection, m))
          ) : (
            gt`Switched off on this device`
          )
        }
        control={
          canRetry ? (
            <Button
              size="sm"
              variant="outline"
              aria-label={gt`Retry the connection to ${{ host: label }}`}
              onClick={() => void retryNow(environment.environmentId)}
            >
              <RefreshIcon refreshing={state.phase === "connecting"} />
              <T>Retry</T>
            </Button>
          ) : undefined
        }
      />
      {linksToSavedAddresses && hasSavedAddresses ? (
        <SettingsRow
          title={gt`Saved addresses`}
          description={gt`${plural(
            { count: savedCount },
            {
              one: part`${{ count: savedCount }} way to reach this host is saved on this device.`,
              other: part`${{ count: savedCount }} ways to reach this host are saved on this device.`,
            },
          )}`}
          control={
            <Button size="sm" variant="outline" render={<Link to="/settings/connections" />}>
              <T>Open Hosts & devices</T>
            </Button>
          }
        />
      ) : null}
    </>
  );
}

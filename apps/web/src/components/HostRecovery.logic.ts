// apps/web/src/components/HostRecovery.logic.ts
// decide which hosts a page should report as unreachable
import { readPrimaryEnvironmentTarget } from "../environments/primary/target";
import type { EnvironmentPresentation } from "../state/environments";

type RecoverableHost = Pick<EnvironmentPresentation, "connection" | "entry" | "serverConfig">;

function hasStoppedAnswering({ connection }: RecoverableHost): boolean {
  return (
    connection.phase === "reconnecting" ||
    connection.phase === "offline" ||
    connection.phase === "error" ||
    connection.phase === "unsupported"
  );
}

// A laptop that is asleep is not worth reporting; one that refused this device still is.
function mayBeAsleep({ connection, serverConfig }: RecoverableHost): boolean {
  return (
    serverConfig?.environment.alwaysOn === false &&
    (connection.phase === "connecting" || connection.phase === "reconnecting")
  );
}

/** Switched-on hosts that are down or being retried, without machines that are usually offline. */
export function disconnectedHosts<Host extends RecoverableHost>(
  hosts: ReadonlyArray<Host>,
): ReadonlyArray<Host> {
  return hosts.filter(
    (host) =>
      host.entry.enabled &&
      // A manual retry clears the failure and reads as connecting, which must not drop the row.
      (hasStoppedAnswering(host) || host.connection.phase === "connecting") &&
      !mayBeAsleep(host),
  );
}

/**
 * The hosts to report when none is connected to show its projects, or none while one may still
 * answer. Once `waitedLongEnough`, a host that is connecting counts too, so a retry keeps the page.
 */
export function hostsBlockingHome<Host extends RecoverableHost>(
  hosts: ReadonlyArray<Host>,
  waitedLongEnough: boolean,
): ReadonlyArray<Host> {
  const enabled = hosts.filter((host) => host.entry.enabled);
  if (enabled.some(({ connection }) => connection.phase === "connected")) return [];
  const awake = enabled.filter((host) => !mayBeAsleep(host));
  const expected = awake.length > 0 ? awake : enabled;
  return waitedLongEnough || expected.every(hasStoppedAnswering) ? expected : [];
}

/** The address this page signs in to, or null when it has no host of its own. */
export function readPageHost(): { readonly address: string; readonly inThisApp: boolean } | null {
  try {
    const target = readPrimaryEnvironmentTarget();
    if (target === null) return null;
    return {
      address: new URL(target.target.httpBaseUrl).host,
      // A loopback address in a browser can be a forwarded port, so only the desktop app is sure.
      inThisApp: target.source === "desktop-managed",
    };
  } catch {
    return null;
  }
}

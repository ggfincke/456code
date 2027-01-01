// apps/web/src/components/settings/SettingsScopeBar.tsx
// keeps what the open settings page applies to in view while its content scrolls
import { T, useGT } from "gt-react";
import { MonitorIcon } from "lucide-react";

import { useEnvironments, type EnvironmentPresentation } from "../../state/environments";
import { useSettingsScope } from "./SettingsScopeContext";
import { SETTINGS_DEVICE_ONLY_PATHS, SettingsScopeSentence } from "./SettingsScopeSentence";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import { useRenderedSettingsPathname } from "./useRenderedSettingsPathname";

const MAX_NAMED_ENVIRONMENTS = 3;

// These mix settings saved on this device with settings saved on the selected environments.
const PARTLY_DEVICE_PATHS: ReadonlySet<string> = new Set(["/settings/browser", "/settings/labs"]);

export function SettingsScopeBar() {
  const pathname = useRenderedSettingsPathname();
  return (
    <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-(--frame-border) py-1.5 pr-(--workspace-gutter-end) pl-(--workspace-gutter-start) text-sm text-muted-foreground">
      {pathname === "/settings/access" ? (
        <SettingsScopeSentence />
      ) : SETTINGS_DEVICE_ONLY_PATHS.has(pathname) ? (
        <p className="flex items-center gap-1.5">
          <MonitorIcon aria-hidden className="size-3.5 shrink-0" />
          {pathname === "/settings/connections" ? (
            <T>This device's connections</T>
          ) : (
            <T>This device</T>
          )}
        </p>
      ) : (
        <>
          <SettingsScopeSentence />
          <SettingsScopeReach />
          {PARTLY_DEVICE_PATHS.has(pathname) ? (
            <p className="text-xs">
              <T>Some settings here are saved on this device.</T>
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

/** The environments behind "All environments" or a project, and the ones a change would miss. */
function SettingsScopeReach() {
  const gt = useGT();
  const { scope, environments, connectedEnvironments, configPending } = useSettingsScope();
  const { environments: allEnvironments } = useEnvironments();
  const describe = (list: readonly EnvironmentPresentation[]) =>
    list.length > MAX_NAMED_ENVIRONMENTS
      ? gt`${{ count: list.length }} environments`
      : list
          .map((environment) => settingsScopeEnvironmentLabel(environment, allEnvironments))
          .join(", ");
  if (scope.kind === "unavailable" || environments.length === 0) return null;
  const reachedIds = new Set(connectedEnvironments.map(({ environmentId }) => environmentId));
  const missed = environments.filter(({ environmentId }) => !reachedIds.has(environmentId));
  // The sentence already names a single picked environment.
  const named = scope.kind !== "all" && scope.environmentId !== null;
  if (missed.length === 0 && named) return null;
  if (connectedEnvironments.length === 0 && configPending) return null;
  return (
    <p className="min-w-0 text-xs wrap-anywhere">
      {missed.length === 0
        ? gt`Reaches ${{ reached: describe(connectedEnvironments) }}`
        : connectedEnvironments.length === 0
          ? gt`Not connected: ${{ missed: describe(missed) }}`
          : gt`Reaches ${{ reached: describe(connectedEnvironments) }}. Not connected: ${{ missed: describe(missed) }}`}
    </p>
  );
}

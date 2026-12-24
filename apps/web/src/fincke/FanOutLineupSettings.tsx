// apps/web/src/fincke/FanOutLineupSettings.tsx
// the Settings section for the lineup a new thread's first fan-out starts from
import { DEFAULT_FAN_OUT_LINEUP } from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import { useGT } from "gt-react";

import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingResetButton,
  SettingsRow,
  SettingsSection,
  useSettingsControlLock,
} from "../components/settings/settingsLayout";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";
import { useScopedModelDisabledReason } from "../components/settings/useScopedModelAvailability";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "../components/settings/useScopedSettings";
import { providerInstanceEntriesFor } from "../providerInstances";
import { useEnvironmentProvidersIgnoringCheckedAt } from "../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../state/server";
import { FanOutLineupFields, type FanOutLineupRowProps } from "./FanOutLineupFields";

const SETTING_KEYS = ["fanOutLineup"] as const;
const RANKED = { Row: LineupSettingsRow, triggerClassName: SETTINGS_PICKER_TRIGGER_CLASSNAME };

export function FanOutLineupSettings() {
  const gt = useGT();
  const { target, connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const providers =
    (target && providersByEnvironment.get(target.environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const modelDisabledReason = useScopedModelDisabledReason(
    settings,
    providerInstanceEntriesFor(providers, settings, null),
  );
  const mixed = useScopedSettingsMixed(SETTING_KEYS);
  const updateSettings = useUpdateScopedSettings();
  if (
    connectedEnvironments.some(
      (environment) => environment.serverConfig?.environment.capabilities.fanOut !== true,
    )
  )
    return null;

  return (
    <SettingsSection
      id="fan-out"
      title={gt`Fan-out`}
      description={gt`Models and aggression a new thread's first $fan-out starts with. A thread then remembers its last lineup.`}
    >
      {target && !mixed ? (
        <FanOutLineupFields
          lineup={settings.fanOutLineup}
          onChange={(fanOutLineup) => updateSettings({ fanOutLineup })}
          environmentId={target.environmentId}
          ranked={RANKED}
          getModelDisabledReason={modelDisabledReason}
        />
      ) : (
        <SettingsRow
          serverScoped
          settingKeys={SETTING_KEYS}
          title={gt`Lineup`}
          status={
            target
              ? gt`Lineups differ. Select one environment to edit its lineup.`
              : gt`Reconnect the selected environment to change this setting.`
          }
          resetAction={
            mixed ? (
              <SettingResetButton
                ariaLabel={gt`Reset fan-out lineup to default`}
                onClick={() => updateSettings({ fanOutLineup: DEFAULT_FAN_OUT_LINEUP })}
              />
            ) : null
          }
        />
      )}
    </SettingsSection>
  );
}

function LineupSettingsRow({ field, children, ...row }: FanOutLineupRowProps) {
  const gt = useGT();
  const lineup = useScopedSettings((settings) => settings.fanOutLineup);
  const updateSettings = useUpdateScopedSettings();
  const { reason, unavailable } = useSettingsControlLock({
    serverScoped: true,
    settingKeys: SETTING_KEYS,
  });
  return (
    <SettingsRow
      {...row}
      serverScoped
      settingKeys={SETTING_KEYS}
      settingField={field}
      resetAction={
        Equal.equals(lineup[field], DEFAULT_FAN_OUT_LINEUP[field]) ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset ${{ setting: row.title }} to default`}
            onClick={() =>
              updateSettings({
                fanOutLineup: { ...lineup, [field]: DEFAULT_FAN_OUT_LINEUP[field] },
              })
            }
          />
        )
      }
    >
      {/* the row locks its control, but its children only when the environment is unavailable */}
      {children && reason !== undefined && !unavailable ? (
        <div inert className="opacity-50">
          {children}
        </div>
      ) : (
        children
      )}
    </SettingsRow>
  );
}

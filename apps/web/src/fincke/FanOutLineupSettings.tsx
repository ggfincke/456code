// apps/web/src/fincke/FanOutLineupSettings.tsx
// the Settings section for the lineup a new fan-out starts from
import { fanOutLineupForSettings } from "@456code/client-runtime/fan-out";
import { DEFAULT_FAN_OUT_LINEUP, type FanOutLineup } from "@456code/contracts/fanOut";
import { fanOutModelSet } from "@456code/shared/fanOut";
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
/** Who works & how they share the units is one row. */
const WORKER_FIELDS = ["workers", "sharing"] as const;
const RANKED = { Row: LineupSettingsRow, triggerClassName: SETTINGS_PICKER_TRIGGER_CLASSNAME };

export function FanOutLineupSettings() {
  const gt = useGT();
  const { target, connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const providers =
    (target && providersByEnvironment.get(target.environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const modelDisabledReason = useScopedModelDisabledReason(
    "defaultModelSelection",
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

  const sharing = connectedEnvironments.every(
    (environment) => environment.serverConfig?.environment.capabilities.fanOutSharing === true,
  );

  const canWeight = connectedEnvironments.every(
    (environment) => environment.serverConfig?.environment.capabilities.fanOutWeights === true,
  );

  const crossCheckModes = connectedEnvironments.every(
    (environment) => environment.serverConfig?.environment.capabilities.workDepth === true,
  );

  return (
    <SettingsSection
      id="fan-out"
      title={gt`Fan-out`}
      description={
        sharing
          ? gt`What a new $fan-out starts with. It uses the models you last sent until you change the models here. The other choices always come from here.`
          : gt`Models and aggression a new $fan-out starts with.`
      }
    >
      {target && !mixed ? (
        <FanOutLineupFields
          lineup={settings.fanOutLineup}
          onChange={(lineup) => updateSettings({ fanOutLineup: fanOutLineupForSettings(lineup) })}
          environmentId={target.environmentId}
          sharing={sharing}
          canWeight={canWeight}
          crossCheckModes={crossCheckModes}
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

function isDefaultField(lineup: FanOutLineup, field: keyof FanOutLineup): boolean {
  if (field !== "workers") return Equal.equals(lineup[field], DEFAULT_FAN_OUT_LINEUP[field]);
  // compared as sets, since a lineup without `sharing` means its first worker alone
  const [current, initial] = [fanOutModelSet(lineup), fanOutModelSet(DEFAULT_FAN_OUT_LINEUP)];
  return WORKER_FIELDS.every((name) => Equal.equals(current[name], initial[name]));
}

function withDefaultField(lineup: FanOutLineup, field: keyof FanOutLineup): FanOutLineup {
  if (field !== "workers") return { ...lineup, [field]: DEFAULT_FAN_OUT_LINEUP[field] };
  const { sharing: _reset, ...rest } = lineup;
  const { workers, sharing } = DEFAULT_FAN_OUT_LINEUP;
  return { ...rest, workers, ...(sharing === undefined ? {} : { sharing }) };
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
      settingField={field === "workers" ? WORKER_FIELDS : field}
      resetAction={
        isDefaultField(lineup, field) ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset ${{ setting: row.title }} to default`}
            onClick={() => updateSettings({ fanOutLineup: withDefaultField(lineup, field) })}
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

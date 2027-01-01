// apps/web/src/fincke/DepthSettings.tsx
// the Settings section for the depth a new message starts w/
import { DEFAULT_DEPTH_POLICY } from "@456code/contracts/fanOut";
import { useGT } from "gt-react";

import {
  SettingResetButton,
  SettingsRow,
  SettingsSection,
} from "../components/settings/settingsLayout";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "../components/settings/useScopedSettings";
import { DepthFields, type DepthRowProps } from "./DepthFields";

const SETTING_KEYS = ["depthPolicy"] as const;

export function DepthSettings() {
  const gt = useGT();
  const { target, connectedEnvironments } = useSettingsScope();
  const policy = useScopedSettings((settings) => settings.depthPolicy);
  const mixed = useScopedSettingsMixed(SETTING_KEYS);
  const updateSettings = useUpdateScopedSettings();
  if (
    connectedEnvironments.some(
      (environment) => environment.serverConfig?.environment.capabilities.workDepth !== true,
    )
  )
    return null;

  return (
    <SettingsSection
      id="depth"
      title={gt`Depth`}
      description={gt`How much agents investigate and test, until you pick otherwise for a message.`}
    >
      {target && !mixed ? (
        <DepthFields
          policy={policy}
          onChange={(depthPolicy) => updateSettings({ depthPolicy })}
          Row={DepthSettingsRow}
        />
      ) : (
        <SettingsRow
          serverScoped
          settingKeys={SETTING_KEYS}
          title={gt`Depth`}
          status={
            target
              ? gt`Depths differ. Select one environment to edit its depth.`
              : gt`Reconnect the selected environment to change this setting.`
          }
          resetAction={
            mixed ? (
              <SettingResetButton
                ariaLabel={gt`Reset depth to default`}
                onClick={() => updateSettings({ depthPolicy: DEFAULT_DEPTH_POLICY })}
              />
            ) : null
          }
        />
      )}
    </SettingsSection>
  );
}

function DepthSettingsRow({ field, ...row }: DepthRowProps) {
  const gt = useGT();
  const policy = useScopedSettings((settings) => settings.depthPolicy);
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...row}
      serverScoped
      settingKeys={SETTING_KEYS}
      settingField={field}
      resetAction={
        policy[field] === DEFAULT_DEPTH_POLICY[field] ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset ${{ setting: row.title }} to default`}
            onClick={() =>
              updateSettings({ depthPolicy: { ...policy, [field]: DEFAULT_DEPTH_POLICY[field] } })
            }
          />
        )
      }
    />
  );
}

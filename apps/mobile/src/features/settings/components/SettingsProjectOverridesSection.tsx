// apps/mobile/src/features/settings/components/SettingsProjectOverridesSection.tsx
// shows which of a page's settings each checkout sets itself and which it inherits
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { Button } from "../../../components/ui/Button";
import { AppText as Text } from "../../../components/ui/AppText";
import { useEnvironments } from "../../../state/environments";
import { projectSettingOverrides, type ServerSettingsPage } from "../settings-project-values";
import type { ScopedMobileSettingsTarget } from "../settings-scoped-server";
import { settingsEnvironmentLabel } from "./settings-scope";
import { SettingsSection } from "./SettingsSection";

export function SettingsProjectOverridesSection(props: {
  readonly projectLabel: string;
  readonly page: ServerSettingsPage;
  readonly targets: readonly ScopedMobileSettingsTarget[];
  /** Checkout folders, keyed by `environmentId:projectId`. */
  readonly workspaceRoots: ReadonlyMap<string, string>;
  readonly pending: boolean;
  readonly disabled?: boolean;
  readonly onClear: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const checkouts = props.targets.map((target) => ({
    key: `${target.environment.environmentId}:${target.projectId}`,
    host: settingsEnvironmentLabel(target.environment, environments),
    overrides: projectSettingOverrides(target, props.page),
  }));
  const hasOverrides = checkouts.some(({ overrides }) => overrides.length > 0);
  return (
    <SettingsSection
      title={gt`Project`}
      footer={
        hasOverrides
          ? gt`Use defaults removes this page's project values from every checkout above.`
          : gt`Changing a setting here sets it for this project only.`
      }
    >
      <View className="min-h-16 flex-row items-center gap-3 px-4 py-3">
        <Text className="min-w-0 flex-1 text-base text-foreground" numberOfLines={2}>
          {props.projectLabel}
        </Text>
        {!props.pending && hasOverrides ? (
          <Button
            label={gt`Use defaults`}
            accessibilityHint={gt`Use environment defaults for this project`}
            tone="text"
            disabled={props.disabled}
            onPress={props.onClear}
          />
        ) : null}
      </View>
      {checkouts.map(({ key, host, overrides }) => (
        <View key={key} className="gap-1 border-t border-border-subtle px-4 py-3">
          <Text textRole="body" className="text-foreground">
            {host}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {props.workspaceRoots.get(key)}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {overrides.length === 0
              ? gt`Uses the environment defaults`
              : gt`Set for this project: ${{ settings: overrides.map((label) => m(label)).join(", ") }}`}
          </Text>
        </View>
      ))}
    </SettingsSection>
  );
}

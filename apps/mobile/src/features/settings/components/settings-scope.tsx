// apps/mobile/src/features/settings/components/settings-scope.tsx
// says what a settings page applies to, in its bar and above its rows
import { part, plural, useGT } from "gt-react-native";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { useEnvironments, type EnvironmentPresentation } from "../../../state/environments";
import { useSettingsEnvironmentFilter } from "../settings-environment-filter";
import { SettingsSection } from "./SettingsSection";

type NamedEnvironment = Pick<EnvironmentPresentation, "environmentId" | "label" | "displayUrl">;

/** An environment's name, with its address while another one shares the name. */
export function settingsEnvironmentLabel(
  environment: NamedEnvironment,
  environments: readonly NamedEnvironment[],
): string {
  const shared = environments.some(
    (other) =>
      other.environmentId !== environment.environmentId && other.label === environment.label,
  );
  return shared
    ? `${environment.label} · ${environment.displayUrl || environment.environmentId}`
    : environment.label;
}

/** The environments and project the open page reads and writes, and the chosen ones it misses. */
function useSettingsScope(projects = true) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const { selectedIds, selectedTargets, projectGroups, selectedProjectKey } =
    useSettingsEnvironmentFilter();
  const project =
    selectedProjectKey === null
      ? null
      : (projectGroups.find((group) => group.key === selectedProjectKey) ?? null);
  const hasProject = (environmentId: EnvironmentId) =>
    !projects ||
    selectedProjectKey === null ||
    project?.members.some((member) => member.project.environmentId === environmentId) === true;
  const reached = selectedTargets.filter(({ environmentId }) => hasProject(environmentId));
  const reachedIds = new Set(reached.map(({ environmentId }) => environmentId));
  const missed = environments.filter(
    ({ environmentId }) =>
      !reachedIds.has(environmentId) &&
      (selectedIds === null || selectedIds.has(environmentId)) &&
      hasProject(environmentId),
  );
  const where =
    reached.length === 0
      ? gt`Not connected`
      : reached.length === 1
        ? settingsEnvironmentLabel(reached[0]!, environments)
        : gt`${plural(
            { count: reached.length },
            {
              one: part`${{ count: reached.length }} environment`,
              other: part`${{ count: reached.length }} environments`,
            },
          )}`;
  return {
    where,
    projectLabel: selectedProjectKey === null ? null : (project?.label ?? gt`Unavailable project`),
    missed: missed.map((environment) => settingsEnvironmentLabel(environment, environments)),
  };
}

/** The page's scope for its bar. A page without project settings passes `projects: false`. */
export function useSettingsScopeSubtitle({
  projects = true,
}: { readonly projects?: boolean } = {}): string {
  const { where, projectLabel } = useSettingsScope(projects);
  return projects && projectLabel !== null ? `${projectLabel} · ${where}` : where;
}

/** Names the chosen environments a change would skip. */
export function SettingsScopeNote() {
  const gt = useGT();
  const { missed } = useSettingsScope();
  if (missed.length === 0) return null;
  return (
    <Text textRole="footnote" className="px-2 text-foreground-muted">
      {gt`Not connected: ${{ environments: missed.join(", ") }}. Changes here don't reach them.`}
    </Text>
  );
}

/** Stands in for the settings a project can't have its own value for. */
export function SettingsHostWideNote({ settings }: { readonly settings: string }) {
  const gt = useGT();
  const { selectProject } = useSettingsEnvironmentFilter();
  return (
    <SettingsSection footer={settings}>
      <Button
        label={gt`Show environment settings`}
        accessibilityHint={gt`Stops showing one project's settings`}
        tone="text"
        fullWidth
        onPress={() => selectProject(null)}
      />
    </SettingsSection>
  );
}

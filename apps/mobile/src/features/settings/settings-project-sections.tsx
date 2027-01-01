// apps/mobile/src/features/settings/settings-project-sections.tsx
// lists existing projects & links one project to the settings it can change
import type { ProjectGroup } from "@456code/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@456code/client-runtime/state/shell";
import { useNavigation } from "@react-navigation/native";
import { part, plural, useGT } from "gt-react-native";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { useEnvironments } from "../../state/environments";
import { settingsEnvironmentLabel } from "./components/settings-scope";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { projectSettingOverrides, type ServerSettingsPage } from "./settings-project-values";
import { resolveMobileSettingsTargets } from "./settings-scoped-server";

/** Every project in scope with its checkouts, then a way to add another. */
export function SettingsProjectList() {
  const gt = useGT();
  const navigation = useNavigation();
  const { selectableProjectGroups, selectProject } = useSettingsEnvironmentFilter();
  const ordered = [
    ...selectableProjectGroups.filter(({ pinned, archived }) => pinned && !archived),
    ...selectableProjectGroups.filter(({ pinned, archived }) => !pinned && !archived),
    ...selectableProjectGroups.filter(({ archived }) => archived),
  ];
  return (
    <>
      {ordered.length > 0 ? (
        <SettingsSection
          title={gt`Projects`}
          footer={gt`Open a project for its checkouts and its own settings.`}
        >
          {ordered.map((group) => (
            <ProjectListRow
              key={group.key}
              group={group}
              onPress={() => selectProject(group.key)}
            />
          ))}
        </SettingsSection>
      ) : null}
      <SettingsSection
        footer={ordered.length > 0 ? undefined : gt`No projects on the selected environments yet.`}
      >
        <ListActionRow
          icon="plus"
          label={gt`Add project`}
          onPress={() => navigation.navigate("AddProject")}
        />
      </SettingsSection>
    </>
  );
}

function ProjectListRow(props: { readonly group: ProjectGroup; readonly onPress: () => void }) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const { group } = props;
  const { representative } = group;
  const hosts = [...new Set(group.members.map(({ project }) => project.environmentId))].map(
    (environmentId) => {
      const environment = environments.find((entry) => entry.environmentId === environmentId);
      return environment ? settingsEnvironmentLabel(environment, environments) : environmentId;
    },
  );
  const checkouts =
    group.members.length === 1
      ? representative.workspaceRoot
      : gt`${plural(
          { count: group.members.length },
          {
            one: part`${{ count: group.members.length }} checkout`,
            other: part`${{ count: group.members.length }} checkouts`,
          },
        )}`;
  return (
    <ListRow
      leading={
        <ProjectFavicon
          environmentId={representative.environmentId}
          projectTitle={representative.title}
          workspaceRoot={representative.workspaceRoot}
          faviconPath={representative.faviconPath}
          projectIcon={representative.projectIcon}
          projectId={representative.id}
          size={24}
        />
      }
      label={group.label}
      description={`${hosts.join(", ")} · ${checkouts}`}
      detail={
        group.archived
          ? gt({ context: "state, the project is archived" })`Archived`
          : group.pinned
            ? gt({ context: "state, the project is pinned" })`Pinned`
            : undefined
      }
      onPress={props.onPress}
    />
  );
}

/** The settings pages that hold project values, each saying how many this project sets. */
export function ProjectSettingsLinks(props: { readonly members: readonly EnvironmentProject[] }) {
  const gt = useGT();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const targets = resolveMobileSettingsTargets(selectedTargets, props.members);
  const value = (page: ServerSettingsPage) => {
    const count = new Set(targets.flatMap((target) => projectSettingOverrides(target, page))).size;
    return count === 0 ? gt`Uses defaults` : gt`${{ count }} set here`;
  };
  return (
    <SettingsSection
      title={gt`Settings for this project`}
      footer={gt`Anything this project doesn't set follows its environment's defaults.`}
    >
      <SettingsRow
        icon="text.bubble"
        label={gt`New threads`}
        value={value("threads")}
        target="SettingsThreads"
      />
      <SettingsRow
        icon="arrow.triangle.branch"
        label={gt`Source control & issues`}
        value={value("source-control")}
        target="SettingsEnvironmentSourceControl"
      />
      <SettingsRow
        icon="square.on.square"
        label={gt`Worktrees`}
        value={value("worktrees")}
        target="SettingsWorktrees"
      />
      <SettingsRow
        icon="arrow.clockwise"
        label={gt`Maintenance`}
        value={value("maintenance")}
        target="SettingsEnvironmentMaintenance"
      />
    </SettingsSection>
  );
}

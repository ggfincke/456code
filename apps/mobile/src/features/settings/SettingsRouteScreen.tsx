// apps/mobile/src/features/settings/SettingsRouteScreen.tsx
// presents native mobile settings navigation

import { overflowNavigationTabs } from "../layout/workspace/navigation-tab-order";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useNavigationTabOrder,
  useHiddenNavigationTabs,
} from "../layout/workspace/navigation-tabs";
import { currentWorkspaceSelections } from "../layout/workspace/workspace-selection-store";
import { rememberedSettingsPage } from "../layout/workspace/workspace-tab-navigation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { useNavigationState } from "@react-navigation/native";
import { use, type ComponentProps } from "react";
import { Platform, View } from "react-native";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { deriveProjectGroupLabel } from "@456code/client-runtime/state/project-grouping";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSidebarView } from "../../fincke/use-sidebar-view";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection, SettingsSidebarContext } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import type { SettingsPageTarget } from "./components/settings-page-targets";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { useSettingsScopeSubtitle } from "./components/settings-scope";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import {
  ACTIVITY_VIEW_SEARCH_TERMS,
  filterSettingsSections,
  type SettingsSearchRow,
} from "./settings-search";
import { usePaneRole } from "../../components/ui/Pane";
import { useGT, useMessages } from "gt-react-native";

export function SettingsRouteScreen() {
  const list = useSettingsListPlacement();
  return <SettingsListScreen sidebar={list.sidebar} selected={list.selected} />;
}

/** The Settings list inside a workspace shell that draws its bar, title and search itself. */
export function WorkspaceSettingsList() {
  const list = useSettingsListPlacement();
  return (
    <SettingsSidebarContext value={list.sidebar ? { selected: list.selected } : null}>
      <View className="flex-1 bg-screen">
        <SettingsRouteContent showScope />
      </View>
    </SettingsSidebarContext>
  );
}

function useSettingsListPlacement() {
  const sidebar = usePaneRole() === "sidebar";
  // The page open beside the list: the route right above the Settings tab's route. While
  // another tab is open this list stays mounted, hidden, and must keep showing the page Settings
  // reopens on; otherwise returning shows it unselected for a frame before the page arrives.
  const selected = useNavigationState((state) => {
    const list = state.routes.findIndex((route) => route.name === "Settings");
    return list < 0
      ? rememberedSettingsPage(currentWorkspaceSelections())
      : (state.routes[list + 1]?.name ?? null);
  });
  return { sidebar, selected };
}

export function SettingsListScreen(props: {
  readonly sidebar: boolean;
  readonly selected: string | null;
}) {
  const gt = useGT();
  const workspace = useWorkspaceTabControls();
  const settingsQuery = useWorkspaceTabsSelector((state) => state.tabs.settings.query);
  const environmentMenu = useSettingsEnvironmentMenu();
  const scope = useSettingsScopeSubtitle();
  return (
    <SettingsSidebarContext value={props.sidebar ? { selected: props.selected } : null}>
      <View className="flex-1 bg-screen">
        <SettingsScreen
          title={gt`Settings`}
          subtitle={scope}
          workspaceRoot={props.sidebar}
          menus={[environmentMenu]}
          search={
            workspace
              ? {
                  value: settingsQuery ?? "",
                  onChangeText: (query) =>
                    workspace.dispatch({ type: "query", tab: "settings", query }),
                  placeholder: gt`Search settings`,
                }
              : undefined
          }
        >
          <SettingsRouteContent />
        </SettingsScreen>
      </View>
    </SettingsSidebarContext>
  );
}

type SettingsListRow = ComponentProps<typeof SettingsRow> & SettingsSearchRow;

interface SettingsListSection {
  readonly title?: string;
  readonly rows: readonly SettingsListRow[];
}

function SettingsRouteContent(props: { readonly showScope?: boolean }) {
  const gt = useGT();
  const { savedConnectionsById } = useSavedRemoteConnections();
  return (
    <SettingsList
      showScope={props.showScope === true}
      connections={[
        environmentsRow(gt`Environments`, Object.keys(savedConnectionsById).length),
        accessRow(gt`Sharing & access`, Object.keys(savedConnectionsById).length),
      ]}
    />
  );
}

function environmentsRow(label: string, count: number): SettingsListRow {
  return {
    id: "SettingsEnvironments",
    icon: "desktopcomputer",
    label,
    value: `${count}`,
    valuePosition: "trailing",
    target: "SettingsEnvironments",
  };
}

function accessRow(label: string, environmentCount: number): SettingsListRow {
  return {
    id: "SettingsAccess",
    icon: "person.2",
    label,
    disabled: environmentCount === 0,
    target: "SettingsAccess",
  };
}

function SettingsList(props: {
  readonly connections: readonly SettingsListRow[];
  /** Names the scope above the rows, where no bar of ours can. */
  readonly showScope: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  // UIKit's scroll-edge material takes the scroll view's own color; like the chat list, match
  // the sidebar's surface so the bar doesn't darken over content at rest.
  // Grouped cards only lift off the screen surface; the drawer is as dark as they are.
  const listSurface = use(SettingsSidebarContext) ? "bg-drawer" : "bg-screen";
  const insets = useSafeAreaInsets();
  // UIKit insets the scroll view by its column's safe area, which this context can report as 0.
  const bottomSafeArea = useNativeColumnLayoutMetrics()?.safeArea.bottom ?? insets.bottom;
  const workspace = useWorkspaceTabControls();
  const query = useWorkspaceTabsSelector((state) => state.tabs.settings.query) ?? "";
  const overflowRows = useOverflowRows();
  const scope = useSettingsScopeSubtitle();
  const indexSections = useSettingsIndexSections(props.connections);
  const allSections = [{ rows: overflowRows }, ...indexSections];
  const matches = filterSettingsSections(allSections, query, m);
  // A search that finds nothing keeps every page within reach.
  const sections = matches.length > 0 ? matches : filterSettingsSections(allSections, "", m);

  return (
    <View collapsable={false} className="flex-1">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className={`flex-1 ${listSurface}`}
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{
          // The workspace's clearance keeps the last row above its search field and keyboard.
          paddingBottom:
            Platform.OS === "ios"
              ? Math.max(Math.max(bottomSafeArea, 18) + 18, workspace?.bottomClearance ?? 0) -
                bottomSafeArea
              : Math.max(Math.max(insets.bottom, 18) + 18, workspace?.bottomClearance ?? 0),
        }}
      >
        {props.showScope ? (
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {gt`Showing: ${{ scope }}`}
          </Text>
        ) : null}
        {matches.length > 0 ? null : (
          <EmptyState
            variant="plain"
            title={gt`No results`}
            detail={gt`No settings match “${{ query: query.trim() }}”. All settings are below.`}
          />
        )}
        {sections.map((section, index) => (
          <SettingsSection key={section.title ?? `untitled-${index}`} title={section.title}>
            {section.rows.map(({ id, ...row }) => (
              <SettingsRow key={id} {...row} />
            ))}
          </SettingsSection>
        ))}
      </ScrollView>
    </View>
  );
}

function useSettingsIndexSections(connections: readonly SettingsListRow[]): SettingsListSection[] {
  const gt = useGT();
  const { selectedTargets, projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const { projectsView } = useSidebarView();
  const noServerTargets = selectedTargets.length === 0;
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey);
  const scopedProjectMembers =
    selectedProject?.members
      .map((member) => member.project)
      .filter((project) =>
        selectedTargets.some((target) => target.environmentId === project.environmentId),
      ) ?? [];
  const projectLabel =
    selectedProject && scopedProjectMembers.length > 0
      ? deriveProjectGroupLabel({
          groupKey: selectedProject.key,
          representative: scopedProjectMembers[0]!,
          members: scopedProjectMembers,
        })
      : (selectedProject?.label ?? gt`Unavailable project`);
  const page = (
    target: SettingsPageTarget,
    icon: SettingsListRow["icon"],
    label: string,
    extra?: Pick<SettingsListRow, "disabled" | "terms" | "value">,
  ): SettingsListRow => ({ id: target, icon, label, target, ...extra });
  const serverPage = (target: SettingsPageTarget, icon: SettingsListRow["icon"], label: string) =>
    page(target, icon, label, { disabled: noServerTargets });
  return [
    {
      title: gt`Models & agents`,
      rows: [
        serverPage("SettingsThreads", "text.bubble", gt`New threads`),
        serverPage("SettingsProviderAccounts", "person.crop.circle", gt`Accounts & models`),
      ],
    },
    {
      title: gt`Hosts & devices`,
      rows: [
        ...connections,
        serverPage("SettingsTools", "wrench.and.screwdriver", gt`Tools`),
        serverPage("SettingsEnvironmentMaintenance", "arrow.clockwise", gt`Maintenance`),
        page("SettingsDiagnostics", "stethoscope", gt`Diagnostics`),
      ],
    },
    {
      title: gt`Projects & Git`,
      rows: [
        page(
          "SettingsProjectOverview",
          "folder",
          gt`Projects`,
          selectedProjectKey !== null ? { value: projectLabel } : undefined,
        ),
        serverPage(
          "SettingsEnvironmentSourceControl",
          "arrow.triangle.branch",
          gt`Source control & issues`,
        ),
        serverPage("SettingsWorktrees", "square.on.square", gt`Worktrees`),
      ],
    },
    {
      title: gt`Scheduled tasks`,
      rows: [page("SettingsScheduledTasks", "clock", gt`Manage tasks`)],
    },
    {
      title: gt`Chat & alerts`,
      rows: [
        page("SettingsFollowUp", "bubble.left.and.bubble.right", gt`Chat`),
        page("SettingsKeyboard", "keyboard", gt`Keyboard`),
      ],
    },
    {
      title: gt`Appearance`,
      rows: [
        page("SettingsAppearance", "paintbrush", gt`Theme & text`),
        page("SettingsNavigation", "line.3.horizontal", gt`Navigation tabs`),
      ],
    },
    {
      title: gt`App`,
      rows: [
        page("SettingsOrganization", "gearshape", gt`General`),
        page(
          "SettingsLabs",
          "flask",
          gt`Labs`,
          projectsView ? undefined : { terms: ACTIVITY_VIEW_SEARCH_TERMS },
        ),
        page("SettingsAbout", "info.circle", gt`About`),
      ],
    },
  ];
}

function useOverflowRows(): SettingsListRow[] {
  const m = useMessages();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const { layout } = useAdaptiveWorkspaceLayout();
  const tabs =
    Platform.OS === "android" && layout.usesSplitView ? [] : overflowNavigationTabs(order, hidden);
  const selectTab = useSelectWorkspaceTab();
  return tabs.map((tab) => ({
    id: tab,
    icon: NAVIGATION_TAB_ICONS[tab],
    label: m(WORKSPACE_TAB_LABELS[tab]),
    onPress: () => selectTab(tab),
  }));
}

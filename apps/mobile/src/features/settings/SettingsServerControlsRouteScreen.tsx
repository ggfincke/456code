import { msg, T, useGT, useMessages, Var, type Msg } from "gt-react-native";
import { useNavigation } from "@react-navigation/native";
import { fanOutLineupForSettings } from "@456code/client-runtime/fan-out";
import { DepthPolicyFields } from "../../fincke/DepthPolicyFields";
import { FanOutLineupFields } from "../../fincke/FanOutLineupFields";
import { DefaultModelRows } from "./components/DefaultModelRows";
import { SettingsSelectRow } from "./components/SettingsSelectRow";
import { SettingsRow } from "./components/SettingsRow";
import { AuthSettingsWriteScope } from "@456code/contracts/auth";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ThreadEnvMode, WorktreeSubmodules } from "@456code/contracts/environment";
import type { DepthPolicy, FanOutLineup } from "@456code/contracts/fanOut";
import {
  codexMcpToolApprovalKey,
  type ResponseStreamingMode,
  type ServerSettings,
  type ServerSettingsPatch,
  PROJECT_SCOPED_SERVER_SETTING_KEYS,
} from "@456code/contracts/settings";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";

import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  RUNTIME_MODE_CHOICES,
  withManagedRuntimeModeLimits,
} from "../threads/thread-settings-options";
import { SettingsScreen } from "./components/SettingsScreen";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { BranchNamingSettings } from "./components/BranchNamingSettings";
import { DatabaseStorageNotice } from "./components/DatabaseStorageNotice";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { SymbolView } from "../../components/ui/AppSymbol";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { IssueTrackerSection } from "./components/IssueTrackerSection";
import { SourceControlProvidersSection } from "./components/SourceControlProvidersSection";
import { SettingsProjectOverridesSection } from "./components/SettingsProjectOverridesSection";
import { StorageCleanupSection, WorktreeCleanupRulesSection } from "./components/SettingsCleanup";
import {
  SettingsHostWideNote,
  SettingsScopeNote,
  useSettingsScopeSubtitle,
} from "./components/settings-scope";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { useSettingsWriter } from "./useSettingsWriter";
import { projectSettingKeys, type ServerSettingsPage } from "./settings-project-values";
import {
  managedSettingReason,
  planMobileScopedSettingsClear,
  planMobileScopedSettingsPatch,
  resolveMobileSettingsTargets,
  uniformMobileSetting,
  type ScopedMobileSettingsTarget,
} from "./settings-scoped-server";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { AutoSettleSettingsRows } from "./ThreadSettingsSections";
import {
  T3_TOOLS_TITLE,
  alwaysAllowedCount,
  projectToolApprovals,
  revokeToolApprovalWrites,
  supportsSharedSettingsSync,
} from "@456code/client-runtime/state/shared-settings";

const PAGE_TITLES: Record<ServerSettingsPage, string | Msg> = {
  threads: msg({ context: "settings page title" })`New threads`,
  "source-control": msg("Source control & issues"),
  worktrees: msg("Worktrees"),
  maintenance: msg("Maintenance"),
};

const SUBMODULE_CHOICES: ReadonlyArray<{
  readonly mode: WorktreeSubmodules | null;
  readonly label: string | Msg;
  readonly description: string;
}> = [
  {
    mode: null,
    label: msg({ context: "use the inherited value" })`Inherit`,
    description: msg("Use the repository's t3.json, or initialize recursively."),
  },
  {
    mode: "recursive",
    label: msg({ context: "initialize submodules recursively" })`Recursive`,
    description: msg("Initialize nested submodules too."),
  },
  {
    mode: "top-level",
    label: msg("Top level only"),
    description: msg("Skip submodules declared inside other submodules."),
  },
  {
    mode: "none",
    label: msg({ context: "do not initialize submodules" })`Skip`,
    description: msg("Leave submodules empty for a setup script."),
  },
];

const WORKSPACE_CHOICES: ReadonlyArray<{
  readonly mode: ThreadEnvMode | null;
  readonly label: string | Msg;
  readonly description: string;
}> = [
  {
    mode: null,
    label: msg({ context: "use the inherited value" })`Inherit`,
    description: msg("Use the repository's t3.json, or the current checkout."),
  },
  {
    mode: "local",
    label: msg("Current checkout"),
    description: msg("Start new threads in the existing workspace."),
  },
  {
    mode: "worktree",
    label: msg("New worktree"),
    description: msg("Give each new thread a separate checkout."),
  },
];

const STREAMING_CHOICES: ReadonlyArray<{
  readonly mode: ResponseStreamingMode;
  readonly label: string;
  readonly description: string;
}> = [
  {
    mode: "turn",
    label: msg("After the turn"),
    description: msg("Show the answer when the agent finishes."),
  },
  {
    mode: "paragraph",
    label: msg("Finished paragraphs"),
    description: msg("Show each paragraph or code block as it completes."),
  },
];

// Only servers with thread auto-settlement store these, so other targets get the rest of a patch.
const AUTO_SETTLE_SETTING_KEYS: ReadonlySet<string> = new Set([
  "sidebarAutoSettleOnMerge",
  "sidebarAutoSettleAfterDays",
  "autoResumeLimitedThreads",
  "snoozeLimitedThreads",
]);

function planServerSettingsWrites(
  targets: readonly ScopedMobileSettingsTarget[],
  projectSelected: boolean,
  patch: ServerSettingsPatch,
) {
  const capable = targets.filter((target) => supportsSharedSettingsSync(target.environment));
  const others = targets.filter((target) => !supportsSharedSettingsSync(target.environment));
  const othersPatch = Object.fromEntries(
    Object.entries(patch).filter(([key]) => !AUTO_SETTLE_SETTING_KEYS.has(key)),
  ) as ServerSettingsPatch;
  return [
    ...planMobileScopedSettingsPatch(capable, projectSelected, patch),
    ...(Object.keys(othersPatch).length > 0
      ? planMobileScopedSettingsPatch(others, projectSelected, othersPatch)
      : []),
  ];
}

export function SettingsThreadsRouteScreen() {
  return <ServerSettingsDetail page="threads" />;
}

export function SettingsEnvironmentSourceControlRouteScreen() {
  return <ServerSettingsDetail page="source-control" />;
}

export function SettingsWorktreesRouteScreen() {
  return <ServerSettingsDetail page="worktrees" />;
}

export function SettingsEnvironmentMaintenanceRouteScreen() {
  return <ServerSettingsDetail page="maintenance" />;
}

function ServerSettingsDetail(props: { readonly page: ServerSettingsPage }) {
  const gt = useGT();
  const m = useMessages();
  const environmentMenu = useSettingsEnvironmentMenu();
  const scope = useSettingsScopeSubtitle();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { selectedTargets, projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey);
  const writableEnvironments = useEnvironmentsWithScope(selectedTargets, AuthSettingsWriteScope);
  const projectSelected = selectedProjectKey !== null;
  const targets = resolveMobileSettingsTargets(
    selectedTargets,
    projectSelected ? (selectedProject?.members.map((member) => member.project) ?? []) : null,
  );
  const workspaceRoots = new Map(
    projectGroups.flatMap(({ members }) =>
      members.map(({ project }) => [
        `${project.environmentId}:${project.id}`,
        project.workspaceRoot,
      ]),
    ),
  );
  const [pendingWrites, setPendingWrites] = useState(0);
  const writeInFlight = useRef(false);
  // Closing views can save after controls disable; queue those patches behind the pending write.
  const queuedPatch = useRef<{ key: string; patch: ServerSettingsPatch } | null>(null);
  const targetsKey = targets
    .map((target) => `${target.environment.environmentId}:${target.projectId}`)
    .join(",");
  const [pendingTargets, setPendingTargets] = useState<
    readonly ScopedMobileSettingsTarget[] | null
  >(null);
  const canWriteSettings =
    targets.length > 0 &&
    targets.every((target) => writableEnvironments.has(target.environment.environmentId));
  const displayTargets = pendingWrites > 0 && pendingTargets !== null ? pendingTargets : targets;
  const hasConnectedSelection = targets.length > 0;
  const reference = displayTargets[0] ?? null;
  const uniform = <K extends keyof ServerSettings>(key: K) =>
    uniformMobileSetting(displayTargets, key);
  // `uniform` folds a real null into "mixed"; nullable keys need the distinction.
  const isMixed = (key: keyof ServerSettings) =>
    reference === null ||
    displayTargets.some((entry) => entry.settings[key] !== reference.settings[key]);
  const writeSettings = useSettingsWriter();
  // A saved lineup stands in for the streamed one it replaced until the stream sends another, so
  // a quick second edit does not start from the old lineup and undo the first.
  const [savedLineups, setSavedLineups] = useState<
    ReadonlyMap<EnvironmentId, { readonly replaced: FanOutLineup; readonly saved: FanOutLineup }>
  >(new Map());
  const [savedDepths, setSavedDepths] = useState<
    ReadonlyMap<EnvironmentId, { readonly replaced: DepthPolicy; readonly saved: DepthPolicy }>
  >(new Map());
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const rememberedApprovals =
    props.page === "threads" ? projectToolApprovals(targets, projectGroups) : [];
  const write = (patch: ServerSettingsPatch, onlyTarget?: ScopedMobileSettingsTarget) => {
    if (writeInFlight.current) {
      if (onlyTarget) return;
      const queued = queuedPatch.current;
      queuedPatch.current = {
        key: targetsKey,
        patch: queued?.key === targetsKey ? { ...queued.patch, ...patch } : patch,
      };
      return;
    }
    const writeTargets = onlyTarget ? [onlyTarget] : targets;
    if (
      !hasConnectedSelection ||
      !writeTargets.every((target) =>
        readEnvironmentScope(target.environment.environmentId, AuthSettingsWriteScope),
      )
    )
      return;
    const writes = planServerSettingsWrites(writeTargets, projectSelected, patch);
    if (writes.length === 0) return;
    writeInFlight.current = true;
    setPendingTargets(targets);
    setPendingWrites((count) => count + 1);
    void writeSettings(targets, writes)
      .then((saved) => {
        if (!saved || !onlyTarget || !(patch.fanOutLineup || patch.depthPolicy)) return;
        const { environmentId } = onlyTarget.environment;
        // An earlier save may have streamed in while this one was pending.
        const streamed = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
        const { fanOutLineup, depthPolicy } = streamed?.settings ?? onlyTarget.settings;
        if (patch.fanOutLineup) {
          const kept = { replaced: fanOutLineup, saved: patch.fanOutLineup };
          setSavedLineups((current) => new Map(current).set(environmentId, kept));
        }
        if (patch.depthPolicy) {
          const kept = { replaced: depthPolicy, saved: { ...depthPolicy, ...patch.depthPolicy } };
          setSavedDepths((current) => new Map(current).set(environmentId, kept));
        }
      })
      .finally(() => {
        writeInFlight.current = false;
        setPendingTargets(null);
        setPendingWrites((count) => count - 1);
        const queued = queuedPatch.current;
        queuedPatch.current = null;
        // These targets may not show this write yet, so send it again with the
        // queued patch; project overrides are replaced whole.
        if (queued?.key === targetsKey)
          write(onlyTarget ? queued.patch : { ...patch, ...queued.patch });
      });
  };
  const clearProjectOverrides = () => {
    if (
      writeInFlight.current ||
      !targets.every((target) =>
        readEnvironmentScope(target.environment.environmentId, AuthSettingsWriteScope),
      )
    )
      return;
    const writes = planMobileScopedSettingsClear(targets, projectSettingKeys(props.page));
    if (writes.length === 0) return;
    writeInFlight.current = true;
    setPendingTargets(targets);
    setPendingWrites((count) => count + 1);
    void writeSettings(targets, writes).finally(() => {
      writeInFlight.current = false;
      // Resending a draft over these pre-clear targets would undo the clear.
      queuedPatch.current = null;
      setPendingTargets(null);
      setPendingWrites((count) => count - 1);
    });
  };
  const disabled = !canWriteSettings || pendingWrites > 0 || !hasConnectedSelection;
  const managed = (...keys: string[]) => managedSettingReason(targets, keys, m);
  // A locked row keeps its explanation and says who manages it.
  const managedSubtitle = (key: string, subtitle: string) => {
    const reason = managed(key);
    return reason === undefined ? subtitle : gt`${{ subtitle }} ${{ reason }}`;
  };
  const runtimeModeChoices = withManagedRuntimeModeLimits(
    RUNTIME_MODE_CHOICES,
    targets.map((target) => target.environment.serverConfig.managedPolicy),
    m,
  );
  const disabledFor = (key: string) =>
    disabled ||
    managed(key) !== undefined ||
    (projectSelected &&
      !PROJECT_SCOPED_SERVER_SETTING_KEYS.includes(
        key as (typeof PROJECT_SCOPED_SERVER_SETTING_KEYS)[number],
      ));

  return (
    <SettingsScreen title={m(PAGE_TITLES[props.page])} subtitle={scope} menus={[environmentMenu]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsScopeNote />
        {!hasConnectedSelection || reference === null ? (
          <Text className="px-2 text-base text-foreground-muted">
            {projectSelected
              ? gt`Select a project with a checkout on a connected environment.`
              : gt`Use the filter above to select a connected environment.`}
          </Text>
        ) : (
          <>
            <ManagedPolicyNotice targets={targets} />
            {projectSelected ? (
              <SettingsProjectOverridesSection
                projectLabel={selectedProject?.label ?? gt`Unavailable project`}
                page={props.page}
                targets={targets}
                workspaceRoots={workspaceRoots}
                pending={pendingWrites > 0}
                disabled={!canWriteSettings}
                onClear={clearProjectOverrides}
              />
            ) : null}
            {props.page === "threads" ? (
              <>
                {projectSelected
                  ? null
                  : displayTargets.map((target) => {
                      const managedReason = managedSettingReason(
                        [target],
                        ["defaultModelSelection"],
                        m,
                      );
                      return (
                        <SettingsSection
                          key={target.environment.environmentId}
                          title={displayTargets.length > 1 ? target.environment.label : undefined}
                          footer={managedReason}
                        >
                          <DefaultModelRows
                            target={target}
                            disabled={
                              pendingWrites > 0 ||
                              !writableEnvironments.has(target.environment.environmentId) ||
                              managedReason !== undefined
                            }
                            onChange={(defaultModelSelection) =>
                              write({ defaultModelSelection }, target)
                            }
                          />
                        </SettingsSection>
                      );
                    })}
                <SettingsSection
                  footer={
                    projectSelected
                      ? managed("responseStreamingMode")
                      : managed(
                          "defaultRuntimeMode",
                          "defaultThreadEnvMode",
                          "responseStreamingMode",
                        )
                  }
                >
                  {projectSelected ? null : (
                    <>
                      <SettingsModeRow
                        label={gt`Permissions`}
                        choices={runtimeModeChoices}
                        value={uniform("defaultRuntimeMode")}
                        disabled={disabledFor("defaultRuntimeMode")}
                        onChange={(defaultRuntimeMode) => write({ defaultRuntimeMode })}
                      />
                      <SettingsModeRow
                        borderTop
                        label={gt`Workspace`}
                        choices={WORKSPACE_CHOICES}
                        value={
                          isMixed("defaultThreadEnvMode")
                            ? undefined
                            : uniform("defaultThreadEnvMode")
                        }
                        disabled={disabledFor("defaultThreadEnvMode")}
                        onChange={(defaultThreadEnvMode) => write({ defaultThreadEnvMode })}
                      />
                    </>
                  )}
                  <SettingsModeRow
                    borderTop={!projectSelected}
                    label={gt`Response streaming`}
                    choices={STREAMING_CHOICES}
                    value={uniform("responseStreamingMode")}
                    disabled={disabledFor("responseStreamingMode")}
                    onChange={(responseStreamingMode) => write({ responseStreamingMode })}
                  />
                </SettingsSection>
                {projectSelected
                  ? null
                  : displayTargets.map((target) => {
                      const { environmentId, label, serverConfig } = target.environment;
                      if (serverConfig.environment.capabilities.fanOut !== true) return null;
                      const managedReason = managedSettingReason([target], ["fanOutLineup"], m);
                      const streamed = target.settings.fanOutLineup;
                      const kept = savedLineups.get(environmentId);
                      const locked =
                        !writableEnvironments.has(environmentId) || managedReason !== undefined;
                      const description =
                        serverConfig.environment.capabilities.fanOutSharing === true
                          ? gt`What a new ${{ command: "$fan-out" }} starts with. It uses the models you last sent until you change the models here. The other choices always come from here.`
                          : gt`What a new ${{ command: "$fan-out" }} starts with.`;
                      return (
                        <View
                          key={environmentId}
                          pointerEvents={pendingWrites > 0 ? "none" : "auto"}
                        >
                          <FanOutLineupFields
                            title={
                              displayTargets.length > 1
                                ? gt`Fan-out on ${{ environment: label }}`
                                : gt`Fan-out`
                            }
                            footer={
                              managedReason === undefined
                                ? description
                                : gt`${{ subtitle: description }} ${{ reason: managedReason }}`
                            }
                            lineup={kept?.replaced === streamed ? kept.saved : streamed}
                            environmentId={environmentId}
                            pickKey={`settings:${environmentId}`}
                            disabled={locked}
                            onChange={(lineup) =>
                              write({ fanOutLineup: fanOutLineupForSettings(lineup) }, target)
                            }
                          />
                        </View>
                      );
                    })}
                {projectSelected
                  ? null
                  : displayTargets.map((target) => {
                      const { environmentId, label, serverConfig } = target.environment;
                      if (serverConfig.environment.capabilities.workDepth !== true) return null;
                      const managedReason = managedSettingReason([target], ["depthPolicy"], m);
                      const streamed = target.settings.depthPolicy;
                      const kept = savedDepths.get(environmentId);
                      const description = gt`How much a new message investigates and tests. Each message can change it with the Depth button.`;
                      return (
                        <View
                          key={environmentId}
                          pointerEvents={pendingWrites > 0 ? "none" : "auto"}
                        >
                          <DepthPolicyFields
                            title={
                              displayTargets.length > 1
                                ? gt`Depth on ${{ environment: label }}`
                                : gt({ context: "noun, how much an agent reads and tests" })`Depth`
                            }
                            footer={
                              managedReason === undefined
                                ? description
                                : gt`${{ subtitle: description }} ${{ reason: managedReason }}`
                            }
                            policy={kept?.replaced === streamed ? kept.saved : streamed}
                            disabled={
                              !writableEnvironments.has(environmentId) ||
                              managedReason !== undefined
                            }
                            onChange={(depthPolicy) => write({ depthPolicy }, target)}
                          />
                        </View>
                      );
                    })}
                <SettingsSection title={gt`Preview browser`}>
                  <SettingsSwitchRow
                    icon="globe"
                    label={gt`Agent browser access`}
                    subtitle={managedSubtitle(
                      "enableAgentBrowserAccess",
                      gt`Allow agents to use the in-app preview browser.`,
                    )}
                    value={uniform("enableAgentBrowserAccess")}
                    disabled={disabledFor("enableAgentBrowserAccess")}
                    onValueChange={(value) => write({ enableAgentBrowserAccess: value })}
                  />
                </SettingsSection>
                <AutoSettleSettingsRows write={write} pending={pendingWrites > 0} />
                {rememberedApprovals.length > 0 ? (
                  <SettingsSection>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: approvalsOpen }}
                      accessibilityLabel={[
                        m(T3_TOOLS_TITLE),
                        m(alwaysAllowedCount(rememberedApprovals.length)),
                      ].join(", ")}
                      className="min-h-14 flex-row items-center gap-3 px-4 py-3 active:opacity-60"
                      onPress={() => setApprovalsOpen(!approvalsOpen)}
                    >
                      <SymbolView
                        name="wrench.and.screwdriver"
                        size={22}
                        tintColorClassName="accent-icon"
                      />
                      <Text textRole="body" className="flex-1 text-foreground">
                        {m(T3_TOOLS_TITLE)}
                      </Text>
                      <Text
                        textRole="footnote"
                        className="max-w-[40%] text-right text-foreground-muted"
                      >
                        {m(alwaysAllowedCount(rememberedApprovals.length))}
                      </Text>
                      <SymbolView
                        name={approvalsOpen ? "chevron.down" : "chevron.right"}
                        size={16}
                        tintColorClassName="accent-chevron"
                      />
                    </Pressable>
                    {approvalsOpen ? (
                      <>
                        {rememberedApprovals.map((entry) => {
                          const { approval, environmentId, detail } = entry;
                          const disabled = !writableEnvironments.has(environmentId);
                          return (
                            <View
                              key={JSON.stringify([
                                environmentId,
                                codexMcpToolApprovalKey(approval),
                              ])}
                              className="min-h-16 flex-row items-center gap-2 border-t border-border-subtle ps-4 pe-1"
                            >
                              <View className="min-w-0 flex-1 gap-1 py-3">
                                <Text textRole="body" className="text-foreground">
                                  {approval.tool}
                                </Text>
                                <Text textRole="footnote" className="text-foreground-muted">
                                  {detail}
                                </Text>
                              </View>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`${gt`Revoke approval for ${{ tool: approval.tool }}`} · ${detail}`}
                                className="min-h-[48px] justify-center px-3 active:opacity-60 disabled:opacity-45"
                                disabled={disabled}
                                onPress={() =>
                                  void writeSettings(targets, revokeToolApprovalWrites([entry]))
                                }
                              >
                                <Text className="text-sm font-t3-medium text-primary-text">{gt`Revoke`}</Text>
                              </Pressable>
                            </View>
                          );
                        })}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={gt`Reset all`}
                          className="min-h-[48px] items-center justify-center border-t border-border-subtle px-4 active:opacity-60 disabled:opacity-45"
                          disabled={
                            !rememberedApprovals.every(({ environmentId }) =>
                              writableEnvironments.has(environmentId),
                            )
                          }
                          onPress={() =>
                            void writeSettings(
                              targets,
                              revokeToolApprovalWrites(rememberedApprovals),
                            )
                          }
                        >
                          <Text
                            textRole="body"
                            className="text-danger-foreground"
                          >{gt`Reset all`}</Text>
                        </Pressable>
                      </>
                    ) : null}
                  </SettingsSection>
                ) : null}
              </>
            ) : null}

            {props.page === "source-control" ? (
              <>
                {projectSelected ? null : (
                  <SourceControlProvidersSection
                    environments={selectedTargets}
                    canWrite={(environmentId) => writableEnvironments.has(environmentId)}
                  />
                )}
                {projectSelected ? null : <IssueTrackerSection environments={selectedTargets} />}
                <SettingsSection title={gt`Pull requests`}>
                  <SettingsSwitchRow
                    icon={PullRequestGlyph.merged}
                    label={gt`Remove agent credits when merging`}
                    subtitle={managedSubtitle(
                      "removeAgentCreditsOnMerge",
                      gt`Remove recognized agent credits from merge and squash messages on hosts that support it, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.`,
                    )}
                    value={uniform("removeAgentCreditsOnMerge")}
                    disabled={disabledFor("removeAgentCreditsOnMerge")}
                    onValueChange={(value) => write({ removeAgentCreditsOnMerge: value })}
                  />
                </SettingsSection>
                <SettingsSection title={gt`Default branch`}>
                  <SettingsSwitchRow
                    icon="arrow.down.circle"
                    label={gt`Automatically pull`}
                    subtitle={managedSubtitle(
                      "defaultAutoPull",
                      gt`Keep the default branch current when there are no local changes.`,
                    )}
                    value={uniform("defaultAutoPull")}
                    disabled={disabledFor("defaultAutoPull")}
                    onValueChange={(value) => write({ defaultAutoPull: value })}
                  />
                </SettingsSection>
                {projectSelected ? (
                  <SettingsHostWideNote
                    settings={gt`Provider accounts, issue trackers and clone folders belong to whole environments, not to one project.`}
                  />
                ) : (
                  <SettingsSection title={gt`Clones`}>
                    <SettingsSwitchRow
                      icon="folder"
                      label={gt`Clone into host folders`}
                      subtitle={gt`Clones go to ${{ path: "github.com/owner/repo" }} under the Add project folder, like ${{ tool: "ghq" }}.`}
                      value={uniform("ghqCloneLayout")}
                      disabled={disabledFor("ghqCloneLayout")}
                      onValueChange={(value) => write({ ghqCloneLayout: value })}
                    />
                  </SettingsSection>
                )}
              </>
            ) : null}

            {props.page === "worktrees" ? (
              <>
                <SettingsSection title={gt`New worktrees`}>
                  <SettingsSwitchRow
                    icon="arrow.triangle.branch"
                    label={gt`Start from remote`}
                    subtitle={managedSubtitle(
                      "newWorktreesStartFromOrigin",
                      gt`Uses the latest commit of the base branch’s tracked remote branch, even if its name differs. Otherwise uses the same-named branch on origin. Uses your local branch if that remote branch is missing.`,
                    )}
                    value={uniform("newWorktreesStartFromOrigin")}
                    disabled={disabledFor("newWorktreesStartFromOrigin")}
                    onValueChange={(value) => write({ newWorktreesStartFromOrigin: value })}
                  />
                </SettingsSection>
                <SettingsSection
                  title={gt`Worktree submodules`}
                  footer={managed("worktreeSubmodules")}
                  trailing={
                    pendingWrites === 0 && isMixed("worktreeSubmodules") ? (
                      <MixedValuesLabel projectSelected={projectSelected} />
                    ) : null
                  }
                >
                  {SUBMODULE_CHOICES.filter(
                    (choice) => choice.mode !== null || !projectSelected,
                  ).map((choice, index) => (
                    <SettingsChoiceRow
                      key={choice.mode ?? "inherit"}
                      label={m(choice.label)}
                      description={m(choice.description)}
                      selected={
                        !isMixed("worktreeSubmodules") &&
                        uniform("worktreeSubmodules") === choice.mode
                      }
                      separated={index > 0}
                      disabled={disabledFor("worktreeSubmodules")}
                      onPress={() => write({ worktreeSubmodules: choice.mode })}
                    />
                  ))}
                </SettingsSection>
                <BranchNamingSettings
                  key={targetsKey}
                  mode={uniform("branchNamingMode")}
                  prefix={uniform("branchNamePrefix")}
                  instructions={uniform("branchNameInstructions")}
                  disabled={{
                    mode: disabledFor("branchNamingMode"),
                    prefix: disabledFor("branchNamePrefix"),
                    instructions: disabledFor("branchNameInstructions"),
                  }}
                  onChange={write}
                />
                <WorktreeCleanupRulesSection targets={targets} workspaceRoots={workspaceRoots} />
              </>
            ) : null}

            {props.page === "maintenance" ? (
              <>
                {!projectSelected ? (
                  <DatabaseStorageNotice
                    targets={selectedTargets.filter(
                      (target) =>
                        target.serverConfig.environment.capabilities.databaseStorage === true,
                    )}
                  />
                ) : null}
                {!projectSelected ? (
                  <StorageCleanupSection
                    targets={selectedTargets}
                    writableIds={writableEnvironments}
                    workspaceRoots={workspaceRoots}
                  />
                ) : null}
                {!projectSelected ? (
                  <SettingsSection title={gt`Manage environments`}>
                    {selectedTargets.map((target) => (
                      <SettingsRow
                        key={target.environmentId}
                        icon="server.rack"
                        label={target.label}
                        value={gt`Server and provider updates`}
                        onPress={() =>
                          navigation.navigate("SettingsEnvironmentDetail", {
                            environmentId: target.environmentId,
                          })
                        }
                      />
                    ))}
                  </SettingsSection>
                ) : null}
                <SettingsSection title={gt`Updates`}>
                  {projectSelected ? null : (
                    <SettingsSwitchRow
                      icon="arrow.clockwise"
                      label={gt`Check provider updates`}
                      subtitle={managedSubtitle(
                        "enableProviderUpdateChecks",
                        gt`Check installed provider CLIs for newer versions.`,
                      )}
                      value={uniform("enableProviderUpdateChecks")}
                      disabled={disabledFor("enableProviderUpdateChecks")}
                      onValueChange={(value) => write({ enableProviderUpdateChecks: value })}
                    />
                  )}
                  <View className={projectSelected ? undefined : "border-t border-border-subtle"}>
                    <SettingsSwitchRow
                      icon="arrow.uturn.forward"
                      label={gt`Continue after restart`}
                      subtitle={managedSubtitle(
                        "continueThreadsAfterServerUpdate",
                        gt`Resume interrupted threads after an update or restart.`,
                      )}
                      value={uniform("continueThreadsAfterServerUpdate")}
                      disabled={disabledFor("continueThreadsAfterServerUpdate")}
                      onValueChange={(value) => write({ continueThreadsAfterServerUpdate: value })}
                    />
                  </View>
                  {projectSelected ? null : (
                    <View className="border-t border-border-subtle">
                      <SettingsSwitchRow
                        icon="bolt.circle"
                        label={gt`Keep awake while agents work`}
                        subtitle={managedSubtitle(
                          "keepAwakeWhileAgentsWork",
                          gt`Stop the computer from sleeping while agents work. Closing a laptop lid still sleeps it.`,
                        )}
                        value={uniform("keepAwakeWhileAgentsWork")}
                        disabled={disabledFor("keepAwakeWhileAgentsWork")}
                        onValueChange={(value) => write({ keepAwakeWhileAgentsWork: value })}
                      />
                    </View>
                  )}
                </SettingsSection>
                {projectSelected ? (
                  <SettingsHostWideNote
                    settings={gt`Update checks, keep awake, storage cleanup and database space belong to whole environments, not to one project.`}
                  />
                ) : null}
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function SettingsModeRow<Mode extends string | null>(props: {
  readonly label: string;
  readonly choices: readonly {
    readonly mode: Mode;
    readonly label: string | Msg;
    readonly description: string;
    readonly disabledReason?: string;
  }[];
  readonly value: NoInfer<Mode> | null | undefined;
  readonly disabled: boolean;
  readonly onChange: (value: Mode) => void;
  readonly borderTop?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const selected = props.choices.find((choice) => choice.mode === props.value);
  return (
    <SettingsSelectRow
      label={props.label}
      value={selected ? m(selected.label) : gt`Mixed`}
      borderTop={props.borderTop ?? false}
      actions={
        props.disabled
          ? []
          : props.choices.map((choice) => ({
              id: choice.mode ?? "inherit",
              title: m(choice.label),
              subtitle: choice.disabledReason ?? m(choice.description),
              attributes: { disabled: choice.disabledReason !== undefined },
              state: choice === selected ? "on" : "off",
            }))
      }
      onSelect={(id) => {
        const choice = props.choices.find((option) => (option.mode ?? "inherit") === id);
        if (choice && choice.disabledReason === undefined) props.onChange(choice.mode);
      }}
    />
  );
}

function MixedValuesLabel(props: { readonly projectSelected: boolean }) {
  const gt = useGT();
  return (
    <Text
      accessibilityLabel={
        props.projectSelected
          ? gt`Selected project checkouts use different values`
          : gt`Selected environments use different values`
      }
      className="px-2 text-sm text-foreground-muted android:px-4"
    >
      <T>Mixed</T>
    </Text>
  );
}

/** Locked settings are refused when saved; say so before the user tries. */
function ManagedPolicyNotice(props: { readonly targets: readonly ScopedMobileSettingsTarget[] }) {
  const organizations = [
    ...new Set(
      props.targets.flatMap((target) => {
        const policy = target.environment.serverConfig.managedPolicy;
        return policy !== undefined && policy.lockedSettings.length > 0
          ? [policy.organization]
          : [];
      }),
    ),
  ];
  if (organizations.length === 0) return null;
  return (
    <Text className="px-2 text-sm text-foreground-muted android:px-4">
      <T>
        Some settings are managed by <Var>{organizations.join(", ")}</Var> and cannot be changed
        here.
      </T>
    </Text>
  );
}

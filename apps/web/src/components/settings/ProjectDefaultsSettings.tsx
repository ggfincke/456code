import { managedRuntimeModeDenial } from "@456code/client-runtime/contract-labels";
import type { WorktreeSubmodules } from "@456code/contracts/environment";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { DEFAULT_SERVER_SETTINGS } from "@456code/contracts/settings";
import { createModelSelection, pickModelSelection } from "@456code/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import {
  defaultModelSelectionsAreMixed,
  getCustomModelOptionsByInstance,
} from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import {
  useEnvironmentProvidersIgnoringCheckedAt,
  useEnvironments,
} from "../../state/environments";
import { firstManagedDenial } from "../../state/managedPolicy";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { resolveEnvModeLabel, WORKTREE_SUBMODULES_LABELS } from "../BranchToolbar.logic";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { runtimeModeConfig, runtimeModeOptions } from "../chat/runtimeModeConfig";
import { PULL_REQUEST_MERGE_METHOD_LABELS } from "../pullRequest/pullRequestDetail.logic";
import { TraitsPicker } from "../chat/TraitsPicker";
import { DepthSettings } from "../../fincke/DepthSettings";
import { FanOutLineupSettings } from "../../fincke/FanOutLineupSettings";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { Switch } from "../ui/switch";
import { resolveDefaultModelSettingsPresentation } from "./ProjectDefaultsSettings.logic";
import { ProjectSourceControlAccountRow } from "./SourceControlAccountSettings";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { useSettingsScope } from "./SettingsScopeContext";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingResetButton,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useScopedModelDisabledReason } from "./useScopedModelAvailability";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const WORKTREE_SUBMODULES_OPTIONS = ["recursive", "top-level", "none"] as const;
function isWorktreeSubmodules(value: string | null): value is WorktreeSubmodules {
  return value !== null && (WORKTREE_SUBMODULES_OPTIONS as readonly string[]).includes(value);
}

export function ProjectDefaultsSettings({ category }: { category: "general" | "source-control" }) {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const { scope, target, targets, connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const clientSettings = useClientSettings();
  const updateSettings = useUpdateScopedSettings();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const representative = target
    ? environments.find((environment) => environment.environmentId === target.environmentId)
    : undefined;
  const providers =
    (representative?.serverConfig
      ? providersByEnvironment.get(representative.environmentId)
      : undefined) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, target?.projectId ?? null);
  const presentation = resolveDefaultModelSettingsPresentation(
    {
      entries,
      providers,
      settings,
      projectId: target?.projectId ?? null,
    },
    m,
  );
  const selection = presentation.selection;
  const modelOptions = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection?.instanceId,
    selection?.model,
  );
  const activeEntry = entries.find((entry) => entry.instanceId === selection?.instanceId);
  const mixedModel = defaultModelSelectionsAreMixed(
    clientSettings,
    targets.map((candidate) => ({
      settings: candidate.settings,
      providers: providersByEnvironment.get(candidate.environmentId) ?? EMPTY_SERVER_PROVIDERS,
    })),
  );
  const automaticModel =
    targets.length > 0 &&
    targets.every((candidate) => candidate.settings.defaultModelSelection === null);
  const mixedFallback = useScopedSettingsMixed(["fallbackModelSelection"]);
  const fallbackSelection = settings.fallbackModelSelection ?? selection;
  const fallbackEntry = entries.find((entry) => entry.instanceId === fallbackSelection?.instanceId);
  const fallbackModelOptions = getCustomModelOptionsByInstance(
    settings,
    providers,
    fallbackSelection?.instanceId,
    fallbackSelection?.model,
  );
  const mixedPermissions = useScopedSettingsMixed(["defaultRuntimeMode"]);
  const PermissionIcon = runtimeModeConfig[settings.defaultRuntimeMode].icon;
  const mixedWorkspace = useScopedSettingsMixed(["defaultThreadEnvMode"]);
  const mixedAutoPull = useScopedSettingsMixed(["defaultAutoPull"]);
  const mixedAgentCredits = useScopedSettingsMixed(["removeAgentCreditsOnMerge"]);
  const mixedMergeMethod = useScopedSettingsMixed(["pullRequestMergeMethod"]);

  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";
  // A repository's account is a setting of its environment, so its checkouts there share one row.
  const accountTargets = targets.flatMap((candidate, index) =>
    candidate.projectId === null ||
    targets.findIndex((other) => other.environmentId === candidate.environmentId) !== index
      ? []
      : [{ ...candidate, projectId: candidate.projectId }],
  );
  const unavailable = connectedEnvironments.length === 0;

  const modelDisabledReason = useScopedModelDisabledReason(
    "defaultModelSelection",
    settings,
    entries,
  );
  const effortDisabledReason = selection
    ? modelDisabledReason(selection.instanceId, selection.model)
    : null;

  const setModel = (value: ModelSelection | null) => {
    const reason = value ? modelDisabledReason(value.instanceId, value.model) : null;
    if (reason) {
      toastManager.add({
        type: "error",
        title: gt`Default model not saved`,
        description: reason,
      });
      return;
    }
    updateSettings({ defaultModelSelection: value });
  };

  const modelRow = (
    <SettingsRow
      serverScoped
      settingKeys={["defaultModelSelection"]}
      mixed={mixedModel}
      id="default-model"
      title={gt`1st choice`}
      status={
        mixedModel
          ? automaticModel
            ? gt`Automatic defaults differ. Select one environment or choose a shared model to edit effort.`
            : gt`Defaults differ. Select one environment or choose a shared model to edit effort.`
          : (presentation.providerNote ?? effortDisabledReason)
      }
      resetAction={
        settings.defaultModelSelection !== null ? (
          <SettingResetButton
            ariaLabel={gt`Reset default model to default`}
            onClick={() => setModel(null)}
          />
        ) : null
      }
      control={
        selection ? (
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            <ProviderModelPicker
              environmentId={representative?.environmentId ?? null}
              activeInstanceId={selection.instanceId}
              model={selection.model}
              lockedProvider={null}
              instanceEntries={entries}
              modelOptionsByInstance={modelOptions}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              {...(mixedModel
                ? {
                    triggerLabel: automaticModel
                      ? gt`Automatic (mixed)`
                      : gt({ context: "values differ across targets" })`Mixed`,
                  }
                : {})}
              getModelDisabledReason={modelDisabledReason}
              onOpenProviderSetup={(instanceId) => {
                if (representative)
                  void navigate({
                    to: "/settings/providers",
                    search: { environmentId: representative.environmentId, instanceId },
                    replace: true,
                  });
              }}
              onInstanceModelChange={(instanceId, model) =>
                setModel(pickModelSelection(mixedModel ? null : selection, instanceId, model))
              }
            />
            {activeEntry && !mixedModel && !presentation.providerNote && !effortDisabledReason ? (
              <TraitsPicker
                provider={activeEntry.driverKind}
                models={activeEntry.models}
                model={selection.model}
                modelOptions={selection.options ?? []}
                allowPromptInjectedEffort={false}
                planModeEnabled={settings.planModeEnabled}
                triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                onModelOptionsChange={(options) =>
                  setModel(createModelSelection(selection.instanceId, selection.model, options))
                }
              />
            ) : null}
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">
            {mixedModel
              ? gt({ context: "values differ across targets" })`Mixed`
              : gt`No providers available`}
          </span>
        )
      }
    />
  );
  const workspaceRow = (
    <SettingsRow
      serverScoped
      settingKeys={["defaultThreadEnvMode"]}
      mixed={mixedWorkspace}
      id={searchableSetting("new-threads").id}
      title={gt`Workspace`}
      description={gt`Use the repository’s t3.json for new threads, or pick a workspace for all projects on the selected hosts. Without a repository preference, threads start in the project folder.`}
      resetAction={
        settings.defaultThreadEnvMode !== null ? (
          <SettingResetButton
            ariaLabel={gt`Reset default workspace to default`}
            onClick={() => updateSettings({ defaultThreadEnvMode: null })}
          />
        ) : null
      }
      control={
        <Select
          value={
            mixedWorkspace || unavailable ? null : (settings.defaultThreadEnvMode ?? "inherit")
          }
          onValueChange={(value) => {
            if (value === "inherit") updateSettings({ defaultThreadEnvMode: null });
            else if (value === "local" || value === "worktree")
              updateSettings({ defaultThreadEnvMode: value });
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Default workspace`}>
            <SelectValue>
              {(value: string | null) =>
                value === "local" || value === "worktree"
                  ? resolveEnvModeLabel(value, m)
                  : value === "inherit"
                    ? gt`Use t3.json`
                    : unavailable
                      ? gt({ context: "setting value cannot be read" })`Unavailable`
                      : gt({ context: "values differ across targets" })`Mixed`
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value="inherit">{gt`Use t3.json`}</SelectItem>
            <SelectItem value="local">{resolveEnvModeLabel("local", m)}</SelectItem>
            <SelectItem value="worktree">{resolveEnvModeLabel("worktree", m)}</SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );

  const fallbackRow = (
    <SettingsRow
      serverScoped
      settingKeys={["fallbackModelSelection"]}
      mixed={mixedFallback}
      id={searchableSetting("fallback-model").id}
      title={gt`If out of usage`}
      resetAction={
        mixedFallback || settings.fallbackModelSelection !== null ? (
          <SettingResetButton
            ariaLabel={gt`Reset fallback model to default`}
            onClick={() => updateSettings({ fallbackModelSelection: null })}
          />
        ) : null
      }
      control={
        fallbackSelection ? (
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            <ProviderModelPicker
              environmentId={representative?.environmentId ?? null}
              activeInstanceId={fallbackSelection.instanceId}
              model={fallbackSelection.model}
              lockedProvider={null}
              instanceEntries={entries}
              modelOptionsByInstance={fallbackModelOptions}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              triggerAriaLabel={gt`Fallback model`}
              {...(mixedFallback
                ? { triggerLabel: gt({ context: "values differ across targets" })`Mixed` }
                : settings.fallbackModelSelection === null
                  ? { triggerLabel: gt({ context: "no fallback model" })`None` }
                  : {})}
              getModelDisabledReason={modelDisabledReason}
              onInstanceModelChange={(instanceId, model) => {
                const reason = modelDisabledReason(instanceId, model);
                if (reason) {
                  toastManager.add({
                    type: "error",
                    title: gt`Fallback model not saved`,
                    description: reason,
                  });
                  return;
                }
                updateSettings({
                  fallbackModelSelection: pickModelSelection(
                    mixedFallback ? null : settings.fallbackModelSelection,
                    instanceId,
                    model,
                  ),
                });
              }}
            />
            {settings.fallbackModelSelection !== null && fallbackEntry && !mixedFallback ? (
              <TraitsPicker
                provider={fallbackEntry.driverKind}
                models={fallbackEntry.models}
                model={fallbackSelection.model}
                modelOptions={fallbackSelection.options ?? []}
                allowPromptInjectedEffort={false}
                planModeEnabled={settings.planModeEnabled}
                triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                onModelOptionsChange={(options) =>
                  updateSettings({
                    fallbackModelSelection: createModelSelection(
                      fallbackSelection.instanceId,
                      fallbackSelection.model,
                      options,
                    ),
                  })
                }
              />
            ) : null}
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">
            <T>No providers available</T>
          </span>
        )
      }
    />
  );

  if (category === "general") {
    // A project has no new-thread defaults of its own.
    if (isProjectScope) {
      return (
        <SettingsScopeNotice inline target="all">
          {gt`Default model, Fan-out, Depth and new thread settings apply to all projects.`}
        </SettingsScopeNotice>
      );
    }
    return (
      <>
        <SettingsSection title={searchableSetting("default-model").title}>
          {modelRow}
          {fallbackRow}
        </SettingsSection>
        <SettingsSection id="project-defaults" title={gt`New threads`}>
          <SettingsRow
            serverScoped
            settingKeys={["defaultRuntimeMode"]}
            mixed={mixedPermissions}
            {...searchableSetting("default-permissions")}
            resetAction={
              settings.defaultRuntimeMode !== DEFAULT_SERVER_SETTINGS.defaultRuntimeMode ? (
                <SettingResetButton
                  ariaLabel={gt`Reset default permissions to default`}
                  onClick={() =>
                    updateSettings({
                      defaultRuntimeMode: DEFAULT_SERVER_SETTINGS.defaultRuntimeMode,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={mixedPermissions ? null : settings.defaultRuntimeMode}
                onValueChange={(value) => {
                  if (value) updateSettings({ defaultRuntimeMode: value });
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Default permissions`}>
                  {!mixedPermissions && (
                    <PermissionIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <SelectValue>
                    {mixedPermissions
                      ? gt({ context: "values differ across targets" })`Mixed`
                      : m(runtimeModeConfig[settings.defaultRuntimeMode].label)}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {runtimeModeOptions.map((mode) => {
                    const option = runtimeModeConfig[mode];
                    const Icon = option.icon;
                    const managedReason = firstManagedDenial(
                      connectedEnvironments.map(
                        (environment) => environment.serverConfig?.managedPolicy,
                      ),
                      (policy) => managedRuntimeModeDenial(policy, mode, m),
                    );
                    return (
                      <SelectItem
                        key={mode}
                        value={mode}
                        disabled={managedReason !== undefined}
                        className="min-w-64"
                      >
                        <div className="grid gap-0.5">
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                            {m(option.label)}
                          </span>
                          <span className="text-xs leading-4 text-muted-foreground">
                            {managedReason ?? m(option.description)}
                          </span>
                        </div>
                      </SelectItem>
                    );
                  })}
                </SelectPopup>
              </Select>
            }
          />
          {workspaceRow}
        </SettingsSection>
        <FanOutLineupSettings />
        <DepthSettings />
      </>
    );
  }
  return (
    <SettingsSection
      id="source-control-defaults"
      title={gt`Repositories`}
      description={
        isProjectScope
          ? gt`Changes override host defaults for the selected checkouts. Reset an override to follow its host again. Account rules are managed on the host.`
          : undefined
      }
    >
      {isProjectScope
        ? accountTargets.map((candidate) => {
            const environment = environments.find(
              (entry) => entry.environmentId === candidate.environmentId,
            );
            return (
              <ProjectSourceControlAccountRow
                key={candidate.environmentId}
                environmentId={candidate.environmentId}
                projectId={candidate.projectId}
                environmentLabel={
                  environment
                    ? settingsScopeEnvironmentLabel(environment, environments)
                    : candidate.label
                }
              />
            );
          })
        : null}
      <SettingsRow
        serverScoped
        settingKeys={["defaultAutoPull"]}
        mixed={mixedAutoPull}
        id="automatic-pull"
        title={gt`Automatically pull`}
        description={
          isProjectScope
            ? gt`Keeps this project's default branch current when the checkout has no local changes or commits.`
            : gt`Keeps the default branch current when the checkout has no local changes or commits. Projects can override it.`
        }
        resetAction={
          settings.defaultAutoPull ? (
            <SettingResetButton
              ariaLabel={gt`Reset default automatic pull to default`}
              tooltip={gt`Reset automatic pull to off`}
              onClick={() => updateSettings({ defaultAutoPull: false })}
            />
          ) : null
        }
        control={
          <Switch
            aria-label={gt`Default automatic pull`}
            mixed={mixedAutoPull}
            checked={mixedAutoPull ? false : settings.defaultAutoPull}
            onCheckedChange={(enabled) => updateSettings({ defaultAutoPull: enabled })}
          />
        }
      />
      <SettingsRow
        serverScoped
        settingKeys={["removeAgentCreditsOnMerge"]}
        mixed={mixedAgentCredits}
        {...searchableSetting("remove-agent-credits-on-merge")}
        description={gt`Remove recognized agent credit lines from merge and squash messages on hosts that support it, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.`}
        resetAction={
          settings.removeAgentCreditsOnMerge ? (
            <SettingResetButton
              ariaLabel={gt`Reset agent credit removal to default`}
              tooltip={gt`Keep agent credits`}
              onClick={() => updateSettings({ removeAgentCreditsOnMerge: false })}
            />
          ) : null
        }
        control={
          <Switch
            aria-label={gt`Remove agent credits when merging`}
            mixed={mixedAgentCredits}
            checked={mixedAgentCredits ? false : settings.removeAgentCreditsOnMerge}
            onCheckedChange={(enabled) => updateSettings({ removeAgentCreditsOnMerge: enabled })}
          />
        }
      />
      <SettingsRow
        serverScoped
        settingKeys={["pullRequestMergeMethod"]}
        mixed={mixedMergeMethod}
        {...searchableSetting("pull-request-merge-method")}
        description={
          isProjectScope
            ? gt`Pull requests in this project start with this method.`
            : gt`Pull requests start with this method. Last selected reuses whatever you chose most recently on this device.`
        }
        resetAction={
          settings.pullRequestMergeMethod !== null ? (
            <SettingResetButton
              ariaLabel={gt`Reset default merge method to default`}
              tooltip={gt`Reset to last selected`}
              onClick={() => updateSettings({ pullRequestMergeMethod: null })}
            />
          ) : null
        }
        control={
          <Select
            value={mixedMergeMethod ? null : (settings.pullRequestMergeMethod ?? "last")}
            onValueChange={(value) => {
              if (value === "last") updateSettings({ pullRequestMergeMethod: null });
              else if (value === "merge" || value === "squash" || value === "rebase")
                updateSettings({ pullRequestMergeMethod: value });
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Default pull request merge method`}>
              <SelectValue>
                {(value: string | null) =>
                  value === "merge" || value === "squash" || value === "rebase"
                    ? m(PULL_REQUEST_MERGE_METHOD_LABELS[value])
                    : value === "last"
                      ? gt`Last selected`
                      : gt({ context: "values differ across targets" })`Mixed`
                }
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="last">
                <T>Last selected</T>
              </SelectItem>
              <SelectItem value="merge">{m(PULL_REQUEST_MERGE_METHOD_LABELS.merge)}</SelectItem>
              <SelectItem value="squash">{m(PULL_REQUEST_MERGE_METHOD_LABELS.squash)}</SelectItem>
              <SelectItem value="rebase">{m(PULL_REQUEST_MERGE_METHOD_LABELS.rebase)}</SelectItem>
            </SelectPopup>
          </Select>
        }
      />
    </SettingsSection>
  );
}

export function WorktreeSubmodulesRow() {
  const searchableSetting = useSearchableSetting();
  const { scope, target, connectedEnvironments } = useSettingsScope();
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixedSubmodules = useScopedSettingsMixed(["worktreeSubmodules"]);
  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";
  const unavailable = connectedEnvironments.length === 0;
  const submodules = target?.settings.worktreeSubmodules ?? null;
  const selection = isProjectScope || submodules !== null ? submodules : "inherit";

  return (
    <SettingsRow
      serverScoped
      settingKeys={["worktreeSubmodules"]}
      mixed={mixedSubmodules}
      {...searchableSetting("worktree-submodules")}
      description={
        isProjectScope
          ? gt`A project override takes priority over the host. If neither sets a value, new worktrees use the branch’s t3.json, then recursive checkout.`
          : gt`Project overrides take priority. Use t3.json to follow each branch’s settings and check out submodules recursively when no preference is set.`
      }
      resetAction={
        !isProjectScope && settings.worktreeSubmodules !== null ? (
          <SettingResetButton
            ariaLabel={gt`Reset worktree submodules to default`}
            onClick={() => updateSettings({ worktreeSubmodules: null })}
          />
        ) : null
      }
      control={
        <Select
          value={mixedSubmodules || unavailable ? null : selection}
          onValueChange={(value) => {
            if (!isProjectScope && value === "inherit")
              updateSettings({ worktreeSubmodules: null });
            else if (isWorktreeSubmodules(value)) updateSettings({ worktreeSubmodules: value });
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Worktree submodules`}>
            <SelectValue>
              {(value: string | null) =>
                value === "inherit"
                  ? gt`Use t3.json`
                  : isWorktreeSubmodules(value)
                    ? m(WORKTREE_SUBMODULES_LABELS[value])
                    : unavailable
                      ? gt({ context: "setting value cannot be read" })`Unavailable`
                      : mixedSubmodules
                        ? gt({ context: "values differ across targets" })`Mixed`
                        : gt`Loading…`
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {!isProjectScope ? <SelectItem value="inherit">{gt`Use t3.json`}</SelectItem> : null}
            {WORKTREE_SUBMODULES_OPTIONS.map((option) => (
              <SelectItem key={option} value={option}>
                {m(WORKTREE_SUBMODULES_LABELS[option])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

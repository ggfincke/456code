import { DEFAULT_UNIFIED_SETTINGS, type WorktreeCleanupRules } from "@456code/contracts/settings";
import { resolveWorktreeCleanup } from "@456code/shared/projectSettings";
import * as Equal from "effect/Equal";
import { part, plural, useGT } from "gt-react";

import { useEnvironments } from "../../state/environments";
import { AdvancedSettings } from "./AdvancedSettings";
import { BranchNamingSettings } from "./BranchNamingSettings";
import { WorktreeSubmodulesRow } from "./ProjectDefaultsSettings";
import { ScopedSwitch } from "./ScopedSwitch";
import { useSettingsScope } from "./SettingsScopeContext";
import { scopedSettingsTargetMember } from "./scopedSettings";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { WorktreeCleanupSection, WorktreesDirectoryRow } from "./StorageSettings";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

function StartFromRemoteRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      serverScoped
      settingKeys={["newWorktreesStartFromOrigin"]}
      {...searchableSetting("start-from-origin")}
      description={gt`Uses the latest commit of the base branch’s tracked remote branch, even if its name differs. Otherwise uses the same-named branch on origin. Uses your local branch if that remote branch is missing.`}
      resetAction={
        settings.newWorktreesStartFromOrigin !==
        DEFAULT_UNIFIED_SETTINGS.newWorktreesStartFromOrigin ? (
          <SettingResetButton
            ariaLabel={gt`Reset new worktrees start from remote to default`}
            onClick={() =>
              updateSettings({
                newWorktreesStartFromOrigin: DEFAULT_UNIFIED_SETTINGS.newWorktreesStartFromOrigin,
              })
            }
          />
        ) : null
      }
      control={
        <ScopedSwitch
          settingKeys={["newWorktreesStartFromOrigin"]}
          checked={settings.newWorktreesStartFromOrigin}
          onCheckedChange={(checked) =>
            updateSettings({ newWorktreesStartFromOrigin: Boolean(checked) })
          }
          aria-label={gt`Start new worktrees from remote by default`}
        />
      }
    />
  );
}

function CleanupRules({
  rules,
  includesScratch,
}: {
  rules: WorktreeCleanupRules;
  includesScratch: boolean;
}) {
  const gt = useGT();
  const inactive = rules.worktreeAfterDays;
  const archived = rules.worktreeSettledAfterDays;
  const triggers = [
    rules.worktreeOnDelete && gt`Thread deleted`,
    rules.worktreeOnMerge && gt`Merged work on the default branch`,
    rules.worktreeUnchanged && gt`Archived with no commits beyond the base branch`,
    inactive !== null &&
      gt`${plural(
        { count: inactive },
        { one: "Inactive for one day", other: part`Inactive for ${{ count: inactive }} days` },
      )}`,
    archived === 0
      ? gt`Next cleanup after archiving`
      : archived !== null &&
        gt`${plural(
          { count: archived },
          { one: "Archived for one day", other: part`Archived for ${{ count: archived }} days` },
        )}`,
  ].filter(Boolean);
  return (
    <span className="block space-y-1">
      <span className="block font-medium text-foreground">
        {triggers.length === 0 ? gt`No automatic deletion rules enabled` : triggers.join(" · ")}
      </span>
      <span className="block">
        {triggers.length === 0 ? gt`If you enable cleanup, these protections apply.` : null}{" "}
        {rules.worktreeKeepWhen === "any-local-files"
          ? gt`Tracked edits, untracked files and ignored files such as .env keep the worktree. Ignored node_modules folders are the exception and can still be removed.`
          : rules.worktreeKeepWhen === "tracked-changes"
            ? gt`Only tracked edits protect the worktree. Deleting it also deletes untracked and ignored files, including .env. Cleanup can remove ignored node_modules and tagged build caches from kept worktrees.`
            : gt`Tracked edits and untracked files keep the worktree. Deleting it also deletes ignored files, including .env. Cleanup can remove ignored node_modules and tagged build caches from kept worktrees.`}
      </span>
      {includesScratch && (inactive !== null || archived !== null) ? (
        <span className="block">
          {rules.worktreeKeepWhen === "tracked-changes"
            ? gt`Retention also applies to threads without a project. Removing their folders permanently deletes all files inside.`
            : gt`Retention also applies to threads without a project. Files outside node_modules keep those folders.`}
        </span>
      ) : null}
    </span>
  );
}

function CleanupSummary() {
  const gt = useGT();
  const { scope, targets, connectedEnvironments } = useSettingsScope();
  const { environments } = useEnvironments();
  const isProject = scope.kind === "project" || scope.kind === "checkout";
  if (
    targets.length === 0 ||
    connectedEnvironments.some(({ serverConfig }) => {
      const capabilities = serverConfig?.environment.capabilities;
      return !capabilities?.storageCleanup || (isProject && !capabilities.projectWorktreeCleanup);
    })
  ) {
    return null;
  }
  const policies = targets.map((target) => ({
    target,
    inherited: isProject && target.sources.worktreeCleanup !== "project",
    off: target.settings.worktreeCleanup?.mode === "off",
    includesScratch: !isProject || scopedSettingsTargetMember(scope, target)?.isScratch === true,
    rules: resolveWorktreeCleanup(target.settings, null),
  }));
  const first = policies[0]!;
  const mixed = policies.some(
    (policy) =>
      policy.inherited !== first.inherited ||
      policy.off !== first.off ||
      policy.includesScratch !== first.includesScratch ||
      !Equal.equals(policy.rules, first.rules),
  );
  return (
    <SettingsSection
      title={gt`What cleanup removes`}
      description={gt`Cleanup removes eligible managed worktree folders and keeps branches and thread history. Active sessions and shared worktrees block removal. Changing a rule can start cleanup immediately.`}
    >
      {(mixed ? policies : [first]).map(({ target, inherited, off, includesScratch, rules }) => {
        const environment = environments.find(
          (entry) => entry.environmentId === target.environmentId,
        );
        const host = environment
          ? settingsScopeEnvironmentLabel(environment, environments)
          : target.label;
        const member = scopedSettingsTargetMember(scope, target);
        const source = inherited
          ? gt`Inherited from host`
          : isProject
            ? gt`Project override`
            : gt`Host defaults`;
        return (
          <SettingsRow
            key={JSON.stringify([target.environmentId, target.projectId])}
            title={
              mixed ? (
                <>
                  <bdi>{host}</bdi> · {source}
                </>
              ) : (
                source
              )
            }
            description={
              mixed && member ? (
                <span dir="ltr" className="block wrap-anywhere font-mono">
                  {member.workspaceRoot}
                </span>
              ) : null
            }
            status={
              off ? (
                gt`Automatic cleanup is off. Worktrees stay until you remove them manually.`
              ) : (
                <CleanupRules rules={rules} includesScratch={includesScratch} />
              )
            }
          />
        );
      })}
    </SettingsSection>
  );
}

export function WorktreesSettingsPanel() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { scope } = useSettingsScope();
  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";

  return (
    <SettingsPageContainer>
      <SettingsSection
        id="worktree-creation"
        title={gt({ context: "settings section about creating worktrees" })`Creation`}
      >
        {!isProjectScope && <WorktreesDirectoryRow />}
        <StartFromRemoteRow />
        <AdvancedSettings targetIds={[searchableSetting("worktree-submodules").id]}>
          <WorktreeSubmodulesRow />
        </AdvancedSettings>
      </SettingsSection>
      <SettingsSection id="worktree-branches" title={gt`Branches`}>
        <BranchNamingSettings />
      </SettingsSection>
      <CleanupSummary />
      <WorktreeCleanupSection />
    </SettingsPageContainer>
  );
}

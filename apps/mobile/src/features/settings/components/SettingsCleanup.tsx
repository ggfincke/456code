// apps/mobile/src/features/settings/components/SettingsCleanup.tsx
// shows what cleanup would delete and keep, and runs it on reviewed environments
import { errorDisplayMessage } from "@456code/client-runtime/errors";
import { formatRelativeTimeLabel } from "@456code/client-runtime/relative-time";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { AuthSettingsWriteScope } from "@456code/contracts/auth";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { WorktreeCleanupRules } from "@456code/contracts/settings";
import { formatBytes } from "@456code/shared/formatBytes";
import { resolveWorktreeCleanup } from "@456code/shared/projectSettings";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { useNowMinuteMs } from "../../../lib/clock";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useEnvironments } from "../../../state/environments";
import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { readEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  cleanupAge,
  environmentCleanupRules,
  worktreeCleanupOn,
  worktreeCleanupProtection,
  worktreeCleanupTriggers,
  type EnvironmentCleanupRules,
} from "../settings-cleanup-rules";
import type { SettingsTarget } from "../settings-environment-filter";
import type { ScopedMobileSettingsTarget } from "../settings-scoped-server";
import { settingsEnvironmentLabel } from "./settings-scope";
import { SettingsSection } from "./SettingsSection";

interface CleanupHost {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly rules: EnvironmentCleanupRules;
}

function CleanupLines(props: {
  readonly title: string;
  readonly lines: readonly (string | null)[];
  readonly separated?: boolean;
}) {
  return (
    <View
      className={
        props.separated ? "gap-1 border-t border-border-subtle px-4 py-3" : "gap-1 px-4 py-3"
      }
    >
      <Text textRole="body" className="text-foreground">
        {props.title}
      </Text>
      {props.lines
        .filter((line) => line !== null)
        .map((line) => (
          <Text key={line} textRole="footnote" className="text-foreground-muted">
            {line}
          </Text>
        ))}
    </View>
  );
}

/** The worktree cleanup rules in effect for each environment, or for each checkout of a project. */
export function WorktreeCleanupRulesSection(props: {
  readonly targets: readonly ScopedMobileSettingsTarget[];
  /** Checkout folders, keyed by `environmentId:projectId`. */
  readonly workspaceRoots: ReadonlyMap<string, string>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const targets = props.targets.filter(
    ({ environment }) => environment.serverConfig.environment.capabilities.storageCleanup === true,
  );
  if (targets.length === 0) return null;
  return (
    <SettingsSection
      title={gt`Automatic cleanup`}
      footer={gt`Change these rules in Settings on the web or desktop app.`}
    >
      {targets.map(({ environment, projectId, sources }, index) => {
        const rules = resolveWorktreeCleanup(environment.serverConfig.settings, projectId);
        const key = `${environment.environmentId}:${projectId}`;
        const host = settingsEnvironmentLabel(environment, environments);
        const path = props.workspaceRoots.get(key);
        return (
          <CleanupLines
            key={key}
            separated={index > 0}
            title={path === undefined ? host : `${host} · ${path}`}
            lines={[
              projectId === null
                ? null
                : sources.worktreeCleanup === "project"
                  ? gt`Set for this project`
                  : gt`Uses the environment default`,
              worktreeCleanupTriggers(rules, m),
              worktreeCleanupOn(rules) ? worktreeCleanupProtection(rules, m) : null,
            ]}
          />
        );
      })}
    </SettingsSection>
  );
}

/** Each environment's last cleanup, and a reviewed "Delete now" for the ones that can run it. */
export function StorageCleanupSection(props: {
  readonly targets: readonly SettingsTarget[];
  readonly writableIds: ReadonlySet<EnvironmentId>;
  readonly workspaceRoots: ReadonlyMap<string, string>;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const [reviewedKey, setReviewedKey] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const runCleanup = useRunCleanup();
  const supported = props.targets.filter(
    ({ serverConfig }) => serverConfig.environment.capabilities.storageCleanup === true,
  );
  if (supported.length === 0) return null;
  const hosts: CleanupHost[] = [];
  const skipped: { readonly environmentId: EnvironmentId; readonly text: string }[] = [];
  for (const target of supported) {
    const { environmentId, serverConfig } = target;
    const label = settingsEnvironmentLabel(target, environments);
    const rules = environmentCleanupRules(serverConfig.settings);
    const reason =
      serverConfig.environment.capabilities.storageCleanupRun !== true
        ? gt`Update 456code there to run cleanup from here.`
        : !props.writableIds.has(environmentId)
          ? gt`No permission to run cleanup.`
          : rules === null
            ? gt`No cleanup rule is on.`
            : null;
    if (reason === null && rules !== null) hosts.push({ environmentId, label, rules });
    else skipped.push({ environmentId, text: `${label}: ${reason}` });
  }
  const currentKey = JSON.stringify(hosts);
  const reviewing = reviewedKey !== null && hosts.length > 0;
  const changed = reviewing && reviewedKey !== currentKey;
  const names = hosts.map(({ label }) => label).join(", ");
  const start = async () => {
    setRunning(true);
    await runCleanup(hosts);
    setRunning(false);
    setReviewedKey(null);
  };
  return (
    <>
      <SettingsSection
        title={gt`Storage cleanup`}
        footer={[
          gt`Cleanup follows each environment's own rules. Change them in Settings on the web or desktop app.`,
          ...skipped.map(({ text }) => text),
        ].join("\n")}
      >
        {supported.map((target, index) => (
          <LastCleanup
            key={target.environmentId}
            environmentId={target.environmentId}
            label={settingsEnvironmentLabel(target, environments)}
            separated={index > 0}
          />
        ))}
        {!reviewing && hosts.length > 0 ? (
          <View className="border-t border-border-subtle">
            <Button
              label={gt`Review cleanup`}
              accessibilityHint={gt`Shows what would be deleted. Nothing is deleted yet.`}
              tone="text"
              fullWidth
              onPress={() => setReviewedKey(currentKey)}
            />
          </View>
        ) : null}
      </SettingsSection>
      {reviewing ? (
        <SettingsSection
          title={gt`Review cleanup`}
          footer={
            changed
              ? gt`The environments or cleanup rules changed. Check them again before deleting.`
              : gt`Only the environments above will run cleanup. Deletion cannot be undone.`
          }
        >
          {hosts.map((host, index) => (
            <CleanupHostRules
              key={host.environmentId}
              host={host}
              workspaceRoots={props.workspaceRoots}
              separated={index > 0}
            />
          ))}
          <View className="gap-2 border-t border-border-subtle p-4">
            {changed ? (
              <Button
                label={gt`I checked the changes`}
                fullWidth
                onPress={() => setReviewedKey(currentKey)}
              />
            ) : (
              <Button
                label={gt`Delete now`}
                tone="danger"
                fullWidth
                loading={running}
                onPress={() =>
                  void Dialog.confirm({
                    title: gt`Delete eligible files now?`,
                    message: gt`Cleanup will run on ${{ environments: names }}. Deletion cannot be undone.`,
                    confirmText: gt`Delete`,
                    destructive: true,
                    onConfirm: () => void start(),
                  })
                }
              />
            )}
            <Button
              label={gt`Cancel`}
              tone="text"
              fullWidth
              disabled={running}
              onPress={() => setReviewedKey(null)}
            />
          </View>
        </SettingsSection>
      ) : null}
    </>
  );
}

/** Runs cleanup on the reviewed environments, unless one of them changed since the review. */
function useRunCleanup() {
  const gt = useGT();
  const m = useMessages();
  const run = useAtomCommand(serverEnvironment.runStorageCleanup, { reportFailure: false });
  return async (hosts: readonly CleanupHost[]) => {
    const unchanged = hosts.every(({ environmentId, rules }) => {
      const settings = appAtomRegistry.get(
        serverEnvironment.configValueAtom(environmentId),
      )?.settings;
      return (
        settings !== undefined &&
        readEnvironmentScope(environmentId, AuthSettingsWriteScope) &&
        JSON.stringify(environmentCleanupRules(settings)) === JSON.stringify(rules)
      );
    });
    if (!unchanged) {
      void Dialog.alert(
        gt`Nothing was deleted`,
        gt`The environments or cleanup rules changed. Check them again before deleting.`,
      );
      return;
    }
    const problems = await Promise.all(
      hosts.map(async ({ environmentId, label }) => {
        const result = await run({ environmentId, input: {} });
        if (result._tag === "Success") return [];
        const reason = isAtomCommandInterrupted(result)
          ? gt`The connection dropped before this finished.`
          : errorDisplayMessage(squashAtomCommandFailure(result), m);
        return [reason ? `${label}: ${reason}` : label];
      }),
    );
    const failed = problems.flat();
    if (failed.length === 0) return;
    void Dialog.alert(
      gt`Could not confirm cleanup`,
      gt`${{ problems: failed.join("\n") }}\n\nSome files may already be deleted. Check the last run before trying again.`,
    );
  };
}

function LastCleanup(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly separated: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = useNowMinuteMs();
  const { data, error, isSuccess } = useEnvironmentQuery(
    serverEnvironment.storageCleanupReport({ environmentId: props.environmentId, input: {} }),
  );
  const failed = data?.counts.failed ?? 0;
  return (
    <CleanupLines
      title={props.label}
      separated={props.separated}
      lines={[
        error !== null
          ? gt`Could not load the last run.`
          : data
            ? gt`Last run ${{ when: formatRelativeTimeLabel(data.finishedAt, m, nowMs) }}. ${{ bytes: formatBytes(data.bytesFreed) }} recovered.`
            : isSuccess
              ? gt`Cleanup hasn't run yet.`
              : gt`Checking the last run…`,
        data
          ? gt`${{ removed: data.counts.removed }} removed, ${{ kept: data.counts.kept }} kept`
          : null,
        failed > 0
          ? gt`${plural(
              { count: failed },
              {
                one: part`${{ count: failed }} item couldn't be removed.`,
                other: part`${{ count: failed }} items couldn't be removed.`,
              },
            )}`
          : null,
      ]}
    />
  );
}

function CleanupHostRules({
  host: { environmentId, label, rules },
  workspaceRoots,
  separated,
}: {
  readonly host: CleanupHost;
  readonly workspaceRoots: ReadonlyMap<string, string>;
  readonly separated: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const byAge =
    rules.worktrees.worktreeAfterDays !== null || rules.worktrees.worktreeSettledAfterDays !== null;
  const protection = (worktrees: WorktreeCleanupRules) =>
    worktreeCleanupOn(worktrees) ? worktreeCleanupProtection(worktrees, m) : null;
  return (
    <>
      <CleanupLines
        title={label}
        separated={separated}
        lines={[
          gt`Worktrees. ${{ rules: worktreeCleanupTriggers(rules.worktrees, m) }}`,
          protection(rules.worktrees),
          !byAge
            ? null
            : rules.worktrees.worktreeKeepWhen === "tracked-changes"
              ? gt`Age limits also apply to threads without a project. Their folders can be deleted with all their files.`
              : gt`Age limits also apply to the empty folders of threads without a project.`,
          rules.browserArtifactsAfterDays === null
            ? null
            : gt`Browser captures older than ${{ age: cleanupAge(rules.browserArtifactsAfterDays, m) }}. Their links will stop working.`,
          rules.logsAfterDays === null
            ? null
            : gt`Rotated logs older than ${{ age: cleanupAge(rules.logsAfterDays, m) }}.`,
        ]}
      />
      {rules.projects.map(({ projectId, rules: worktrees }) => (
        <CleanupLines
          key={projectId}
          separated
          title={gt`Worktrees in ${{ path: workspaceRoots.get(`${environmentId}:${projectId}`) ?? projectId }}`}
          lines={[worktreeCleanupTriggers(worktrees, m), protection(worktrees)]}
        />
      ))}
    </>
  );
}

// apps/mobile/src/features/settings/settings-cleanup-rules.ts
// what automatic cleanup deletes and keeps on one environment, in words
import { ProjectId } from "@456code/contracts/baseSchemas";
import type { ServerSettings, WorktreeCleanupRules } from "@456code/contracts/settings";
import { resolveWorktreeCleanup } from "@456code/shared/projectSettings";
import { msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export interface EnvironmentCleanupRules {
  readonly browserArtifactsAfterDays: number | null;
  readonly logsAfterDays: number | null;
  readonly worktrees: WorktreeCleanupRules;
  /** Projects with worktree rules of their own. */
  readonly projects: readonly {
    readonly projectId: ProjectId;
    readonly rules: WorktreeCleanupRules;
  }[];
}

export const worktreeCleanupOn = (rules: WorktreeCleanupRules): boolean =>
  rules.worktreeAfterDays !== null ||
  rules.worktreeSettledAfterDays !== null ||
  rules.worktreeOnMerge ||
  rules.worktreeOnDelete ||
  rules.worktreeUnchanged;

/** Everything a cleanup run acts on, or null while no rule is on. */
export function environmentCleanupRules(settings: ServerSettings): EnvironmentCleanupRules | null {
  const { browserArtifactsAfterDays, logsAfterDays } = settings.storageCleanup;
  const worktrees = resolveWorktreeCleanup(settings, null);
  const projects = Object.entries(settings.projectSettingsOverrides).flatMap(([id, override]) => {
    if (override.worktreeCleanup === undefined) return [];
    const projectId = ProjectId.make(id);
    return [{ projectId, rules: resolveWorktreeCleanup(settings, projectId) }];
  });
  const on =
    browserArtifactsAfterDays !== null ||
    logsAfterDays !== null ||
    worktreeCleanupOn(worktrees) ||
    projects.some(({ rules }) => worktreeCleanupOn(rules));
  return on ? { browserArtifactsAfterDays, logsAfterDays, worktrees, projects } : null;
}

export const cleanupAge = (days: number, resolve: MessageResolver): string =>
  resolve(msg`${plural({ days }, { one: part`${{ days }} day`, other: part`${{ days }} days` })}`);

/** Which worktrees the rules delete, or "Off". */
export function worktreeCleanupTriggers(
  rules: WorktreeCleanupRules,
  resolve: MessageResolver,
): string {
  const triggers = [
    rules.worktreeOnDelete ? resolve(msg("deleted threads")) : null,
    rules.worktreeOnMerge ? resolve(msg("merged worktrees")) : null,
    rules.worktreeUnchanged ? resolve(msg("archived worktrees with no new commits")) : null,
    rules.worktreeAfterDays === null
      ? null
      : resolve(msg`inactive for ${{ age: cleanupAge(rules.worktreeAfterDays, resolve) }}`),
    rules.worktreeSettledAfterDays === null
      ? null
      : rules.worktreeSettledAfterDays === 0
        ? resolve(msg("archived threads at the next cleanup"))
        : resolve(
            msg`archived for ${{ age: cleanupAge(rules.worktreeSettledAfterDays, resolve) }}`,
          ),
  ].filter((trigger) => trigger !== null);
  return triggers.length === 0
    ? resolve(msg({ context: "a cleanup rule is switched off" })`Off`)
    : resolve(msg`Deletes: ${{ triggers: triggers.join(" · ") }}`);
}

/** What cleanup keeps and what it still deletes, ignored files included. */
export function worktreeCleanupProtection(
  { worktreeKeepWhen }: Pick<WorktreeCleanupRules, "worktreeKeepWhen">,
  resolve: MessageResolver,
): string {
  switch (worktreeKeepWhen) {
    case "any-local-files":
      return resolve(
        msg(
          "Keeps worktrees with local files, including ignored files, except node_modules. Kept worktrees can lose node_modules.",
        ),
      );
    case "tracked-changes":
      return resolve(
        msg(
          "Keeps worktrees with edits to tracked files. Deletes untracked and ignored files, including .env. Kept worktrees can lose installed packages and build caches.",
        ),
      );
    case "uncommitted-changes":
      return resolve(
        msg(
          "Keeps worktrees with tracked edits or untracked files. Deletes ignored files, including .env. Kept worktrees can lose installed packages and build caches.",
        ),
      );
  }
}

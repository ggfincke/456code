// apps/mobile/src/features/settings/settings-project-values.ts
// which settings a project can override on each page, and which ones it does
import type { ProjectScopedServerSettingKey } from "@456code/contracts/settings";
import { msg, type Msg } from "gt-react-native";

import type { ScopedMobileSettingsTarget } from "./settings-scoped-server";

export type ServerSettingsPage = "threads" | "source-control" | "worktrees" | "maintenance";

/** Each page's project settings. Clearing a page's overrides removes exactly these. */
const PAGE_PROJECT_SETTINGS = {
  threads: {
    responseStreamingMode: msg("Response streaming"),
    enableAgentBrowserAccess: msg("Agent browser access"),
    sidebarAutoSettleOnMerge: msg("Auto-archive merged threads"),
    sidebarAutoSettleAfterDays: msg("Auto-archive inactive threads"),
  },
  "source-control": {
    defaultAutoPull: msg("Automatically pull"),
    removeAgentCreditsOnMerge: msg("Remove agent credits when merging"),
  },
  worktrees: {
    worktreeCleanup: msg("Worktree cleanup"),
    newWorktreesStartFromOrigin: msg("Start from remote"),
    worktreeSubmodules: msg("Worktree submodules"),
    branchNamingMode: msg("Worktree branch naming"),
    branchNamePrefix: msg("Branch prefix"),
    branchNameInstructions: msg("Branch naming instructions"),
  },
  maintenance: {
    continueThreadsAfterServerUpdate: msg("Continue after restart"),
  },
} satisfies Record<
  ServerSettingsPage,
  Partial<Record<ProjectScopedServerSettingKey, string | Msg>>
>;

const pageEntries = (page: ServerSettingsPage) =>
  Object.entries(PAGE_PROJECT_SETTINGS[page]) as [ProjectScopedServerSettingKey, string | Msg][];

export const projectSettingKeys = (
  page: ServerSettingsPage,
): readonly ProjectScopedServerSettingKey[] => pageEntries(page).map(([key]) => key);

/** The names of the page's settings this checkout has its own value for. */
export const projectSettingOverrides = (
  { sources }: Pick<ScopedMobileSettingsTarget, "sources">,
  page: ServerSettingsPage,
): readonly (string | Msg)[] =>
  pageEntries(page).flatMap(([key, label]) => (sources[key] === "project" ? [label] : []));

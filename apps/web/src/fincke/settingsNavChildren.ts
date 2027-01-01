// apps/web/src/fincke/settingsNavChildren.ts
// detail pages and in-page headings under the open settings section
import { msg } from "gt-react";
import { isElectron } from "../env";
import {
  isSettingsPathForThisPlatform,
  type SettingsPath,
  type SettingsSearchItem,
} from "../components/settings/settingsSearch";

interface SettingsNavChild {
  readonly to: SettingsPath;
  readonly hash?: string;
  readonly label?: string;
}

const SETTINGS_NAV_CHILDREN: Readonly<Partial<Record<SettingsPath, readonly SettingsNavChild[]>>> =
  {
    "/settings/models": [
      { to: "/settings/providers" },
      { to: "/settings/threads" },
      { to: "/settings/threads", hash: "supervision", label: msg("Supervision") },
      { to: "/settings/tools" },
    ],
    "/settings/connections": [
      { to: "/settings/devices" },
      { to: "/settings/access" },
      { to: "/settings/secrets" },
      { to: "/settings/connections", hash: "this-app", label: msg("This app") },
      { to: "/settings/connections", hash: "remote-environments", label: msg("Environments") },
      {
        to: "/settings/connections",
        hash: "linked-environments",
        label: msg("Linked environments"),
      },
    ],
    "/settings/projects": [
      { to: "/settings/source-control" },
      { to: "/settings/worktrees" },
      { to: "/settings/diffs" },
    ],
    "/settings/chat": [
      { to: "/settings/chat", hash: "notifications", label: msg("Notifications") },
      { to: "/settings/chat", hash: "composer", label: msg("Composer") },
      { to: "/settings/chat", hash: "follow-ups", label: msg("Follow-ups") },
      { to: "/settings/chat", hash: "side-threads", label: msg("Subagents and side chats") },
      { to: "/settings/chat", hash: "file-links", label: msg("File links") },
      { to: "/settings/chat", hash: "opening-threads", label: msg("Opening threads") },
      { to: "/settings/chat", hash: "activity", label: msg("Activity") },
      { to: "/settings/chat", hash: "screen-reader", label: msg("Screen reader") },
    ],
    "/settings/appearance": [
      { to: "/settings/appearance", hash: "appearance", label: msg("Colors & themes") },
      { to: "/settings/appearance", hash: "appearance-interface", label: msg("Interface") },
      { to: "/settings/appearance", hash: "appearance-layout", label: msg("Chat & panels") },
      { to: "/settings/appearance", hash: "appearance-composer", label: msg("Composer") },
      { to: "/settings/appearance", hash: "appearance-reading", label: msg("Code & math") },
      { to: "/settings/appearance", hash: "typography", label: msg("Typography") },
    ],
    "/settings/general": [
      { to: "/settings/keybindings" },
      { to: "/settings/browser" },
      { to: "/settings/snap-shot" },
      { to: "/settings/maintenance" },
      { to: "/settings/diagnostics" },
      { to: "/settings/labs" },
      { to: "/settings/about" },
      { to: "/settings/general", hash: "sidebar", label: msg("Sidebar") },
      { to: "/settings/general", hash: "confirmations", label: msg("Confirmations") },
      { to: "/settings/general", hash: "display", label: msg("Display") },
    ],
  };

const parents = new Map<string, SettingsPath>([
  ["/settings/open-source-licenses", "/settings/general"],
]);
for (const [section, children] of Object.entries(SETTINGS_NAV_CHILDREN)) {
  for (const child of children) parents.set(child.to, section as SettingsPath);
}

export function settingsNavSection(pathname: string) {
  const path = pathname.replace(/\/+$/, "");
  return parents.get(path) ?? (path === "/settings" ? "/settings/models" : path);
}

/** The page a detail page is opened from, or null for a page with its own sidebar entry. */
export function settingsParentPath(pathname: string): SettingsPath | null {
  const path = pathname.replace(/\/+$/, "");
  if (path === "/settings/open-source-licenses") return "/settings/about";
  const parent = parents.get(path);
  return parent === undefined || parent === path ? null : parent;
}

export function settingsNavChildren(
  section: SettingsPath,
  available: readonly SettingsSearchItem[],
) {
  return SETTINGS_NAV_CHILDREN[section]?.filter(({ to, hash }) => {
    if (!isSettingsPathForThisPlatform(to)) return false;
    if (hash === "this-app") return isElectron;
    if (to === "/settings/secrets") return available.some((item) => item.to === to);
    if (hash === "linked-environments") return available.some((item) => item.id === hash);
    return true;
  });
}

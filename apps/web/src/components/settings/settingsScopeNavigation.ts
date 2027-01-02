import { redirect, type ParsedLocation, type SearchMiddleware } from "@tanstack/react-router";

import { validateSettingsScopeSearch, type SettingsScopeSearch } from "./settingsScope";
import { movedSettingsPath } from "./settingsSearch";

export function validateSettingsRouteSearch(raw: Record<string, unknown>) {
  const scope = validateSettingsScopeSearch(raw);
  if (
    typeof raw.environmentId === "string" &&
    raw.environmentId.trim().length > 0 &&
    scope.machine === undefined &&
    scope.project === undefined
  ) {
    return { ...scope, machine: raw.environmentId };
  }
  return scope;
}

const SCOPE_KEYS = [
  "project",
  "machine",
  "checkout",
] as const satisfies readonly (keyof SettingsScopeSearch)[];
const TARGET_INPUT_KEYS = [...SCOPE_KEYS, "environmentId"];

export const retainSettingsScope: SearchMiddleware<SettingsScopeSearch> = ({ search, next }) => {
  const result = next(search);
  if (TARGET_INPUT_KEYS.some((key) => Object.hasOwn(result, key))) return result;
  const previousScope = Object.fromEntries(
    SCOPE_KEYS.filter((key) => search[key] !== undefined).map((key) => [key, search[key]]),
  );
  return { ...previousScope, ...result };
};

let lastSettingsPath = "/settings/models";

/** Where `/settings` leads until the app reloads. Scheduled tasks has its own place in the rail. */
export function rememberSettingsPage(pathname: string) {
  const path = pathname.replace(/\/+$/, "");
  if (path.startsWith("/settings/") && path !== "/settings/scheduled-tasks") {
    lastSettingsPath = path;
  }
}

export function redirectSettingsEntry({ location }: { location: ParsedLocation }) {
  const pathname = location.pathname.replace(/\/+$/, "");
  if (pathname === "/settings") {
    if (location.hash) {
      throw redirect({ to: "/settings/general", hash: true, replace: true });
    }
    throw redirect({ to: lastSettingsPath, replace: true });
  }
  const moved = movedSettingsPath(pathname, location.hash);
  if (moved) throw redirect({ to: moved, search: true, hash: true, replace: true });
}

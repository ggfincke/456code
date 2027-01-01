// apps/mobile/src/features/usage/usageProviders.ts
// native usage series colors and active theme bar accents
import { PROVIDER_DISPLAY_NAMES } from "@456code/contracts/model";
import { ProviderDriverKind } from "@456code/contracts/providerInstance";
import type { UsageProviderKind } from "@456code/contracts/usage";
import { limitSeverity, type LimitSeverity } from "@456code/shared/usageLimits";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { providerColors } from "./providerColors";

// key order sets the chart stack (bottom first) and the filter menu
export const PROVIDER_LABEL = {
  codex: "Codex",
  claude: "Claude Code",
  coral: "Coral",
  grok: PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("grok")] ?? "Grok",
  cursor: PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("cursor")] ?? "Cursor",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  pi: "Pi",
  githubCopilot: "GitHub Copilot",
  muse: "Muse Code",
} satisfies Record<UsageProviderKind, string>;

export const PROVIDER_ORDER = Object.keys(PROVIDER_LABEL) as readonly UsageProviderKind[];

export function usageProviderKind(driver: string): UsageProviderKind | null {
  if (driver === "claudeAgent") return "claude";
  return PROVIDER_ORDER.find((kind) => kind === driver) ?? null;
}

export function useProviderColors(): Record<UsageProviderKind, string> {
  return providerColors(useAppearancePreferences().themeAppearance);
}

export function useUsageLimitBarColor(remaining: number, fallback: string | null): string | null {
  return useLimitSeverityColor(limitSeverity(remaining), fallback);
}

export function useLimitSeverityColor(
  severity: LimitSeverity | null,
  fallback: string | null,
): string | null {
  const { themeId, themeVariables } = useAppearancePreferences();
  if (severity === "critical") return themeVariables["--color-danger-foreground"];
  if (severity === "warning") return themeVariables["--color-warning-foreground"];
  return themeId === "fincke-ocean" ? "#80cbc4" : fallback;
}

export function useUsageMixColors() {
  const { themeAppearance: scheme } = useAppearancePreferences();
  const dark = scheme === "dark";
  return {
    input: dark ? "#939393" : "#848484",
    unknownCacheInput: dark ? "#4a4a4a" : "#d6d6d6",
    cacheRead: dark ? "#646464" : "#c0c0c0",
    cacheWrite: dark ? "#b5b5b5" : "#6d6d6d",
    output: dark ? "#e6e6e6" : "#3c3c43",
    other: dark ? "#7a7a7a" : "#a3a3a3",
    standard: dark ? "#646464" : "#b8b8b8",
    fast: dark ? "#a3a3a3" : "#797979",
    ultrafast: dark ? "#e6e6e6" : "#3c3c43",
  };
}

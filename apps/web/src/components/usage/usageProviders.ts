import { PROVIDER_DISPLAY_NAMES } from "@456code/contracts/model";
import { ProviderDriverKind } from "@456code/contracts/providerInstance";
import type { UsageProviderKind } from "@456code/contracts/usage";

import { isCostUnknown } from "@456code/shared/usageMerge";

import type { UsageMetric } from "./usageShortcuts";

type UsageProviderPresentation = {
  readonly label: string;
  readonly color: string;
  readonly driverKind: ProviderDriverKind;
};

export const PROVIDER_PRESENTATION = {
  codex: {
    label: "Codex",
    color: "var(--contrast-foreground)",
    driverKind: ProviderDriverKind.make("codex"),
  },
  claude: {
    label: "Claude Code",
    color: "#d97757",
    driverKind: ProviderDriverKind.make("claudeAgent"),
  },
  coral: {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- provider brand name stays in English
    label: "Coral",
    color: "#2ea88a",
    driverKind: ProviderDriverKind.make("coral"),
  },
  grok: {
    label: PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("grok")] ?? "Grok",
    color: "color-mix(in oklab, var(--contrast-foreground) 72%, var(--background))",
    driverKind: ProviderDriverKind.make("grok"),
  },
  cursor: {
    label: PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("cursor")] ?? "Cursor",
    color: "#8b8b8b",
    driverKind: ProviderDriverKind.make("cursor"),
  },
  opencode: {
    label: "OpenCode",
    color: "#5b9bbd",
    driverKind: ProviderDriverKind.make("opencode"),
  },
  antigravity: {
    label: "Antigravity",
    color: "#8c7bd1",
    driverKind: ProviderDriverKind.make("antigravity"),
  },
  pi: {
    label: "Pi",
    color: "#4d9f8a",
    driverKind: ProviderDriverKind.make("pi"),
  },
  githubCopilot: {
    label: "GitHub Copilot",
    color: "#be62bb",
    driverKind: ProviderDriverKind.make("githubCopilot"),
  },
  muse: {
    label: "Muse Code",
    color: "#0866ff",
    driverKind: ProviderDriverKind.make("muse"),
  },
} satisfies Record<UsageProviderKind, UsageProviderPresentation>;

export const PROVIDER_ORDER = Object.keys(PROVIDER_PRESENTATION) as UsageProviderKind[];

export function providersWithUsage(
  totals: readonly {
    readonly provider: UsageProviderKind;
    readonly costUsd: number;
    readonly totalTokens: number;
  }[],
): readonly UsageProviderKind[] {
  const active = new Set(
    totals
      .filter((entry) => entry.totalTokens > 0 || entry.costUsd > 0)
      .map((entry) => entry.provider),
  );
  return PROVIDER_ORDER.filter((provider) => active.has(provider));
}

export function rankProvidersByMetric(
  providers: readonly UsageProviderKind[],
  totals: readonly {
    readonly provider: UsageProviderKind;
    readonly costUsd: number;
    readonly totalTokens: number;
    readonly records?: number;
    readonly unpricedRecords?: number;
  }[],
  metric: UsageMetric,
): readonly UsageProviderKind[] {
  const field = metric === "cost" ? "costUsd" : "totalTokens";
  const entryFor = (provider: UsageProviderKind) =>
    totals.find((entry) => entry.provider === provider);
  const costUnknown = (provider: UsageProviderKind) => {
    const entry = entryFor(provider);
    return (
      entry !== undefined &&
      entry.records !== undefined &&
      entry.unpricedRecords !== undefined &&
      isCostUnknown({ records: entry.records, unpricedRecords: entry.unpricedRecords })
    );
  };
  return providers.toSorted((left, right) => {
    if (metric === "cost") {
      const leftUnknown = costUnknown(left);
      const rightUnknown = costUnknown(right);
      if (leftUnknown !== rightUnknown) return leftUnknown ? 1 : -1;
    }
    return (
      (entryFor(right)?.[field] ?? 0) - (entryFor(left)?.[field] ?? 0) ||
      (entryFor(right)?.totalTokens ?? 0) - (entryFor(left)?.totalTokens ?? 0)
    );
  });
}

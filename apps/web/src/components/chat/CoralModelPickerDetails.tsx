// apps/web/src/components/chat/CoralModelPickerDetails.tsx
// renders coral window comparison, residency, and calibration provenance in the model picker
import type {
  ServerProviderModelCoral,
  ServerProviderModelCoralProvenance,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { memo } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { formatBytes } from "../../lib/formatBytes";
import { cn } from "../../lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

function provenanceLabel(
  provenance: ServerProviderModelCoralProvenance | undefined,
  gt: ReturnType<typeof useGT>,
): string | null {
  switch (provenance) {
    case "measured":
      return gt({ context: "calibration measurement state" })`Measured`;
    case "estimated":
      return gt({ context: "calibration measurement state" })`Estimated`;
    case "stale":
      return gt({ context: "calibration measurement state" })`Stale calibration`;
    case "ignored":
      return gt({ context: "calibration measurement state" })`Calibration ignored`;
    case "unavailable":
      return gt({ context: "calibration measurement state" })`Window unknown`;
    default:
      return null;
  }
}

function formatCoralWindowReading(
  coral: ServerProviderModelCoral,
  locale: string | undefined,
): {
  readonly text: string;
  readonly tone: "measured" | "estimated" | "unknown";
} {
  if (coral.window === undefined) {
    return { text: "?", tone: "unknown" };
  }
  const formatted = formatContextWindowTokens(coral.window, locale);
  if (coral.provenance === "measured") {
    return { text: formatted, tone: "measured" };
  }
  return { text: `~${formatted}`, tone: "estimated" };
}

function buildCoralTooltipText(
  slug: string,
  coral: ServerProviderModelCoral,
  locale: string | undefined,
  gt: ReturnType<typeof useGT>,
): string {
  const lines: string[] = [slug];
  const windowReading = formatCoralWindowReading(coral, locale);
  const provenance = provenanceLabel(coral.provenance, gt);
  if (windowReading.tone !== "unknown") {
    lines.push(
      provenance
        ? gt`Next session: ${{ window: windowReading.text }} (${{ provenance }})`
        : gt`Next session: ${{ window: windowReading.text }}`,
    );
  } else if (provenance) {
    lines.push(provenance);
  } else {
    lines.push(gt`Next session window unknown`);
  }
  if (coral.loaded === true) {
    lines.push(
      coral.loadedWindow !== undefined
        ? gt`Loaded (${{ window: formatContextWindowTokens(coral.loadedWindow, locale) }})`
        : gt`Loaded`,
    );
  } else if (coral.loadedWindow !== undefined) {
    lines.push(
      gt`Loaded window: ${{ window: formatContextWindowTokens(coral.loadedWindow, locale) }}`,
    );
  }
  if (coral.native !== undefined) {
    lines.push(gt`Advertised max: ${{ window: formatContextWindowTokens(coral.native, locale) }}`);
  }
  if (coral.vramBytes !== undefined) {
    lines.push(gt`Memory: ${{ size: formatBytes(coral.vramBytes) }}`);
  }
  if (coral.stale === true) {
    lines.push(gt`Cached from an earlier refresh`);
  }
  if (coral.reason) {
    lines.push(coral.reason);
  }
  return lines.join("\n");
}

export const CoralModelRowDecoration = memo(function CoralModelRowDecoration(props: {
  readonly slug: string;
  readonly coral: ServerProviderModelCoral;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const hasWindowInfo =
    props.coral.window !== undefined ||
    props.coral.provenance !== undefined ||
    props.coral.loaded === true ||
    props.coral.stale === true;
  if (!hasWindowInfo) return null;

  const reading = formatCoralWindowReading(props.coral, locale);
  const provenance = provenanceLabel(props.coral.provenance, gt);
  const tooltip = buildCoralTooltipText(props.slug, props.coral, locale, gt);

  return (
    <SharedTooltipTrigger
      render={
        <span
          data-coral-model-meta="true"
          className="flex shrink-0 items-center gap-1 tabular-nums"
        />
      }
      label={<span className="whitespace-pre-line">{tooltip}</span>}
      align="end"
    >
      {props.coral.loaded === true ? (
        <span className="inline-flex items-center">
          <span className="size-1.5 shrink-0 rounded-full bg-success" aria-hidden="true" />
          <span className="sr-only">, {gt`Loaded`}</span>
        </span>
      ) : null}
      {props.coral.stale === true ? (
        <span className="text-3xs text-warning-foreground">
          <T context="cached model metadata from an earlier refresh">Stale</T>
        </span>
      ) : null}
      {props.coral.window !== undefined || props.coral.provenance !== undefined ? (
        <span
          className={cn(
            "text-2xs",
            reading.tone === "measured"
              ? "font-medium text-foreground/80"
              : "text-muted-foreground",
          )}
        >
          <span aria-hidden="true">{reading.text}</span>
          <span className="sr-only">
            {reading.tone === "unknown"
              ? `, ${gt`Unknown context window`}`
              : provenance
                ? `, ${gt`Context window ${{ window: reading.text }}, ${{ provenance }}`}`
                : `, ${gt`Context window ${{ window: reading.text }}`}`}
          </span>
        </span>
      ) : null}
    </SharedTooltipTrigger>
  );
});

export const CoralModelDetailsBar = memo(function CoralModelDetailsBar(props: {
  readonly slug: string;
  readonly coral?: ServerProviderModelCoral | undefined;
  readonly currentPinnedWindow?: number | null | undefined;
  readonly isSelected?: boolean | undefined;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const coral = props.coral;
  const reading = coral ? formatCoralWindowReading(coral, locale) : null;
  const provenance = provenanceLabel(coral?.provenance, gt);
  const nextWindowLabel = reading && reading.tone !== "unknown" ? reading.text : gt`Unknown`;
  const pinnedWindow =
    props.isSelected &&
    typeof props.currentPinnedWindow === "number" &&
    Number.isFinite(props.currentPinnedWindow) &&
    props.currentPinnedWindow > 0
      ? formatContextWindowTokens(props.currentPinnedWindow, locale)
      : null;
  const loadedWindow =
    coral?.loadedWindow !== undefined
      ? formatContextWindowTokens(coral.loadedWindow, locale)
      : null;
  const nativeWindow =
    coral?.native !== undefined ? formatContextWindowTokens(coral.native, locale) : null;
  const memorySize = coral?.vramBytes !== undefined ? formatBytes(coral.vramBytes) : null;
  const hasWindowComparison =
    coral?.window !== undefined ||
    coral?.provenance !== undefined ||
    pinnedWindow !== null ||
    loadedWindow !== null ||
    nativeWindow !== null ||
    memorySize !== null;

  return (
    <div
      data-coral-model-details="true"
      className="shrink-0 border-t border-border/70 bg-muted/25 px-3 py-2 text-xs leading-snug"
    >
      <div className="flex items-start justify-between gap-2">
        <code className="min-w-0 break-all font-mono text-2xs text-foreground">{props.slug}</code>
        <div className="flex shrink-0 items-center gap-1.5 text-3xs">
          {coral?.loaded === true ? (
            <span className="inline-flex items-center gap-1 text-success-foreground">
              <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
              <T context="model is currently loaded in Ollama memory">Loaded</T>
            </span>
          ) : null}
          {coral?.stale === true ? (
            <span className="text-warning-foreground">
              <T context="cached model metadata from an earlier refresh">Stale</T>
            </span>
          ) : null}
        </div>
      </div>
      {hasWindowComparison ? (
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-2xs text-muted-foreground tabular-nums">
          {coral?.window !== undefined || coral?.provenance !== undefined ? (
            <span>
              {gt`Next: ${{ window: nextWindowLabel }}`}
              {provenance ? ` (${provenance})` : ""}
            </span>
          ) : null}
          {pinnedWindow ? <span>{gt`Pinned: ${{ window: pinnedWindow }}`}</span> : null}
          {loadedWindow ? <span>{gt`Loaded: ${{ window: loadedWindow }}`}</span> : null}
          {nativeWindow ? <span>{gt`Max: ${{ window: nativeWindow }}`}</span> : null}
          {memorySize ? <span>{gt`Memory: ${{ size: memorySize }}`}</span> : null}
        </div>
      ) : null}
      {coral?.reason ? (
        <p className="mt-1 line-clamp-2 text-2xs text-muted-foreground">{coral.reason}</p>
      ) : null}
    </div>
  );
});

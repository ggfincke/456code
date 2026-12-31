// apps/mobile/src/features/threads/coral/CoralSessionSheet.tsx
// presents a coral thread's prompt space, speed, usage and context history

import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeProjectRef, scopeThreadRef } from "@456code/client-runtime/environment";
import { formatContextWindowTokens } from "@456code/client-runtime/state/context-window";
import {
  COMPACTION_CAUSE_LABEL,
  COMPACTION_KIND_LABEL,
  COMPACTION_STATUS_LABEL,
  mergeCoralHistory,
} from "@456code/client-runtime/state/coral-session";
import {
  coralServingRoute,
  deriveCoralLastReply,
  deriveCoralSessionTotals,
  formatCapSourceLabel,
  formatCoralCostEstimate,
  formatCoralModelHeading,
  formatCoralTokenRate,
  isCoralHostedModel,
  LIVE_PHASE_LABEL,
  promptUnavailableReason,
  type CoralPromptSpaceState,
  type CoralResolvedBudget,
} from "@456code/client-runtime/state/coral-usage";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import type { ServerProviderModelCoral } from "@456code/contracts/server";
import { formatDuration } from "@456code/shared/orchestrationTimingCopy";
import { formatPercent } from "@456code/shared/usageFormat";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { SheetHeader } from "../../../components/ui/SheetHeader";
import { useFormattingLocale } from "../../../i18n/formattingLocale";
import { cn } from "../../../lib/cn";
import { serverConfigForCwd } from "../../../lib/modelOptions";
import { useCoralCompact } from "../../../state/coral-compact";
import { useEnvironmentServerConfig, useProject } from "../../../state/entities";
import { serverEnvironment } from "../../../state/server";
import { threadComposerErrorsAtom } from "../../../state/thread-composer-error";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useThreadWorktreePath } from "../../../state/use-thread-detail";
import { openSettings } from "../../settings/settings-navigation";
import { useCoralPromptSpace, useCoralSession, type CoralThreadSession } from "./use-coral-session";

type CoralSessionTab = "context" | "speed" | "history";

export function CoralSessionSheet({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly threadId: ThreadId }>) {
  const { environmentId, threadId } = route.params;
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const threadRef = scopeThreadRef(environmentId, threadId);
  const coral = useCoralSession(threadRef);
  const { thread, selection, session } = coral;
  const project = useProject(thread ? scopeProjectRef(environmentId, thread.projectId) : null);
  const cwd =
    useThreadWorktreePath(threadRef) ?? thread?.worktreePath ?? project?.workspaceRoot ?? null;
  const config = serverConfigForCwd(useEnvironmentServerConfig(environmentId), cwd);
  const provider = config?.providers.find((entry) => entry.instanceId === selection?.instanceId);
  const catalogModel = provider?.models.find((entry) => entry.slug === selection?.model);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const instanceId = selection?.instanceId;
  const refreshInventory = useEffectEvent((instanceId: ProviderInstanceId) => {
    void refreshProviders({ environmentId, input: { instanceId } });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server which model is loaded when the sheet opens
  useEffect(() => {
    if (instanceId !== undefined) refreshInventory(instanceId);
  }, [instanceId]);
  const modelHeading = formatCoralModelHeading(selection?.model, catalogModel?.name);
  const driver = provider?.driver ?? session.providerThread?.driver;
  // without a config yet, the driver is unknown rather than another provider's
  const isCoral = driver === undefined ? config === null : driver === "coral";

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader
        // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
        title={(isCoral && provider?.displayName?.trim()) || "Coral"}
        subtitle={isCoral ? modelHeading?.fullName : undefined}
        onClose={() => navigation.goBack()}
      />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-5 px-4 pt-2"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
        >
          {thread === null || !isCoral ? (
            <Text className="pt-6 text-center text-sm text-foreground-muted">
              {thread === null
                ? gt`This thread is no longer available.`
                : gt`This thread is not using Coral.`}
            </Text>
          ) : (
            <CoralSessionBody
              threadRef={threadRef}
              coral={coral}
              inventory={catalogModel?.coral}
              fullModelName={modelHeading?.fullName ?? null}
            />
          )}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

function useRouteLabel(coral: CoralThreadSession): string {
  const gt = useGT();
  const route = coralServingRoute(
    coral.selection?.model,
    coral.session.providerThread?.contextUsage?.coral?.servingRoute,
  );
  if (route.kind === "anthropic") return gt`Anthropic API (hosted)`;
  if (route.kind === "openai") return gt`OpenAI API (hosted)`;
  if (route.kind === "google") return gt`Google API (hosted)`;
  return route.label ?? gt`Unknown`;
}

function CoralSessionBody(props: {
  readonly threadRef: ScopedThreadRef;
  readonly coral: CoralThreadSession;
  readonly inventory: ServerProviderModelCoral | undefined;
  readonly fullModelName: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const [tab, setTab] = useState<CoralSessionTab>("context");
  const { coral } = props;
  const hosted = isCoralHostedModel(coral.selection?.model);
  const routeLabel = useRouteLabel(coral);
  const state = !coral.current
    ? gt`Reconnecting`
    : coral.livePhase !== null
      ? m(LIVE_PHASE_LABEL[coral.livePhase])
      : null;
  const waiting = coral.livePhase === "awaiting_approval" || coral.livePhase === "awaiting_input";
  return (
    <>
      <SegmentedControl
        options={[
          { value: "context", label: gt`Context` },
          { value: "speed", label: gt`Speed & usage` },
          { value: "history", label: gt`History` },
        ]}
        selected={tab}
        onSelect={setTab}
        role="tab"
      />
      {state !== null || hosted ? (
        <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1 px-2">
          {state !== null ? (
            <View className="shrink flex-row items-center gap-2">
              <View
                className={cn(
                  "size-2 rounded-full",
                  !coral.current ? "bg-foreground-muted" : waiting ? "bg-amber-500" : "bg-primary",
                )}
              />
              <Text textRole="footnote" className="shrink font-t3-medium">
                {state}
              </Text>
            </View>
          ) : null}
          {hosted ? (
            <Text textRole="footnote" className="shrink text-foreground-muted">
              {routeLabel}
            </Text>
          ) : null}
        </View>
      ) : null}
      {tab === "context" ? (
        <ContextTab coral={coral} hosted={hosted} />
      ) : tab === "speed" ? (
        <SpeedTab
          coral={coral}
          hosted={hosted}
          inventory={props.inventory}
          fullModelName={props.fullModelName}
          routeLabel={routeLabel}
        />
      ) : (
        <HistoryTab threadRef={props.threadRef} coral={coral} />
      )}
    </>
  );
}

interface FactRow {
  readonly label: string;
  readonly value: string;
  readonly muted?: boolean;
  readonly valueClassName?: string | undefined;
  /** Matches the row to its part of the prompt bar. */
  readonly swatchClassName?: string;
}

/** A titled card of label and value rows; a value too long for its row moves under the label. */
function FactCard(props: {
  readonly title: string;
  readonly footer?: string;
  readonly rows: ReadonlyArray<FactRow | null>;
}) {
  const rows = props.rows.filter((row) => row !== null);
  return (
    <ListSection title={props.title} footer={props.footer}>
      {rows.map((row, index) => (
        <View
          key={row.label}
          accessible
          accessibilityLabel={`${row.label}, ${row.value}`}
          className={cn(
            "ml-4 min-h-11 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2.5 pr-4",
            index < rows.length - 1 && "border-b border-border-subtle",
          )}
        >
          <View className="max-w-full flex-row items-center gap-2.5">
            {row.swatchClassName ? (
              <View className={cn("size-2.5 rounded-xs", row.swatchClassName)} />
            ) : null}
            <Text className="shrink text-base">{row.label}</Text>
          </View>
          <Text
            className={cn(
              "ml-auto max-w-full text-right text-base font-t3-medium tabular-nums",
              row.muted && "text-foreground-muted",
              row.valueClassName,
            )}
          >
            {row.value}
          </Text>
        </View>
      ))}
    </ListSection>
  );
}

function toneClassName(tone: CoralResolvedBudget["tone"]): string | undefined {
  if (tone === "error") return "text-danger-foreground";
  return tone === "warning" ? "text-warning-foreground" : undefined;
}

function ContextTab({
  coral,
  hosted,
}: {
  readonly coral: CoralThreadSession;
  readonly hosted: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const promptSpace = useCoralPromptSpace(coral);
  const { unsent } = promptSpace;
  return (
    <>
      {promptSpace.budget !== null ? (
        <PromptBudget
          budget={promptSpace.budget}
          beforeReply={promptSpace.beforeReply}
          unsent={unsent}
          hosted={hosted}
        />
      ) : (
        <>
          <ListSection>
            <View className="gap-1 px-4 py-3">
              <Text className="text-base font-t3-medium">{gt`Prompt space unavailable`}</Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {promptSpace.status === "not_current"
                  ? gt`It shows again once this thread is up to date.`
                  : promptUnavailableReason(promptSpace.status, m)}
              </Text>
            </View>
          </ListSection>
          {unsent.totalTokens > 0 ? (
            <FactCard
              title={gt`Not sent yet`}
              rows={[
                {
                  label: gt`Unsent additions`,
                  value: `~${formatContextWindowTokens(unsent.totalTokens, locale)}`,
                },
              ]}
            />
          ) : null}
        </>
      )}
      <Exclusions unsent={unsent} />
    </>
  );
}

function PromptBudget({
  budget,
  beforeReply,
  unsent,
  hosted,
}: {
  readonly budget: CoralResolvedBudget;
  readonly beforeReply: boolean;
  readonly unsent: CoralPromptSpaceState["unsent"];
  readonly hosted: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const exact = (tokens: number) => tokens.toLocaleString(locale);
  const short = (tokens: number) => formatContextWindowTokens(tokens, locale);
  const segments = [
    {
      label: gt`Conversation`,
      tokens: budget.historyTokens,
      colorClassName: "bg-primary",
    },
    {
      label: gt`Instructions & tools`,
      tokens: budget.instructionsTokens,
      colorClassName: "bg-adaptive-sky-600-400",
    },
    {
      label: gt`Other request context`,
      tokens: budget.otherTokens + unsent.wrapperTokens,
      colorClassName: "bg-amber-500",
    },
    {
      label: gt`Draft`,
      tokens: unsent.draftTokens,
      colorClassName: "bg-adaptive-violet-600-400",
    },
  ];
  const usedTokens = segments.reduce((total, segment) => total + segment.tokens, 0);
  const freeTokens = Math.max(budget.promptLimit - usedTokens, 0);

  return (
    <>
      <View className="gap-2.5 px-2">
        <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
          <Text
            className={cn("text-2xl font-t3-bold tabular-nums", toneClassName(budget.tone))}
          >{gt`~${{ tokens: short(budget.remainingTokens) }} left`}</Text>
          <Text textRole="footnote" className="tabular-nums text-foreground-muted">
            {gt`~${{ used: short(budget.estimatedPromptTokens) }} of ${{ limit: short(budget.promptLimit) }}`}
          </Text>
        </View>
        {beforeReply ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`Before this reply`}
          </Text>
        ) : null}
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className={cn(
            "h-2 flex-row gap-px overflow-hidden rounded-full bg-foreground/[0.12]",
            budget.overageTokens > 0 && "border border-danger-border",
          )}
        >
          {segments.map((segment) =>
            segment.tokens > 0 ? (
              <View
                key={segment.label}
                className={cn("h-full min-w-[2px]", segment.colorClassName)}
                style={{ flexGrow: segment.tokens, flexBasis: 0 }}
              />
            ) : null,
          )}
          <View style={{ flexGrow: freeTokens, flexBasis: 0 }} />
        </View>
        {budget.overageTokens > 0 ? (
          <Text textRole="footnote" className="text-danger-foreground">
            {gt`Exceeds estimated prompt limit by ~${{ overage: short(budget.overageTokens) }}. Coral's planner decides whether the request fits on send.`}
          </Text>
        ) : null}
      </View>
      <FactCard
        title={gt`Estimated breakdown`}
        rows={[
          ...segments.map((segment) => ({
            label: segment.label,
            value: exact(segment.tokens),
            swatchClassName: segment.colorClassName,
          })),
          {
            label: gt`Free space`,
            value: exact(budget.remainingTokens),
            swatchClassName: "bg-foreground/[0.12]",
            valueClassName: toneClassName(budget.tone),
          },
        ]}
      />
      <FactCard
        title={gt`Window and limits`}
        rows={[
          { label: gt`Effective prompt limit`, value: exact(budget.promptLimit) },
          {
            label: gt`Reply reserve`,
            value: hosted
              ? gt`${{ tokens: exact(budget.responseReserve) }} (separate)`
              : exact(budget.responseReserve),
          },
          { label: gt`Pinned window`, value: exact(budget.contextWindow) },
          budget.nativeMaxTokens !== null
            ? { label: gt`Native maximum`, value: exact(budget.nativeMaxTokens) }
            : null,
          budget.profile !== null ? { label: gt`Context profile`, value: budget.profile } : null,
          budget.capSource !== null
            ? { label: gt`Cap reason`, value: formatCapSourceLabel(budget.capSource, m) }
            : null,
        ]}
      />
    </>
  );
}

function Exclusions({ unsent }: { readonly unsent: CoralPromptSpaceState["unsent"] }) {
  const gt = useGT();
  const { exclusions } = unsent;
  const count = exclusions.pendingAttachmentCount;
  const items = [
    exclusions.volatileInputs
      ? gt`Volatile inputs (Git status, file-change notices, tool results) are excluded until send.`
      : null,
    exclusions.unknownWrapper
      ? gt`Unknown 456code instruction wrapper overhead is not included.`
      : null,
    count > 0
      ? gt`${plural(
          { count },
          {
            one: part`${{ count }} pending attachment excluded from estimate.`,
            other: part`${{ count }} pending attachments excluded from estimate.`,
          },
        )}`
      : null,
    exclusions.hasContextRecords
      ? gt`Attached context chips and reply references are excluded from estimate.`
      : null,
  ].filter((item) => item !== null);
  if (items.length === 0) return null;
  return (
    <View className="gap-1.5 px-2">
      <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
        {gt`Not included in estimate`}
      </Text>
      {items.map((item) => (
        <Text key={item} textRole="footnote" className="text-foreground-muted">
          {item}
        </Text>
      ))}
    </View>
  );
}

function SpeedTab(props: {
  readonly coral: CoralThreadSession;
  readonly hosted: boolean;
  readonly inventory: ServerProviderModelCoral | undefined;
  readonly fullModelName: string | null;
  readonly routeLabel: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const navigation = useNavigation();
  const { coral, hosted, inventory } = props;
  const { providerThread, providerTurns, contextWindow } = coral.session;
  const promptSpace = useCoralPromptSpace(coral);
  const lastReply = deriveCoralLastReply(providerThread, coral.selection?.model, providerTurns);
  const totals = deriveCoralSessionTotals({ providerThread, providerTurns });
  const cost = hosted ? (contextWindow?.cost ?? null) : null;
  // an inventory that went stale or is out of reach no longer says what is loaded
  const loaded = coral.current && inventory?.loaded === true && !inventory.stale ? inventory : null;
  const total = (label: string, value: number | null, partial: boolean): FactRow => ({
    label,
    value: value === null ? "-" : `${value.toLocaleString(locale)}${partial ? "+" : ""}`,
    muted: value === null,
  });
  const duration = (label: string, ms: number | null): FactRow | null =>
    ms === null ? null : { label, value: formatDuration(ms, m) };

  return (
    <>
      <FactCard
        title={gt`Model`}
        rows={[
          { label: gt`Selected`, value: props.fullModelName ?? "-" },
          { label: gt`Serving route`, value: props.routeLabel },
          hosted
            ? null
            : {
                label: gt`Residency`,
                value: inventory?.stale
                  ? gt`Stale`
                  : !coral.current || inventory?.loaded === undefined
                    ? gt`Unknown`
                    : inventory.loaded
                      ? gt`Loaded`
                      : gt`Not loaded`,
              },
          !hosted && loaded?.loadedWindow !== undefined
            ? { label: gt`Loaded window`, value: loaded.loadedWindow.toLocaleString(locale) }
            : null,
          !hosted && loaded?.vramBytes !== undefined
            ? {
                label: gt`GPU allocation`,
                value: `${(loaded.vramBytes / 2 ** 30).toFixed(1)} GiB`,
              }
            : null,
          !hosted && promptSpace.budget !== null
            ? {
                label: gt`Pinned window`,
                value: promptSpace.budget.contextWindow.toLocaleString(locale),
              }
            : null,
        ]}
      />
      {lastReply === null ? (
        <ListSection title={gt`Last completed reply`}>
          <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
            {promptSpace.status === "not_current"
              ? gt`Reply timings show once this thread is up to date.`
              : promptSpace.status === "legacy_fallback"
                ? gt`Older Coral session does not report reply timings.`
                : promptSpace.status === "model_mismatch"
                  ? gt`No completed reply timings for the selected model yet.`
                  : gt`No completed model reply recorded yet.`}
          </Text>
        </ListSection>
      ) : (
        <FactCard
          title={gt`Last completed reply`}
          footer={
            lastReply.thinkingOmitted
              ? gt`Ollama rejected the Thinking setting. This reply used the model default.`
              : undefined
          }
          rows={[
            {
              label: gt`Generation speed`,
              value:
                lastReply.generationTokPerSec === null
                  ? "-"
                  : formatCoralTokenRate(lastReply.generationTokPerSec, locale),
              muted: lastReply.generationTokPerSec === null,
            },
            lastReply.prefillTokPerSec === null
              ? null
              : {
                  label: gt`Prefill speed`,
                  value: formatCoralTokenRate(lastReply.prefillTokPerSec, locale),
                },
            lastReply.cachedInputTokens === null
              ? null
              : {
                  label: gt`Cached input`,
                  value:
                    lastReply.inputTokens === null
                      ? lastReply.cachedInputTokens.toLocaleString(locale)
                      : gt`${{ cached: lastReply.cachedInputTokens.toLocaleString(locale) }} of ${{ input: lastReply.inputTokens.toLocaleString(locale) }}`,
                },
            duration(gt`First token`, lastReply.firstTokenMs),
            duration(gt`First reasoning`, lastReply.firstThinkingMs),
            duration(gt`First answer`, lastReply.firstContentMs),
            hosted ? null : duration(gt`Model load`, lastReply.loadMs),
            duration(gt`Prompt evaluation`, lastReply.promptEvalMs),
            duration(gt`Generation`, lastReply.evalMs),
            duration(gt`End-to-end`, lastReply.elapsedMs),
          ]}
        />
      )}
      <FactCard
        title={gt`Session totals (main agent)`}
        footer={
          cost === null
            ? undefined
            : gt`Complete session estimate (${{ currency: cost.currency }}); may include helper calls outside main-agent tokens.`
        }
        rows={[
          total(gt`Input tokens`, totals.inputTokens, totals.inputPartial),
          total(gt`Cached input`, totals.cachedInputTokens, totals.cachePartial),
          {
            label: gt`Cache read reuse`,
            value:
              totals.cacheHitRatio !== null
                ? formatPercent(totals.cacheHitRatio, 0, locale)
                : totals.inputTokens !== null && (totals.inputPartial || totals.cachePartial)
                  ? gt`Incomplete coverage`
                  : "-",
            muted: totals.cacheHitRatio === null,
          },
          total(gt`Output tokens`, totals.outputTokens, totals.outputPartial),
          cost === null
            ? null
            : { label: gt`Estimated cost`, value: formatCoralCostEstimate(cost, locale) },
        ]}
      />
      <ListSection>
        <ListRow
          icon="chart.bar.xaxis"
          label={gt`Open usage`}
          onPress={() => openSettings(navigation, "SettingsUsage")}
        />
      </ListSection>
    </>
  );
}

function HistoryTab(props: {
  readonly threadRef: ScopedThreadRef;
  readonly coral: CoralThreadSession;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const compact = useCoralCompact(props.threadRef);
  const [requesting, setRequesting] = useState(false);
  const [requested, setRequested] = useState(false);
  // each request clears the thread's error, so one that shows after it is about the compaction
  const refusal = m(useAtomValue(threadComposerErrorsAtom)[props.coral.threadKey]?.message ?? null);
  const { providerTurns, compactionHistory } = props.coral.session;
  const { changes, compactions } = mergeCoralHistory(providerTurns, compactionHistory);
  const entries = [
    ...changes.map(({ key, change }) => ({
      key,
      title: m(COMPACTION_KIND_LABEL[change.kind]),
      lines: [
        change.before !== undefined && change.after !== undefined
          ? gt`${{ cause: m(COMPACTION_CAUSE_LABEL[change.cause]) }} · ~${{ before: change.before.toLocaleString(locale) }} to ~${{ after: change.after.toLocaleString(locale) }} tokens`
          : m(COMPACTION_CAUSE_LABEL[change.cause]),
        change.kind === "pruned" || change.results || change.reasoning
          ? gt`Tool results removed ${{ count: change.results ?? 0 }} · Reasoning blocks removed ${{ blocks: change.reasoning ?? 0 }}`
          : null,
        change.removed ? gt`Messages removed ${{ count: change.removed }}` : null,
      ],
    })),
    ...compactions.map((item) => ({
      key: item.id,
      title: gt`Compaction · ${{ status: m(COMPACTION_STATUS_LABEL[item.status]) }}`,
      lines: [item.summary ?? null],
    })),
  ];
  const requestCompaction = async () => {
    setRequesting(true);
    setRequested(true);
    await compact.compact().catch(() => false);
    setRequesting(false);
  };

  return (
    <>
      {compact.supported ? (
        <View className="gap-2">
          <Button
            fullWidth
            tone="primary"
            label={gt`Compact now`}
            loading={requesting}
            disabled={compact.blockedReason !== null}
            onPress={() => void requestCompaction()}
          />
          {compact.blockedReason !== null &&
          !requesting &&
          props.coral.livePhase !== "compacting" ? (
            <Text textRole="footnote" className="px-2 text-center text-foreground-muted">
              {compact.blockedReason}
            </Text>
          ) : null}
          {requested && refusal ? (
            <Text
              textRole="footnote"
              accessibilityLiveRegion="polite"
              className="px-2 text-center text-danger-foreground"
            >
              {refusal}
            </Text>
          ) : null}
        </View>
      ) : null}
      {entries.length > 0 ? (
        <ListSection title={gt`Context changes`}>
          {entries.map((entry, index) => (
            <View
              key={entry.key}
              accessible
              className={cn(
                "ml-4 min-h-11 justify-center gap-1 py-2.5 pr-4",
                index < entries.length - 1 && "border-b border-border-subtle",
              )}
            >
              <Text className="text-base">{entry.title}</Text>
              {entry.lines.map((line) =>
                line === null ? null : (
                  <Text
                    key={line}
                    textRole="footnote"
                    className="tabular-nums text-foreground-muted"
                  >
                    {line}
                  </Text>
                ),
              )}
            </View>
          ))}
        </ListSection>
      ) : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {gt`No recorded context changes in the loaded turns.`}
        </Text>
      )}
    </>
  );
}

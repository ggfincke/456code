// apps/web/src/components/chat/CoralSessionUsage.tsx
// coral thread details disclosure row, 4x24 quick read, and context/speed/history inspector
import { Tabs } from "@base-ui/react/tabs";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, type ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderModelCoral } from "@t3tools/contracts/server";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import {
  formatContextWindowTokens,
  type ContextWindowSnapshot,
} from "@t3tools/client-runtime/state/context-window";
import {
  COMPACTION_CAUSE_LABEL,
  COMPACTION_KIND_LABEL,
  COMPACTION_STATUS_LABEL,
  mergeCoralHistory,
  type CoralHistoryCompactionItem,
} from "@t3tools/client-runtime/state/coral-session";
import {
  coralServingRoute,
  deriveCoralLastReply,
  deriveCoralLivePhase,
  deriveCoralPromptSpace,
  deriveCoralSessionTotals,
  EMPTY_CORAL_DRAFT_INPUT,
  estimateCoralUnsentAdditions,
  formatCapSourceLabel,
  formatCoralCostEstimate,
  formatCoralModelHeading,
  formatCoralTokenRate,
  isCoralHostedModel,
  LIVE_PHASE_LABEL,
  promptUnavailableReason,
  type CoralDraftEstimateInput,
  type CoralLivePhaseInput,
  type CoralPromptSpaceState,
  type CoralProviderThreadLike,
  type CoralResolvedBudget,
  type CoralUsageTone,
} from "@t3tools/client-runtime/state/coral-usage";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { formatPercent } from "@t3tools/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { part, plural, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ExternalLinkIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { useComposerDraftStore, type ComposerThreadTarget } from "../../composerDraftStore";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useIsMobile } from "../../hooks/useMediaQuery";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Popover, PopoverPopup } from "../ui/popover";
import { ScrollArea } from "../ui/scroll-area";
import { Sheet, SheetPopup } from "../ui/sheet";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_CHEVRON_CLASS } from "./threadDetailsPanelStyles";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

type CoralInspectorTab = "context" | "speed" | "history";

const CORAL_DRIVER = ProviderDriverKind.make("coral");

function selectCoralDraftInput(
  store: ReturnType<typeof useComposerDraftStore.getState>,
  target: ComposerThreadTarget | null,
): CoralDraftEstimateInput {
  if (target === null) return EMPTY_CORAL_DRAFT_INPUT;
  const draft = store.getComposerDraft(target);
  if (!draft) return EMPTY_CORAL_DRAFT_INPUT;
  return {
    prompt: draft.prompt,
    attachmentCount: draft.images.length + draft.files.length + draft.persistedAttachments.length,
    hasContextRecords:
      draft.terminalContexts.length > 0 ||
      draft.previewAnnotations.length > 0 ||
      draft.reviewComments.length > 0 ||
      draft.threadContexts.length > 0 ||
      draft.environmentContexts.length > 0 ||
      draft.replyTo !== null,
  };
}

function toneTextColor(tone: CoralUsageTone): string {
  if (tone === "error") return "text-error-foreground";
  if (tone === "warning") return "text-warning-foreground";
  return "text-foreground/80";
}

function openCoralUsagePage() {
  saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "tokens" });
}

export interface CoralSessionUsageProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly cwd: string | null;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly contextWindow: ContextWindowSnapshot | null;
  readonly providerTurns?: readonly OrchestrationV2ProviderTurn[] | undefined;
  readonly providerThread?: CoralProviderThreadLike | null | undefined;
  readonly baseComposerDraftTarget: ComposerThreadTarget;
  readonly coralFresh?: boolean | undefined;
  readonly coralLivePhaseInput?: CoralLivePhaseInput | null | undefined;
  readonly coralCompact?: { readonly disabled: boolean; readonly run: () => void };
  readonly coralCompactionHistory?: readonly CoralHistoryCompactionItem[] | undefined;
}

export function CoralSessionUsage({
  environmentId,
  threadId,
  cwd,
  providerInstanceId,
  model,
  contextWindow,
  providerTurns = [],
  providerThread = null,
  baseComposerDraftTarget,
  coralFresh = false,
  coralLivePhaseInput = null,
  coralCompactionHistory = [],
  coralCompact,
}: CoralSessionUsageProps) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const isNarrow = useIsMobile();

  const providers = resolveProvidersForCwd(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS,
    cwd,
  );
  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  const providerLabel = provider?.displayName?.trim() || "Coral";

  const [expanded, setExpanded] = useLocalStorage(
    `t3code:thread-details:coral-usage-open:${JSON.stringify([environmentId, providerInstanceId])}`,
    false,
    Schema.Boolean,
  );

  // thread-keyed inspector state resets on thread switch w/o an effect
  const threadKey = `${environmentId}:${threadId}`;
  const [inspectorState, setInspectorState] = useState<{
    readonly threadKey: string;
    readonly open: boolean;
    readonly tab: CoralInspectorTab;
  }>({ threadKey, open: false, tab: "context" });
  const inspectorOpen = inspectorState.threadKey === threadKey && inspectorState.open;
  const inspectorTab = inspectorState.threadKey === threadKey ? inspectorState.tab : "context";

  const sectionRef = useRef<HTMLDivElement>(null);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  // read draft strictly on this leaf so composer typing never re-renders chat view
  const baseDraft = useComposerDraftStore(
    useShallow((store) => selectCoralDraftInput(store, baseComposerDraftTarget)),
  );
  const selectedModel = model ?? providerThread?.contextUsage?.coral?.model ?? null;
  const catalogModel = provider?.models.find((entry) => entry.slug === selectedModel);
  const modelHeading = formatCoralModelHeading(selectedModel, catalogModel?.name);
  const hosted = isCoralHostedModel(selectedModel);

  const coralSnapshot = providerThread?.contextUsage?.coral ?? null;
  const unsent = estimateCoralUnsentAdditions({
    baseDraft,
    ...(coralSnapshot?.wrapperBytes !== undefined
      ? { wrapperBytes: coralSnapshot.wrapperBytes }
      : {}),
  });

  const livePhase = coralLivePhaseInput ? deriveCoralLivePhase(coralLivePhaseInput) : null;
  const promptSpace = deriveCoralPromptSpace({
    fresh: coralFresh,
    replying: livePhase !== null,
    providerThread,
    selectedModel: model,
    hasPriorActivity: providerTurns.length > 0 || contextWindow !== null,
    unsent,
  });
  const lastReply = deriveCoralLastReply(providerThread, model, providerTurns);
  const totals = deriveCoralSessionTotals({ providerThread, providerTurns });
  const livePhaseLabel = livePhase !== null ? m(LIVE_PHASE_LABEL[livePhase]) : null;
  const cost = contextWindow?.cost ?? null;

  const promptReading =
    promptSpace.budget !== null
      ? gt`~${{ tokens: formatContextWindowTokens(promptSpace.budget.remainingTokens, locale) }} left`
      : "-";
  const beforeReply = promptSpace.status === "ready" && promptSpace.beforeReply;
  const lastReplyReading =
    lastReply?.generationTokPerSec != null
      ? formatCoralTokenRate(lastReply.generationTokPerSec, locale)
      : "-";

  const inputValue =
    totals.inputTokens !== null
      ? `${formatContextWindowTokens(totals.inputTokens, locale)}${totals.inputPartial ? "+" : ""}`
      : null;
  const cachedValue =
    totals.cachedInputTokens !== null
      ? `${formatContextWindowTokens(totals.cachedInputTokens, locale)}${totals.cachePartial ? "+" : ""}`
      : null;
  const inputCachedReading =
    inputValue !== null
      ? cachedValue !== null
        ? `${inputValue} · ${cachedValue}`
        : `${inputValue} · -`
      : "-";
  const outputReading =
    totals.outputTokens !== null
      ? `${formatContextWindowTokens(totals.outputTokens, locale)}${totals.outputPartial ? "+" : ""}`
      : "-";

  const openInspector = (tab: CoralInspectorTab, trigger: HTMLButtonElement | null) => {
    lastTriggerRef.current = trigger;
    setInspectorState({ threadKey, open: true, tab });
  };
  const closeInspector = () => {
    setInspectorState((current) => ({
      threadKey,
      open: false,
      tab: current.threadKey === threadKey ? current.tab : "context",
    }));
  };

  const triggerAriaLabel = (() => {
    const parts = [providerLabel];
    if (modelHeading !== null) parts.push(modelHeading.fullName);
    if (livePhaseLabel !== null) {
      parts.push(livePhaseLabel);
    } else if (promptSpace.budget !== null) {
      parts.push(
        beforeReply
          ? gt`Prompt space before this reply: ${{ reading: promptReading }}`
          : gt`Prompt space: ${{ reading: promptReading }}`,
      );
    } else {
      parts.push(promptUnavailableReason(promptSpace.status, m));
    }
    return parts.join(". ");
  })();

  const inspectorBody = (
    <CoralInspectorContent
      providerLabel={providerLabel}
      modelHeading={modelHeading}
      hosted={hosted}
      livePhaseLabel={livePhaseLabel}
      tab={inspectorTab}
      onTabChange={(nextTab) => setInspectorState({ threadKey, open: true, tab: nextTab })}
      onClose={closeInspector}
      showInlineClose={!isNarrow}
      promptSpace={promptSpace}
      lastReply={lastReply}
      totals={totals}
      cost={cost}
      reportedRoute={coralSnapshot?.servingRoute ?? null}
      compactionHistory={coralCompactionHistory}
      providerTurns={providerTurns}
      compact={coralCompact}
      inventory={catalogModel?.coral}
      locale={locale}
    />
  );

  return (
    <ThreadDetailsSection
      headingId="thread-details-coral-session-heading"
      title={gt`Coral session`}
      showHeading={false}
    >
      <div ref={sectionRef} className="min-w-0 text-xs">
        <Collapsible open={expanded} onOpenChange={setExpanded} className="min-w-0">
          <CollapsibleTrigger
            render={<ThreadDetailsControl />}
            aria-label={triggerAriaLabel}
            className="group/coral"
          >
            <ProviderInstanceIcon
              driverKind={CORAL_DRIVER}
              displayName={providerLabel}
              iconClassName="size-4"
            />
            <span className="flex min-w-0 items-baseline gap-1.5">
              <span className="truncate">{providerLabel}</span>
              {livePhase === null ? (
                <span className="truncate text-xs font-normal text-muted-foreground group-aria-expanded/coral:hidden">
                  {beforeReply ? gt`Before this reply` : gt`Prompt`}
                </span>
              ) : null}
              {modelHeading !== null ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span className="hidden truncate text-xs font-normal text-muted-foreground group-aria-expanded/coral:inline" />
                    }
                  >
                    {modelHeading.shortName}
                  </TooltipTrigger>
                  <TooltipPopup side="left" sideOffset={16}>
                    <span className="font-mono text-2xs">{modelHeading.fullName}</span>
                  </TooltipPopup>
                </Tooltip>
              ) : null}
            </span>
            <span className="ms-auto flex shrink-0 items-center gap-2">
              {livePhaseLabel !== null ? (
                <span className="flex max-w-32 items-center gap-1.5 text-xs font-normal text-foreground/80">
                  <span
                    aria-hidden
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      livePhase === "awaiting_approval" || livePhase === "awaiting_input"
                        ? "bg-warning"
                        : "bg-primary animate-pulse motion-reduce:animate-none",
                    )}
                  />
                  <span className="truncate">{livePhaseLabel}</span>
                </span>
              ) : (
                <span
                  className={cn(
                    "text-xs font-medium whitespace-nowrap tabular-nums group-aria-expanded/coral:hidden",
                    promptSpace.budget !== null
                      ? toneTextColor(promptSpace.budget.tone)
                      : "text-muted-foreground",
                  )}
                >
                  {promptReading}
                </span>
              )}
              <ChevronDownIcon
                aria-hidden
                className={cn(
                  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
                  "-rotate-90 transition-transform group-aria-expanded/coral:rotate-0 motion-reduce:transition-none rtl:group-aria-[expanded=false]/coral:rotate-90",
                )}
              />
            </span>
          </CollapsibleTrigger>

          <CollapsiblePanel>
            <div className="flex flex-col pt-0.5">
              <CoralQuickRow
                label={beforeReply ? gt`Prompt space before this reply` : gt`Prompt space`}
                value={promptReading}
                tone={promptSpace.budget?.tone ?? null}
                muted={promptSpace.budget === null}
                ariaLabel={
                  promptSpace.budget !== null
                    ? beforeReply
                      ? gt`Prompt space before this reply: ${{ reading: promptReading }}. Open context details.`
                      : gt`Prompt space: ${{ reading: promptReading }}. Open context details.`
                    : promptSpace.status === "not_current"
                      ? gt`Prompt space unavailable. Reconnecting. Open context details.`
                      : gt`Prompt space unavailable. ${{ reason: promptUnavailableReason(promptSpace.status, m) }} Open context details.`
                }
                onClick={(event) => openInspector("context", event.currentTarget)}
              />
              <CoralQuickRow
                label={gt`Last reply`}
                value={lastReplyReading}
                tone={null}
                muted={lastReply?.generationTokPerSec == null}
                ariaLabel={
                  lastReply?.generationTokPerSec != null
                    ? gt`Last reply: ${{ rate: lastReplyReading }}. Open speed and usage details.`
                    : gt`Last reply speed unavailable. Open speed and usage details.`
                }
                onClick={(event) => openInspector("speed", event.currentTarget)}
              />
              <CoralQuickRow
                label={gt`Input · cached`}
                value={inputCachedReading}
                tone={null}
                muted={totals.inputTokens === null}
                ariaLabel={
                  totals.inputTokens !== null
                    ? totals.cachedInputTokens !== null
                      ? gt`Session input ${{ input: totals.inputTokens.toLocaleString(locale) }} tokens, ${{ cached: totals.cachedInputTokens.toLocaleString(locale) }} cached. Open speed and usage details.`
                      : gt`Session input ${{ input: totals.inputTokens.toLocaleString(locale) }} tokens, cached count unavailable. Open speed and usage details.`
                    : gt`Session input tokens unavailable. Open speed and usage details.`
                }
                onClick={(event) => openInspector("speed", event.currentTarget)}
              />
              <CoralQuickRow
                label={gt`Output`}
                value={outputReading}
                tone={null}
                muted={totals.outputTokens === null}
                ariaLabel={
                  totals.outputTokens !== null
                    ? gt`Session output ${{ output: totals.outputTokens.toLocaleString(locale) }} tokens. Open speed and usage details.`
                    : gt`Session output tokens unavailable. Open speed and usage details.`
                }
                onClick={(event) => openInspector("speed", event.currentTarget)}
              />
              {hosted && cost != null ? (
                <CoralQuickRow
                  label={gt`Estimated cost`}
                  value={formatCoralCostEstimate(cost, locale)}
                  tone={null}
                  muted={false}
                  ariaLabel={gt`Estimated session cost: ${{ cost: formatCoralCostEstimate(cost, locale) }}. Open speed and usage details.`}
                  onClick={(event) => openInspector("speed", event.currentTarget)}
                />
              ) : null}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      </div>

      {isNarrow ? (
        <Sheet
          open={inspectorOpen}
          onOpenChange={(open) => {
            if (!open) closeInspector();
          }}
        >
          <SheetPopup
            side="bottom"
            showCloseButton
            finalFocus={() => lastTriggerRef.current ?? true}
            className="max-h-[82dvh]"
          >
            {inspectorBody}
          </SheetPopup>
        </Sheet>
      ) : (
        <Popover
          open={inspectorOpen}
          onOpenChange={(open) => {
            if (!open) closeInspector();
          }}
        >
          <PopoverPopup
            anchor={sectionRef}
            side="left"
            align="start"
            sideOffset={16}
            width="lg"
            padding="none"
            finalFocus={() => lastTriggerRef.current ?? true}
            collisionAvoidance={{ side: "flip", align: "shift" }}
            data-coral-inspector
          >
            {inspectorBody}
          </PopoverPopup>
        </Popover>
      )}
    </ThreadDetailsSection>
  );
}

function CoralQuickRow({
  label,
  value,
  tone,
  muted,
  ariaLabel,
  onClick,
}: {
  readonly label: string;
  readonly value: string;
  readonly tone: CoralUsageTone;
  readonly muted: boolean;
  readonly ariaLabel: string;
  readonly onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      className="flex h-6 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-black/[0.06] dark:hover:bg-white/[0.08] dark:active:bg-white/[0.12]"
    >
      <span className="truncate text-muted-foreground">{label}</span>
      <span
        className={cn(
          "shrink-0 font-medium whitespace-nowrap tabular-nums",
          muted ? "text-muted-foreground" : toneTextColor(tone),
        )}
      >
        {value}
      </span>
    </button>
  );
}

function CoralInspectorContent({
  providerLabel,
  modelHeading,
  hosted,
  livePhaseLabel,
  tab,
  onTabChange,
  onClose,
  showInlineClose,
  promptSpace,
  lastReply,
  totals,
  cost,
  reportedRoute,
  compact,
  providerTurns,
  inventory,
  compactionHistory,
  locale,
}: {
  readonly providerLabel: string;
  readonly modelHeading: ReturnType<typeof formatCoralModelHeading>;
  readonly hosted: boolean;
  readonly livePhaseLabel: string | null;
  readonly tab: CoralInspectorTab;
  readonly onTabChange: (tab: CoralInspectorTab) => void;
  readonly onClose: () => void;
  readonly showInlineClose: boolean;
  readonly promptSpace: CoralPromptSpaceState;
  readonly lastReply: ReturnType<typeof deriveCoralLastReply>;
  readonly totals: ReturnType<typeof deriveCoralSessionTotals>;
  readonly cost: ContextWindowSnapshot["cost"];
  readonly reportedRoute: string | null;
  readonly inventory: ServerProviderModelCoral | undefined;
  readonly compactionHistory: readonly CoralHistoryCompactionItem[];
  readonly compact: CoralSessionUsageProps["coralCompact"];
  readonly providerTurns: readonly OrchestrationV2ProviderTurn[];
  readonly locale: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();

  return (
    <div className="flex max-h-[min(34rem,78dvh)] min-h-0 flex-col text-xs">
      <div className="flex items-center gap-2 border-b border-border/65 px-3.5 py-2.5">
        <ProviderInstanceIcon
          driverKind={CORAL_DRIVER}
          displayName={providerLabel}
          iconClassName="size-4"
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-medium text-foreground">{providerLabel}</span>
            {livePhaseLabel !== null ? (
              <span className="shrink-0 rounded-full bg-foreground/8 px-1.5 py-0.5 text-3xs font-medium text-foreground/80">
                {livePhaseLabel}
              </span>
            ) : null}
          </div>
          {modelHeading !== null ? (
            <Tooltip>
              <TooltipTrigger
                render={<span className="truncate font-mono text-2xs text-muted-foreground" />}
              >
                {modelHeading.fullName}
              </TooltipTrigger>
              <TooltipPopup side="bottom" sideOffset={6}>
                <span className="font-mono text-2xs">{modelHeading.fullName}</span>
              </TooltipPopup>
            </Tooltip>
          ) : null}
        </div>
        {showInlineClose ? (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Close Coral details`}
            onClick={onClose}
          >
            <XIcon className="size-3.5" />
          </Button>
        ) : null}
      </div>

      <Tabs.Root
        value={tab}
        onValueChange={(value) => {
          if (value === "context" || value === "speed" || value === "history") {
            onTabChange(value);
          }
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="px-3.5 pt-2.5">
          <Tabs.List className="flex w-full gap-0.5 rounded-lg bg-input/40 p-0.5">
            {(
              [
                ["context", gt`Context`],
                ["speed", gt`Speed & usage`],
                ["history", gt`History`],
              ] as const
            ).map(([id, label]) => (
              <Tabs.Tab
                key={id}
                value={id}
                className="flex h-6 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-md px-2 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-background/55 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-selected:bg-background aria-selected:text-foreground aria-selected:shadow-xs/10 dark:hover:bg-input/32 dark:aria-selected:bg-input/72"
              >
                <span className="truncate">{label}</span>
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </div>

        <ScrollArea scrollFade className="min-h-0 flex-1">
          <div className="px-3.5 py-3">
            <Tabs.Panel value="context" className="flex flex-col gap-3 outline-none">
              <CoralContextTab promptSpace={promptSpace} hosted={hosted} locale={locale} />
            </Tabs.Panel>

            <Tabs.Panel value="speed" className="flex flex-col gap-3.5 outline-none">
              <CoralSpeedUsageTab
                modelHeading={modelHeading}
                hosted={hosted}
                reportedRoute={reportedRoute}
                inventory={inventory}
                promptSpace={promptSpace}
                lastReply={lastReply}
                totals={totals}
                cost={cost}
                locale={locale}
                onNavigateUsage={onClose}
              />
            </Tabs.Panel>

            <Tabs.Panel value="history" className="flex flex-col gap-2.5 outline-none">
              <CoralHistoryTab
                providerTurns={providerTurns}
                compact={compact}
                compactionHistory={compactionHistory}
                locale={locale}
                m={m}
              />
            </Tabs.Panel>
          </div>
        </ScrollArea>
      </Tabs.Root>
    </div>
  );
}

function CoralContextTab({
  promptSpace,
  hosted,
  locale,
}: {
  readonly promptSpace: CoralPromptSpaceState;
  readonly hosted: boolean;
  readonly locale: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { unsent } = promptSpace;

  if (promptSpace.budget === null) {
    return (
      <>
        <div className="rounded-lg border border-border/65 bg-foreground/[0.025] px-3 py-2.5">
          <p className="font-medium text-foreground">{gt`Prompt space unavailable`}</p>
          <p className="mt-1 text-muted-foreground">
            {promptUnavailableReason(promptSpace.status, m)}
          </p>
        </div>
        {unsent.totalTokens > 0 ? (
          <div className="flex flex-col gap-1">
            <InspectorRow
              label={gt`Unsent additions`}
              value={`~${formatContextWindowTokens(unsent.totalTokens, locale)}`}
            />
          </div>
        ) : null}
        <CoralExclusionsList unsent={unsent} />
      </>
    );
  }

  return (
    <CoralBudgetBreakdown
      budget={promptSpace.budget}
      beforeReply={promptSpace.beforeReply}
      unsent={unsent}
      hosted={hosted}
      locale={locale}
    />
  );
}

function CoralBudgetBreakdown({
  budget,
  beforeReply,
  unsent,
  hosted,
  locale,
}: {
  readonly budget: CoralResolvedBudget;
  readonly beforeReply: boolean;
  readonly unsent: CoralPromptSpaceState["unsent"];
  readonly hosted: boolean;
  readonly locale: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const otherWithWrapper = budget.otherTokens + unsent.wrapperTokens;
  const barTotal = Math.max(budget.promptLimit, budget.estimatedPromptTokens, 1);

  const segments = [
    {
      id: "conversation",
      label: gt`Conversation`,
      tokens: budget.historyTokens,
      colorClass: "bg-primary",
    },
    {
      id: "instructions",
      label: gt`Instructions & tools`,
      tokens: budget.instructionsTokens,
      colorClass: "bg-sky-500/80 dark:bg-sky-400/80",
    },
    {
      id: "other",
      label: gt`Other request context`,
      tokens: otherWithWrapper,
      colorClass: "bg-amber-500/80 dark:bg-amber-400/80",
    },
    {
      id: "draft",
      label: gt`Draft`,
      tokens: unsent.draftTokens,
      colorClass: "bg-violet-500/80 dark:bg-violet-400/80",
    },
  ];

  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className={cn("text-sm font-semibold tabular-nums", toneTextColor(budget.tone))}>
            {gt`~${{ tokens: formatContextWindowTokens(budget.remainingTokens, locale) }} left`}
          </span>
          <span className="text-2xs text-muted-foreground tabular-nums">
            {gt`~${{ used: formatContextWindowTokens(budget.estimatedPromptTokens, locale) }} / ${{ limit: formatContextWindowTokens(budget.promptLimit, locale) }}`}
          </span>
        </div>

        {beforeReply ? (
          <p className="text-2xs text-muted-foreground">{gt`Before this reply`}</p>
        ) : null}

        <div
          aria-hidden
          className={cn(
            "flex h-2 w-full overflow-hidden rounded-full bg-muted-foreground/20",
            budget.overageTokens > 0 && "ring-1 ring-error/50",
          )}
        >
          {segments.map((segment) =>
            segment.tokens > 0 ? (
              <span
                key={segment.id}
                className={cn(
                  "h-full min-w-[2px] border-r border-background/60 last:border-r-0",
                  segment.colorClass,
                )}
                style={{ width: `${(segment.tokens / barTotal) * 100}%` }}
              />
            ) : null,
          )}
        </div>

        {budget.overageTokens > 0 ? (
          <p className="rounded-md border border-error/30 bg-error/10 px-2.5 py-1.5 text-2xs text-error-foreground">
            {gt`Exceeds estimated prompt limit by ~${{ overage: formatContextWindowTokens(budget.overageTokens, locale) }}. Coral's planner decides whether the request fits on send.`}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <span className="text-2xs font-medium text-muted-foreground">{gt`Estimated breakdown`}</span>
        {segments.map((segment) => (
          <div key={segment.id} className="flex items-center justify-between gap-2 py-0.5">
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              <span aria-hidden className={cn("size-2 shrink-0 rounded-xs", segment.colorClass)} />
              <span className="truncate">{segment.label}</span>
            </span>
            <span className="shrink-0 font-medium text-foreground tabular-nums">
              {segment.tokens.toLocaleString(locale)}
            </span>
          </div>
        ))}
        <div className="flex items-center justify-between gap-2 py-0.5">
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <span aria-hidden className="size-2 shrink-0 rounded-xs bg-muted-foreground/25" />
            <span className="truncate">{gt`Free space`}</span>
          </span>
          <span className={cn("shrink-0 font-medium tabular-nums", toneTextColor(budget.tone))}>
            {budget.remainingTokens.toLocaleString(locale)}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <span className="text-2xs font-medium text-muted-foreground">{gt`Window and limits`}</span>
        <InspectorRow
          label={gt`Effective prompt limit`}
          value={budget.promptLimit.toLocaleString(locale)}
        />
        <InspectorRow
          label={gt`Reply reserve`}
          value={
            hosted
              ? gt`${{ tokens: budget.responseReserve.toLocaleString(locale) }} (separate)`
              : budget.responseReserve.toLocaleString(locale)
          }
        />
        <InspectorRow
          label={gt`Pinned window`}
          value={budget.contextWindow.toLocaleString(locale)}
        />
        {budget.nativeMaxTokens !== null ? (
          <InspectorRow
            label={gt`Native maximum`}
            value={budget.nativeMaxTokens.toLocaleString(locale)}
          />
        ) : null}
        {budget.profile !== null ? (
          <InspectorRow label={gt`Context profile`} value={budget.profile} />
        ) : null}
        {budget.capSource !== null ? (
          <InspectorRow label={gt`Cap reason`} value={formatCapSourceLabel(budget.capSource, m)} />
        ) : null}
      </div>

      <CoralExclusionsList unsent={unsent} />
    </>
  );
}

function CoralExclusionsList({ unsent }: { readonly unsent: CoralPromptSpaceState["unsent"] }) {
  const gt = useGT();
  const items: string[] = [];

  if (unsent.exclusions.volatileInputs) {
    items.push(
      gt`Volatile inputs (Git status, file-change notices, tool results) are excluded until send.`,
    );
  }
  if (unsent.exclusions.unknownWrapper) {
    items.push(gt`Unknown 456code instruction wrapper overhead is not included.`);
  }
  if (unsent.exclusions.pendingAttachmentCount > 0) {
    const count = unsent.exclusions.pendingAttachmentCount;
    items.push(
      gt`${plural(
        { count },
        {
          one: part`${{ count }} pending attachment excluded from estimate.`,
          other: part`${{ count }} pending attachments excluded from estimate.`,
        },
      )}`,
    );
  }
  if (unsent.exclusions.hasContextRecords) {
    items.push(gt`Attached context chips and reply references are excluded from estimate.`);
  }

  if (items.length === 0) return null;

  return (
    <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5 text-2xs text-muted-foreground">
      <span className="font-medium">{gt`Not included in estimate`}</span>
      <ul className="flex list-disc flex-col gap-0.5 ps-4">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function CoralSpeedUsageTab({
  modelHeading,
  hosted,
  reportedRoute,
  inventory,
  promptSpace,
  lastReply,
  totals,
  cost,
  locale,
  onNavigateUsage,
}: {
  readonly modelHeading: ReturnType<typeof formatCoralModelHeading>;
  readonly hosted: boolean;
  readonly reportedRoute: string | null;
  readonly inventory: ServerProviderModelCoral | undefined;
  readonly promptSpace: CoralPromptSpaceState;
  readonly lastReply: ReturnType<typeof deriveCoralLastReply>;
  readonly totals: ReturnType<typeof deriveCoralSessionTotals>;
  readonly cost: ContextWindowSnapshot["cost"];
  readonly locale: string | undefined;
  readonly onNavigateUsage: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const route = coralServingRoute(modelHeading?.fullName, reportedRoute);
  const routeLabel =
    route.kind === "anthropic"
      ? gt`Anthropic API (hosted)`
      : route.kind === "openai"
        ? gt`OpenAI API (hosted)`
        : route.kind === "google"
          ? gt`Google API (hosted)`
          : route.kind === "reported" && route.label
            ? route.label
            : gt`Unknown`;

  const formatOptionalTotal = (value: number | null, partial: boolean) =>
    value === null ? "-" : `${value.toLocaleString(locale)}${partial ? "+" : ""}`;

  return (
    <>
      <div className="flex flex-col gap-1">
        <span className="text-2xs font-medium text-muted-foreground">{gt`Model`}</span>
        <div className="flex items-start justify-between gap-3 py-0.5">
          <span className="shrink-0 text-muted-foreground">{gt`Selected`}</span>
          <span className="min-w-0 text-end font-mono text-2xs text-foreground wrap-anywhere">
            {modelHeading?.fullName ?? "-"}
          </span>
        </div>
        <InspectorRow label={gt`Serving route`} value={routeLabel} />
        {!hosted ? (
          <>
            <InspectorRow
              label={gt`Residency`}
              value={
                inventory?.stale
                  ? gt`Stale`
                  : inventory?.loaded === undefined
                    ? gt`Unknown`
                    : inventory.loaded
                      ? gt`Loaded`
                      : gt`Not loaded`
              }
            />
            {inventory?.loaded && inventory.loadedWindow !== undefined && !inventory.stale ? (
              <InspectorRow
                label={gt`Loaded window`}
                value={inventory.loadedWindow.toLocaleString(locale)}
              />
            ) : null}
            {inventory?.loaded && inventory.vramBytes !== undefined && !inventory.stale ? (
              <InspectorRow
                label={gt`GPU allocation`}
                value={`${(inventory.vramBytes / 2 ** 30).toFixed(1)} GiB`}
              />
            ) : null}
            {promptSpace.budget !== null ? (
              <InspectorRow
                label={gt`Pinned window`}
                value={promptSpace.budget.contextWindow.toLocaleString(locale)}
              />
            ) : null}
          </>
        ) : null}
      </div>

      <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <span className="text-2xs font-medium text-muted-foreground">{gt`Last completed reply`}</span>
        {lastReply === null ? (
          <p className="text-2xs text-muted-foreground">
            {promptSpace.status === "not_current"
              ? promptUnavailableReason(promptSpace.status, m)
              : promptSpace.status === "legacy_fallback"
                ? gt`Older Coral session does not report reply timings.`
                : promptSpace.status === "model_mismatch"
                  ? gt`No completed reply timings for the selected model yet.`
                  : gt`No completed model reply recorded yet.`}
          </p>
        ) : (
          <>
            {lastReply.thinkingOmitted ? (
              <p className="text-2xs text-muted-foreground">{gt`Ollama rejected the Thinking setting. This reply used the model default.`}</p>
            ) : null}
            <InspectorRow
              label={gt`Generation speed`}
              value={
                lastReply.generationTokPerSec !== null
                  ? formatCoralTokenRate(lastReply.generationTokPerSec, locale)
                  : "-"
              }
              muted={lastReply.generationTokPerSec === null}
            />
            {lastReply.prefillTokPerSec !== null ? (
              <InspectorRow
                label={gt`Prefill speed`}
                value={formatCoralTokenRate(lastReply.prefillTokPerSec, locale)}
              />
            ) : null}
            {lastReply.firstTokenMs !== null ? (
              <InspectorRow
                label={gt`First token`}
                value={formatDuration(lastReply.firstTokenMs, m)}
              />
            ) : null}
            {lastReply.firstThinkingMs !== null ? (
              <InspectorRow
                label={gt`First reasoning`}
                value={formatDuration(lastReply.firstThinkingMs, m)}
              />
            ) : null}
            {lastReply.firstContentMs !== null ? (
              <InspectorRow
                label={gt`First answer`}
                value={formatDuration(lastReply.firstContentMs, m)}
              />
            ) : null}
            {!hosted && lastReply.loadMs !== null ? (
              <InspectorRow label={gt`Model load`} value={formatDuration(lastReply.loadMs, m)} />
            ) : null}
            {lastReply.promptEvalMs !== null ? (
              <InspectorRow
                label={gt`Prompt evaluation`}
                value={formatDuration(lastReply.promptEvalMs, m)}
              />
            ) : null}
            {lastReply.evalMs !== null ? (
              <InspectorRow label={gt`Generation`} value={formatDuration(lastReply.evalMs, m)} />
            ) : null}
            {lastReply.elapsedMs !== null ? (
              <InspectorRow label={gt`End-to-end`} value={formatDuration(lastReply.elapsedMs, m)} />
            ) : null}
          </>
        )}
      </div>

      <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <span className="text-2xs font-medium text-muted-foreground">{gt`Session totals (main agent)`}</span>
        <InspectorRow
          label={gt`Input tokens`}
          value={formatOptionalTotal(totals.inputTokens, totals.inputPartial)}
          muted={totals.inputTokens === null}
        />
        <InspectorRow
          label={gt`Cached input`}
          value={formatOptionalTotal(totals.cachedInputTokens, totals.cachePartial)}
          muted={totals.cachedInputTokens === null}
        />
        <InspectorRow
          label={gt`Cache read reuse`}
          value={
            totals.cacheHitRatio !== null
              ? formatPercent(totals.cacheHitRatio, 0, locale)
              : totals.inputTokens !== null && (totals.inputPartial || totals.cachePartial)
                ? gt`Incomplete coverage`
                : "-"
          }
          muted={totals.cacheHitRatio === null}
        />
        <InspectorRow
          label={gt`Output tokens`}
          value={formatOptionalTotal(totals.outputTokens, totals.outputPartial)}
          muted={totals.outputTokens === null}
        />
        {hosted && cost != null ? (
          <>
            <InspectorRow
              label={gt`Estimated cost`}
              value={formatCoralCostEstimate(cost, locale)}
            />
            <p className="text-2xs text-muted-foreground">
              {gt`Complete session estimate (${{ currency: cost.currency }}); may include helper calls outside main-agent tokens.`}
            </p>
          </>
        ) : null}
      </div>

      <div className="border-t border-border/60 pt-2">
        <Link
          to="/usage"
          onClick={() => {
            openCoralUsagePage();
            onNavigateUsage();
          }}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground/80 outline-none hover:text-foreground focus-visible:underline"
        >
          <span>{gt`Open usage`}</span>
          <ExternalLinkIcon className="size-3" aria-hidden />
        </Link>
      </div>
    </>
  );
}

function CoralHistoryTab({
  compactionHistory,
  compact,
  providerTurns,
  locale,
  m,
}: {
  readonly compactionHistory: readonly CoralHistoryCompactionItem[];
  readonly compact: CoralSessionUsageProps["coralCompact"];
  readonly providerTurns: readonly OrchestrationV2ProviderTurn[];
  readonly locale: string | undefined;
  readonly m: ReturnType<typeof useMessages>;
}) {
  const gt = useGT();

  const history = mergeCoralHistory(providerTurns, compactionHistory);
  const changes = history.changes.map(({ key, change: item }) => (
    <li key={key} className="flex flex-col gap-1 border-b border-border/60 py-2 last:border-0">
      <div className="flex justify-between gap-2">
        <span className="font-medium">{m(COMPACTION_KIND_LABEL[item.kind])}</span>
        <span className="text-muted-foreground">{m(COMPACTION_CAUSE_LABEL[item.cause])}</span>
      </div>
      {item.before !== undefined && item.after !== undefined ? (
        <span className="tabular-nums">{gt`~${{ before: item.before.toLocaleString(locale) }} to ~${{ after: item.after.toLocaleString(locale) }} tokens`}</span>
      ) : null}
      {item.kind === "pruned" || item.results || item.reasoning ? (
        <span>{gt`Tool results removed ${{ count: item.results ?? 0 }} · Reasoning blocks removed ${{ blocks: item.reasoning ?? 0 }}`}</span>
      ) : null}
      {item.removed ? <span>{gt`Messages removed ${{ count: item.removed }}`}</span> : null}
    </li>
  ));
  return (
    <>
      {compact ? (
        <Button
          size="sm"
          variant="outline"
          disabled={compact.disabled}
          onClick={compact.run}
        >{gt`Compact now`}</Button>
      ) : null}
      {changes.length ? <ul>{changes}</ul> : null}
      {history.compactions.length ? (
        <ul className="flex flex-col gap-2">
          {history.compactions.map((item) => (
            <li key={item.id} className="flex flex-col gap-1">
              <span>
                {gt`Compaction`} · {m(COMPACTION_STATUS_LABEL[item.status])}
              </span>
              {item.summary ? <span className="text-muted-foreground">{item.summary}</span> : null}
            </li>
          ))}
        </ul>
      ) : changes.length ? null : (
        <p className="text-muted-foreground">{gt`No recorded context changes in the loaded turns.`}</p>
      )}
    </>
  );
}

function InspectorRow({
  label,
  value,
  muted = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly muted?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span
        className={cn(
          "min-w-0 truncate text-end font-medium tabular-nums",
          muted ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {value}
      </span>
    </div>
  );
}

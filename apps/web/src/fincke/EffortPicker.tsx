// apps/web/src/fincke/EffortPicker.tsx
// composer effort chip whose popover picks a level by segments or slider, w/ fast mode & other options
import { formatFastModeStatus, resolveFastModeStatus } from "@t3tools/client-runtime/fast-mode";
import {
  buildTraitsTriggerDisplay,
  getDescriptorStringValue,
  getTraitSelectChange,
  isReasoningControl,
  replaceDescriptorCurrentValue,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type { ProviderOptionDescriptor, ProviderOptionSelection } from "@t3tools/contracts";
import {
  finckeEffortBarHeights,
  finckeEffortBars,
  isFinckeUltraEffort,
} from "@t3tools/shared/fincke-effort-scale";
import {
  buildProviderOptionSelectionsFromDescriptors,
  normalizeModelSlug,
} from "@t3tools/shared/model";
import { useMessages } from "gt-react";
// oxlint-disable-next-line t3code/no-sparkles-icon -- preserves the fork's approved ultra effort indicator
import { RotateCcwIcon, SparklesIcon, ZapIcon } from "lucide-react";
import { type ComponentProps, memo, type ReactNode, useRef, useState } from "react";

import { useComposerDraftStore } from "../composerDraftStore";
import { ComposerControl, ComposerControlIcon } from "../components/chat/ComposerControl";
import { useComposerMenuProps } from "../components/chat/composerEventScope";
import { getTraitsSectionVisibility, TraitsPicker } from "../components/chat/TraitsPicker";
import { useComposerMenuState } from "../components/chat/useComposerMenuState";
import { UltrafastIcon } from "../components/Icons";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { useClientSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { EffortSegments } from "./EffortSegments";
import { type EffortLevel, EffortSlider } from "./EffortSlider";

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;
type BooleanDescriptor = Extract<ProviderOptionDescriptor, { type: "boolean" }>;

// the chip's icon: one rising bar per ordinary level, lit up to the current one
function EffortBars(props: { count: number; filled: number; size: "sm" | "xs" }) {
  return (
    <span aria-hidden="true" data-slot="effort-bars" className="flex shrink-0 items-end gap-px">
      {finckeEffortBarHeights(props.count, props.size === "xs" ? 10 : 12).map((height, index) => (
        <span
          key={height}
          className={cn("w-0.5 rounded-full bg-current", index >= props.filled && "opacity-25")}
          style={{ height }}
        />
      ))}
    </span>
  );
}

// codex exposes speed as a service tier select; the bolt toggles standard <-> its fast tier
function codexSpeedTier(descriptor: SelectDescriptor | undefined) {
  if (!descriptor) return null;
  const fast =
    descriptor.options.find(({ label }) => label === "Fast") ??
    descriptor.options.find(({ label }) => label === "Ultrafast");
  const standard =
    descriptor.options.find(({ id }) => id === "default") ??
    descriptor.options.find(({ id }) => id !== fast?.id);
  return fast && standard ? { fast, standard } : null;
}

/**
 * Owned replacement for the composer's TraitsPicker (components/chat/TraitsPicker.tsx).
 * Models without a reasoning level, or whose catalog entry is missing, fall back to it.
 */
export const EffortPicker = memo(function EffortPicker(
  props: ComponentProps<typeof TraitsPicker> & {
    isComposerOwned?: boolean;
    // the chip resizes w/ its level name, so the popover hangs from the edge that stays put
    popupAlign?: "start" | "end";
    popupSide?: "top" | "bottom";
  },
) {
  const {
    provider,
    instanceId,
    models,
    model,
    promptUltrathink,
    onPromptEdit,
    modelOptions,
    reportedModelSelection,
    reportedFastMode,
    allowPromptInjectedEffort = true,
    planModeEnabled,
    triggerClassName,
    isComposerOwned,
    size = "sm",
    hidden = false,
    disabled = false,
  } = props;
  const composerMenuProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(hidden || disabled);
  const resolve = useMessages();
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const segmentRef = useRef<HTMLButtonElement | null>(null);
  const segmented = useClientSettings((settings) => settings.effortControl) === "segments";
  const setProviderModelOptions = useComposerDraftStore((store) => store.setProviderModelOptions);

  const selected = getTraitsSectionVisibility({
    provider,
    models,
    model,
    promptUltrathink,
    modelOptions,
    allowPromptInjectedEffort,
    planModeEnabled,
  });
  const reasoning = selected.selectDescriptors.find((descriptor) => isReasoningControl(descriptor));
  if (!selected.hasAnyControls) return null;
  if (selected.modelIsUnavailable || !reasoning || reasoning.options.length < 2) {
    return <TraitsPicker {...props} />;
  }

  const modelSelection =
    instanceId && model ? { instanceId, model, options: modelOptions ?? [] } : null;

  // same persistence path as TraitsMenuContent
  const updateModelOptions = (nextOptions: ReadonlyArray<ProviderOptionSelection> | undefined) => {
    if ("onModelOptionsChange" in props) {
      props.onModelOptionsChange(nextOptions);
      return;
    }
    const threadTarget = props.threadRef ?? ("draftId" in props ? props.draftId : undefined);
    if (!threadTarget) return;
    setProviderModelOptions(threadTarget, provider, nextOptions, {
      ...(instanceId ? { instanceId } : {}),
      model,
      persistSticky: true,
    });
  };
  const selectValue = (descriptor: SelectDescriptor, value: string) => {
    // whether a pick applies, and the options it writes, do not depend on the prompt text
    const change = getTraitSelectChange(selected, descriptor, "", value);
    if (!change) return;
    onPromptEdit?.(
      (prompt) => getTraitSelectChange(selected, descriptor, prompt, value)?.prompt ?? prompt,
    );
    if ("modelOptions" in change) updateModelOptions(change.modelOptions);
  };
  const setBoolean = (descriptor: BooleanDescriptor, value: boolean) => {
    updateModelOptions(
      buildProviderOptionSelectionsFromDescriptors(
        replaceDescriptorCurrentValue(selected.descriptors, descriptor.id, value),
      ),
    );
  };

  const isPrimary = reasoning.id === selected.primarySelectDescriptor?.id;
  const levelLocked = isPrimary && selected.ultrathinkInBodyText;
  const levels: ReadonlyArray<EffortLevel> = selectableProviderOptionChoices(reasoning).map(
    (option) => ({
      id: option.id,
      label: option.label,
      description: option.description,
      isDefault: option.isDefault,
      ultra: isFinckeUltraEffort(option.id),
    }),
  );
  const currentValue =
    isPrimary && selected.ultrathinkPromptControlled
      ? "ultrathink"
      : getDescriptorStringValue(reasoning, modelSelection, reportedModelSelection);
  const defaultIndex = Math.max(
    0,
    levels.findIndex((level) => level.isDefault),
  );
  const currentIndex = levels.findIndex((level) => level.id === currentValue);
  // a reported value outside the catalog sits on the default stop
  const levelIndex = currentIndex >= 0 ? currentIndex : defaultIndex;
  const level = levels[levelIndex];
  const shownLevel = levels[previewIndex ?? levelIndex] ?? level;
  const commitLevel = (index: number) => {
    const next = levels[index];
    if (next) selectValue(reasoning, next.id);
  };

  const fastMode = selected.fastModeDescriptor;
  const serviceTier =
    provider === "codex"
      ? selected.selectDescriptors.find((descriptor) => descriptor.id === "serviceTier")
      : undefined;
  const speedTier = codexSpeedTier(serviceTier);
  const serviceTierValue = serviceTier ? getDescriptorStringValue(serviceTier) : null;
  // codex names its speed tiers by label, the same way buildTraitsTriggerDisplay reads them
  const serviceTierLabel = serviceTier?.options.find(({ id }) => id === serviceTierValue)?.label;
  const ultrafastOn = fastMode === null && serviceTierLabel === "Ultrafast";
  const fastOn = fastMode
    ? fastMode.currentValue === true
    : speedTier !== null && (serviceTierLabel === "Fast" || ultrafastOn);
  // the bolt lights for the speed that is running, not the one asked for
  const fastStatus = fastMode
    ? resolveFastModeStatus(fastMode, reportedFastMode)
    : fastOn
      ? "on"
      : "off";
  const fastNote = formatFastModeStatus(fastStatus, reportedFastMode, resolve);
  const toggleFast =
    fastMode !== null
      ? () => setBoolean(fastMode, !fastOn)
      : speedTier && serviceTier
        ? () => selectValue(serviceTier, fastOn ? speedTier.standard.id : speedTier.fast.id)
        : null;

  // everything the old menu offered beyond the level & the bolt stays reachable as rows
  const selectRows = selected.selectDescriptors.filter(
    (descriptor) =>
      descriptor.id !== reasoning.id &&
      !(descriptor === serviceTier && speedTier !== null && descriptor.options.length <= 2),
  );
  const booleanRows = selected.booleanDescriptors.filter(
    (descriptor) => descriptor.id !== "fastMode",
  );

  const { label: triggerLabel } = buildTraitsTriggerDisplay({
    descriptors: selected.descriptors,
    primarySelectDescriptorId: selected.primarySelectDescriptor?.id ?? null,
    ultrathinkPromptControlled: selected.ultrathinkPromptControlled,
    modelSelection,
    reportedModelSelection,
    reportedFastMode,
  });
  const modelName =
    models.find((candidate) => candidate.slug === normalizeModelSlug(model, provider))?.name ??
    model;
  const isCodexStyle = provider === "codex";
  const chipUltra = level?.ultra === true;
  const bars = finckeEffortBars(
    levels.map((option) => option.id),
    level?.id,
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next && !disabled);
        if (!next) setPreviewIndex(null);
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <ComposerControl
                  disabled={disabled}
                  aria-label={triggerLabel}
                  data-composer-shortcut={isComposerOwned ? "composer.effort" : undefined}
                  data-effort-ultra={chipUltra ? "" : undefined}
                  data-effort-level={level?.id}
                  size={size}
                  className={cn(
                    isCodexStyle
                      ? "min-w-0 max-w-40 shrink justify-start overflow-hidden whitespace-nowrap sm:max-w-48"
                      : "shrink-0 whitespace-nowrap",
                    triggerClassName,
                  )}
                />
              }
            />
          }
        >
          <span className={cn("flex min-w-0 items-center", size === "xs" ? "gap-1" : "gap-1.5")}>
            {fastOn ? (
              <ComposerControlIcon
                icon={ultrafastOn ? UltrafastIcon : ZapIcon}
                size={size}
                className={
                  fastStatus === "on"
                    ? "fill-current text-(--fincke-yellow,var(--warning))"
                    : "text-muted-foreground opacity-60"
                }
              />
            ) : null}
            {/* ultra levels sit above the scale, so they keep their sparkle */}
            {chipUltra ? (
              <ComposerControlIcon icon={SparklesIcon} size={size} className="text-current" />
            ) : (
              <EffortBars count={bars.count} filled={bars.filled} size={size} />
            )}
            <span data-composer-control-label className="min-w-0 truncate text-start">
              {level?.label ?? triggerLabel}
            </span>
          </span>
        </TooltipTrigger>
        <TooltipPopup side="top">
          {fastNote === null ? triggerLabel : `${triggerLabel} · ${fastNote}`}
        </TooltipPopup>
      </Tooltip>
      <PopoverPopup
        {...(isComposerOwned ? composerMenuProps : {})}
        side={props.popupSide ?? "top"}
        align={props.popupAlign ?? "start"}
        width="md"
        padding="compact"
        initialFocus={levelLocked ? true : segmented ? segmentRef : trackRef}
      >
        {/* reusing the chip's level attribute gives the panel the chip's level tint */}
        <div
          data-slot="effort-panel"
          data-effort-level={shownLevel?.id}
          className="flex flex-col gap-3 py-1"
        >
          <div className="flex items-center gap-2">
            {toggleFast ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      data-slot="effort-fast"
                      data-fast-status={fastStatus}
                      aria-pressed={fastOn}
                      aria-label={fastNote ?? "Fast mode"}
                      onClick={toggleFast}
                    />
                  }
                >
                  <ZapIcon aria-hidden="true" className="size-4" />
                </TooltipTrigger>
                <TooltipPopup side="top">{fastNote ?? "Fast mode"}</TooltipPopup>
              </Tooltip>
            ) : (
              <span aria-hidden="true" className="size-7 shrink-0" />
            )}
            <div className="min-w-0 flex-1 text-center leading-tight">
              {/* segments already name every level, so only the slider needs the readout */}
              {segmented ? null : (
                <div
                  key={shownLevel?.id}
                  data-slot="effort-level"
                  className="truncate font-semibold"
                  data-ultra={shownLevel?.ultra ? "" : undefined}
                  data-preview={
                    previewIndex !== null && previewIndex !== levelIndex ? "" : undefined
                  }
                >
                  {shownLevel?.label}
                </div>
              )}
              <div className="truncate text-muted-foreground text-xs">{modelName}</div>
            </div>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label="Reset to default"
                    disabled={levelLocked || levelIndex === defaultIndex}
                    onClick={() => {
                      const defaultLevel = levels[defaultIndex];
                      if (defaultLevel) selectValue(reasoning, defaultLevel.id);
                    }}
                  />
                }
              >
                <RotateCcwIcon />
              </TooltipTrigger>
              <TooltipPopup side="top">Reset to default</TooltipPopup>
            </Tooltip>
          </div>
          {segmented ? (
            <EffortSegments
              levels={levels}
              index={levelIndex}
              label={reasoning.label}
              disabled={levelLocked}
              currentRef={segmentRef}
              onCommit={commitLevel}
            />
          ) : (
            <EffortSlider
              key={`${instanceId ?? provider}:${model}:${reasoning.id}`}
              levels={levels}
              index={levelIndex}
              label={reasoning.label}
              disabled={levelLocked}
              trackRef={trackRef}
              onCommit={commitLevel}
              onPreviewChange={setPreviewIndex}
            />
          )}
          {levelLocked ? (
            <p className="text-center text-muted-foreground text-xs">
              Your prompt contains &quot;ultrathink&quot; in the text. Remove it to change this
              option.
            </p>
          ) : null}
          {selectRows.length > 0 || booleanRows.length > 0 ? (
            <div className="flex flex-col gap-1.5 border-t pt-2.5">
              {selectRows.map((descriptor) => (
                <OptionRow key={descriptor.id} label={descriptor.label}>
                  <SelectOptionControl
                    descriptor={descriptor}
                    value={getDescriptorStringValue(
                      descriptor,
                      modelSelection,
                      reportedModelSelection,
                    )}
                    onChange={(value) => selectValue(descriptor, value)}
                  />
                </OptionRow>
              ))}
              {booleanRows.map((descriptor) => (
                <OptionRow key={descriptor.id} label={descriptor.label}>
                  <ToggleGroup
                    aria-label={descriptor.label}
                    value={[descriptor.currentValue === true ? "on" : "off"]}
                    onValueChange={(values) => {
                      const next = values[0];
                      if (next !== undefined) setBoolean(descriptor, next === "on");
                    }}
                  >
                    <Toggle value="on">On</Toggle>
                    <Toggle value="off">Off</Toggle>
                  </ToggleGroup>
                </OptionRow>
              ))}
            </div>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
});

function OptionRow(props: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3">
      <span className="min-w-0 truncate text-muted-foreground text-xs">{props.label}</span>
      {props.children}
    </div>
  );
}

// short choices read best as segments; longer lists (agents, many tiers) collapse to a select
function SelectOptionControl(props: {
  descriptor: SelectDescriptor;
  value: string | null;
  onChange: (value: string) => void;
}) {
  const options = selectableProviderOptionChoices(props.descriptor);
  if (options.length <= 3) {
    return (
      <ToggleGroup
        aria-label={props.descriptor.label}
        value={props.value === null ? [] : [props.value]}
        onValueChange={(values) => {
          const next = values[0];
          if (next !== undefined) props.onChange(next);
        }}
      >
        {options.map((option) => (
          <Tooltip key={option.id}>
            <TooltipTrigger render={<Toggle value={option.id} />}>{option.label}</TooltipTrigger>
            {option.description ? (
              <TooltipPopup side="top">{option.description}</TooltipPopup>
            ) : null}
          </Tooltip>
        ))}
      </ToggleGroup>
    );
  }
  const current = options.find((option) => option.id === props.value);
  return (
    <div className="w-40 shrink-0">
      <Select
        value={props.value ?? ""}
        onValueChange={(value) => {
          if (typeof value === "string" && value.length > 0) props.onChange(value);
        }}
      >
        <SelectTrigger size="xs" aria-label={props.descriptor.label}>
          <SelectValue>{current?.label ?? props.value ?? ""}</SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

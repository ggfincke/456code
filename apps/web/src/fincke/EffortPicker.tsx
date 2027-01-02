// apps/web/src/fincke/EffortPicker.tsx
// composer effort chip whose popover picks a level by segments or slider, w/ fast mode & other options
import { formatFastModeStatus, resolveFastModeStatus } from "@456code/client-runtime/fast-mode";
import {
  buildTraitsTriggerDisplay,
  getDescriptorStringValue,
  getTraitSelectChange,
  isReasoningControl,
  replaceDescriptorCurrentValue,
  selectableProviderOptionChoices,
} from "@456code/client-runtime/model-traits";
import type { ProviderOptionDescriptor, ProviderOptionSelection } from "@456code/contracts/model";
import { isFinckeUltraEffort } from "@456code/shared/fincke-effort-scale";
import {
  buildProviderOptionSelectionsFromDescriptors,
  DEFAULT_VARIANT_CHOICE_ID,
} from "@456code/shared/model";
import { msg, T, useMessages } from "gt-react";
import { BrainIcon, ZapIcon } from "lucide-react";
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
import { Switch } from "../components/ui/switch";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { useClientSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { EffortIcon, EffortSegments } from "./EffortSegments";
import { type EffortLevel, EffortSlider } from "./EffortSlider";

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;
type BooleanDescriptor = Extract<ProviderOptionDescriptor, { type: "boolean" }>;

// only a binary speed choice fits the switch
function codexSpeedTier(descriptor: SelectDescriptor | undefined) {
  if (!descriptor || descriptor.options.length !== 2) return null;
  const fast = descriptor.options.find(({ label }) => label === "Fast" || label === "Ultrafast");
  const standard = descriptor.options.find(({ id }) => id === "default");
  return fast && standard ? { fast, standard } : null;
}

/**
 * Owned replacement for the composer's TraitsPicker (components/chat/TraitsPicker.tsx).
 * Models without a reasoning level, or whose catalog entry is missing, fall back to it.
 */
export const EffortPicker = memo(function EffortPicker(
  props: ComponentProps<typeof TraitsPicker> & {
    isComposerOwned?: boolean;
    showLabel?: boolean;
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
  const prefersSegments = useClientSettings((settings) => settings.effortControl) === "segments";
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
  const choices = reasoning ? selectableProviderOptionChoices(reasoning) : [];
  if (selected.modelIsUnavailable || !reasoning || choices.length < 2) {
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
    if ("onDraftModelOptionsChange" in props) {
      props.onDraftModelOptionsChange?.();
    }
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
  // opencode's default sends no variant, even when a specific level is marked as inferred
  const defaultLevel =
    choices.find((option) => option.id === DEFAULT_VARIANT_CHOICE_ID) ??
    choices.find((option) => option.isDefault);
  const levels: ReadonlyArray<EffortLevel> = choices.map((option) => ({
    ...option,
    isDefault: option === defaultLevel,
    ultra: isFinckeUltraEffort(option.id),
  }));
  const promptControlled = isPrimary && selected.ultrathinkPromptControlled;
  const currentValue = promptControlled
    ? "ultrathink"
    : getDescriptorStringValue(reasoning, modelSelection, reportedModelSelection);
  const levelIndex = levels.findIndex((option) => option.id === currentValue);
  const level = levels[levelIndex];
  // a slider needs a real stop, which prompt-only and unreported values lack
  const segmented = prefersSegments || !level;
  const shownLevel = levels[previewIndex ?? levelIndex] ?? level;
  const closeCard = () => {
    setOpen(false);
    setPreviewIndex(null);
  };
  const commitLevel = (index: number) => {
    const next = levels[index];
    if (next) selectValue(reasoning, next.id);
  };

  const fastMode = selected.fastModeDescriptor;
  const serviceTier =
    provider === "codex"
      ? selected.selectDescriptors.find((descriptor) => descriptor.id === "serviceTier")
      : undefined;
  const speedTier = fastMode ? null : codexSpeedTier(serviceTier);
  const serviceTierValue = serviceTier ? getDescriptorStringValue(serviceTier) : null;
  // codex names its speed tiers by label, the same way buildTraitsTriggerDisplay reads them
  const serviceTierLabel = serviceTier?.options.find(({ id }) => id === serviceTierValue)?.label;
  const ultrafastOn = fastMode === null && serviceTierLabel === "Ultrafast";
  const fastOn = fastMode
    ? fastMode.currentValue === true
    : serviceTierLabel === "Fast" || ultrafastOn;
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
      !(descriptor === serviceTier && speedTier !== null) &&
      !(
        descriptor.id === "cyberAccessProgram" &&
        descriptor.options.length === 1 &&
        descriptor.options[0]?.id === "standard"
      ),
  );
  const booleanRows = selected.booleanDescriptors.filter(
    (descriptor) => descriptor.id !== "fastMode",
  );

  const { label: traitsLabel } = buildTraitsTriggerDisplay({
    descriptors: selected.descriptors,
    primarySelectDescriptorId: selected.primarySelectDescriptor?.id ?? null,
    ultrathinkPromptControlled: selected.ultrathinkPromptControlled,
    modelSelection,
    reportedModelSelection,
    reportedFastMode,
  });
  const isCodexStyle = provider === "codex";
  const effortLabel = promptControlled ? "Ultrathink" : (level?.label ?? reasoning.label);
  const triggerLabel = traitsLabel || effortLabel;
  const speedLabel =
    speedTier?.fast.label === "Ultrafast" ? speedTier.fast.label : resolve(msg("Fast mode"));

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
                  data-effort-level={currentValue ?? undefined}
                  size={size}
                  className={cn(
                    isCodexStyle
                      ? "min-w-0 max-w-40 shrink justify-start overflow-hidden whitespace-nowrap sm:max-w-48"
                      : "max-w-full shrink-0 whitespace-nowrap",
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
            <EffortIcon levels={levels} id={currentValue} size={size} />
            {props.showLabel !== false && (
              <span data-composer-control-label className="min-w-0 truncate text-start">
                {effortLabel}
              </span>
            )}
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
        width={segmented ? "auto" : "md"}
        className={
          segmented
            ? "w-max min-w-[min(20rem,100vw-2rem)] max-w-[min(34rem,100vw-2rem)]"
            : undefined
        }
        padding="compact"
        initialFocus={levelLocked || !level ? true : segmented ? segmentRef : trackRef}
      >
        {/* reusing the chip's level attribute gives the panel the chip's level tint */}
        <div
          data-slot="effort-panel"
          data-effort-level={shownLevel?.id}
          className="flex flex-col gap-3 py-1"
        >
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1 sm:gap-x-2">
            <div className="flex min-w-0 flex-1 items-center gap-2 font-medium text-xs sm:text-sm">
              <BrainIcon
                aria-hidden="true"
                className="hidden size-4 shrink-0 text-muted-foreground sm:block"
              />
              {segmented ? (
                <span className="wrap-anywhere">
                  {reasoning.label === "Reasoning" ? <T>Reasoning effort</T> : reasoning.label}
                </span>
              ) : (
                <span
                  key={shownLevel?.id}
                  data-slot="effort-level"
                  className="wrap-anywhere font-semibold"
                  data-ultra={shownLevel?.ultra ? "" : undefined}
                  data-preview={
                    previewIndex !== null && previewIndex !== levelIndex ? "" : undefined
                  }
                >
                  {shownLevel?.label}
                </span>
              )}
            </div>
            {defaultLevel ? (
              <Button
                size="compact"
                variant="ghost-muted"
                aria-label="Reset to default"
                aria-description={defaultLevel.label}
                disabled={levelLocked || currentValue === defaultLevel.id}
                onClick={() => selectValue(reasoning, defaultLevel.id)}
              >
                <T>Reset</T>
              </Button>
            ) : null}
            {toggleFast ? (
              <label className="flex cursor-pointer items-center gap-1.5 border-l pl-2 text-muted-foreground text-xs sm:pl-3">
                <ZapIcon
                  aria-hidden="true"
                  className={cn(
                    "hidden size-3.5 sm:block",
                    fastStatus === "on" && "text-(--fincke-yellow,var(--warning))",
                  )}
                />
                {speedLabel}
                <Switch
                  size="sm"
                  checked={fastOn}
                  onCheckedChange={toggleFast}
                  aria-label={speedLabel}
                  aria-description={fastNote ?? undefined}
                />
              </label>
            ) : null}
          </div>
          {fastNote ? <p className="text-muted-foreground text-xs">{fastNote}</p> : null}
          {segmented ? (
            <EffortSegments
              levels={levels}
              index={levelIndex}
              label={reasoning.label}
              disabled={levelLocked}
              currentRef={segmentRef}
              onCommit={commitLevel}
              onEscape={closeCard}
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
                    onEscape={closeCard}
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
  onEscape: () => void;
}) {
  const options = selectableProviderOptionChoices(props.descriptor);
  if (options.length <= 3 && options.every((option) => option.label.length <= 8)) {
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
          <Tooltip
            key={option.id}
            onOpenChange={(open, { reason }) => {
              if (!open && reason === "escape-key") props.onEscape();
            }}
          >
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

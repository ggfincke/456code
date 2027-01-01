// apps/web/src/components/chat/ComposerFooterControls.tsx
// model, permissions, plan mode and send controls in the composer footer
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import type { ProviderInteractionMode, RuntimeMode } from "@456code/contracts/providerPolicy";
import { createModelSelection, normalizeSelectionOptions } from "@456code/shared/model";
import { BotIcon, PencilRulerIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { type ComponentProps, memo, use, useId, useRef, useState } from "react";

import { EffortPicker } from "../../fincke/EffortPicker";
import type { PlanFanOut } from "../../fincke/PlanImplementButtons";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import { ComposerControl, ComposerControlIcon } from "./ComposerControl";
import { focusRequestedPermission, useComposerMenuProps } from "./composerEventScope";
import { ComposerPrimaryActions, type ComposerStopHandle } from "./ComposerPrimaryActions";
import { resolveModelPickerSelectedModel } from "./ModelPickerContent";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { rememberedModelOptions } from "./useComposerSelection";
import { resolveRuntimeModeOption } from "./runtimeModeConfig";
import { useComposerMenuState } from "./useComposerMenuState";
import {
  RuntimeModeLimitsTargetContext,
  useProviderRuntimeModeLimits,
} from "../../state/runtimeModeLimits";

export type RuntimeModeOption = ReturnType<typeof resolveRuntimeModeOption>;
export const ComposerFooterModeControls = memo(function ComposerFooterModeControls(props: {
  showInteractionModeToggle: boolean;
  interactionMode: ProviderInteractionMode;
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  size?: "sm" | "xs";
  hidden?: boolean;
  /** How the permissions chip shows: hidden while the thread matches the user's default. */
  accessDisplay?: "label" | "icon" | "hidden";
  /** Draw the icon in the label color, not muted (the mode differs from the user's default). */
  emphasized?: boolean;
  onToggleInteractionMode: () => void;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const size = props.size ?? "sm";
  const accessDisplay = props.accessDisplay ?? "label";
  const composerFloatingLayerProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(props.hidden);
  const permissionsChipRef = useRef<HTMLButtonElement>(null);
  const runtimeModeOption =
    props.runtimeModeOptions.find((option) => option.mode === props.runtimeMode) ??
    resolveRuntimeModeOption("approval-required", messages);
  const RuntimeModeIcon = runtimeModeOption.icon;
  const interactionModeTooltip =
    props.interactionMode === "plan"
      ? gt`Plan mode. Click to return to Build mode`
      : gt`Build mode. Click to enter Plan mode`;

  const interactionModeToggle = props.showInteractionModeToggle ? (
    <Tooltip>
      <TooltipTrigger
        render={
          <ComposerControl
            size={size}
            className="shrink-0 whitespace-nowrap"
            aria-pressed={props.interactionMode === "plan"}
            type="button"
            onClick={props.onToggleInteractionMode}
            aria-label={interactionModeTooltip}
          />
        }
      >
        <span
          className={cn(
            "inline-flex shrink-0 items-center justify-center",
            size === "xs" ? "size-4 sm:size-3" : "size-4 sm:size-4.5",
          )}
        >
          {props.interactionMode === "plan" ? (
            <ComposerControlIcon
              icon={PencilRulerIcon}
              size={size}
              className="text-current opacity-100"
            />
          ) : (
            <ComposerControlIcon
              icon={BotIcon}
              size={size}
              opticalSize={size === "xs" ? "default" : "large"}
            />
          )}
        </span>
        <span data-composer-control-label className="inline-grid text-start">
          <span
            className={cn(
              "col-start-1 row-start-1",
              props.interactionMode !== "plan" && "invisible",
            )}
            aria-hidden={props.interactionMode !== "plan" || undefined}
          >
            {gt`Plan`}
          </span>
          <span
            className={cn(
              "col-start-1 row-start-1",
              props.interactionMode === "plan" && "invisible",
            )}
            aria-hidden={props.interactionMode === "plan" || undefined}
          >
            {gt`Build`}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipPopup side="top">{interactionModeTooltip}</TooltipPopup>
    </Tooltip>
  ) : null;

  // The chip opens the same Permissions toggle used in the model picker and the overflow menu.
  const permissionsTooltip = gt`Permissions: ${{ mode: runtimeModeOption.label }}. ${{ description: runtimeModeOption.description }}`;
  const permissionsChip = (
    <Menu
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) =>
        focusRequestedPermission(isOpen, permissionsChipRef.current)
      }
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <ComposerControl
                  ref={permissionsChipRef}
                  data-composer-shortcut="composer.mode"
                  size={size}
                  // Mirrors the model trigger's trailing pe-1 so the gaps on both sides of the chip match.
                  className="ps-1.5"
                  aria-label={gt`Permissions: ${{ mode: runtimeModeOption.label }}`}
                />
              }
            />
          }
        >
          <ComposerControlIcon
            icon={RuntimeModeIcon}
            size={size}
            // Match the label, not full foreground: the chip's presence already marks the mode.
            {...(props.emphasized ? { className: "text-current" } : {})}
          />
          <span
            data-composer-control-label
            className={accessDisplay === "icon" ? "sr-only" : undefined}
          >
            {runtimeModeOption.label}
          </span>
        </TooltipTrigger>
        <TooltipPopup side="top">{permissionsTooltip}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="start" {...composerFloatingLayerProps}>
        <ComposerPermissionsSection
          runtimeMode={props.runtimeMode}
          runtimeModeOptions={props.runtimeModeOptions}
          onRuntimeModeChange={props.onRuntimeModeChange}
        />
      </MenuPopup>
    </Menu>
  );

  return (
    <>
      {accessDisplay === "hidden" ? null : permissionsChip}
      {interactionModeToggle}
    </>
  );
});

/**
 * Permission modes as one horizontal toggle, with the shown mode named below.
 * Each segment is a real menu radio item, so arrow keys reach it from the rest of the menu
 * and a pick closes the menu. Lives inside a Menu: the permissions chip, the model picker,
 * or the overflow menu.
 */
export function ComposerPermissionsSection(props: {
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  // Hover or keyboard focus previews a mode's name and description before a pick.
  const [previewMode, setPreviewMode] = useState<RuntimeMode | null>(null);
  const shownMode = previewMode ?? props.runtimeMode;
  const shown =
    props.runtimeModeOptions.find((option) => option.mode === shownMode) ??
    resolveRuntimeModeOption("approval-required", messages);
  const descriptionId = useId();
  // Mounted only while a picker is open, so this asks the server again each time one opens.
  useProviderRuntimeModeLimits(use(RuntimeModeLimitsTargetContext), "picker");
  return (
    <div data-composer-permissions className="grid w-72 gap-1.5 px-2 py-1.5">
      <div className="font-medium text-muted-foreground text-xs">
        <T>Permissions</T>
      </div>
      <MenuPrimitive.RadioGroup
        aria-label={gt`Permissions`}
        value={props.runtimeMode}
        onValueChange={(value: RuntimeMode) => {
          if (value !== props.runtimeMode) props.onRuntimeModeChange(value);
        }}
        className="flex rounded-lg bg-input/40 p-0.5 pointer-coarse:grid pointer-coarse:grid-cols-2 pointer-coarse:gap-1 pointer-coarse:p-1"
        // Menus navigate with Up/Down only; the row reads horizontally, so Left/Right move too.
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
          );
          const index = items.findIndex(
            (item) => item === event.currentTarget.ownerDocument.activeElement,
          );
          const next = items[index + (event.key === "ArrowRight" ? 1 : -1)];
          if (index < 0 || !next) return;
          event.preventDefault();
          event.stopPropagation();
          next.focus();
        }}
      >
        {props.runtimeModeOptions.map((option) => {
          const OptionIcon = option.icon;
          return (
            <MenuPrimitive.RadioItem
              key={option.mode}
              value={option.mode}
              disabled={option.disabledReason !== undefined}
              label={option.label}
              aria-label={option.label}
              aria-describedby={`${descriptionId}-${option.mode}`}
              closeOnClick
              onPointerEnter={() => setPreviewMode(option.mode)}
              onPointerLeave={() => setPreviewMode(null)}
              onFocus={() => setPreviewMode(option.mode)}
              onBlur={() => setPreviewMode(null)}
              className="flex h-6 flex-1 cursor-pointer items-center justify-center text-muted-foreground outline-none first:rounded-l-md last:rounded-r-md pointer-coarse:h-auto pointer-coarse:min-h-9 pointer-coarse:justify-start pointer-coarse:gap-1.5 pointer-coarse:rounded-md pointer-coarse:px-2 pointer-coarse:py-1.5 data-disabled:cursor-not-allowed data-disabled:opacity-40 data-checked:bg-input/72 data-checked:text-foreground data-highlighted:text-foreground not-data-checked:data-highlighted:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset forced-colors:data-checked:outline-2 forced-colors:data-checked:outline-solid forced-colors:data-checked:-outline-offset-2"
            >
              <OptionIcon aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="hidden truncate text-xs font-medium pointer-coarse:inline">
                {option.label}
              </span>
            </MenuPrimitive.RadioItem>
          );
        })}
      </MenuPrimitive.RadioGroup>
      {/* Static per-mode descriptions for screen readers; the preview below is visual only. */}
      {props.runtimeModeOptions.map((option) => (
        <span key={option.mode} id={`${descriptionId}-${option.mode}`} className="sr-only">
          {option.disabledReason ?? option.description}
        </span>
      ))}
      <div className="grid gap-0.5" aria-hidden="true">
        <span
          className={
            shownMode === props.runtimeMode
              ? "text-foreground text-sm"
              : "text-muted-foreground text-sm"
          }
        >
          {shown.label}
        </span>
        {/* Two lines reserved so the menu does not shift while you preview modes. */}
        <span className="min-h-8 text-muted-foreground text-xs leading-4">
          {shown.disabledReason ?? shown.description}
        </span>
      </div>
    </div>
  );
}

export const ComposerFooterPrimaryActions = memo(function ComposerFooterPrimaryActions(props: {
  canOperateThread: boolean;
  isPreparingWorktree: boolean;
  isRunning: boolean;
  canInterrupt: boolean;
  runId: string | null;
  followUpBehavior: "queue" | "steer";
  canSteer: boolean;
  alternateShortcutLabel: string | null;
  stopShortcutLabel?: string | null;
  showPlanFollowUpPrompt: boolean;
  planFanOut: PlanFanOut | null;
  draftFansOutPlan: boolean;
  promptHasText: boolean;
  isSendBusy: boolean;
  isSendHeld?: boolean;
  sendDisabledReason: string | null;
  isEnvironmentUnavailable: boolean;
  hasSendableContent: boolean;
  canResume: boolean;
  preserveComposerFocusOnPointerDown?: boolean;
  isEditingQueuedMessage: boolean;
  onSubmitMessage: React.MouseEventHandler<HTMLButtonElement>;
  onSubmitAlternate: () => void;
  onResume: () => void;
  onInterrupt: () => void;
  onFanOutPlan: () => void;
  stopRef: React.Ref<ComposerStopHandle | null>;
  compactBeforeSendTokens: number | null;
  hideCompactToggle: boolean;
  keepFullHistory: boolean;
  onToggleKeepFullHistory: () => void;
}) {
  return (
    <>
      <ComposerPrimaryActions
        canOperateThread={props.canOperateThread}
        isRunning={props.isRunning}
        canInterrupt={props.canInterrupt}
        runId={props.runId}
        followUpBehavior={props.followUpBehavior}
        canSteer={props.canSteer}
        alternateShortcutLabel={props.alternateShortcutLabel}
        stopShortcutLabel={props.stopShortcutLabel ?? null}
        showPlanFollowUpPrompt={props.showPlanFollowUpPrompt}
        planFanOut={props.planFanOut}
        draftFansOutPlan={props.draftFansOutPlan}
        promptHasText={props.promptHasText}
        isSendBusy={props.isSendBusy}
        isSendHeld={props.isSendHeld ?? false}
        sendDisabledReason={props.sendDisabledReason}
        isEnvironmentUnavailable={props.isEnvironmentUnavailable}
        isPreparingWorktree={props.isPreparingWorktree}
        hasSendableContent={props.hasSendableContent}
        canResume={props.canResume}
        preserveComposerFocusOnPointerDown={props.preserveComposerFocusOnPointerDown ?? false}
        isEditingQueuedMessage={props.isEditingQueuedMessage}
        onSubmitMessage={props.onSubmitMessage}
        onSubmitAlternate={props.onSubmitAlternate}
        onResume={props.onResume}
        onInterrupt={props.onInterrupt}
        onFanOutPlan={props.onFanOutPlan}
        stopRef={props.stopRef}
        compactBeforeSendTokens={props.compactBeforeSendTokens}
        hideCompactToggle={props.hideCompactToggle}
        keepFullHistory={props.keepFullHistory}
        onToggleKeepFullHistory={props.onToggleKeepFullHistory}
      />
    </>
  );
});

/**
 * The composer's model picker. It owns the single- and multi-model selection
 * handlers so they are cached against the selection state, not rebuilt on
 * every ChatComposer render.
 */
export function ComposerModelPicker({
  multipleModelsEnabled,
  multipleModelSelections,
  onMultipleModelSelectionsChange,
  selectedModelSelection,
  onProviderModelSelect,
  planModeEnabled = false,
  ...pickerProps
}: Omit<
  ComponentProps<typeof ProviderModelPicker>,
  "selectedModels" | "onToggleModel" | "onInstanceModelChange" | "renderModelTrailing"
> & {
  readonly multipleModelsEnabled: boolean;
  readonly multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  readonly onMultipleModelSelectionsChange: (
    selections: ReadonlyArray<ModelSelection> | null,
  ) => void;
  readonly selectedModelSelection: ModelSelection;
  readonly planModeEnabled?: boolean;
  readonly onProviderModelSelect: (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { focusComposer?: boolean; modelOptions?: ModelSelection["options"] },
  ) => void;
}) {
  const { instanceEntries, modelOptionsByInstance } = pickerProps;
  const resolveSelectionSlug = (selection: ModelSelection) => {
    const entry = instanceEntries.find(
      (candidate) => candidate.instanceId === selection.instanceId,
    );
    const resolvedModel = resolveModelPickerSelectedModel({
      driverKind: entry?.driverKind,
      model: selection.model,
      options: modelOptionsByInstance?.get(selection.instanceId) ?? [],
    });
    return resolvedModel?.slug ?? selection.model;
  };
  const toggleModel = (instanceId: ProviderInstanceId, model: string) => {
    const current = multipleModelSelections ?? [selectedModelSelection];
    const entry = instanceEntries.find((candidate) => candidate.instanceId === instanceId);
    const matchesModel = (selection: ModelSelection) =>
      selection.instanceId === instanceId && resolveSelectionSlug(selection) === model;
    const exists = current.some(matchesModel);
    const next = exists
      ? current.filter((selection) => !matchesModel(selection))
      : [
          ...current,
          normalizeSelectionOptions(
            createModelSelection(instanceId, model, rememberedModelOptions(instanceId, model)),
            entry?.driverKind,
            entry?.models.find((candidate) => candidate.slug === model)?.capabilities,
          ),
        ];
    if (next.length > 1) {
      onMultipleModelSelectionsChange(next);
    } else {
      onMultipleModelSelectionsChange(null);
      const remaining = next[0] ?? selectedModelSelection;
      onProviderModelSelect(remaining.instanceId, remaining.model, {
        focusComposer: false,
        modelOptions: remaining.options,
      });
    }
  };
  const renderModelTrailing =
    multipleModelsEnabled && multipleModelSelections !== null && multipleModelSelections.length > 1
      ? (instanceId: ProviderInstanceId, slug: string) => {
          const pick = multipleModelSelections.find(
            (selection) =>
              selection.instanceId === instanceId && resolveSelectionSlug(selection) === slug,
          );
          const entry = instanceEntries.find((candidate) => candidate.instanceId === instanceId);
          if (!pick || !entry) return null;
          return (
            <EffortPicker
              provider={entry.driverKind}
              instanceId={instanceId}
              models={entry.models}
              model={pick.model}
              promptUltrathink="none"
              allowPromptInjectedEffort={false}
              modelOptions={pick.options}
              onModelOptionsChange={(nextOptions) => {
                const updatedPick = normalizeSelectionOptions(
                  createModelSelection(pick.instanceId, pick.model, nextOptions),
                  entry.driverKind,
                  entry.models.find((candidate) => candidate.slug === pick.model)?.capabilities,
                );
                onMultipleModelSelectionsChange(
                  multipleModelSelections.map((selection) =>
                    selection === pick ? updatedPick : selection,
                  ),
                );
                if (
                  pick.instanceId === selectedModelSelection.instanceId &&
                  resolveSelectionSlug(pick) === resolveSelectionSlug(selectedModelSelection)
                ) {
                  onProviderModelSelect(pick.instanceId, pick.model, {
                    focusComposer: false,
                    modelOptions: updatedPick.options,
                  });
                }
              }}
              planModeEnabled={planModeEnabled}
              popupAlign="end"
            />
          );
        }
      : undefined;
  return (
    <ProviderModelPicker
      {...pickerProps}
      {...(multipleModelsEnabled
        ? {
            ...(multipleModelSelections !== null
              ? { selectedModels: multipleModelSelections }
              : {}),
            ...(renderModelTrailing ? { renderModelTrailing } : {}),
            onToggleModel: toggleModel,
          }
        : {})}
      onInstanceModelChange={(instanceId, model) => {
        onMultipleModelSelectionsChange(null);
        onProviderModelSelect(instanceId, model);
      }}
    />
  );
}

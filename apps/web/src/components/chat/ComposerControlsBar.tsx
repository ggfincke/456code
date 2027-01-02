import type { ChatComposerProps } from "./ChatComposer";
import type { PromptUltrathink } from "./TraitsPicker";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { type AppModelOption } from "../../modelSelection";
import { RegistryContext } from "@effect/atom-react";
import { canonicalizeCoralModelSelection } from "@456code/shared/coralModelSettings";
import { createModelSelection, normalizeSelectionOptions } from "@456code/shared/model";
import { getLocale, useGT, useMessages } from "gt-react";
import { CircleAlertIcon } from "lucide-react";
import { useContext } from "react";
import { useComposerDraftStore } from "../../composerDraftStore";
import { environmentThreadDetails } from "../../state/threads";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  formatCoralModelFitWarning,
  getCoralModelFitMismatch,
} from "@456code/client-runtime/state/coral-model-fit";
import { CompactComposerControlsMenu } from "./CompactComposerControlsMenu";
import { ComposerControl } from "./ComposerControl";
import {
  ComposerFooterModeControls,
  ComposerModelPicker,
  type RuntimeModeOption,
} from "./ComposerFooterControls";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ProviderOptionSelection } from "@456code/contracts/model";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { ProviderDriverKind, ProviderInstanceId } from "@456code/contracts/providerInstance";
import type { ProviderInteractionMode, RuntimeMode } from "@456code/contracts/providerPolicy";
import type { ServerProvider } from "@456code/contracts/server";
import type { EffortDisplay } from "@456code/contracts/settings";

import { cn } from "~/lib/utils";
import { resolveComposerTraitsInput } from "./composerProviderState";
import { useApplyThreadModelPick } from "./useApplyThreadModelPick";
import { useStableCallback } from "../../hooks/useStableCallback";
import { ComposerPickerFooter } from "./ComposerModelEffort";
import { EffortPicker } from "../../fincke/EffortPicker";
import type { useComposerProviderModel } from "./useComposerProviderModel";
import { ComposerLimitIndicator } from "../../fincke/ComposerLimitIndicator";
import { resolveComposerControlsOwnership } from "./composerControlsOwnership";

/**
 * The composer footer controls: the model picker (which also holds permissions), the effort
 * picker, mode controls and the overflow menu for blocks that do not fit. Rendered in the
 * expanded footer or the resting controls host.
 */
// The model trigger stays filled while its popup is open.
const MODEL_TRIGGER_STATES = "data-popup-open:bg-accent data-popup-open:text-foreground";
// fincke: effort sits a word space after the model, so its states brighten text, not a box
const TEXT_CONTROL_STATES =
  "hover:bg-transparent data-pressed:bg-transparent data-popup-open:bg-transparent data-pressed:text-foreground data-popup-open:text-foreground";

export function ComposerControlsBar(props: {
  environmentId: EnvironmentId;
  workspaceCwd: string | null;
  routeKind: ChatComposerProps["routeKind"];
  routeThreadRef: ChatComposerProps["routeThreadRef"];
  draftId: ChatComposerProps["draftId"];
  selectedProvider: ProviderDriverKind;
  selectedInstanceId: ProviderInstanceId;
  selectedModel: string;
  selectedProviderModels: ServerProvider["models"];
  composerModelOptions: ReturnType<typeof useComposerProviderModel>["composerModelOptions"];
  reportedModelSelection: ChatComposerProps["reportedModelSelection"];
  reportedFastMode: ChatComposerProps["reportedFastMode"];
  promptUltrathink: PromptUltrathink;
  onPromptEdit: (edit: (prompt: string) => string) => void;
  planModeEnabled: boolean;
  planModeUiEnabled: boolean;
  effortDisplay: EffortDisplay;
  interactionMode: ProviderInteractionMode;
  compatibleRuntimeMode: RuntimeMode;
  defaultRuntimeMode: RuntimeMode | undefined;
  compatibleRuntimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  toggleInteractionMode: () => void;
  handleRuntimeModeChange: (mode: RuntimeMode) => void;
  composerControlsCollapsed: boolean;
  composerControlsHidden: boolean;
  restingHiddenBlockCount: number;
  iconOnlyBlockCount: number;
  showProviderUnavailable: boolean;
  providerSetupInstanceId: ProviderInstanceId | undefined;
  onOpenProviderSetup: ChatComposerProps["onOpenProviderSetup"];
  onAddProvider: (() => void) | undefined;
  providerCatalogPending: boolean;
  isSendBusy: boolean;
  multipleModelsEnabled: boolean;
  multipleModelSelections: ChatComposerProps["multipleModelSelections"];
  onMultipleModelSelectionsChange: ChatComposerProps["onMultipleModelSelectionsChange"];
  selectedModelSelection: ModelSelection;
  onProviderModelSelect: ChatComposerProps["onProviderModelSelect"];
  activeThreadModelSelection: ChatComposerProps["activeThreadModelSelection"];
  selectedModelForPickerWithCustomFallback: string;
  lockedProvider: ChatComposerProps["lockedProvider"];
  lockedContinuationGroupKey: string | null;
  providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  keybindings: ChatComposerProps["keybindings"];
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>;
  terminalOpen: boolean;
  modelPickerOpen: boolean;
  onModelPickerOpenChange: (open: boolean) => void;
  modelPickerIconClassName: string | undefined;
  getModelDisabledReason: ChatComposerProps["getModelDisabledReason"];
}) {
  const {
    environmentId,
    routeKind,
    routeThreadRef,
    draftId,
    selectedProvider,
    selectedInstanceId,
    selectedModel,
    selectedProviderModels,
    composerModelOptions,
    reportedModelSelection,
    reportedFastMode,
    promptUltrathink,
    onPromptEdit,
    planModeEnabled,
    planModeUiEnabled,
    interactionMode,
    compatibleRuntimeMode,
    defaultRuntimeMode,
    compatibleRuntimeModeOptions,
    toggleInteractionMode,
    handleRuntimeModeChange,
    composerControlsCollapsed,
    composerControlsHidden,
    restingHiddenBlockCount: measuredHiddenBlockCount,
    iconOnlyBlockCount,
    showProviderUnavailable,
    providerSetupInstanceId,
    onOpenProviderSetup,
    onAddProvider,
    providerCatalogPending,
    isSendBusy,
    multipleModelsEnabled,
    multipleModelSelections,
    onMultipleModelSelectionsChange,
    selectedModelSelection,
    onProviderModelSelect,
    activeThreadModelSelection,
    selectedModelForPickerWithCustomFallback,
    lockedProvider,
    lockedContinuationGroupKey,
    providerInstanceEntries,
    keybindings,
    modelOptionsByInstance,
    terminalOpen,
    modelPickerOpen,
    onModelPickerOpenChange,
    modelPickerIconClassName,
    getModelDisabledReason,
  } = props;
  const accessMatchesDefault = compatibleRuntimeMode === defaultRuntimeMode;
  const {
    showModeBlock,
    hiddenBlockCount: restingHiddenBlockCount,
    hiddenBlockIds: hiddenRestingBlockIds,
    overflowShowsPermissions,
    pickerOwnsModeShortcut,
  } = resolveComposerControlsOwnership({
    // fincke: the permissions chip always shows, so the effort slider row never shifts
    matchesDefault: false,
    planModeUiEnabled,
    collapsed: composerControlsCollapsed,
    measuredHiddenBlockCount,
  });
  const controlSize = composerControlsCollapsed ? "xs" : "sm";
  const gt = useGT();
  const messages = useMessages();
  const registry = useContext(RegistryContext);
  const applyThreadModelPick = useApplyThreadModelPick();
  const applyRouteThreadModelPick = useStableCallback(() => applyThreadModelPick(routeThreadRef));
  const handleCoralModelOptionsChange = (
    nextOptions: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => {
    const candidateSelection = canonicalizeCoralModelSelection(
      createModelSelection(selectedInstanceId, selectedModel, nextOptions),
    );
    const provider = providerInstanceEntries.find(
      (entry) => entry.instanceId === selectedInstanceId,
    )?.snapshot;
    const projection = registry.get(
      environmentThreadDetails.threadAtom(routeThreadRef),
    )?.projection;
    const mismatch = getCoralModelFitMismatch({
      provider,
      cwd: props.workspaceCwd,
      projection,
      currentSelection: selectedModelSelection,
      targetSelection: candidateSelection,
      isIdle: !isSendBusy,
    });
    if (mismatch !== null) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          ...formatCoralModelFitWarning(mismatch, messages, getLocale()),
        }),
      );
      return;
    }
    useComposerDraftStore
      .getState()
      .setProviderModelOptions(routeThreadRef, selectedProvider, nextOptions, {
        instanceId: selectedInstanceId,
        model: selectedModel,
        persistSticky: true,
      });
    void applyRouteThreadModelPick();
  };
  const handleCoralModelOptionsChangeStable = useStableCallback(handleCoralModelOptionsChange);
  const handleMultiModelPrimaryOptionsChange = (
    nextOptions: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => {
    const target = routeKind === "draft" && draftId ? draftId : routeThreadRef;
    useComposerDraftStore
      .getState()
      .setProviderModelOptions(target, selectedProvider, nextOptions, {
        instanceId: selectedInstanceId,
        model: selectedModel,
        persistSticky: true,
      });
    if (multipleModelSelections !== null) {
      const entry = providerInstanceEntries.find(
        (candidate) => candidate.instanceId === selectedInstanceId,
      );
      onMultipleModelSelectionsChange(
        multipleModelSelections.map((selection) =>
          selection.instanceId === selectedInstanceId && selection.model === selectedModel
            ? normalizeSelectionOptions(
                createModelSelection(selection.instanceId, selection.model, nextOptions),
                entry?.driverKind,
                entry?.models.find((candidate) => candidate.slug === selection.model)?.capabilities,
              )
            : selection,
        ),
      );
    }
  };
  const handleMultiModelPrimaryOptionsChangeStable = useStableCallback(
    handleMultiModelPrimaryOptionsChange,
  );
  const rawTraitsInput = resolveComposerTraitsInput({
    provider: selectedProvider,
    instanceId: selectedInstanceId,
    ...(routeKind === "server"
      ? { threadRef: routeThreadRef, onDraftModelOptionsChange: applyRouteThreadModelPick }
      : {}),
    ...(routeKind === "draft" && draftId ? { draftId } : {}),
    model: selectedModel,
    models: selectedProviderModels,
    modelOptions: composerModelOptions?.[selectedInstanceId],
    reportedModelSelection,
    reportedFastMode,
    promptUltrathink,
    onPromptEdit,
    planModeEnabled,
  });
  const traitsInput =
    rawTraitsInput && !("onModelOptionsChange" in rawTraitsInput)
      ? selectedProvider === "coral" && routeKind === "server"
        ? (() => {
            const {
              threadRef: _threadRef,
              draftId: _draftId,
              onDraftModelOptionsChange: _onDraftModelOptionsChange,
              ...rest
            } = rawTraitsInput;
            return {
              ...rest,
              onModelOptionsChange: handleCoralModelOptionsChangeStable,
            };
          })()
        : multipleModelSelections !== null
          ? (() => {
              const {
                threadRef: _threadRef,
                draftId: _draftId,
                onDraftModelOptionsChange: _onDraftModelOptionsChange,
                ...rest
              } = rawTraitsInput;
              return {
                ...rest,
                onModelOptionsChange: handleMultiModelPrimaryOptionsChangeStable,
              };
            })()
          : rawTraitsInput
      : rawTraitsInput;
  const restingBlockDefs = showModeBlock
    ? [
        {
          id: "mode",
          content: (
            <ComposerFooterModeControls
              showInteractionModeToggle={planModeUiEnabled}
              interactionMode={interactionMode}
              runtimeMode={compatibleRuntimeMode}
              runtimeModeOptions={compatibleRuntimeModeOptions}
              size={controlSize}
              hidden={composerControlsHidden || restingHiddenBlockCount > 0}
              // fincke: icon only, so switching modes never shifts the row; the tooltip names it
              accessDisplay="icon"
              emphasized={!accessMatchesDefault}
              onToggleInteractionMode={toggleInteractionMode}
              onRuntimeModeChange={handleRuntimeModeChange}
            />
          ),
        },
      ]
    : [];
  // Its own element, so typing (which rebuilds the controls around it) leaves it cached.
  const composerModelPicker = (
    <ComposerModelPicker
      environmentId={environmentId}
      workspaceCwd={props.workspaceCwd}
      compact={false}
      isComposerOwned
      // The trigger grows away from this edge when its model or effort label changes.
      popupAlign={composerControlsCollapsed ? "start" : "end"}
      disabled={providerCatalogPending || isSendBusy}
      multipleModelsEnabled={multipleModelsEnabled}
      multipleModelSelections={multipleModelSelections}
      onMultipleModelSelectionsChange={onMultipleModelSelectionsChange}
      selectedModelSelection={selectedModelSelection}
      planModeEnabled={planModeEnabled}
      onProviderModelSelect={onProviderModelSelect}
      activeInstanceId={
        providerCatalogPending
          ? (activeThreadModelSelection?.instanceId ?? selectedInstanceId)
          : selectedInstanceId
      }
      model={
        providerCatalogPending
          ? (activeThreadModelSelection?.model ?? selectedModelForPickerWithCustomFallback)
          : selectedModelForPickerWithCustomFallback
      }
      lockedProvider={lockedProvider}
      lockedContinuationGroupKey={lockedContinuationGroupKey}
      instanceEntries={providerInstanceEntries}
      keybindings={keybindings}
      modelOptionsByInstance={modelOptionsByInstance}
      size={controlSize}
      triggerClassName={cn(
        "group/model-trigger",
        MODEL_TRIGGER_STATES,
        composerControlsCollapsed ? "min-w-13 shrink" : "min-w-13",
      )}
      {...(pickerOwnsModeShortcut ? { triggerShortcuts: "composer.mode" } : {})}
      footer={
        <ComposerPickerFooter
          traits={null}
          runtimeMode={compatibleRuntimeMode}
          runtimeModeOptions={compatibleRuntimeModeOptions}
          onRuntimeModeChange={handleRuntimeModeChange}
        />
      }
      terminalOpen={terminalOpen}
      open={modelPickerOpen}
      instanceIndicatorBackground={
        composerControlsCollapsed
          ? "color-mix(in srgb, var(--chat-composer-glass-surface) var(--glass-opacity), transparent)"
          : "var(--contrast-input)"
      }
      {...(modelPickerIconClassName
        ? { activeProviderIconClassName: modelPickerIconClassName }
        : {})}
      onOpenChange={onModelPickerOpenChange}
      getModelDisabledReason={getModelDisabledReason}
      onOpenProviderSetup={onOpenProviderSetup}
      {...(onAddProvider ? { onAddProvider } : {})}
    />
  );
  return showProviderUnavailable ? (
    <ComposerControl
      type="button"
      disabled={!providerSetupInstanceId}
      onClick={() => {
        if (providerSetupInstanceId) {
          onOpenProviderSetup(providerSetupInstanceId);
        }
      }}
      data-chat-provider-unavailable="true"
      className="shrink-0"
    >
      <CircleAlertIcon className="size-4" />
      {providerSetupInstanceId ? gt`Open provider settings` : gt`No provider available`}
    </ComposerControl>
  ) : (
    <>
      {composerModelPicker}
      {traitsInput ? (
        <EffortPicker
          {...traitsInput}
          isComposerOwned
          showLabel={props.effortDisplay === "label"}
          popupAlign={composerControlsCollapsed ? "start" : "end"}
          // fincke: a new thread's headline sits right above the composer, so open downward there
          popupSide={routeKind === "draft" ? "bottom" : "top"}
          size={controlSize}
          hidden={composerControlsHidden}
          triggerClassName={cn("px-1.5", TEXT_CONTROL_STATES)}
        />
      ) : null}
      <ComposerLimitIndicator
        environmentId={environmentId}
        instanceId={selectedInstanceId}
        model={selectedModel}
        instanceEntries={providerInstanceEntries}
      />

      <>
        {restingBlockDefs.map((def, index) => {
          const hidden = index >= restingBlockDefs.length - restingHiddenBlockCount;
          return (
            <div
              key={def.id}
              data-resting-block={def.id}
              data-composer-block-icon-only={
                index >= restingBlockDefs.length - iconOnlyBlockCount ? "true" : "false"
              }
              aria-hidden={hidden || undefined}
              inert={hidden || undefined}
              className={cn(
                "flex w-max min-w-max shrink-0 items-center gap-1",
                hidden && "pointer-events-none invisible absolute",
                index >= restingBlockDefs.length - iconOnlyBlockCount &&
                  "[&_[data-composer-control-label]]:pointer-events-none [&_[data-composer-control-label]]:invisible [&_[data-composer-control-label]]:absolute [&_[data-composer-control-label]]:w-max [&_[data-composer-control-label]]:max-w-none [&_[data-composer-control-compact-icon]]:[visibility:inherit] [&_[data-composer-control-compact-icon]]:relative",
              )}
            >
              {def.content}
            </div>
          );
        })}
        <div
          data-resting-controls-overflow
          aria-hidden={hiddenRestingBlockIds.length === 0 || undefined}
          inert={hiddenRestingBlockIds.length === 0 || undefined}
          className={cn(
            "min-w-0 shrink-0",
            hiddenRestingBlockIds.length === 0 && "pointer-events-none invisible absolute",
          )}
        >
          <CompactComposerControlsMenu
            interactionMode={interactionMode}
            runtimeMode={compatibleRuntimeMode}
            runtimeModeOptions={compatibleRuntimeModeOptions}
            size={controlSize}
            hidden={composerControlsHidden || hiddenRestingBlockIds.length === 0}
            showInteractionModeToggle={planModeUiEnabled && hiddenRestingBlockIds.length > 0}
            // Permissions join the overflow only when their normal home is in it.
            showPermissions={overflowShowsPermissions}
            onToggleInteractionMode={toggleInteractionMode}
            onRuntimeModeChange={handleRuntimeModeChange}
          />
        </div>
      </>
    </>
  );
}

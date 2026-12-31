// apps/web/src/fincke/CrossCheckPicker.tsx
// the model picker a cross-check opens: picking a model forks the thread & sends right away
import { carryCrossCheckEffort, type CrossCheckPick } from "@456code/client-runtime/cross-check";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ResolvedKeybindingsConfig } from "@456code/contracts/keybindings";
import { ModelSelection } from "@456code/contracts/modelSelection";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import type { RuntimeMode } from "@456code/contracts/providerPolicy";
import { createModelSelection } from "@456code/shared/model";
import * as Schema from "effect/Schema";
import { SearchCheckIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { composerFloatingLayerProps } from "../components/chat/composerEventScope";
import { ComposerPickerFooter } from "../components/chat/ComposerModelEffort";
import {
  ModelPickerContent,
  resolveModelPickerSelectedModel,
} from "../components/chat/ModelPickerContent";
import {
  resolveCompatibleRuntimeMode,
  resolveRuntimeModeOptions,
} from "../components/chat/runtimeModeConfig";
import { Popover, PopoverPopup } from "../components/ui/popover";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useManagedPolicy } from "../state/managedPolicy";
import type { AppModelOption } from "../modelSelection";
import type { ProviderInstanceEntry } from "../providerInstances";
import { getProviderModelCapabilities } from "../providerModels";
import { cn } from "../lib/utils";
import { EffortPicker } from "./EffortPicker";
import { SLASH_MENU_KIND_NAME_CLASS } from "./slashMenu";

export interface CrossCheckPickerTarget {
  /** Null checks the thread up to its last finished turn. */
  readonly run: CrossCheckPick["run"];
  readonly anchor: Element | null;
}

interface CrossCheckPickerProps {
  environmentId: EnvironmentId;
  workspaceCwd: string | null;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>;
  keybindings: ResolvedKeybindingsConfig;
  terminalOpen: boolean;
  planModeEnabled: boolean;
  threadSelection: ModelSelection;
  threadRuntimeMode: RuntimeMode;
  onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
  getModelDisabledReason: (instanceId: ProviderInstanceId, model: string) => string | null;
  onPick: (pick: CrossCheckPick) => void;
}

// per device, like the composer's other picker memory
const ModelSelectionOrNull = Schema.NullOr(ModelSelection);
const LAST_CHECKER_STORAGE_KEY = "t3code:cross-check-model:v1";

export function CrossCheckPicker(
  props: CrossCheckPickerProps & {
    target: CrossCheckPickerTarget | null;
    onClose: () => void;
  },
) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const { target, onClose, ...panel } = props;
  return (
    <Popover
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <PopoverPopup
        {...composerFloatingLayerProps}
        anchor={target?.anchor ?? null}
        side="top"
        align={target?.run ? "start" : "end"}
        className="before:hidden"
        padding="none"
        initialFocus={searchInputRef}
        touchBackdrop
      >
        {target ? (
          <CrossCheckPickerPanel
            {...panel}
            run={target.run}
            searchInputRef={searchInputRef}
            onClose={onClose}
          />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

function CrossCheckPickerPanel(
  props: CrossCheckPickerProps & {
    run: CrossCheckPick["run"];
    searchInputRef: React.RefObject<HTMLInputElement | null>;
    onClose: () => void;
  },
) {
  const gt = useGT();
  const messages = useMessages();
  const managedPolicy = useManagedPolicy(props.environmentId);
  const [lastChecker, setLastChecker] = useLocalStorage(
    LAST_CHECKER_STORAGE_KEY,
    null,
    ModelSelectionOrNull,
  );
  const entryOf = (instanceId: ProviderInstanceId) =>
    props.instanceEntries.find((entry) => entry.instanceId === instanceId);
  const offered = (selection: ModelSelection) =>
    props.modelOptionsByInstance
      .get(selection.instanceId)
      ?.some((option) => option.slug === selection.model && !option.isUnavailable) === true;
  const [selection, setSelection] = useState(() =>
    lastChecker && offered(lastChecker) ? lastChecker : props.threadSelection,
  );
  const [runtimeMode, setRuntimeMode] = useState(props.threadRuntimeMode);

  const entry = entryOf(selection.instanceId);
  const modesFor = (instanceId: ProviderInstanceId) =>
    resolveCompatibleRuntimeMode(runtimeMode, entryOf(instanceId)?.snapshot.supportedRuntimeModes);
  const shownModes = modesFor(selection.instanceId);
  const modelOf = (instanceId: ProviderInstanceId, model: string) => {
    const candidate = entryOf(instanceId);
    return candidate
      ? {
          instanceId,
          model,
          capabilities: getProviderModelCapabilities(
            candidate.models,
            model,
            candidate.driverKind,
            props.planModeEnabled,
          ),
        }
      : null;
  };
  const pick = (instanceId: ProviderInstanceId, model: string) => {
    const from = modelOf(selection.instanceId, selection.model);
    const to = modelOf(instanceId, model);
    const options =
      instanceId === selection.instanceId && model === selection.model
        ? selection.options
        : from && to
          ? carryCrossCheckEffort({ ...from, options: selection.options }, to)
          : undefined;
    const modelSelection = createModelSelection(instanceId, model, options);
    setLastChecker(modelSelection);
    props.onClose();
    props.onPick({ run: props.run, modelSelection, runtimeMode: modesFor(instanceId).mode });
  };
  const matches = (other: ModelSelection | null, instanceId: ProviderInstanceId, slug: string) =>
    other !== null &&
    other.instanceId === instanceId &&
    (resolveModelPickerSelectedModel({
      driverKind: entryOf(instanceId)?.driverKind,
      model: other.model,
      options: props.modelOptionsByInstance.get(instanceId) ?? [],
    })?.slug ?? other.model) === slug;
  const note = (instanceId: ProviderInstanceId, slug: string) => {
    if (matches(lastChecker, instanceId, slug)) return gt`last used`;
    if (matches(props.threadSelection, instanceId, slug)) return gt`this thread`;
    // Coral gets no app tools, so it cannot read what the fork's history left out
    return entryOf(instanceId)?.driverKind === "coral" ? gt`partial history` : null;
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2.5 text-sm font-medium">
        <SearchCheckIcon
          aria-hidden="true"
          className={cn("size-4", SLASH_MENU_KIND_NAME_CLASS.command)}
        />
        <T>Cross-check with</T>
      </div>
      <ModelPickerContent
        searchInputRef={props.searchInputRef}
        environmentId={props.environmentId}
        workspaceCwd={props.workspaceCwd}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        lockedProvider={null}
        instanceEntries={props.instanceEntries}
        keybindings={props.keybindings}
        modelOptionsByInstance={props.modelOptionsByInstance}
        terminalOpen={props.terminalOpen}
        onRequestClose={props.onClose}
        onOpenProviderSetup={props.onOpenProviderSetup}
        getModelDisabledReason={props.getModelDisabledReason}
        getModelNote={note}
        onInstanceModelChange={pick}
      />
      <ComposerPickerFooter
        traits={null}
        leading={
          entry ? (
            <EffortPicker
              provider={entry.driverKind}
              instanceId={selection.instanceId}
              models={entry.models}
              model={selection.model}
              promptUltrathink="none"
              allowPromptInjectedEffort={false}
              modelOptions={selection.options}
              onModelOptionsChange={(options) =>
                setSelection(createModelSelection(selection.instanceId, selection.model, options))
              }
              planModeEnabled={props.planModeEnabled}
              popupAlign="end"
            />
          ) : null
        }
        runtimeMode={shownModes.mode}
        runtimeModeOptions={resolveRuntimeModeOptions(shownModes.modes, managedPolicy, messages)}
        onRuntimeModeChange={setRuntimeMode}
      />
    </div>
  );
}

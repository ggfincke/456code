// apps/web/src/fincke/ConsultationPicker.tsx
// picks the models a `/consult` or `/debate` asks; confirming sends the draft in this thread
import {
  consultationMinimum,
  sameParticipant,
  toggleParticipant,
} from "@456code/client-runtime/consultation";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ResolvedKeybindingsConfig } from "@456code/contracts/keybindings";
import { ModelSelection } from "@456code/contracts/modelSelection";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import { createModelSelection } from "@456code/shared/model";
import * as Schema from "effect/Schema";
import { MessagesSquareIcon, XIcon } from "lucide-react";
import { plural, part, useGT } from "gt-react";
import { useRef, useState } from "react";

import { composerFloatingLayerProps } from "../components/chat/composerEventScope";
import {
  ModelPickerContent,
  resolveModelPickerSelectedModel,
} from "../components/chat/ModelPickerContent";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup } from "../components/ui/popover";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import type { AppModelOption } from "../modelSelection";
import type { ProviderInstanceEntry } from "../providerInstances";
import { cn } from "../lib/utils";
import { EffortPicker } from "./EffortPicker";
import { SLASH_MENU_KIND_NAME_CLASS } from "./slashMenu";

export type ConsultationPickerMode = "consult" | "debate";

export interface ConsultationPickerTarget {
  readonly mode: ConsultationPickerMode;
  readonly missing?: ReadonlyArray<string>;
  readonly seed: ReadonlyArray<ModelSelection>;
  readonly anchor: Element | null;
}

export interface ConsultationPick {
  readonly mode: ConsultationPickerMode;
  readonly participants: ReadonlyArray<ModelSelection>;
}

interface ConsultationPickerProps {
  environmentId: EnvironmentId;
  workspaceCwd: string | null;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>;
  keybindings: ResolvedKeybindingsConfig;
  terminalOpen: boolean;
  planModeEnabled: boolean;
  threadSelection: ModelSelection;
  onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
  onPick: (pick: ConsultationPick) => void;
}

// per device & per mode, so a debate panel doesn't overwrite the usual consult pick
const ParticipantList = Schema.Array(ModelSelection);
const LAST_PICK_STORAGE_KEY: Record<ConsultationPickerMode, string> = {
  consult: "t3code:consult-models:v1",
  debate: "t3code:debate-models:v1",
};

export function rememberConsultationPick(pick: ConsultationPick) {
  writeLocalStorageValue(LAST_PICK_STORAGE_KEY[pick.mode], pick.participants, [], ParticipantList);
}

/** Keeps the selections whose model this environment still offers. */
export function offeredParticipants(
  selections: ReadonlyArray<ModelSelection>,
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>,
): ModelSelection[] {
  return selections.filter(
    (selection) =>
      modelOptionsByInstance
        .get(selection.instanceId)
        ?.some((option) => option.slug === selection.model && !option.isUnavailable) === true,
  );
}

export function ConsultationPicker(
  props: ConsultationPickerProps & {
    target: ConsultationPickerTarget | null;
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
        align="end"
        className="before:hidden"
        padding="none"
        initialFocus={searchInputRef}
        touchBackdrop
      >
        {target ? (
          <ConsultationPickerPanel
            // switching mode while open starts from that mode's seed
            key={target.mode}
            {...panel}
            mode={target.mode}
            seed={target.seed}
            missing={target.missing ?? []}
            searchInputRef={searchInputRef}
            onClose={onClose}
          />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

function ConsultationPickerPanel(
  props: ConsultationPickerProps & {
    mode: ConsultationPickerMode;
    seed: ReadonlyArray<ModelSelection>;
    missing: ReadonlyArray<string>;
    searchInputRef: React.RefObject<HTMLInputElement | null>;
    onClose: () => void;
  },
) {
  const gt = useGT();
  const [selected, setSelected] = useState<ReadonlyArray<ModelSelection>>(() => {
    if (props.seed.length > 0 || props.missing.length > 0) return props.seed;
    const lastPick = readLocalStorageValue(LAST_PICK_STORAGE_KEY[props.mode], [], ParticipantList);
    return offeredParticipants(lastPick, props.modelOptionsByInstance);
  });
  const minimum = consultationMinimum(props.mode);
  const entryOf = (instanceId: ProviderInstanceId) =>
    props.instanceEntries.find((entry) => entry.instanceId === instanceId);
  // the picker lists canonical slugs; a selection may hold an alias of one
  const rowSlug = (selection: ModelSelection) =>
    resolveModelPickerSelectedModel({
      driverKind: entryOf(selection.instanceId)?.driverKind,
      model: selection.model,
      options: props.modelOptionsByInstance.get(selection.instanceId) ?? [],
    })?.slug ?? selection.model;
  const selectedAt = (instanceId: ProviderInstanceId, slug: string) =>
    selected.find(
      (selection) => selection.instanceId === instanceId && rowSlug(selection) === slug,
    );
  const toggle = (instanceId: ProviderInstanceId, model: string) => {
    const existing = selectedAt(instanceId, model);
    setSelected((current) =>
      toggleParticipant(current, existing ?? createModelSelection(instanceId, model)),
    );
  };
  const setOptions = (pick: ModelSelection, options: ModelSelection["options"]) =>
    setSelected((current) =>
      current.map((selection) =>
        sameParticipant(selection, pick)
          ? createModelSelection(selection.instanceId, selection.model, options)
          : selection,
      ),
    );
  const confirm = () => {
    if (selected.length < minimum) return;
    rememberConsultationPick({ mode: props.mode, participants: selected });
    props.onClose();
    props.onPick({ mode: props.mode, participants: selected });
  };
  const note = (instanceId: ProviderInstanceId, slug: string) =>
    props.threadSelection.instanceId === instanceId && rowSlug(props.threadSelection) === slug
      ? gt`this thread`
      : null;
  const trailing = (instanceId: ProviderInstanceId, slug: string) => {
    const pick = selectedAt(instanceId, slug);
    const entry = entryOf(instanceId);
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
        onModelOptionsChange={(options) => setOptions(pick, options)}
        planModeEnabled={props.planModeEnabled}
        popupAlign="end"
      />
    );
  };
  const count = selected.length;

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 border-b border-border/70 py-1.5 ps-3 pe-1.5 text-sm font-medium">
        <MessagesSquareIcon
          aria-hidden="true"
          className={cn("size-4", SLASH_MENU_KIND_NAME_CLASS.command)}
        />
        <span className="flex-1">
          {props.mode === "debate" ? gt`Debate with` : gt`Consult with`}
        </span>
        <Button
          size="icon-xs"
          variant="ghost"
          onClick={props.onClose}
          aria-label={gt({ context: "verb, closes the model picker" })`Close`}
        >
          <XIcon />
        </Button>
      </div>
      {props.missing.length > 0 ? (
        <p role="status" className="max-w-sm break-words px-3 py-2 text-xs text-muted-foreground">
          {gt`Unavailable or ambiguous models: ${{ models: props.missing.join(", ") }}`}
        </p>
      ) : null}
      <ModelPickerContent
        searchInputRef={props.searchInputRef}
        environmentId={props.environmentId}
        workspaceCwd={props.workspaceCwd}
        activeInstanceId={props.threadSelection.instanceId}
        model={props.threadSelection.model}
        selectedModels={selected}
        onToggleModel={toggle}
        onInstanceModelChange={toggle}
        checkboxRows
        renderModelTrailing={trailing}
        lockedProvider={null}
        instanceEntries={props.instanceEntries}
        keybindings={props.keybindings}
        modelOptionsByInstance={props.modelOptionsByInstance}
        terminalOpen={props.terminalOpen}
        onRequestClose={props.onClose}
        onOpenProviderSetup={props.onOpenProviderSetup}
        getModelNote={note}
      />
      <div className="flex items-center gap-2 border-t border-border/70 bg-muted/40 px-3 py-2">
        <span className="flex-1 text-xs text-muted-foreground">
          {gt`${plural({ count }, { one: part`${{ count }} model selected`, other: part`${{ count }} models selected` })}`}
        </span>
        <Button size="sm" disabled={count < minimum} onClick={confirm}>
          {props.mode === "debate" ? gt`Start debate` : gt`Consult`}
        </Button>
      </div>
    </div>
  );
}

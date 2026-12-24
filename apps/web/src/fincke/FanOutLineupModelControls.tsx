// apps/web/src/fincke/FanOutLineupModelControls.tsx
// picks a role's model & its effort, and edits the full ranked order in Settings
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { FAN_OUT_RANKED_LIMIT } from "@t3tools/contracts";
import type { EnvironmentId, ModelSelection, ProviderInstanceId } from "@t3tools/contracts";
import { sameFanOutModel } from "@t3tools/shared/fanOut";
import { createModelSelection } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { GripVerticalIcon, XIcon } from "lucide-react";

import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { cn } from "../lib/utils";
import {
  isProviderInstancePickerReady,
  isProviderInstancePickerVisible,
  type ProviderInstanceEntry,
} from "../providerInstances";
import { EffortPicker } from "./EffortPicker";
import { type FanOutLineupCatalog } from "./fanOutLineupCatalog";

type GetModelDisabledReason = (instanceId: ProviderInstanceId, model: string) => string | null;

function findRanked(
  catalog: FanOutLineupCatalog,
  models: ReadonlyArray<ModelSelection>,
  instanceId: ProviderInstanceId,
  slug: string,
) {
  return models.find(
    (ranked) => ranked.instanceId === instanceId && catalog.describe(ranked).slug === slug,
  );
}

interface ModelControlProps {
  catalog: FanOutLineupCatalog;
  environmentId: EnvironmentId;
  /** Names the role in each control's accessible name. */
  roleLabel: string;
  models: ReadonlyArray<ModelSelection>;
}

export function FanOutModelIcon({ entry }: { entry: ProviderInstanceEntry | undefined }) {
  if (!entry) return null;
  return (
    <ProviderInstanceIcon
      driverKind={entry.driverKind}
      displayName={entry.displayName}
      accentColor={entry.accentColor}
      acpRegistryAgentId={entry.acpRegistryAgentId}
      acpRegistryIconUrl={entry.acpRegistryIconUrl}
      size="compact"
    />
  );
}

function ModelPicker({
  catalog,
  environmentId,
  models,
  selection,
  ariaLabel,
  label,
  triggerClassName,
  disabled = false,
  composerOwned = false,
  getModelDisabledReason,
  onPick,
}: Omit<ModelControlProps, "roleLabel"> & {
  /** Null for a trigger that adds a model or fills an empty role. */
  selection: ModelSelection | null;
  ariaLabel: string;
  /** Replaces the model name on the trigger. */
  label?: string | undefined;
  triggerClassName?: string | undefined;
  disabled?: boolean;
  composerOwned?: boolean;
  getModelDisabledReason?: GetModelDisabledReason | undefined;
  onPick: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const shown = selection && catalog.describe(selection);
  // without a visible provider for the model, the picker opens on one it can list
  const active = shown?.entry && isProviderInstancePickerVisible(shown.entry) ? shown : null;
  const start =
    active?.entry ??
    catalog.entries.find(isProviderInstancePickerReady) ??
    catalog.entries.find(isProviderInstancePickerVisible);
  const triggerLabel = label ?? (active ? undefined : shown?.name);
  if (!start) {
    return (
      <span className="text-xs text-muted-foreground">
        {triggerLabel ?? gt`No providers available`}
      </span>
    );
  }
  return (
    <ProviderModelPicker
      environmentId={environmentId}
      activeInstanceId={start.instanceId}
      model={active?.slug ?? ""}
      lockedProvider={null}
      instanceEntries={catalog.entries}
      modelOptionsByInstance={catalog.optionsShowing(active ? selection : null)}
      popupAlign="end"
      triggerAriaLabel={ariaLabel}
      {...(triggerLabel === undefined ? {} : { triggerLabel })}
      {...(triggerClassName === undefined ? {} : { triggerClassName })}
      disabled={disabled}
      isComposerOwned={composerOwned}
      {...(getModelDisabledReason === undefined ? {} : { getModelDisabledReason })}
      onOpenProviderSetup={(instanceId) =>
        void navigate({ to: "/settings/providers", search: { environmentId, instanceId } })
      }
      onInstanceModelChange={(instanceId, slug) =>
        onPick(
          findRanked(catalog, models, instanceId, slug) ?? createModelSelection(instanceId, slug),
        )
      }
    />
  );
}

function ModelEffort({
  catalog,
  roleLabel,
  selection,
  triggerClassName,
  composerOwned = false,
  onChange,
}: Pick<ModelControlProps, "catalog" | "roleLabel"> & {
  selection: ModelSelection;
  triggerClassName?: string | undefined;
  composerOwned?: boolean;
  onChange: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const { entry, slug, offered, name: model } = catalog.describe(selection);
  if (!entry || !offered) return null;
  return (
    <div
      role="group"
      aria-label={gt`${{ role: roleLabel }} effort for ${{ model }}`}
      className="flex shrink-0 empty:hidden"
    >
      <EffortPicker
        isComposerOwned={composerOwned}
        provider={entry.driverKind}
        instanceId={selection.instanceId}
        models={entry.models}
        model={slug}
        promptUltrathink="none"
        allowPromptInjectedEffort={false}
        modelOptions={selection.options}
        onModelOptionsChange={(options) =>
          onChange(createModelSelection(selection.instanceId, selection.model, options))
        }
        planModeEnabled={catalog.planModeEnabled}
        popupAlign="end"
        {...(triggerClassName === undefined ? {} : { triggerClassName })}
      />
    </div>
  );
}

/** The role's first model with its effort, for the composer's popover. */
export function FanOutPrimaryModel({
  onChange,
  ...props
}: ModelControlProps & { onChange: (selection: ModelSelection) => void }) {
  const gt = useGT();
  const { catalog, models, roleLabel } = props;
  const primary = models[0] ?? null;
  const model = primary ? catalog.describe(primary).name : gt`Choose model`;
  return (
    <>
      <ModelPicker
        {...props}
        selection={primary}
        ariaLabel={gt`${{ role: roleLabel }} model: ${{ model }}`}
        label={primary ? undefined : model}
        composerOwned
        onPick={onChange}
      />
      {primary ? (
        <ModelEffort
          catalog={catalog}
          roleLabel={roleLabel}
          selection={primary}
          composerOwned
          onChange={onChange}
        />
      ) : null}
    </>
  );
}

const rankedKey = (selection: ModelSelection) =>
  JSON.stringify([selection.instanceId, selection.model]);

export function FanOutRankedModels({
  onChange,
  triggerClassName,
  getModelDisabledReason,
  ...props
}: ModelControlProps & {
  triggerClassName: string;
  getModelDisabledReason?: GetModelDisabledReason | undefined;
  onChange: (models: ReadonlyArray<ModelSelection>) => void;
}) {
  const gt = useGT();
  const { catalog, models, roleLabel } = props;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const keys = models.map(rankedKey);
  const nameOf = (id: string | number) => {
    const selection = models[keys.indexOf(String(id))];
    return selection ? catalog.describe(selection).name : "";
  };
  const positionOf = (id: string | number) => keys.indexOf(String(id)) + 1;
  return (
    <div className="pb-2">
      <DndContext
        sensors={sensors}
        accessibility={{
          screenReaderInstructions: {
            draggable: gt`To pick up a model, press Space or Enter. Use the arrow keys to move it, Space or Enter to drop it, and Escape to cancel.`,
          },
          announcements: {
            onDragStart: ({ active }) =>
              gt`Picked up ${{ model: nameOf(active.id) }}, position ${{ position: positionOf(active.id) }}.`,
            onDragOver: ({ active, over }) =>
              over === null
                ? undefined
                : over.id === active.id
                  ? gt`${{ model: nameOf(active.id) }} is back in its place.`
                  : gt`${{ model: nameOf(active.id) }} is over position ${{ position: positionOf(over.id) }}.`,
            onDragMove: () => undefined,
            onDragEnd: ({ active, over }) =>
              over === null || over.id === active.id
                ? gt`Put ${{ model: nameOf(active.id) }} back.`
                : gt`Dropped ${{ model: nameOf(active.id) }} at position ${{ position: positionOf(over.id) }}.`,
            onDragCancel: ({ active }) => gt`Put ${{ model: nameOf(active.id) }} back.`,
          },
        }}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        onDragEnd={({ active, over }) => {
          if (over === null || active.id === over.id) return;
          onChange(
            arrayMove([...models], keys.indexOf(String(active.id)), keys.indexOf(String(over.id))),
          );
        }}
      >
        <SortableContext items={keys} strategy={verticalListSortingStrategy}>
          <ol
            // a removed row hands focus here
            tabIndex={-1}
            className="outline-none"
            aria-label={gt`${{ role: roleLabel }} models, first choice first`}
          >
            {models.map((selection, index) => (
              <RankedModelRow
                key={rankedKey(selection)}
                catalog={catalog}
                roleLabel={roleLabel}
                selection={selection}
                position={index + 1}
                removable={models.length > 1}
                triggerClassName={triggerClassName}
                onChange={(next) =>
                  onChange(
                    models.map((ranked) => (sameFanOutModel(ranked, selection) ? next : ranked)),
                  )
                }
                onRemove={() =>
                  onChange(models.filter((ranked) => !sameFanOutModel(ranked, selection)))
                }
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      <div className="flex pt-1">
        <ModelPicker
          {...props}
          selection={null}
          ariaLabel={gt`Add a model to ${{ role: roleLabel }}`}
          label={gt`Add model`}
          triggerClassName={triggerClassName}
          disabled={models.length >= FAN_OUT_RANKED_LIMIT}
          getModelDisabledReason={(instanceId, slug) =>
            findRanked(catalog, models, instanceId, slug)
              ? gt`Already in this list`
              : (getModelDisabledReason?.(instanceId, slug) ?? null)
          }
          onPick={(selection) => onChange([...models, selection])}
        />
      </div>
    </div>
  );
}

function RankedModelRow({
  catalog,
  roleLabel,
  selection,
  position,
  removable,
  triggerClassName,
  onChange,
  onRemove,
}: Pick<ModelControlProps, "catalog" | "roleLabel"> & {
  selection: ModelSelection;
  position: number;
  removable: boolean;
  triggerClassName: string;
  onChange: (selection: ModelSelection) => void;
  onRemove: () => void;
}) {
  const gt = useGT();
  const { entry, name: model, offered } = catalog.describe(selection);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: rankedKey(selection) });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "flex min-h-9 items-center gap-2 py-1",
        isDragging && "relative z-10 rounded-md bg-background shadow-md",
      )}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={gt`Reorder ${{ model }}, position ${{ position }}`}
        className="flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
      >
        <GripVerticalIcon className="size-3.5" />
      </button>
      <FanOutModelIcon entry={entry} />
      <span className={cn("min-w-0 flex-1 truncate text-sm", !offered && "text-muted-foreground")}>
        {model}
      </span>
      <ModelEffort
        catalog={catalog}
        roleLabel={roleLabel}
        selection={selection}
        triggerClassName={triggerClassName}
        onChange={onChange}
      />
      {removable ? (
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Remove ${{ model }}`}
              onClick={(event) => {
                event.currentTarget.closest("ol")?.focus({ preventScroll: true });
                onRemove();
              }}
            />
          }
          label={<T>Remove model</T>}
        >
          <XIcon className="size-3" />
        </SharedTooltipTrigger>
      ) : null}
    </li>
  );
}

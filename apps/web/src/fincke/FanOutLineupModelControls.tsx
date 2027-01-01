// apps/web/src/fincke/FanOutLineupModelControls.tsx
// picks a role's model & its effort, and edits its full list of models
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
import type { FanOutModelProblem, FanOutModelReadiness } from "@456code/client-runtime/fan-out";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import { FAN_OUT_RANKED_LIMIT } from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";

import { sameFanOutModel } from "@456code/shared/fanOut";
import { createModelSelection } from "@456code/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { GripVerticalIcon, XIcon } from "lucide-react";
import { type ReactNode, useId } from "react";

import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { Button, InlineButton } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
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

/** Why a model cannot run & what fixes it, with the way there when settings have it. */
export function FanOutProblemText({
  id,
  environmentId,
  problem,
  urgent,
}: {
  id?: string | undefined;
  environmentId: EnvironmentId;
  problem: FanOutModelProblem;
  urgent: boolean;
}) {
  const navigate = useNavigate();
  const { settings } = problem;
  return (
    <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
      <p id={id} className="min-w-0 wrap-anywhere">
        <span className={cn(urgent && "text-warning-foreground")}>{problem.reason}</span>
        {problem.remedy ? ` ${problem.remedy}` : null}
      </p>
      {settings ? (
        <InlineButton
          touchTarget="padded"
          onClick={() =>
            void navigate({
              to: "/settings/providers",
              search: {
                environmentId,
                ...(settings.instanceId === null ? {} : { instanceId: settings.instanceId }),
              },
            })
          }
        >
          <T>Provider settings</T>
        </InlineButton>
      ) : null}
    </div>
  );
}

const rankedKey = (selection: ModelSelection) =>
  JSON.stringify([selection.instanceId, selection.model]);

/** The checkboxes that say which workers share the units. The rest are backups. */
interface WorkerChecks {
  /** The first `working` models are checked. */
  working: number;
  canUncheck: boolean;
  onCheck: (selection: ModelSelection, works: boolean) => void;
}

export function FanOutRankedModels({
  onChange,
  readiness,
  checks,
  settled,
  canRemove = () => true,
  triggerClassName,
  composerOwned = false,
  getModelDisabledReason,
  ...props
}: ModelControlProps & {
  /** How each of `models` stands now, in the same order. */
  readiness: ReadonlyArray<FanOutModelReadiness>;
  checks?: WorkerChecks | undefined;
  /** The order a drag really leaves, since backups stay below the workers. Adds drag handles. */
  settled?: ((models: ReadonlyArray<ModelSelection>) => ReadonlyArray<ModelSelection>) | undefined;
  /** Whether a row offers Remove; the last model never does. */
  canRemove?: ((selection: ModelSelection) => boolean) | undefined;
  triggerClassName?: string | undefined;
  composerOwned?: boolean;
  getModelDisabledReason?: GetModelDisabledReason | undefined;
  onChange: (models: ReadonlyArray<ModelSelection>) => void;
}) {
  const gt = useGT();
  const { catalog, environmentId, models, roleLabel } = props;
  const removable = (selection: ModelSelection) => models.length > 1 && canRemove(selection);
  const anyRemovable = models.some(removable);
  const list = (
    <ol
      // a removed row hands focus here
      tabIndex={-1}
      className="outline-none"
      aria-label={gt`${{ role: roleLabel }} models, first choice first`}
    >
      {models.map((selection, index) => {
        const works = checks !== undefined && index < checks.working;
        const row = (
          <RankedModelRow
            catalog={catalog}
            environmentId={environmentId}
            roleLabel={roleLabel}
            selection={selection}
            readiness={readiness[index]}
            {...(checks === undefined
              ? {}
              : {
                  check: {
                    works,
                    disabled: works && !checks.canUncheck,
                    onChange: (next: boolean) => checks.onCheck(selection, next),
                  },
                })}
            triggerClassName={triggerClassName}
            composerOwned={composerOwned}
            onChange={(next) =>
              onChange(models.map((ranked) => (sameFanOutModel(ranked, selection) ? next : ranked)))
            }
            onRemove={
              removable(selection)
                ? () => onChange(models.filter((ranked) => !sameFanOutModel(ranked, selection)))
                : undefined
            }
            keepRemoveSpace={anyRemovable}
          />
        );
        return settled ? (
          <SortableRow
            key={rankedKey(selection)}
            id={rankedKey(selection)}
            model={catalog.describe(selection).name}
            position={index + 1}
          >
            {row}
          </SortableRow>
        ) : (
          <li key={rankedKey(selection)} className="flex min-h-8 items-start gap-2 py-0.5">
            {row}
          </li>
        );
      })}
    </ol>
  );
  return (
    <div className={cn(settled && "pb-2")}>
      {settled ? (
        <SortableModels catalog={catalog} models={models} settled={settled} onChange={onChange}>
          {list}
        </SortableModels>
      ) : (
        list
      )}
      <div className="flex pt-1">
        <ModelPicker
          {...props}
          selection={null}
          ariaLabel={gt`Add a model to ${{ role: roleLabel }}`}
          label={gt`Add model`}
          triggerClassName={triggerClassName}
          composerOwned={composerOwned}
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

function SortableModels({
  catalog,
  models,
  settled,
  onChange,
  children,
}: Pick<ModelControlProps, "catalog" | "models"> & {
  settled: (models: ReadonlyArray<ModelSelection>) => ReadonlyArray<ModelSelection>;
  onChange: (models: ReadonlyArray<ModelSelection>) => void;
  children: ReactNode;
}) {
  const gt = useGT();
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
  const dropped = (id: string | number, over: string | number) =>
    settled(arrayMove([...models], keys.indexOf(String(id)), keys.indexOf(String(over))));
  const announceDrop = (id: string | number, over: string | number | undefined) => {
    const position =
      over === undefined
        ? positionOf(id)
        : dropped(id, over).map(rankedKey).indexOf(String(id)) + 1;
    return position === positionOf(id)
      ? gt`Put ${{ model: nameOf(id) }} back.`
      : gt`Dropped ${{ model: nameOf(id) }} at position ${{ position }}.`;
  };
  return (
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
          onDragEnd: ({ active, over }) => announceDrop(active.id, over?.id),
          onDragCancel: ({ active }) => gt`Put ${{ model: nameOf(active.id) }} back.`,
        },
      }}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      onDragEnd={({ active, over }) => {
        if (over === null || active.id === over.id) return;
        onChange(dropped(active.id, over.id));
      }}
    >
      <SortableContext items={keys} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

function SortableRow({
  id,
  model,
  position,
  children,
}: {
  id: string;
  model: string;
  position: number;
  children: ReactNode;
}) {
  const gt = useGT();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "flex min-h-9 items-start gap-2 py-1",
        isDragging && "relative z-10 rounded-md bg-background shadow-md",
      )}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={gt`Reorder ${{ model }}, position ${{ position }}`}
        className="mt-0.5 flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
      >
        <GripVerticalIcon className="size-3.5" />
      </button>
      {children}
    </li>
  );
}

function RankedModelRow({
  catalog,
  environmentId,
  roleLabel,
  selection,
  readiness,
  check,
  triggerClassName,
  composerOwned,
  onChange,
  onRemove,
  keepRemoveSpace,
}: Pick<ModelControlProps, "catalog" | "environmentId" | "roleLabel"> & {
  selection: ModelSelection;
  readiness: FanOutModelReadiness | undefined;
  check?: { works: boolean; disabled: boolean; onChange: (works: boolean) => void };
  triggerClassName: string | undefined;
  composerOwned: boolean;
  onChange: (selection: ModelSelection) => void;
  onRemove: (() => void) | undefined;
  /** Lines this row up with the ones that offer Remove. */
  keepRemoveSpace: boolean;
}) {
  const gt = useGT();
  const problemId = useId();
  const { entry, shortName: model } = catalog.describe(selection);
  const problem = readiness?.problem ?? null;
  const place = readiness?.place ?? null;
  const name = (
    <>
      <span className="flex h-lh shrink-0 items-center">
        <FanOutModelIcon entry={entry} />
      </span>
      <span
        className={cn(
          "min-w-0 wrap-anywhere",
          readiness?.state === "backup" && "text-muted-foreground",
        )}
      >
        {model}
      </span>
    </>
  );
  return (
    <>
      <div className="min-w-0 flex-1">
        {/* the name keeps its full width, so the effort & place drop below it first */}
        <div className="flex min-h-7 flex-wrap items-center gap-x-2">
          {check ? (
            <label className="flex min-w-0 flex-auto cursor-pointer items-start gap-2 py-1 text-sm has-data-disabled:cursor-default">
              <span className="flex h-lh shrink-0 items-center">
                <Checkbox
                  checked={check.works}
                  disabled={check.disabled}
                  onCheckedChange={check.onChange}
                  aria-describedby={problem ? problemId : undefined}
                />
              </span>
              {name}
            </label>
          ) : (
            <div className="flex min-w-0 flex-auto items-start gap-2 py-1 text-sm">{name}</div>
          )}
          <div className="ms-auto flex shrink-0 items-center gap-2 empty:hidden">
            {place ? <span className="text-xs text-muted-foreground">{place}</span> : null}
            <ModelEffort
              catalog={catalog}
              roleLabel={roleLabel}
              selection={selection}
              triggerClassName={triggerClassName}
              composerOwned={composerOwned}
              onChange={onChange}
            />
          </div>
        </div>
        {problem ? (
          <FanOutProblemText
            id={problemId}
            environmentId={environmentId}
            problem={problem}
            urgent={readiness?.urgent === true}
          />
        ) : null}
      </div>
      {onRemove ? (
        <span className="flex h-7 shrink-0 items-center">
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
        </span>
      ) : keepRemoveSpace ? (
        <span className="size-7 shrink-0 sm:size-6" />
      ) : null}
    </>
  );
}

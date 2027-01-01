// apps/web/src/fincke/FanOutLaunchCard.tsx
// a fan-out's live units under the message that asked for it: status, models & the user's calls
import { useAtomValue } from "@effect/atom-react";
import { carryCrossCheckEffort } from "@456code/client-runtime/cross-check";
import { scopeThreadRef } from "@456code/client-runtime/environment";
import {
  canChangeFanOutModel,
  canRemoveFanOutLane,
  canSendFanOutUnitOn,
  canStartFanOut,
  canStopFanOut,
  fanOutApproval,
  fanOutApprovals,
  fanOutCounts,
  fanOutLaneLabel,
  fanOutLaneModels,
  fanOutModelCounts,
  fanOutModelsBeside,
  fanOutOtherWorkers,
  fanOutProgress,
  fanOutRunsForMessage,
  fanOutRunTitle,
  fanOutSameModelLabel,
  fanOutSplitModels,
  fanOutSplittable,
  fanOutStartLabel,
  fanOutUnitNotice,
  fanOutUnitRows,
  fanOutUnitStatusLabel,
} from "@456code/client-runtime/fan-out";
import { settlePromise } from "@456code/client-runtime/state/runtime";
import type { EnvironmentId, MessageId, ThreadId } from "@456code/contracts/baseSchemas";
import type {
  FanOutAction,
  FanOutHandoff,
  FanOutLineup,
  FanOutRunView,
  FanOutUnitView,
} from "@456code/contracts/fanOut";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import { type FanOutModelSource, mostlyFanOutModel, sameFanOutModel } from "@456code/shared/fanOut";
import { createModelSelection } from "@456code/shared/model";
import * as Equal from "effect/Equal";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { memo, type ReactElement, type ReactNode, use, useId, useState } from "react";

import { ComposerBanner } from "../components/chat/ComposerBanner";
import { ComposerControl } from "../components/chat/ComposerControl";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { TimelineRowCtx, type TimelineRowSharedState } from "../components/chat/timelineRowContext";
import { Button, InlineButton } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { useComposerHandleContext } from "../composerHandleContext";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { useSideThreadTrigger } from "../hooks/useSideThreadTrigger";
import { cn } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { getCustomModelOptionsByInstance } from "../modelSelection";
import {
  type ProviderInstanceEntry,
  providerInstanceEntriesFor,
  shouldShowInstanceBadge,
} from "../providerInstances";
import { getProviderModelCapabilities } from "../providerModels";
import { useQuietThreadShellSelector } from "../state/entities";
import { providersIgnoringCheckedAtAtom } from "../state/server";
import { keepFocus, keepFocusAfterDialog } from "./fanOutCardFocus";
import { useFanOutReadinessSource } from "./fanOutLineupCatalog";
import { describeFanOutModel } from "./fanOutModel";
import { FanOutSplitControl } from "./FanOutSplitControl";
import {
  useFanOutWeights,
  useFanOutSharing,
  useFanOutThread,
  useFanOutUpdate,
  useWorkDepth,
} from "./fanOutState";

const FOLDED_UNITS = 12;

export function FanOutLaunchCard(props: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  messageId: MessageId;
}) {
  const runs = fanOutRunsForMessage(
    useFanOutThread(props.environmentId, props.threadId),
    props.messageId,
  );
  return runs.map((run) => (
    <FanOutRunCard
      key={run.requestId}
      environmentId={props.environmentId}
      threadId={props.threadId}
      run={run}
    />
  ));
}

type OpenThread = TimelineRowSharedState["onOpenThread"];

export function FanOutApprovals({
  threadRef,
  onOpenThread,
}: {
  threadRef: ScopedThreadRef;
  onOpenThread: OpenThread;
}) {
  const { environmentId, threadId } = threadRef;
  const runs = fanOutApprovals(useFanOutThread(environmentId, threadId));
  if (runs.length === 0) return null;
  return (
    <div className="mb-2 grid max-h-[35dvh] gap-2 overflow-y-auto overscroll-contain">
      {runs.map((run) => (
        <FanOutApproval
          key={JSON.stringify([environmentId, threadId, run.requestId])}
          threadRef={threadRef}
          run={run}
          onOpenThread={onOpenThread}
        />
      ))}
    </div>
  );
}

function FanOutApproval({
  threadRef,
  run,
  onOpenThread,
}: {
  threadRef: ScopedThreadRef;
  run: FanOutRunView;
  onOpenThread: OpenThread;
}) {
  const gt = useGT();
  const m = useMessages();
  const [showRun, setShowRun] = useState(false);
  const [busy, setBusy] = useState(false);
  const planOn = useQuietThreadShellSelector(
    threadRef,
    (shell) => shell?.interactionMode === "plan",
  );
  const { environmentId, threadId } = threadRef;
  const { allowed, update } = useFanOutUpdate(environmentId, threadId);
  if (!allowed) return null;
  const decide = async (type: "start" | "discard") => {
    if (busy) return;
    setBusy(true);
    await update(run.requestId, { type });
    setBusy(false);
  };
  const approval = fanOutApproval(run, planOn, m);
  return (
    <ComposerBanner.Root detached density="spacious">
      <ComposerBanner.Row layout="approval">
        <ComposerBanner.Content className="flex-col items-start gap-0.5" aria-live="polite">
          <strong className="font-medium">{approval.title}</strong>
          <span className="text-muted-foreground">{approval.reason}</span>
        </ComposerBanner.Content>
        <ComposerBanner.Actions>
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={showRun}
            onClick={() => setShowRun(!showRun)}
          >
            {showRun ? gt`Show pending only` : gt`View full run`}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => void decide("discard")}
          >
            <T context="verb, drops units that have not started">Discard</T>
          </Button>
          <Button size="xs" disabled={busy} onClick={() => void decide("start")}>
            <T context="verb, launches the held units">Start</T>
          </Button>
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
      <ComposerBanner.Scroll
        key={showRun ? "run" : "pending"}
        className="max-h-[min(18rem,23dvh)]"
        chainVerticalScroll
      >
        {showRun ? (
          <FanOutRunCard
            environmentId={environmentId}
            threadId={threadId}
            run={run}
            approvalOpenThread={onOpenThread}
          />
        ) : (
          <ul className="mt-2 grid gap-1 px-2">
            {approval.units.map((unit) => (
              <li key={unit.id} className="flex flex-wrap justify-between gap-x-3">
                <span dir="auto" className="min-w-0 flex-1 basis-48 wrap-anywhere">
                  {unit.title}
                </span>
                <span className="min-w-0 wrap-anywhere text-muted-foreground">{unit.model}</span>
              </li>
            ))}
          </ul>
        )}
      </ComposerBanner.Scroll>
    </ComposerBanner.Root>
  );
}

const needsUser = (unit: FanOutUnitView) =>
  unit.waitingOn !== null ||
  unit.status === "refused" ||
  unit.status === "failed" ||
  unit.status === "out_of_usage" ||
  unit.status === "unchecked";

function foldRank(unit: FanOutUnitView): number {
  if (needsUser(unit)) return 0;
  if (unit.status === "running") return 1;
  return unit.status === "waiting" ? 2 : 3;
}

interface UnitGroup {
  readonly unit: FanOutUnitView;
  readonly lanes: ReadonlyArray<FanOutUnitView>;
}

function unitGroups(units: ReadonlyArray<FanOutUnitView>): ReadonlyArray<UnitGroup> {
  const rows = fanOutUnitRows(units);
  return rows
    .filter((unit) => unit.laneOf === undefined)
    .map((unit) => ({ unit, lanes: rows.filter((lane) => lane.laneOf === unit.id) }));
}

const groupRank = ({ unit, lanes }: UnitGroup) => Math.min(...[unit, ...lanes].map(foldRank));

/**
 * Fills the same number of rows, so a folded card keeps its height as units move along. A unit
 * whose lanes no longer fit makes way for the next one that does.
 */
function foldedGroups(groups: ReadonlyArray<UnitGroup>): ReadonlyArray<UnitGroup> {
  let room = FOLDED_UNITS;
  const shown = new Set<UnitGroup>();
  for (const group of groups.toSorted((left, right) => groupRank(left) - groupRank(right))) {
    const rows = 1 + group.lanes.length;
    if (rows > room) continue;
    shown.add(group);
    room -= rows;
  }
  return groups.filter((group) => shown.has(group));
}

// Each update replaces every run, so a card compares its own by value.
interface FanOutRunCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly run: FanOutRunView;
  readonly approvalOpenThread?: OpenThread;
}

const sameRunCard = (previous: FanOutRunCardProps, next: FanOutRunCardProps) =>
  previous.environmentId === next.environmentId &&
  previous.threadId === next.threadId &&
  previous.approvalOpenThread === next.approvalOpenThread &&
  Equal.equals(previous.run, next.run);

const FanOutRunCard = memo(function FanOutRunCard(props: FanOutRunCardProps) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, threadId, run } = props;
  const timeline = props.approvalOpenThread ? null : use(TimelineRowCtx);
  const onOpenThread = timeline?.onOpenThread ?? props.approvalOpenThread;
  const composerRef = useComposerHandleContext();
  const { allowed, update } = useFanOutUpdate(environmentId, threadId);
  const sharing = useFanOutSharing(environmentId);
  const canWeight = useFanOutWeights(environmentId);
  const workDepth = useWorkDepth(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const settings = useEnvironmentSettings(environmentId);
  const projectId = useQuietThreadShellSelector(
    scopeThreadRef(environmentId, threadId),
    (shell) => shell?.projectId ?? null,
  );
  const planOn = useQuietThreadShellSelector(
    scopeThreadRef(environmentId, threadId),
    (shell) => shell?.interactionMode === "plan",
  );
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  // The list drops rows that scroll away, so an open card is remembered beside the open tool calls.
  const foldKey = `fan-out:${run.requestId}`;
  const [expanded, setExpanded] = useState(
    () => timeline?.workGroupViewState.expandedEntries.has(foldKey) ?? true,
  );
  const [busy, setBusy] = useState(false);

  const act = async (action: FanOutAction) => {
    // Sends run one at a time, so a model picked meanwhile waits its turn instead of being lost.
    if (action.type === "set-model") return update(run.requestId, action);
    if (busy) return;
    setBusy(true);
    await update(run.requestId, action);
    setBusy(false);
  };
  const stop = async () => {
    if (busy) return;
    const api = readLocalApi();
    if (!api) return;
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(
        [gt`Stop all units?`, gt`Units that have not finished are cancelled.`].join("\n"),
        { variant: "destructive", confirmLabel: gt`Stop all` },
      ),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    await act({ type: "stop" });
  };
  const toggleFold = (button: HTMLElement) => {
    if (!timeline) return;
    const { workGroupViewState, onToggleWorkEntry } = timeline;
    const rowId = button.closest<HTMLElement>("[data-timeline-row-id]")?.dataset.timelineRowId;
    if (rowId !== undefined) onToggleWorkEntry(rowId);
    if (expanded) workGroupViewState.expandedEntries.delete(foldKey);
    else workGroupViewState.expandedEntries.add(foldKey);
    setExpanded(!expanded);
  };

  const counts = fanOutCounts(run);
  const title = workDepth
    ? [
        gt`${plural({ count: counts.workers }, { one: part`${{ count: counts.workers }} worker`, other: part`${{ count: counts.workers }} workers` })}`,
        counts.reviews > 0
          ? gt`${plural({ count: counts.reviews }, { one: part`${{ count: counts.reviews }} review`, other: part`${{ count: counts.reviews }} reviews` })}`
          : null,
        counts.lanes > 0
          ? gt`${plural({ count: counts.lanes }, { one: part`${{ count: counts.lanes }} lane`, other: part`${{ count: counts.lanes }} lanes` })}`
          : null,
        counts.retries > 0
          ? gt`${plural({ count: counts.retries }, { one: part`${{ count: counts.retries }} retry`, other: part`${{ count: counts.retries }} retries` })}`
          : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : fanOutRunTitle(run, m);
  const held = run.status === "held";
  const { done, running, waiting } = fanOutProgress(run.units);
  const attention = run.units.filter(needsUser).length;
  const stopped = run.units.filter((unit) => unit.status === "cancelled").length;
  const progress = [
    done > 0 ? gt`${{ count: done }} done` : null,
    running > 0 ? gt`${{ count: running }} running` : null,
    waiting > 0 ? gt`${{ count: waiting }} waiting` : null,
    stopped > 0 ? gt`${{ count: stopped }} stopped` : null,
    attention > 0
      ? gt`${plural(
          { count: attention },
          {
            one: part`${{ count: attention }} needs attention`,
            other: part`${{ count: attention }} need attention`,
          },
        )}`
      : null,
  ].filter((entry) => entry !== null);
  const count = run.units.length;
  const foldable = timeline !== null && count > FOLDED_UNITS;
  const groups = unitGroups(run.units);
  const shownGroups = foldable && !expanded ? foldedGroups(groups) : groups;
  // Approved units go on while others wait, so the card then says both.
  const underway = waiting < count - stopped;
  const startLabel = fanOutStartLabel(run, planOn, m);
  const finishing = run.finishing === true && canStopFanOut(run);
  const status = [
    finishing ? gt`Finishing current work` : null,
    startLabel,
    startLabel === null || underway ? progress.join(", ") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const nameOf = (selection: ModelSelection) => describeFanOutModel(selection, entries).name;
  const modelCounts = fanOutModelCounts(run);
  const perModel =
    modelCounts.length > 1
      ? modelCounts
          .map(({ selection, count }) => gt`${{ count }} on ${{ model: nameOf(selection) }}`)
          .join(", ")
      : null;
  const editsLanes = allowed && sharing;
  const source = { providers, settings, projectId, now: 0 };
  const splitModels = fanOutSplitModels(run, source);
  const splittable = editsLanes ? fanOutSplittable(run, splitModels) : 0;
  const laneModelsFor = (unit: FanOutUnitView) =>
    editsLanes && run.finishing !== true ? fanOutLaneModels(run, unit, source) : [];
  // Read from every unit, not only the ones shown, so folding never moves the columns.
  const laneColumn =
    editsLanes &&
    run.units.some((unit) => canRemoveFanOutLane(run, unit) || laneModelsFor(unit).length > 0);

  return (
    <section
      aria-label={gt`Fan-out: ${{ title }}`}
      data-fan-out-run={run.status}
      tabIndex={-1}
      className="@container mt-3 min-w-0 rounded-xl border border-border/60 bg-card outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5">
        <div className="min-w-0 flex-1 basis-48">
          <h4 className="truncate text-sm font-medium text-foreground">{title}</h4>
          <p className="text-xs text-muted-foreground tabular-nums">
            <span aria-live="polite">{status}</span>
            {perModel ? <span>{status ? ` · ${perModel}` : perModel}</span> : null}
          </p>
        </div>
        {allowed ? (
          <div className="flex flex-wrap items-center gap-1.5" data-fan-out-controls>
            {held && composerRef ? (
              <Button
                ref={keepFocus}
                size="xs"
                variant="outline"
                onClick={() => composerRef.current?.focusAtEnd()}
              >
                <T>Edit split</T>
              </Button>
            ) : null}
            {workDepth && run.status !== "stopped" && !finishing && canStopFanOut(run) ? (
              <Button
                ref={keepFocus}
                size="xs"
                variant="outline"
                aria-disabled={busy}
                onClick={() => void act({ type: "finish" })}
              >
                <T>Finish current work</T>
              </Button>
            ) : null}
            {canStopFanOut(run) ? (
              <Button
                ref={keepFocusAfterDialog}
                size="xs"
                variant="outline"
                aria-disabled={busy}
                onClick={() => void stop()}
              >
                <T>Stop all</T>
              </Button>
            ) : null}
            {!held && canStartFanOut(run) ? (
              <Button
                ref={keepFocus}
                size="xs"
                aria-disabled={busy}
                onClick={() => void act({ type: "start" })}
              >
                <T context="verb, launches the held units">Start</T>
              </Button>
            ) : null}
          </div>
        ) : null}
      </header>
      {splittable > 0 ? (
        <div
          ref={keepFocus}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-border/60 px-3 py-1.5 text-xs text-muted-foreground"
          data-fan-out-controls
        >
          <span>{gt`Split for the ${{ count: splittable }} still waiting`}</span>
          <FanOutSplitControl
            models={splitModels}
            canWeight={canWeight && splitModels.length === run.lineup.sharing?.count}
            weights={run.lineup.sharing?.weights}
            nameOf={nameOf}
            mostly={mostlyFanOutModel(run.lineup)}
            busy={busy}
            onChange={(mostly, weights) =>
              void act({ type: "set-split", mostly, ...(weights ? { weights } : {}) })
            }
          />
        </div>
      ) : null}
      <ul className="m-0 list-none divide-y divide-border/60 border-t border-border/60 p-0">
        {shownGroups.map(({ unit, lanes }) => {
          const row = {
            environmentId,
            run,
            entries,
            source,
            allowed,
            busy,
            laneColumn,
            onOpenThread,
            onAction: (action: FanOutAction) => void act(action),
          };
          return (
            <FanOutUnitRow key={unit.id} {...row} unit={unit} laneModels={laneModelsFor(unit)}>
              {lanes.length > 0 ? (
                <ul className="m-0 list-none p-0">
                  {lanes.map((lane) => (
                    <FanOutUnitRow
                      key={lane.id}
                      {...row}
                      unit={lane}
                      laneModels={fanOutOtherWorkers(run, lane, source)}
                    />
                  ))}
                </ul>
              ) : null}
            </FanOutUnitRow>
          );
        })}
      </ul>
      {foldable ? (
        <div className="border-t border-border/60 px-2 py-1">
          <Button
            ref={keepFocus}
            size="xs"
            variant="ghost-muted"
            aria-expanded={expanded}
            data-scroll-anchor-ignore
            onClick={(event) => toggleFold(event.currentTarget)}
          >
            {expanded ? gt`Show less` : gt`Show all ${{ count }}`}
          </Button>
        </div>
      ) : null}
    </section>
  );
}, sameRunCard);

function dotClassName(unit: FanOutUnitView): string {
  if (needsUser(unit)) return "bg-warning";
  switch (unit.status) {
    case "running":
      return "bg-info";
    case "completed":
      return "bg-success";
    case "waiting":
      return "border border-muted-foreground/70";
    default:
      return "bg-muted-foreground/50";
  }
}

function FanOutUnitRow(props: {
  onOpenThread: OpenThread | undefined;
  environmentId: EnvironmentId;
  run: FanOutRunView;
  unit: FanOutUnitView;
  entries: ReadonlyArray<ProviderInstanceEntry>;
  source: FanOutModelSource;
  allowed: boolean;
  busy: boolean;
  /** Some unit here can take or lose a lane, so every row keeps room for that button. */
  laneColumn: boolean;
  /** The models that could give this unit one more take, or that this lane could change to. */
  laneModels: ReadonlyArray<ModelSelection>;
  onAction: (action: FanOutAction) => void;
  /** The unit's lanes. */
  children?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const { onOpenThread } = props;
  const trigger = useSideThreadTrigger();
  const { run, unit, entries, laneModels } = props;
  const { childThreadId, outcome } = unit;
  const titleId = useId();
  const sameModelId = useId();
  const status = fanOutUnitStatusLabel(unit, m);
  const sameModel = fanOutSameModelLabel(unit, m);
  const handoffText = (handoff: FanOutHandoff) => {
    const { name } = describeFanOutModel(handoff.from, entries);
    switch (handoff.reason) {
      case "out_of_usage":
        return gt`${{ model: name }} ran out, switched`;
      case "refused":
        return gt`${{ model: name }} refused, switched`;
      case "failed":
        return gt`${{ model: name }} failed, switched`;
    }
  };
  const handoffs = unit.handoffs.map(handoffText).join(" · ");
  const error = needsUser(unit) ? unit.error : null;
  const laneLabel = fanOutLaneLabel(unit, m);
  const title = laneLabel ?? unit.title;
  const { name: modelName } = describeFanOutModel(unit.selection, entries);

  return (
    <li
      aria-labelledby={sameModel ? `${titleId} ${sameModelId}` : titleId}
      className={cn(
        laneLabel !== null &&
          "relative ps-5 before:absolute before:start-4 before:-top-2 before:h-4.5 before:w-2.5 before:rounded-es-md before:border-s before:border-b before:border-border not-last:after:absolute not-last:after:inset-y-0 not-last:after:start-4 not-last:after:border-s not-last:after:border-border",
      )}
      data-fan-out-unit={unit.status}
    >
      <div
        className={cn("flex min-w-0 items-start gap-2.5 px-3 pb-2", laneLabel === null && "pt-2")}
      >
        <span
          role="img"
          aria-label={status}
          className={cn("mt-1.5 size-2 shrink-0 rounded-full", dotClassName(unit))}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1 @min-[40rem]:flex-row @min-[40rem]:gap-3">
          <div className="min-w-0 flex-1 text-xs leading-5">
            {childThreadId === null || !onOpenThread ? (
              <span
                id={titleId}
                className={cn(
                  "block truncate",
                  laneLabel === null ? "font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                {title}
              </span>
            ) : (
              <span className="flex min-w-0">
                <InlineButton
                  ref={keepFocus}
                  tone={laneLabel === null ? "default" : "muted"}
                  className="min-w-0 shrink"
                  aria-label={laneLabel === null ? undefined : `${laneLabel}, ${modelName}`}
                  {...trigger((intent) => onOpenThread(childThreadId, undefined, intent))}
                >
                  <span id={titleId} className="truncate">
                    {title}
                  </span>
                </InlineButton>
              </span>
            )}
            {sameModel ? (
              <p id={sameModelId} className="text-muted-foreground">
                {sameModel}
              </p>
            ) : null}
            {handoffs ? <p className="text-warning-foreground">{handoffs}</p> : null}
            {error ? (
              <p className="line-clamp-3 text-warning-foreground wrap-anywhere">{error}</p>
            ) : null}
            {unit.status === "waiting" ||
            unit.status === "out_of_usage" ||
            unit.status === "unchecked" ? (
              <UnitNotice run={run} unit={unit} entries={entries} source={props.source} />
            ) : null}
          </div>
          <div
            className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs @min-[40rem]:shrink-0 @min-[40rem]:items-start"
            data-fan-out-controls
          >
            <div className="flex min-w-0 @min-[40rem]:w-44">
              {props.allowed &&
              canChangeFanOutModel(run, unit) &&
              (laneLabel === null || laneModels.length > 0) ? (
                // Cancels the trigger's padding so its icon lines up with the plain model rows.
                <div ref={keepFocus} className="-my-0.5 -ml-2 flex min-w-0">
                  <WaitingUnitModel
                    environmentId={props.environmentId}
                    run={run}
                    unit={unit}
                    entries={entries}
                    laneModels={laneModels}
                    onChange={(selection) =>
                      props.onAction({ type: "set-model", unitId: unit.id, selection })
                    }
                  />
                </div>
              ) : (
                <UnitModel selection={unit.selection} entries={entries} full />
              )}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 leading-5 text-muted-foreground tabular-nums @min-[40rem]:w-32 @min-[40rem]:flex-col @min-[40rem]:items-end">
              {outcome ? (
                <span>
                  {outcome.confirmed === 0
                    ? gt`No real issues`
                    : gt`${{ real: outcome.confirmed }} real, ${{ fixed: outcome.fixed }} fixed`}
                </span>
              ) : (
                // The dot already reads the status out.
                <span aria-hidden>{status}</span>
              )}
              {props.allowed && canSendFanOutUnitOn(run, unit) ? (
                <Button
                  ref={keepFocus}
                  size="xs"
                  variant="outline"
                  aria-label={gt`Send to next model: ${{ title: unit.title }}`}
                  aria-disabled={props.busy}
                  onClick={() => props.onAction({ type: "next-model", unitId: unit.id })}
                >
                  <T>Send to next model</T>
                </Button>
              ) : null}
            </div>
            {props.laneColumn ? (
              // Cancels the button's extra height, so rows with and without one match.
              <div className="-my-1 flex empty:hidden sm:-my-0.5 @min-[40rem]:w-18 @min-[40rem]:justify-end @min-[40rem]:empty:flex">
                {laneLabel === null && laneModels.length > 0 ? (
                  <div ref={keepFocus} className="flex">
                    <ModelMenu
                      models={laneModels}
                      entries={entries}
                      busy={props.busy}
                      trigger={
                        <Button
                          size="xs"
                          variant="ghost-muted"
                          aria-label={gt`Add a lane to ${{ title: unit.title }}`}
                          aria-disabled={props.busy}
                        />
                      }
                      onPick={(selection) =>
                        props.onAction({ type: "add-lane", unitId: unit.id, selection })
                      }
                    >
                      <PlusIcon />
                      <T context="noun, another model's own take on a unit">Lane</T>
                    </ModelMenu>
                  </div>
                ) : canRemoveFanOutLane(run, unit) ? (
                  <Button
                    ref={keepFocus}
                    size="xs"
                    variant="ghost-muted"
                    aria-label={gt`Remove lane: ${{ title: `${unit.title}, ${modelName}` }}`}
                    aria-disabled={props.busy}
                    onClick={() => props.onAction({ type: "remove-lane", unitId: unit.id })}
                  >
                    <T context="verb, drops a lane">Remove</T>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {props.children}
    </li>
  );
}

/** Apart from its row, so only units that wait on a model follow the clock. */
function UnitNotice(props: {
  run: FanOutRunView;
  unit: FanOutUnitView;
  entries: ReadonlyArray<ProviderInstanceEntry>;
  source: FanOutModelSource;
}) {
  const m = useMessages();
  const { run, unit, entries } = props;
  const readiness = useFanOutReadinessSource(run.lineup, props.source);
  const nameOf = (selection: ModelSelection) => describeFanOutModel(selection, entries).name;
  const notice = fanOutUnitNotice(run, unit, { ...readiness, nameOf }, m);
  return notice ? <p className="text-muted-foreground wrap-anywhere">{notice}</p> : null;
}

function UnitModel(props: {
  selection: ModelSelection;
  entries: ReadonlyArray<ProviderInstanceEntry>;
  /** Wraps a long name instead of cutting it, where the line can grow. */
  full?: boolean;
}) {
  const { entry, name, effort } = describeFanOutModel(props.selection, props.entries);
  return (
    <span
      className={cn(
        "flex min-w-0 gap-x-1.5 leading-5 text-foreground/80",
        props.full ? "items-start" : "items-center",
      )}
    >
      {entry ? (
        <span className="flex h-5 shrink-0 items-center">
          <ProviderInstanceIcon
            driverKind={entry.driverKind}
            displayName={entry.displayName}
            accentColor={entry.accentColor}
            acpRegistryAgentId={entry.acpRegistryAgentId}
            acpRegistryIconUrl={entry.acpRegistryIconUrl}
            showBadge={shouldShowInstanceBadge(entry, props.entries)}
            size="compact"
          />
        </span>
      ) : null}
      <span className={props.full ? "min-w-0 flex-1 wrap-anywhere" : "truncate"}>{name}</span>
      {effort ? <span className="shrink-0 text-muted-foreground">{effort}</span> : null}
    </span>
  );
}

function rankedModelsFor(unit: FanOutUnitView, lineup: FanOutLineup) {
  switch (unit.kind) {
    case "work":
      return lineup.workers;
    case "check":
      return lineup.crossCheck.models;
    case "final":
      return lineup.finalReview.models;
  }
}

function ModelMenu(props: {
  models: ReadonlyArray<ModelSelection>;
  entries: ReadonlyArray<ProviderInstanceEntry>;
  busy?: boolean;
  trigger: ReactElement;
  /** What the trigger shows. */
  children: ReactNode;
  onPick: (selection: ModelSelection) => void;
}) {
  return (
    <Menu>
      <MenuTrigger render={props.trigger}>{props.children}</MenuTrigger>
      <MenuPopup align="end" width="content">
        {props.models.map((selection) => (
          <MenuItem
            key={JSON.stringify([selection.instanceId, selection.model])}
            disabled={props.busy}
            onClick={() => props.onPick(selection)}
          >
            <UnitModel selection={selection} entries={props.entries} full />
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

function WaitingUnitModel(props: {
  environmentId: EnvironmentId;
  run: FanOutRunView;
  unit: FanOutUnitView;
  entries: ReadonlyArray<ProviderInstanceEntry>;
  /** What a lane can change to; only the lineup's workers give takes. */
  laneModels: ReadonlyArray<ModelSelection>;
  onChange: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const { run, unit, entries } = props;
  const current = unit.selection;
  // A unit and its lanes each keep a model of their own.
  const taken = fanOutModelsBeside(run, unit);
  const settings = useEnvironmentSettings(props.environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(props.environmentId));
  const { name, effort } = describeFanOutModel(current, entries);
  const withCapabilities = (instanceId: ProviderInstanceId, model: string) => {
    const entry = entries.find((candidate) => candidate.instanceId === instanceId);
    return entry
      ? {
          instanceId,
          model,
          capabilities: getProviderModelCapabilities(entry.models, model, entry.driverKind),
        }
      : null;
  };
  const pick = (instanceId: ProviderInstanceId, model: string) => {
    const picked = createModelSelection(instanceId, model);
    if (sameFanOutModel(picked, current)) return;
    const ranked = rankedModelsFor(unit, run.lineup).find((other) =>
      sameFanOutModel(other, picked),
    );
    const from = withCapabilities(current.instanceId, current.model);
    const to = withCapabilities(instanceId, model);
    const options =
      ranked?.options ??
      (from && to ? carryCrossCheckEffort({ ...from, options: current.options }, to) : undefined);
    props.onChange(createModelSelection(instanceId, model, options));
  };
  if (unit.laneOf !== undefined) {
    return (
      <ModelMenu
        models={props.laneModels}
        entries={entries}
        trigger={
          <ComposerControl
            size="xs"
            // reads like the full picker on the unit above it
            className="min-w-0 shrink [&>span]:text-current"
            aria-label={gt`Model for ${{ title: unit.title }}: ${{ model: name }}`}
          />
        }
        onPick={props.onChange}
      >
        <UnitModel selection={current} entries={entries} />
      </ModelMenu>
    );
  }
  return (
    <ProviderModelPicker
      environmentId={props.environmentId}
      activeInstanceId={current.instanceId}
      model={current.model}
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={getCustomModelOptionsByInstance(
        settings,
        providers,
        current.instanceId,
        current.model,
      )}
      size="xs"
      triggerAriaLabel={gt`Model for ${{ title: unit.title }}: ${{ model: name }}`}
      triggerDetail={effort}
      triggerSuffix={
        effort ? <span className="shrink-0 text-muted-foreground">{effort}</span> : undefined
      }
      getModelDisabledReason={(_instanceId, model) =>
        taken.includes(model) ? gt`Already on this unit` : null
      }
      onInstanceModelChange={pick}
    />
  );
}

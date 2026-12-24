// apps/web/src/fincke/FanOutLaunchCard.tsx
// a fan-out's live units under the message that asked for it: status, models & the user's calls
import { useAtomValue } from "@effect/atom-react";
import { carryCrossCheckEffort } from "@t3tools/client-runtime/cross-check";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  canChangeFanOutModel,
  canSendFanOutUnitOn,
  canDiscardFanOut,
  canStopFanOut,
  fanOutHoldLabel,
  fanOutProgress,
  fanOutRunsForMessage,
  fanOutRunTitle,
  fanOutSameModelLabel,
  fanOutUnitStatusLabel,
} from "@t3tools/client-runtime/fan-out";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  FanOutAction,
  FanOutHandoff,
  FanOutLineup,
  FanOutRunView,
  FanOutUnitView,
  MessageId,
  ModelSelection,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { sameFanOutModel } from "@t3tools/shared/fanOut";
import { createModelSelection } from "@t3tools/shared/model";
import * as Equal from "effect/Equal";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { memo, use, useId, useState } from "react";

import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { TimelineRowCtx } from "../components/chat/timelineRowContext";
import { Button, InlineButton } from "../components/ui/button";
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
import { describeFanOutModel } from "./fanOutModel";
import { useFanOutThread, useFanOutUpdate } from "./fanOutState";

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

/** Always the same number of rows, so a folded card keeps its height as units move along. */
function foldedUnits(units: ReadonlyArray<FanOutUnitView>): ReadonlyArray<FanOutUnitView> {
  const shown = new Set(
    units.toSorted((left, right) => foldRank(left) - foldRank(right)).slice(0, FOLDED_UNITS),
  );
  return units.filter((unit) => shown.has(unit));
}

// Each update replaces every run, so a card compares its own by value.
interface FanOutRunCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly run: FanOutRunView;
}

const sameRunCard = (previous: FanOutRunCardProps, next: FanOutRunCardProps) =>
  previous.environmentId === next.environmentId &&
  previous.threadId === next.threadId &&
  Equal.equals(previous.run, next.run);

const FanOutRunCard = memo(function FanOutRunCard(props: FanOutRunCardProps) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, threadId, run } = props;
  const { workGroupViewState, onToggleWorkEntry } = use(TimelineRowCtx);
  const composerRef = useComposerHandleContext();
  const { allowed, update } = useFanOutUpdate(environmentId, threadId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const settings = useEnvironmentSettings(environmentId);
  const projectId = useQuietThreadShellSelector(
    scopeThreadRef(environmentId, threadId),
    (shell) => shell?.projectId ?? null,
  );
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  // The list drops rows that scroll away, so an open card is remembered beside the open tool calls.
  const foldKey = `fan-out:${run.requestId}`;
  const [expanded, setExpanded] = useState(() => workGroupViewState.expandedEntries.has(foldKey));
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
        { variant: "destructive" },
      ),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    await act({ type: "stop" });
  };
  const toggleFold = (button: HTMLElement) => {
    const rowId = button.closest<HTMLElement>("[data-timeline-row-id]")?.dataset.timelineRowId;
    if (rowId !== undefined) onToggleWorkEntry(rowId);
    if (expanded) workGroupViewState.expandedEntries.delete(foldKey);
    else workGroupViewState.expandedEntries.add(foldKey);
    setExpanded(!expanded);
  };

  const title = fanOutRunTitle(run, m);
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
  const foldable = count > FOLDED_UNITS;
  const units = foldable && !expanded ? foldedUnits(run.units) : run.units;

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
          <p aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
            {held ? fanOutHoldLabel(run.hold ?? "review_requested", m) : progress.join(", ")}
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
            {canDiscardFanOut(run) ? (
              <Button
                ref={keepFocus}
                size="xs"
                variant="outline"
                aria-disabled={busy}
                onClick={() => void act({ type: "discard" })}
              >
                <T context="verb, drops units that have not started">Discard</T>
              </Button>
            ) : null}
            {held ? (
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
      <ul className="m-0 list-none divide-y divide-border/60 border-t border-border/60 p-0">
        {units.map((unit) => (
          <FanOutUnitRow
            key={unit.id}
            environmentId={environmentId}
            run={run}
            unit={unit}
            entries={entries}
            allowed={allowed}
            busy={busy}
            onAction={(action) => void act(action)}
          />
        ))}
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
  environmentId: EnvironmentId;
  run: FanOutRunView;
  unit: FanOutUnitView;
  entries: ReadonlyArray<ProviderInstanceEntry>;
  allowed: boolean;
  busy: boolean;
  onAction: (action: FanOutAction) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { onOpenThread } = use(TimelineRowCtx);
  const trigger = useSideThreadTrigger();
  const { run, unit, entries } = props;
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

  return (
    <li
      aria-labelledby={sameModel ? `${titleId} ${sameModelId}` : titleId}
      className="flex min-w-0 items-start gap-2.5 px-3 py-2"
      data-fan-out-unit={unit.status}
    >
      <span
        role="img"
        aria-label={status}
        className={cn("mt-1.5 size-2 shrink-0 rounded-full", dotClassName(unit))}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1 @min-[34rem]:flex-row @min-[34rem]:gap-3">
        <div className="min-w-0 flex-1 text-xs leading-5">
          {childThreadId === null ? (
            <span id={titleId} className="block truncate font-medium text-foreground">
              {unit.title}
            </span>
          ) : (
            <span className="flex min-w-0">
              <InlineButton
                ref={keepFocus}
                className="min-w-0 shrink"
                {...trigger((intent) => onOpenThread(childThreadId, undefined, intent))}
              >
                <span id={titleId} className="truncate">
                  {unit.title}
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
        </div>
        <div
          className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs @min-[34rem]:shrink-0 @min-[34rem]:items-start"
          data-fan-out-controls
        >
          <div className="flex min-w-0 @min-[34rem]:w-44">
            {props.allowed && canChangeFanOutModel(run, unit) ? (
              // Cancels the trigger's padding so its icon lines up with the plain model rows.
              <div ref={keepFocus} className="-my-0.5 -ml-2 flex min-w-0">
                <WaitingUnitModel
                  environmentId={props.environmentId}
                  lineup={run.lineup}
                  unit={unit}
                  entries={entries}
                  onChange={(selection) =>
                    props.onAction({ type: "set-model", unitId: unit.id, selection })
                  }
                />
              </div>
            ) : (
              <UnitModel selection={unit.selection} entries={entries} />
            )}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 leading-5 text-muted-foreground tabular-nums @min-[34rem]:w-32 @min-[34rem]:flex-col @min-[34rem]:items-end">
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
        </div>
      </div>
    </li>
  );
}

function UnitModel(props: {
  selection: ModelSelection;
  entries: ReadonlyArray<ProviderInstanceEntry>;
}) {
  const { entry, name, effort } = describeFanOutModel(props.selection, props.entries);
  return (
    <span className="flex min-w-0 items-center gap-1.5 leading-5 text-foreground/80">
      {entry ? (
        <ProviderInstanceIcon
          driverKind={entry.driverKind}
          displayName={entry.displayName}
          accentColor={entry.accentColor}
          acpRegistryAgentId={entry.acpRegistryAgentId}
          acpRegistryIconUrl={entry.acpRegistryIconUrl}
          showBadge={shouldShowInstanceBadge(entry, props.entries)}
          size="compact"
        />
      ) : null}
      <span className="truncate">{name}</span>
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

function WaitingUnitModel(props: {
  environmentId: EnvironmentId;
  lineup: FanOutLineup;
  unit: FanOutUnitView;
  entries: ReadonlyArray<ProviderInstanceEntry>;
  onChange: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const { unit, entries } = props;
  const current = unit.selection;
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
    const ranked = rankedModelsFor(unit, props.lineup).find((other) =>
      sameFanOutModel(other, picked),
    );
    const from = withCapabilities(current.instanceId, current.model);
    const to = withCapabilities(instanceId, model);
    const options =
      ranked?.options ??
      (from && to ? carryCrossCheckEffort({ ...from, options: current.options }, to) : undefined);
    props.onChange(createModelSelection(instanceId, model, options));
  };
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
      onInstanceModelChange={pick}
    />
  );
}

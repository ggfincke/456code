// apps/mobile/src/fincke/FanOutLaunchCard.tsx
// a fan-out's live units under the message that asked for it: status, models & the user's calls
import { carryCrossCheckEffort } from "@t3tools/client-runtime/cross-check";
import {
  canChangeFanOutModel,
  canSendFanOutUnitOn,
  canDiscardFanOut,
  canStopFanOut,
  fanOutHoldLabel,
  fanOutProgress,
  fanOutRunTitle,
  fanOutSameModelLabel,
  fanOutUnitStatusLabel,
} from "@t3tools/client-runtime/fan-out";
import type {
  EnvironmentId,
  FanOutAction,
  FanOutLineup,
  FanOutRunView,
  FanOutUnitView,
  MessageId,
  ModelSelection,
  ProjectId,
  ServerConfig,
  ThreadId,
} from "@t3tools/contracts";
import { sameFanOutModel } from "@t3tools/shared/fanOut";
import * as Equal from "effect/Equal";
import * as Haptics from "expo-haptics";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { memo, useState } from "react";
import { Pressable, View } from "react-native";

import { ProviderIcon } from "../components/ProviderIcon";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { Menu } from "../components/ui/Menu";
import { useOpenLinkedThread } from "../features/threads/useOpenLinkedThread";
import { cn } from "../lib/cn";
import type { ModelOption } from "../lib/modelOptions";
import { useEnvironmentServerConfig, useQuietThreadShellSelector } from "../state/entities";
import { fanOutModelMenu, fanOutModelOptions, fanOutModelView } from "./fanOutModels";
import { useFanOutRequestIds, useFanOutRun, useFanOutUpdate } from "./fanOutState";

const FOLDED_UNITS = 8;

interface FanOutLaunchCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  /** The feed keeps this, since the list drops rows that scroll away. */
  readonly expandedRows: Readonly<Record<string, boolean>>;
  readonly onToggleRow: (rowId: string) => void;
}

/** One card per run the message started. */
export function FanOutLaunchCard(props: FanOutLaunchCardProps) {
  const { environmentId, threadId, onToggleRow } = props;
  const requestIds = useFanOutRequestIds(environmentId, threadId, props.messageId);
  return requestIds.map((requestId) => {
    const rowId = `fan-out:${requestId}`;
    return (
      <FanOutRunCard
        key={requestId}
        environmentId={environmentId}
        threadId={threadId}
        requestId={requestId}
        expanded={props.expandedRows[rowId] ?? false}
        onToggleExpanded={() => onToggleRow(rowId)}
      />
    );
  });
}

interface FanOutRunCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: string;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
}

function FanOutRunCard(props: FanOutRunCardProps) {
  const run = useFanOutRun(props.environmentId, props.threadId, props.requestId);
  return run === null ? null : <FanOutRunContent {...props} run={run} />;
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
    [...units]
      .sort((left, right) => foldRank(left) - foldRank(right))
      .slice(0, FOLDED_UNITS)
      .map((unit) => unit.id),
  );
  return units.filter((unit) => shown.has(unit.id));
}

function FanOutRunContent(props: FanOutRunCardProps & { readonly run: FanOutRunView }) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, threadId, run } = props;
  const { allowed, update } = useFanOutUpdate(environmentId, threadId);
  const [busy, setBusy] = useState(false);
  const config = useEnvironmentServerConfig(environmentId);
  const projectId = useQuietThreadShellSelector(
    { environmentId, threadId },
    (shell) => shell?.projectId ?? null,
  );
  const modelOptions = fanOutModelOptions(config, projectId);

  const act = async (action: FanOutAction) => {
    if (busy) return;
    setBusy(true);
    await update(run.requestId, action);
    setBusy(false);
  };

  const stop = () => {
    void Dialog.confirm({
      title: gt`Stop all units?`,
      message: gt`Units that have not finished are cancelled.`,
      confirmText: gt`Stop all`,
      destructive: true,
      onConfirm: () => void act({ type: "stop" }),
    });
  };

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
  const held = run.status === "held";
  const count = run.units.length;
  const foldable = count > FOLDED_UNITS;
  const units = foldable && !props.expanded ? foldedUnits(run.units) : run.units;

  return (
    <View className="mb-3 overflow-hidden rounded-[20px] border border-border bg-card-alt">
      <View className="min-h-[60px] flex-row flex-wrap items-center gap-x-2 gap-y-1 py-2 pl-4 pr-2">
        <View className="min-w-[140px] flex-1 gap-0.5">
          <Text accessibilityRole="header" className="font-t3-bold text-base text-foreground">
            {fanOutRunTitle(run, m)}
          </Text>
          <Text className="text-xs tabular-nums text-foreground-muted">
            {held ? fanOutHoldLabel(run.hold ?? "review_requested", m) : progress.join(", ")}
          </Text>
        </View>
        {allowed && canStopFanOut(run) ? (
          <Button label={gt`Stop all`} tone="text" disabled={busy} onPress={stop} />
        ) : null}
        {allowed && canDiscardFanOut(run) ? (
          <Button
            label={gt({ context: "verb, drops units that have not started" })`Discard`}
            tone="text"
            disabled={busy}
            onPress={() => void act({ type: "discard" })}
          />
        ) : null}
        {allowed && held ? (
          <Button
            label={gt({ context: "verb, launches the held units" })`Start`}
            tone="primary"
            disabled={busy}
            onPress={() => void act({ type: "start" })}
          />
        ) : null}
      </View>
      {units.map((unit) => (
        <FanOutUnitRow
          key={unit.id}
          environmentId={environmentId}
          threadId={threadId}
          requestId={run.requestId}
          lineup={run.lineup}
          unit={unit}
          config={config}
          projectId={projectId}
          modelOptions={allowed && canChangeFanOutModel(run, unit) ? modelOptions : null}
          canSendOn={allowed && canSendFanOutUnitOn(run, unit)}
        />
      ))}
      {foldable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: props.expanded }}
          onPress={props.onToggleExpanded}
          className="min-h-[44px] justify-center border-t border-border-subtle px-4 active:opacity-70"
        >
          <Text className="text-sm text-foreground-muted">
            {props.expanded ? gt`Show less` : gt`Show all ${{ count }}`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function dotClassName(unit: FanOutUnitView): string {
  if (needsUser(unit)) return "bg-warning-foreground";
  switch (unit.status) {
    case "running":
      return "bg-adaptive-sky-600-400";
    case "completed":
      return "bg-adaptive-emerald-600-400";
    case "waiting":
      return "border border-foreground-muted";
    default:
      return "bg-foreground-muted";
  }
}

interface FanOutUnitRowProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: string;
  readonly lineup: FanOutLineup;
  readonly unit: FanOutUnitView;
  readonly config: ServerConfig | null;
  readonly projectId: ProjectId | null;
  /** What a waiting unit can change to; null when its model is settled. */
  readonly modelOptions: ReadonlyArray<ModelOption> | null;
  readonly canSendOn: boolean;
}

// Every update decodes new units, so an unchanged one is only equal, never the same object.
const sameUnitRow = (previous: FanOutUnitRowProps, next: FanOutUnitRowProps) =>
  previous.environmentId === next.environmentId &&
  previous.threadId === next.threadId &&
  previous.requestId === next.requestId &&
  previous.config === next.config &&
  previous.projectId === next.projectId &&
  previous.modelOptions === next.modelOptions &&
  previous.canSendOn === next.canSendOn &&
  Equal.equals(previous.unit, next.unit) &&
  Equal.equals(previous.lineup, next.lineup);

const FanOutUnitRow = memo(function FanOutUnitRow(props: FanOutUnitRowProps) {
  const gt = useGT();
  const m = useMessages();
  const openThread = useOpenLinkedThread();
  const { update } = useFanOutUpdate(props.environmentId, props.threadId);
  const [busy, setBusy] = useState(false);
  const { unit, config, projectId, modelOptions } = props;
  const { childThreadId, outcome } = unit;
  const view = fanOutModelView(config, unit.selection, projectId);
  const modelLabel = [view.name, view.effort?.currentLabel].filter(Boolean).join(" · ");
  const status = fanOutUnitStatusLabel(unit, m);
  const sameModelLabel = fanOutSameModelLabel(unit, m);
  const outcomeLabel = !outcome
    ? null
    : outcome.confirmed === 0
      ? gt`No real issues`
      : gt`${{ real: outcome.confirmed }} real, ${{ fixed: outcome.fixed }} fixed`;
  const switches = unit.handoffs.map(({ from, reason }) => {
    const { name } = fanOutModelView(config, from, projectId);
    switch (reason) {
      case "out_of_usage":
        return gt`${{ model: name }} ran out, switched`;
      case "refused":
        return gt`${{ model: name }} refused, switched`;
      case "failed":
        return gt`${{ model: name }} failed, switched`;
    }
  });
  const notes = needsUser(unit) && unit.error ? [...switches, unit.error] : switches;

  const act = async (action: FanOutAction) => {
    if (busy) return;
    setBusy(true);
    await update(props.requestId, action);
    setBusy(false);
  };
  const pick = (key: string) => {
    const option = modelOptions?.find((candidate) => candidate.key === key);
    if (!option || option.key === view.option?.key) return;
    void Haptics.selectionAsync();
    void act({
      type: "set-model",
      unitId: unit.id,
      selection: pickedSelection(unit, props.lineup, view.option, option),
    });
  };

  const accessibilityLabel = [
    unit.title,
    modelLabel,
    status,
    outcomeLabel,
    sameModelLabel,
    ...notes,
  ]
    .filter(Boolean)
    .join(", ");
  const content = (
    <View className="min-h-[52px] flex-row items-center gap-3 px-4 py-2">
      <View className={cn("size-2 shrink-0 rounded-full", dotClassName(unit))} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={1} className="font-t3-medium text-sm text-foreground">
          {unit.title}
        </Text>
        <View className="flex-row items-center gap-1.5">
          <ProviderIcon provider={view.driver} iconUrl={view.iconUrl} size={12} />
          <Text numberOfLines={1} className="min-w-0 shrink text-xs text-foreground-muted">
            {modelLabel}
          </Text>
        </View>
        {sameModelLabel ? (
          <Text className="text-xs text-foreground-muted">{sameModelLabel}</Text>
        ) : null}
        {notes.length > 0 ? (
          <Text numberOfLines={3} className="text-xs text-warning-foreground">
            {notes.join(" · ")}
          </Text>
        ) : null}
      </View>
      <Text
        className={cn(
          "max-w-[40%] shrink-0 text-right text-xs tabular-nums",
          needsUser(unit) ? "text-warning-foreground" : "text-foreground-muted",
        )}
      >
        {outcomeLabel ?? status}
      </Text>
      {modelOptions !== null ? (
        <SymbolView
          name="chevron.up.chevron.down"
          size={12}
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
      ) : childThreadId !== null ? (
        <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-subtle" />
      ) : null}
    </View>
  );

  return (
    <View className="border-t border-border-subtle">
      {modelOptions !== null && !busy ? (
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`${{ unit: accessibilityLabel }}. Change model`}
          actions={fanOutModelMenu(modelOptions, view.option, gt`More providers`)}
          onPressAction={({ nativeEvent }) => pick(nativeEvent.event)}
        >
          {content}
        </Menu>
      ) : childThreadId !== null ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={accessibilityLabel}
          accessibilityHint={gt`Opens this agent's thread`}
          onPress={() =>
            openThread({ environmentId: props.environmentId, threadId: childThreadId })
          }
          className="active:opacity-70"
        >
          {content}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={accessibilityLabel} accessibilityState={{ busy }}>
          {content}
        </View>
      )}
      {props.canSendOn ? (
        <View className="pb-3 pl-9 pr-4">
          <Button
            label={gt`Send to next model`}
            accessibilityLabel={gt`Send to next model: ${{ title: unit.title }}`}
            loading={busy}
            onPress={() => void act({ type: "next-model", unitId: unit.id })}
          />
        </View>
      ) : null}
    </View>
  );
}, sameUnitRow);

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

/** The lineup's own settings for the model, else the unit's effort where the model has it. */
function pickedSelection(
  unit: FanOutUnitView,
  lineup: FanOutLineup,
  current: ModelOption | null,
  picked: ModelOption,
): ModelSelection {
  const ranked = rankedModelsFor(unit, lineup).find((other) =>
    sameFanOutModel(other, picked.selection),
  );
  if (ranked) return ranked;
  const options =
    current?.capabilities && picked.capabilities
      ? carryCrossCheckEffort(
          { ...unit.selection, capabilities: current.capabilities },
          { ...picked.selection, capabilities: picked.capabilities },
        )
      : undefined;
  return options ? { ...picked.selection, options } : picked.selection;
}

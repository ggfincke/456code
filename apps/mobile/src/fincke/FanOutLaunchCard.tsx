// apps/mobile/src/fincke/FanOutLaunchCard.tsx
// a fan-out's live units under the message that asked for it: status, models & the user's calls
import { carryCrossCheckEffort } from "@456code/client-runtime/cross-check";
import {
  canChangeFanOutModel,
  canRemoveFanOutLane,
  canSendFanOutUnitOn,
  canStartFanOut,
  canStopFanOut,
  fanOutApproval,
  fanOutCounts,
  fanOutLaneLabel,
  fanOutLaneModels,
  fanOutModelCounts,
  fanOutModelsBeside,
  fanOutProgress,
  fanOutRunTitle,
  fanOutSameModelLabel,
  fanOutSplitModels,
  fanOutSplittable,
  fanOutStartLabel,
  fanOutUnitNotice,
  fanOutUnitRows,
  fanOutUnitStatusLabel,
} from "@456code/client-runtime/fan-out";
import type { EnvironmentId, MessageId, ProjectId, ThreadId } from "@456code/contracts/baseSchemas";
import type {
  FanOutAction,
  FanOutLineup,
  FanOutRunView,
  FanOutUnitView,
} from "@456code/contracts/fanOut";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { ServerConfig } from "@456code/contracts/server";
import { mostlyFanOutModel, sameFanOutModel } from "@456code/shared/fanOut";
import * as Equal from "effect/Equal";
import * as Haptics from "expo-haptics";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { memo, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import Animated, { useAnimatedStyle, type DerivedValue } from "react-native-reanimated";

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
import { useFanOutReadinessSource } from "./fanOutReadiness";
import { canSetDepth, canShareFanOut } from "./fanOutSend";
import { FanOutSplitControl } from "./FanOutSplitControl";
import {
  useFanOutApprovals,
  useFanOutRequestIds,
  useFanOutRun,
  useFanOutUpdate,
} from "./fanOutState";
import { MenuButton } from "./MenuButton";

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

export function FanOutApprovals({
  threadRef,
  maxHeight,
}: {
  threadRef: ScopedThreadRef;
  maxHeight: DerivedValue<number>;
}) {
  const { environmentId, threadId } = threadRef;
  const runs = useFanOutApprovals(environmentId, threadId);
  const heightStyle = useAnimatedStyle(() => ({
    maxHeight: Math.min(320, maxHeight.value / 2),
    flexGrow: 0,
  }));
  if (runs.length === 0) return null;
  return (
    <Animated.ScrollView
      style={heightStyle}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
    >
      <View className="px-3.5">
        {runs.map((run) => (
          <FanOutApproval
            key={JSON.stringify([environmentId, threadId, run.requestId])}
            threadRef={threadRef}
            run={run}
          />
        ))}
      </View>
    </Animated.ScrollView>
  );
}

function FanOutApproval({ threadRef, run }: { threadRef: ScopedThreadRef; run: FanOutRunView }) {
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
    <View className="mb-2 gap-2 rounded-[20px] border border-border bg-card-alt px-3 py-2">
      <View accessibilityLiveRegion="polite">
        <Text accessibilityRole="header" className="font-t3-bold text-sm text-foreground">
          {approval.title}
        </Text>
        <Text className="text-xs text-foreground-muted">{approval.reason}</Text>
      </View>
      <View className="flex-row flex-wrap items-center justify-end gap-1">
        <Button
          label={showRun ? gt`Show pending only` : gt`View full run`}
          tone="text"
          onPress={() => setShowRun(!showRun)}
        />
        <Button
          label={gt({ context: "verb, drops units that have not started" })`Discard`}
          tone="text"
          disabled={busy}
          onPress={() => void decide("discard")}
        />
        <Button
          label={gt({ context: "verb, launches the held units" })`Start`}
          tone="primary"
          disabled={busy}
          onPress={() => void decide("start")}
        />
      </View>
      <ScrollView
        key={showRun ? "run" : "pending"}
        className="max-h-44"
        contentContainerClassName="gap-2"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
      >
        {showRun ? (
          <FanOutRunContent
            environmentId={environmentId}
            threadId={threadId}
            requestId={run.requestId}
            run={run}
            expanded
          />
        ) : (
          approval.units.map((unit) => (
            <View key={unit.id} className="flex-row items-baseline justify-between gap-2">
              <Text className="flex-1 text-sm text-foreground">{unit.title}</Text>
              <Text className="max-w-[40%] text-xs text-foreground-muted">{unit.model}</Text>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

interface FanOutRunCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: string;
  readonly expanded: boolean;
  readonly onToggleExpanded?: () => void;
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

/**
 * Fills the same number of rows, so a folded card keeps its height as units move along. A unit
 * keeps its lanes: where they no longer fit together, the next one that does takes the place.
 */
function foldedUnits(rows: ReadonlyArray<FanOutUnitView>): ReadonlyArray<FanOutUnitView> {
  const groups = rows
    .filter((unit) => unit.laneOf === undefined)
    .map((unit) => {
      const members = rows.filter((other) => other === unit || other.laneOf === unit.id);
      return { members, rank: Math.min(...members.map(foldRank)) };
    });
  const shown = new Set<FanOutUnitView>();
  for (const { members } of groups.sort((left, right) => left.rank - right.rank)) {
    if (shown.size + members.length > FOLDED_UNITS) continue;
    for (const unit of members) shown.add(unit);
  }
  return rows.filter((unit) => shown.has(unit));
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
  const planOn = useQuietThreadShellSelector(
    { environmentId, threadId },
    (shell) => shell?.interactionMode === "plan",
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
  const count = run.units.length;
  // approved units go on while others wait, so the card then says both
  const underway = waiting < count - stopped;
  const startLabel = fanOutStartLabel(run, planOn, m);
  const finishes = canSetDepth(config);
  const finishing = run.finishing === true && canStopFanOut(run);
  const status = [
    startLabel,
    finishing ? gt`Finishing current work` : null,
    startLabel === null || underway ? progress.join(", ") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const foldable = props.onToggleExpanded !== undefined && count > FOLDED_UNITS;
  const rows = fanOutUnitRows(run.units);
  const units = foldable && !props.expanded ? foldedUnits(rows) : rows;
  const nameOf = (selection: ModelSelection) => fanOutModelView(config, selection, projectId).name;
  const modelCounts = fanOutModelCounts(run);
  const editsLanes = allowed && canShareFanOut(config);
  const source = {
    providers: config?.providers ?? [],
    settings: config?.settings,
    projectId,
    now: 0,
  };
  // the offers above stay on a still clock; only these notices follow usage resets
  const readiness = useFanOutReadinessSource(
    run.lineup,
    source,
    run.units.some(
      ({ status }) => status === "waiting" || status === "out_of_usage" || status === "unchecked",
    ),
  );
  const splitModels = fanOutSplitModels(run, source);
  const splittable = editsLanes ? fanOutSplittable(run, splitModels) : 0;
  const laneModelsFor = (unit: FanOutUnitView) =>
    editsLanes && run.finishing !== true ? fanOutLaneModels(run, unit, source) : [];
  // read from every unit, so folding never moves the statuses sideways
  const laneColumn =
    editsLanes &&
    run.units.some((unit) => canRemoveFanOutLane(run, unit) || laneModelsFor(unit).length > 0);

  return (
    <View className="mb-3 overflow-hidden rounded-[20px] border border-border bg-card-alt">
      <View className="min-h-[60px] flex-row flex-wrap items-center gap-x-2 gap-y-1 py-2 pl-4 pr-2">
        <View className="min-w-[140px] flex-1 gap-0.5">
          <Text accessibilityRole="header" className="font-t3-bold text-base text-foreground">
            {finishes ? <RunCounts run={run} /> : fanOutRunTitle(run, m)}
          </Text>
          <Text className="text-xs tabular-nums text-foreground-muted">{status}</Text>
        </View>
        {allowed && finishes && !finishing && canStopFanOut(run) && run.status !== "stopped" ? (
          <Button
            label={gt`Finish current work`}
            accessibilityHint={gt`Units that started go on, and no new ones are added`}
            tone="text"
            disabled={busy}
            onPress={() => void act({ type: "finish" })}
          />
        ) : null}
        {allowed && canStopFanOut(run) ? (
          <Button label={gt`Stop all`} tone="text" disabled={busy} onPress={stop} />
        ) : null}
        {allowed && run.status !== "held" && canStartFanOut(run) ? (
          <Button
            label={gt({ context: "verb, launches the held units" })`Start`}
            tone="primary"
            disabled={busy}
            onPress={() => void act({ type: "start" })}
          />
        ) : null}
        {modelCounts.length > 1 ? (
          <Text className="basis-full pr-2 text-xs tabular-nums text-foreground-muted">
            {modelCounts
              .map(
                (entry) => gt`${{ count: entry.count }} on ${{ model: nameOf(entry.selection) }}`,
              )
              .join(", ")}
          </Text>
        ) : null}
      </View>
      {splittable > 0 ? (
        <View className="border-t border-border-subtle">
          <FanOutSplitControl
            compact
            label={gt`Split for the ${{ count: splittable }} still waiting`}
            models={splitModels}
            canWeight={
              config?.environment.capabilities.fanOutWeights === true &&
              splitModels.length === run.lineup.sharing?.count
            }
            weights={run.lineup.sharing?.weights}
            nameOf={nameOf}
            mostly={mostlyFanOutModel(run.lineup)}
            disabled={busy}
            onChange={(mostly, weights) =>
              void act({ type: "set-split", mostly, ...(weights ? { weights } : {}) })
            }
          />
        </View>
      ) : null}
      {units.map((unit) => (
        <FanOutUnitRow
          key={unit.id}
          environmentId={environmentId}
          threadId={threadId}
          requestId={run.requestId}
          lineup={run.lineup}
          unit={unit}
          notice={fanOutUnitNotice(run, unit, { ...readiness, nameOf }, m)}
          config={config}
          projectId={projectId}
          modelOptions={allowed && canChangeFanOutModel(run, unit) ? modelOptions : null}
          takenModels={fanOutModelsBeside(run, unit)}
          canSendOn={allowed && canSendFanOutUnitOn(run, unit)}
          laneColumn={laneColumn}
          laneModels={laneModelsFor(unit)}
          canRemoveLane={laneColumn && canRemoveFanOutLane(run, unit)}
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

function RunCounts({ run }: { readonly run: FanOutRunView }) {
  const gt = useGT();
  const { workers, reviews, lanes, retries } = fanOutCounts(run);
  return [
    gt`${plural(
      { count: workers },
      { one: part`${{ count: workers }} worker`, other: part`${{ count: workers }} workers` },
    )}`,
    reviews > 0
      ? gt`${plural(
          { count: reviews },
          { one: part`${{ count: reviews }} review`, other: part`${{ count: reviews }} reviews` },
        )}`
      : null,
    lanes > 0
      ? gt`${plural(
          { count: lanes },
          { one: part`${{ count: lanes }} lane`, other: part`${{ count: lanes }} lanes` },
        )}`
      : null,
    retries > 0
      ? gt`${plural(
          { count: retries },
          { one: part`${{ count: retries }} retry`, other: part`${{ count: retries }} retries` },
        )}`
      : null,
  ]
    .filter((entry) => entry !== null)
    .join(" · ");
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
  /** What usage & availability mean for a unit that waits or ran out. */
  readonly notice: string | null;
  readonly config: ServerConfig | null;
  readonly projectId: ProjectId | null;
  /** What a waiting unit can change to; null when its model is settled. */
  readonly modelOptions: ReadonlyArray<ModelOption> | null;
  /** A unit and its lanes each keep a model of their own; these are the others' models. */
  readonly takenModels: ReadonlyArray<string>;
  readonly canSendOn: boolean;
  /** Some unit here can take or lose a lane, so every row keeps room for that button. */
  readonly laneColumn: boolean;
  readonly laneModels: ReadonlyArray<ModelSelection>;
  readonly canRemoveLane: boolean;
}

// Every update decodes new units, so an unchanged one is only equal, never the same object.
const sameUnitRow = (previous: FanOutUnitRowProps, next: FanOutUnitRowProps) =>
  previous.environmentId === next.environmentId &&
  previous.threadId === next.threadId &&
  previous.requestId === next.requestId &&
  previous.notice === next.notice &&
  previous.config === next.config &&
  previous.projectId === next.projectId &&
  previous.modelOptions === next.modelOptions &&
  previous.canSendOn === next.canSendOn &&
  previous.laneColumn === next.laneColumn &&
  previous.canRemoveLane === next.canRemoveLane &&
  Equal.equals(previous.laneModels, next.laneModels) &&
  Equal.equals(previous.takenModels, next.takenModels) &&
  Equal.equals(previous.unit, next.unit) &&
  Equal.equals(previous.lineup, next.lineup);

const FanOutUnitRow = memo(function FanOutUnitRow(props: FanOutUnitRowProps) {
  const gt = useGT();
  const m = useMessages();
  const openThread = useOpenLinkedThread();
  const { update } = useFanOutUpdate(props.environmentId, props.threadId);
  const [busy, setBusy] = useState(false);
  const stacked = useWindowDimensions().fontScale >= 1.5;
  const { unit, config, projectId, laneModels } = props;
  const laneLabel = fanOutLaneLabel(unit, m);
  const isLane = laneLabel !== null;
  const freeModels =
    props.modelOptions?.filter(
      ({ selection }) =>
        !props.takenModels.includes(selection.model) &&
        // only the lineup's workers give takes
        (!isLane || props.lineup.workers.some((worker) => sameFanOutModel(worker, selection))),
    ) ?? [];
  const { childThreadId, outcome } = unit;
  const view = fanOutModelView(config, unit.selection, projectId);
  const modelOptions = freeModels.some((option) => option.key !== view.option?.key)
    ? freeModels
    : null;
  const modelLabel = [view.fullName, view.effort?.currentLabel].filter(Boolean).join(" · ");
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
    props.notice,
  ]
    .filter(Boolean)
    .join(", ");
  const statusText = (
    <Text
      className={cn(
        "text-xs tabular-nums",
        !stacked && "max-w-[40%] shrink-0 text-right",
        needsUser(unit) ? "text-warning-foreground" : "text-foreground-muted",
      )}
    >
      {outcomeLabel ?? status}
    </Text>
  );
  const content = (
    <View
      className={cn(
        "min-h-[52px] flex-row items-center gap-3 py-2",
        isLane ? "pl-9" : "pl-4",
        props.laneColumn ? "pr-1" : "pr-4",
      )}
    >
      <View className={cn("size-2 shrink-0 rounded-full", dotClassName(unit))} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text
          numberOfLines={stacked ? 3 : 1}
          className={cn(
            "text-sm",
            isLane ? "text-foreground-muted" : "font-t3-medium text-foreground",
          )}
        >
          {laneLabel ?? unit.title}
        </Text>
        <View className="flex-row items-center gap-1.5">
          <ProviderIcon provider={view.driver} iconUrl={view.iconUrl} size={12} />
          <Text className="min-w-0 shrink text-xs text-foreground-muted">{modelLabel}</Text>
        </View>
        {stacked ? statusText : null}
        {sameModelLabel ? (
          <Text className="text-xs text-foreground-muted">{sameModelLabel}</Text>
        ) : null}
        {notes.length > 0 ? (
          <Text numberOfLines={3} className="text-xs text-warning-foreground">
            {notes.join(" · ")}
          </Text>
        ) : null}
        {props.notice ? (
          <Text className="text-xs text-foreground-muted">{props.notice}</Text>
        ) : null}
      </View>
      {stacked ? null : statusText}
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

  const row =
    modelOptions !== null && !busy ? (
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
        onPress={() => openThread({ environmentId: props.environmentId, threadId: childThreadId })}
        className="active:opacity-70"
      >
        {content}
      </Pressable>
    ) : (
      <View accessible accessibilityLabel={accessibilityLabel} accessibilityState={{ busy }}>
        {content}
      </View>
    );
  return (
    <View className={isLane ? undefined : "border-t border-border-subtle"}>
      {props.laneColumn ? (
        <View className="flex-row flex-wrap items-center pr-2">
          <View className={stacked ? "w-full" : "min-w-[200px] flex-1"}>{row}</View>
          <View
            className={
              stacked ? cn("items-start pb-2", isLane ? "pl-12" : "pl-7") : "min-w-[72px] items-end"
            }
          >
            {laneModels.length > 0 ? (
              <MenuButton
                accessibilityLabel={gt`Add a lane to ${{ title: unit.title }}`}
                actions={laneModels.map((selection, index) => {
                  const lane = fanOutModelView(config, selection, projectId);
                  return {
                    id: String(index),
                    title: [lane.name, lane.effort?.currentLabel].filter(Boolean).join(" · "),
                  };
                })}
                disabled={busy}
                onSelect={(index) => {
                  const selection = laneModels[Number(index)];
                  if (selection) void act({ type: "add-lane", unitId: unit.id, selection });
                }}
              >
                <Text className="text-xs font-t3-medium text-primary-text">
                  {gt({ context: "button, adds another model's own take on a unit" })`+ Lane`}
                </Text>
              </MenuButton>
            ) : props.canRemoveLane ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Remove lane: ${{ title: `${unit.title}, ${view.name}` }}`}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => void act({ type: "remove-lane", unitId: unit.id })}
                className={cn(
                  "min-h-11 justify-center rounded-xl px-2 active:opacity-70",
                  busy && "opacity-45",
                )}
              >
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {gt({ context: "verb, drops a lane" })`Remove`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : (
        row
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

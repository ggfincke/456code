// apps/mobile/src/fincke/FanOutLineupFields.tsx
// the lineup's cards, shared by the fan-out sheet & Settings
import {
  canUncheckFanOutWorker,
  crossCheckLabel,
  fanOutAggressionHint,
  fanOutAggressionLabel,
  fanOutChecksOwnWork,
  type FanOutModelProblem,
  type FanOutModelReadiness,
  fanOutRoleLabel,
  fanOutRoleReadiness,
  type FanOutRoleReadiness,
  withFanOutWorker,
  withRankedModels,
  withReplacedModel,
} from "@456code/client-runtime/fan-out";
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import {
  FAN_OUT_AGGRESSION_LEVELS,
  FAN_OUT_RANKED_LIMIT,
  FanOutCrossCheckMode,
  type FanOutLineup,
  type FanOutRole,
} from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { ServerConfig } from "@456code/contracts/server";
import {
  mostlyFanOutModel,
  sameFanOutModel,
  withFanOutSplit,
  workingFanOutModels,
} from "@456code/shared/fanOut";
import { useNavigation } from "@react-navigation/native";
import type { MenuAction } from "@react-native-menu/menu";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";

import { ProviderIcon } from "../components/ProviderIcon";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { pushSettingsPage } from "../features/settings/settings-navigation";
import { cn } from "../lib/cn";
import { useEnvironmentServerConfig } from "../state/entities";
import { withRememberedModelOptions } from "../state/use-model-option-memory";
import { EffortMenu } from "./EffortMenu";
import type { FanOutModelSheetParams } from "./FanOutModelSheet";
import {
  fanOutModelOptions,
  fanOutModelView,
  listenForFanOutPick,
  type FanOutModelPick,
} from "./fanOutModels";
import { useFanOutReadinessSource } from "./fanOutReadiness";
import { canSetDepth, canShareFanOut } from "./fanOutSend";
import { FanOutSplitControl } from "./FanOutSplitControl";
import { MenuButton } from "./MenuButton";
import { Segments } from "./Segments";

const CROSS_CHECK_MODES = ["off", ...FanOutCrossCheckMode.literals] as const;

const roleModels = (lineup: FanOutLineup, role: FanOutRole) =>
  role === "workers" ? lineup.workers : lineup[role].models;

export function FanOutLineupFields(props: {
  readonly lineup: FanOutLineup;
  readonly onChange: (lineup: FanOutLineup) => void;
  readonly environmentId: EnvironmentId;
  /** Names the lineup being edited, so a pick finds it again after a remount & never another one. */
  readonly pickKey: string;
  /** Whose switched-off providers count as unavailable; Settings has no project. */
  readonly projectId?: ProjectId | null;
  readonly disabled?: boolean;
  /** Off in a sheet, where opening a Settings page would close the screen under it. */
  readonly linksSettings?: boolean;
  /** Settings names the group over its first card & explains it under the last. */
  readonly title?: string;
  readonly footer?: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const config = useEnvironmentServerConfig(props.environmentId);
  const { environmentId, projectId = null, pickKey, lineup, disabled = false, onChange } = props;
  const sharing = canShareFanOut(config);
  const aggressionLabel = gt`Aggression`;
  const readinessSource = useFanOutReadinessSource(lineup, {
    providers: config?.providers ?? [],
    settings: config?.settings,
    projectId,
  });
  const openProvider = ({ instanceId }: NonNullable<FanOutModelProblem["settings"]>) =>
    instanceId === null
      ? pushSettingsPage(navigation, "SettingsProviderAccounts")
      : pushSettingsPage(navigation, "SettingsProvider", { environmentId, instanceId });

  const setModels = (role: FanOutRole, models: readonly ModelSelection[]) =>
    onChange(
      role === "workers" && !sharing
        ? { ...lineup, workers: models.slice(0, FAN_OUT_RANKED_LIMIT) }
        : withRankedModels(lineup, role, models),
    );
  const onPicked = useEffectEvent(({ role, from, to }: FanOutModelPick) => {
    if (disabled) return;
    const picked = withRememberedModelOptions(to);
    const models = roleModels(lineup, role);
    if (from) onChange(withReplacedModel(lineup, role, from, picked));
    // another device can add the same model while the picker is open
    else if (!models.some((model) => sameFanOutModel(model, to)))
      setModels(role, [...models, picked]);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- receives the pick from the model sheet, a separate route
  useEffect(() => listenForFanOutPick(pickKey, (pick) => onPicked(pick)), [pickKey]);
  const pickModel = (role: FanOutRole, from: ModelSelection | null) =>
    navigation.navigate("FanOutModel", {
      environmentId,
      projectId,
      role,
      from,
      except: roleModels(lineup, role).filter((selection) => selection !== from),
      pickKey,
    } satisfies FanOutModelSheetParams);

  const readinessOf = (role: FanOutRole) =>
    fanOutRoleReadiness(
      {
        ...readinessSource,
        lineup,
        sharing,
        nameOf: (selection) => fanOutModelView(config, selection, projectId).name,
      },
      role,
      m,
    );
  const roleRows = (role: FanOutRole) => (
    <RoleModels
      config={config}
      projectId={projectId}
      role={role}
      lineup={lineup}
      sharing={sharing}
      readiness={readinessOf(role)}
      disabled={disabled}
      onProvider={props.linksSettings === false ? null : openProvider}
      onChange={onChange}
      onModels={(models) => setModels(role, models)}
      onPick={(from) => pickModel(role, from)}
    />
  );
  const crossCheckHint = (mode: (typeof CROSS_CHECK_MODES)[number]) => {
    switch (mode) {
      case "off":
        return gt`No unit is checked by another agent`;
      case "risky":
        return gt`Only units marked risky`;
      case "batched":
        return gt`Finished units, checked in groups`;
      case "each":
        return gt`Every unit on its own`;
    }
  };
  const { enabled: crossChecks, mode = "batched" } = lineup.crossCheck;
  const crossCheckMode = crossChecks ? mode : "off";
  const review = (role: "crossCheck" | "finalReview") => (
    <>
      {role === "crossCheck" && canSetDepth(config) ? (
        <View className="gap-2 px-4 py-3">
          <Text textRole="body" className={cn("text-foreground", disabled && "opacity-45")}>
            {fanOutRoleLabel(role, m)}
          </Text>
          <Segments
            accessibilityLabel={fanOutRoleLabel(role, m)}
            options={CROSS_CHECK_MODES.map((value) => ({
              value,
              label: crossCheckLabel(value, m),
              hint: crossCheckHint(value),
            }))}
            selected={crossCheckMode}
            disabled={disabled}
            onSelect={(next) =>
              onChange({
                ...lineup,
                crossCheck:
                  next === "off"
                    ? { ...lineup.crossCheck, enabled: false }
                    : { ...lineup.crossCheck, enabled: true, mode: next },
              })
            }
          />
          <Text textRole="footnote" className="text-foreground-muted">
            {crossCheckHint(crossCheckMode)}
          </Text>
        </View>
      ) : (
        <ListToggleRow
          label={fanOutRoleLabel(role, m)}
          value={lineup[role].enabled}
          disabled={disabled}
          onValueChange={(enabled) => onChange({ ...lineup, [role]: { ...lineup[role], enabled } })}
        />
      )}
      {lineup[role].enabled ? (
        <View className="border-t border-border-subtle">{roleRows(role)}</View>
      ) : null}
    </>
  );
  const working = workingFanOutModels(lineup);

  return (
    <View className="gap-5">
      <SettingsSection {...(props.title ? { title: props.title } : {})}>
        <View className="gap-2 px-4 py-3">
          <Text textRole="body" className={cn("text-foreground", disabled && "opacity-45")}>
            {aggressionLabel}
          </Text>
          <Segments
            accessibilityLabel={aggressionLabel}
            options={FAN_OUT_AGGRESSION_LEVELS.map((level) => ({
              value: level,
              label: fanOutAggressionLabel(level, m),
              hint: fanOutAggressionHint(level, m),
            }))}
            selected={lineup.aggression}
            disabled={disabled}
            onSelect={(aggression) => onChange({ ...lineup, aggression })}
          />
          <Text textRole="footnote" className="text-foreground-muted">
            {fanOutAggressionHint(lineup.aggression, m)}
          </Text>
        </View>
      </SettingsSection>
      <SettingsSection title={fanOutRoleLabel("workers", m)}>
        {roleRows("workers")}
        {sharing && working.length > 1 ? (
          <View className="border-t border-border-subtle">
            <FanOutSplitControl
              label={gt({ context: "how models share the units" })`Split`}
              models={working}
              canWeight={config?.environment.capabilities.fanOutWeights === true}
              weights={lineup.sharing?.weights}
              nameOf={(selection) => fanOutModelView(config, selection, projectId).name}
              mostly={mostlyFanOutModel(lineup)}
              disabled={disabled}
              onChange={(mostly, weights) => onChange(withFanOutSplit(lineup, mostly, weights))}
            />
          </View>
        ) : null}
      </SettingsSection>
      <SettingsSection title={gt({ context: "the reviews of a fan-out's work" })`Checks`}>
        {review("crossCheck")}
        <View className="border-t border-border-subtle">{review("finalReview")}</View>
      </SettingsSection>
      <SettingsSection {...(props.footer ? { footer: props.footer } : {})}>
        <ListToggleRow
          label={gt`Review split before launch`}
          value={lineup.reviewSplit}
          disabled={disabled}
          onValueChange={(reviewSplit) => onChange({ ...lineup, reviewSplit })}
        />
      </SettingsSection>
    </View>
  );
}

function RoleModels(props: {
  readonly config: ServerConfig | null;
  readonly projectId: ProjectId | null;
  readonly role: FanOutRole;
  readonly lineup: FanOutLineup;
  readonly sharing: boolean;
  readonly readiness: FanOutRoleReadiness;
  readonly disabled: boolean;
  /** Opens where a provider is fixed; null where Settings cannot be opened. */
  readonly onProvider: ((target: NonNullable<FanOutModelProblem["settings"]>) => void) | null;
  readonly onChange: (lineup: FanOutLineup) => void;
  readonly onModels: (models: readonly ModelSelection[]) => void;
  /** Opens the picker, to change this model or with null to add one. */
  readonly onPick: (from: ModelSelection | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { config, projectId, role, lineup, disabled, readiness, onProvider } = props;
  const roleLabel = fanOutRoleLabel(role, m);
  const models = roleModels(lineup, role);
  const checklist = role === "workers" && props.sharing;
  const working = checklist ? workingFanOutModels(lineup).length : models.length;
  // the model with most of the units always leads the list
  const fixed = checklist && mostlyFanOutModel(lineup) !== null ? 1 : 0;
  const canSwap = (upper: number) =>
    upper >= fixed && upper + 1 < models.length && upper < working === upper + 1 < working;
  const swap = (upper: number) => {
    const next = [...models];
    next.splice(upper, 2, ...models.slice(upper, upper + 2).reverse());
    props.onModels(next);
  };
  const empty = models.length === 0;
  const canAdd = !disabled && fanOutModelOptions(config, projectId, models).length > 0;

  return (
    <>
      {readiness.rule || readiness.notice ? (
        <View className="gap-1 border-b border-border-subtle px-4 py-3">
          {readiness.notice ? (
            <Text
              accessibilityLiveRegion="polite"
              textRole="footnote"
              className={
                readiness.notice.tone === "warning" ? "text-warning-foreground" : "text-foreground"
              }
            >
              {readiness.notice.text}
            </Text>
          ) : null}
          {readiness.rule ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {readiness.rule}
            </Text>
          ) : null}
        </View>
      ) : null}
      {models.map((selection, index) => (
        <LineupModelRow
          key={`${selection.instanceId}:${selection.model}`}
          config={config}
          projectId={projectId}
          roleLabel={roleLabel}
          selection={selection}
          readiness={readiness.models[index]}
          onProvider={onProvider}
          position={index + 1}
          count={models.length}
          disabled={disabled}
          {...(checklist
            ? {
                check: {
                  works: index < working,
                  locked: index < working && !canUncheckFanOutWorker(lineup),
                  onChange: (works: boolean) =>
                    props.onChange(withFanOutWorker(lineup, selection, works)),
                },
              }
            : {})}
          onEffort={(next) => props.onChange(withReplacedModel(lineup, role, selection, next))}
          onPick={() => props.onPick(selection)}
          onMoveUp={canSwap(index - 1) ? () => swap(index - 1) : null}
          onMoveDown={canSwap(index) ? () => swap(index) : null}
          onRemove={() => props.onModels(models.filter((other) => other !== selection))}
        />
      ))}
      {models.length < FAN_OUT_RANKED_LIMIT ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            empty
              ? gt`${{ role: roleLabel }}, pick a model`
              : gt`${{ role: roleLabel }}, add a model`
          }
          accessibilityState={{ disabled: !canAdd }}
          disabled={!canAdd}
          onPress={() => props.onPick(null)}
          className={cn(
            "min-h-12 flex-row items-center gap-3 px-4 active:opacity-70",
            !empty && "border-t border-border-subtle",
            !canAdd && "opacity-45",
          )}
        >
          <View className="size-6 items-center justify-center">
            <SymbolView
              name="plus"
              size={16}
              tintColorClassName="accent-primary-text"
              type="monochrome"
            />
          </View>
          <Text textRole="footnote" className="shrink font-t3-medium text-primary-text">
            {empty ? gt`Pick a model` : gt`Add a model`}
          </Text>
        </Pressable>
      ) : null}
      {role === "crossCheck" && fanOutChecksOwnWork(lineup) ? (
        <Text textRole="footnote" className="px-4 pb-3 text-foreground-muted">
          {gt`Same model as a worker. A fresh agent checks it.`}
        </Text>
      ) : null}
    </>
  );
}

function LineupModelRow(props: {
  readonly config: ServerConfig | null;
  readonly projectId: ProjectId | null;
  readonly roleLabel: string;
  readonly selection: ModelSelection;
  readonly readiness: FanOutModelReadiness | undefined;
  readonly onProvider: ((target: NonNullable<FanOutModelProblem["settings"]>) => void) | null;
  readonly position: number;
  readonly count: number;
  readonly disabled: boolean;
  /** Set where the row is checked to share the units; other lists run in order. */
  readonly check?: {
    readonly works: boolean;
    /** The last working model stays checked. */
    readonly locked: boolean;
    readonly onChange: (works: boolean) => void;
  };
  readonly onEffort: (selection: ModelSelection) => void;
  readonly onPick: () => void;
  readonly onMoveUp: (() => void) | null;
  readonly onMoveDown: (() => void) | null;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const { check, disabled, roleLabel, onMoveUp, onMoveDown } = props;
  const stacked = useWindowDimensions().fontScale >= 1.5;
  const view = fanOutModelView(props.config, props.selection, props.projectId);
  const place = props.readiness?.place ?? null;
  const problem = props.readiness?.problem ?? null;
  const urgent = props.readiness?.urgent === true;
  const idle = props.readiness?.state === "backup";
  const target = problem?.settings ?? null;
  const position = !check && props.count > 1 ? gt`position ${{ position: props.position }}` : null;
  const actions: MenuAction[] = [
    { id: "change", title: gt`Change model`, image: "arrow.left.arrow.right" },
    ...(onMoveUp ? [{ id: "up", title: gt`Move up`, image: "arrow.up" }] : []),
    ...(onMoveDown ? [{ id: "down", title: gt`Move down`, image: "arrow.down" }] : []),
    {
      id: "remove",
      title: gt({ context: "verb, removes a model from a list" })`Remove`,
      image: "trash",
      attributes: { destructive: true },
    },
  ];
  return (
    <View
      className={cn(
        "flex-row items-start pr-1",
        props.position > 1 && "border-t border-border-subtle",
      )}
    >
      <View className="min-w-0 flex-1 flex-row flex-wrap items-center">
        <Pressable
          accessibilityRole={check ? "checkbox" : "button"}
          accessibilityLabel={[roleLabel, view.fullName, position, place, problem?.label]
            .filter(Boolean)
            .join(", ")}
          {...(check ? {} : { accessibilityHint: gt`Opens the model picker` })}
          accessibilityState={{
            disabled: disabled || check?.locked === true,
            ...(check ? { checked: check.works } : {}),
          }}
          disabled={disabled || check?.locked === true}
          onPress={() => {
            if (!check) return props.onPick();
            void Haptics.selectionAsync();
            check.onChange(!check.works);
          }}
          className={cn(
            // the effort control drops to its own line before a long name has to wrap
            "min-h-12 flex-row items-center gap-3 pl-4 pr-1 active:opacity-70",
            stacked ? "w-full py-2" : "min-w-[160px] max-w-full shrink grow py-2",
            disabled && "opacity-45",
          )}
        >
          {check ? (
            <View
              className={cn("size-6 items-center justify-center", check.locked && "opacity-45")}
            >
              <SymbolView
                name={check.works ? "checkmark.circle.fill" : "circle"}
                size={22}
                tintColorClassName={check.works ? "accent-primary" : "accent-icon-subtle"}
                type="monochrome"
              />
            </View>
          ) : position ? (
            <Text textRole="footnote" className="tabular-nums text-foreground-muted">
              {props.position}
            </Text>
          ) : null}
          <ProviderIcon provider={view.driver} iconUrl={view.iconUrl} size={18} />
          <View className="min-w-0 shrink flex-row flex-wrap items-center gap-x-2">
            <Text
              textRole="footnote"
              className={cn(
                "min-w-0 shrink font-t3-medium",
                idle ? "text-foreground-muted" : "text-foreground",
              )}
            >
              {view.fullName}
            </Text>
            {place ? (
              <Text
                textRole="footnote"
                className={idle ? "text-foreground-muted" : "text-foreground"}
              >
                {place}
              </Text>
            ) : null}
            {problem ? (
              <Text
                textRole="footnote"
                className={urgent ? "text-warning-foreground" : "text-foreground-muted"}
              >
                {problem.label}
              </Text>
            ) : null}
          </View>
        </Pressable>
        {view.option ? (
          <View className={stacked ? "pl-2" : undefined}>
            <EffortMenu
              option={view.option}
              selection={props.selection}
              accessibilityLabel={(effort) =>
                gt`${{ role: roleLabel }}, ${{ model: view.fullName }} reasoning effort, ${{ effort }}`
              }
              disabled={disabled}
              onChange={props.onEffort}
            />
          </View>
        ) : null}
        {problem ? (
          <View className="w-full pb-3 pl-4 pr-1">
            <Text textRole="footnote" className="text-foreground-muted">
              {[problem.reason, problem.remedy].filter(Boolean).join(" ")}
            </Text>
            {target && props.onProvider ? (
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={gt`Provider settings for ${{ model: view.fullName }}`}
                onPress={() => props.onProvider?.(target)}
                className="min-h-11 justify-center self-start active:opacity-70"
              >
                <Text textRole="footnote" className="font-t3-medium text-primary-text">
                  {gt`Provider settings`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
      <MenuButton
        accessibilityLabel={gt`${{ role: roleLabel }}, change, move or remove ${{ model: view.fullName }}`}
        actions={actions}
        disabled={disabled}
        onSelect={(action) => {
          if (action === "change") props.onPick();
          else if (action === "up") onMoveUp?.();
          else if (action === "down") onMoveDown?.();
          else if (action === "remove") props.onRemove();
        }}
      >
        <SymbolView
          name="ellipsis"
          size={18}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </MenuButton>
    </View>
  );
}

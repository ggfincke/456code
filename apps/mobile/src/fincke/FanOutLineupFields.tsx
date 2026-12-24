// apps/mobile/src/fincke/FanOutLineupFields.tsx
// the lineup rows the fan-out sheet & Settings share; the caller supplies the card
import {
  fanOutAggressionHint,
  fanOutAggressionLabel,
  fanOutChecksOwnWork,
  fanOutRoleLabel,
  withPrimaryModel,
  withRankedModels,
} from "@t3tools/client-runtime/fan-out";
import {
  FAN_OUT_AGGRESSION_LEVELS,
  FAN_OUT_RANKED_LIMIT,
  type EnvironmentId,
  type FanOutLineup,
  type FanOutRole,
  type ModelSelection,
  type ProjectId,
  type ServerConfig,
} from "@t3tools/contracts";
import { sameFanOutModel } from "@t3tools/shared/fanOut";
import type { MenuAction } from "@react-native-menu/menu";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { ProviderIcon } from "../components/ProviderIcon";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { ListRowLayout } from "../components/ui/ListRowLayout";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { Menu } from "../components/ui/Menu";
import { segmentedControlColors } from "../components/ui/segmentedControlColors";
import { useControlTheme } from "../components/ui/useControlTheme";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../lib/cn";
import { useEnvironmentServerConfig } from "../state/entities";
import { withRememberedModelOptions } from "../state/use-model-option-memory";
import { withConsultationParticipantEffort } from "./consultation";
import { EffortBars, useEffortTint } from "./EffortBars";
import { fanOutModelMenu, fanOutModelOptions, fanOutModelView } from "./fanOutModels";

const roleModels = (lineup: FanOutLineup, role: FanOutRole) =>
  role === "workers" ? lineup.workers : lineup[role].models;

export function FanOutLineupFields(props: {
  readonly lineup: FanOutLineup;
  readonly onChange: (lineup: FanOutLineup) => void;
  readonly environmentId: EnvironmentId;
  /** Whose switched-off providers count as unavailable; Settings has no project. */
  readonly projectId?: ProjectId | null;
  /** Lists every ranked model with controls to add, remove and reorder. */
  readonly ranked?: boolean;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const config = useEnvironmentServerConfig(props.environmentId);
  const { lineup, onChange } = props;
  const disabled = props.disabled === true;
  const role = (name: FanOutRole) => (
    <RoleModels
      config={config}
      projectId={props.projectId ?? null}
      role={name}
      lineup={lineup}
      ranked={props.ranked === true}
      disabled={disabled}
      onChange={onChange}
    />
  );
  const stage = (name: "crossCheck" | "finalReview") => (
    <View className="border-t border-border-subtle">
      <ListToggleRow
        label={fanOutRoleLabel(name, m)}
        value={lineup[name].enabled}
        disabled={disabled}
        onValueChange={(enabled) => onChange({ ...lineup, [name]: { ...lineup[name], enabled } })}
      />
      {lineup[name].enabled || props.ranked ? role(name) : null}
    </View>
  );

  return (
    <View>
      <AggressionField lineup={lineup} disabled={disabled} onChange={onChange} />
      <View className="border-t border-border-subtle">
        <ListRowLayout
          label={fanOutRoleLabel("workers", m)}
          disabled={disabled}
          {...(props.ranked
            ? {
                description: gt`The first model runs. The others take over in order when it is out of usage.`,
              }
            : {})}
        />
        {role("workers")}
      </View>
      {stage("crossCheck")}
      {stage("finalReview")}
      <View className="border-t border-border-subtle">
        <ListToggleRow
          label={gt`Review split before launch`}
          value={lineup.reviewSplit}
          disabled={disabled}
          onValueChange={(reviewSplit) => onChange({ ...lineup, reviewSplit })}
        />
      </View>
    </View>
  );
}

// The shared segmented control is under 44pt tall and has no disabled state.
function AggressionField(props: {
  readonly lineup: FanOutLineup;
  readonly disabled: boolean;
  readonly onChange: (lineup: FanOutLineup) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { colors, colorScheme, themeId } = useControlTheme();
  const { trackColor, selectedColor, selectedTextColor, mutedColor } = segmentedControlColors(
    colors,
    colorScheme,
    "card",
    "ios",
    themeId,
  );
  const { aggression } = props.lineup;
  return (
    <View className={cn("gap-2 px-4 py-3", props.disabled && "opacity-45")}>
      <Text textRole="body" className="text-foreground">
        {gt`Aggression`}
      </Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={gt`Aggression`}
        className="flex-row rounded-full p-[3px]"
        style={{ backgroundColor: trackColor }}
      >
        {FAN_OUT_AGGRESSION_LEVELS.map((level) => {
          const selected = level === aggression;
          return (
            <Pressable
              key={level}
              accessibilityRole="radio"
              accessibilityLabel={fanOutAggressionLabel(level, m)}
              accessibilityHint={fanOutAggressionHint(level, m)}
              accessibilityState={{ checked: selected, disabled: props.disabled }}
              disabled={props.disabled}
              onPress={() => {
                if (selected) return;
                void Haptics.selectionAsync();
                props.onChange({ ...props.lineup, aggression: level });
              }}
              className="min-h-11 shrink grow items-center justify-center rounded-full px-1 active:opacity-70"
              style={selected ? { backgroundColor: selectedColor } : undefined}
            >
              <Text
                textRole="footnote"
                className={selected ? "font-t3-bold" : "font-t3-medium"}
                style={{ color: selected ? selectedTextColor : mutedColor }}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {fanOutAggressionLabel(level, m)}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text textRole="footnote" className="text-foreground-muted">
        {fanOutAggressionHint(aggression, m)}
      </Text>
    </View>
  );
}

function RoleModels(props: {
  readonly config: ServerConfig | null;
  readonly projectId: ProjectId | null;
  readonly role: FanOutRole;
  readonly lineup: FanOutLineup;
  readonly ranked: boolean;
  readonly disabled: boolean;
  readonly onChange: (lineup: FanOutLineup) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { config, projectId, role, lineup, disabled } = props;
  const roleLabel = fanOutRoleLabel(role, m);
  const models = roleModels(lineup, role);
  const [primary, ...swaps] = models;
  const setModels = (next: readonly ModelSelection[]) =>
    props.onChange(withRankedModels(lineup, role, next));
  const replaceAt = (index: number, selection: ModelSelection) =>
    setModels(models.map((entry, position) => (position === index ? selection : entry)));
  // A model already in the list keeps the effort it has there.
  const setPrimary = (picked: ModelSelection) => {
    const selection =
      models.find((entry) => sameFanOutModel(entry, picked)) ?? withRememberedModelOptions(picked);
    setModels(roleModels(withPrimaryModel(lineup, role, selection), role));
  };
  const move = (index: number, by: -1 | 1) => {
    const next = [...models];
    const [moved] = next.splice(index, 1);
    if (moved) next.splice(index + by, 0, moved);
    setModels(next);
  };
  const [nextSwap, ...laterSwaps] = swaps.map((entry) => {
    const { name, unavailable } = fanOutModelView(config, entry, projectId);
    return unavailable ? gt`${{ model: name }} (unavailable)` : name;
  });
  const swapNames = laterSwaps.reduce(
    (list, model) => gt`${{ list }}, then ${{ model }}`,
    nextSwap ?? "",
  );

  return (
    <View className="pb-2">
      {props.ranked ? (
        <>
          {models.map((selection, index) => (
            <RankedModelRow
              key={`${selection.instanceId}:${selection.model}`}
              config={config}
              projectId={projectId}
              roleLabel={roleLabel}
              selection={selection}
              position={index + 1}
              count={models.length}
              disabled={disabled}
              onChange={(next) => replaceAt(index, next)}
              onMove={(by) => move(index, by)}
              onRemove={() => setModels(models.filter((_, position) => position !== index))}
            />
          ))}
          {models.length < FAN_OUT_RANKED_LIMIT ? (
            <AddModelRow
              config={config}
              projectId={projectId}
              roleLabel={roleLabel}
              models={models}
              label={models.length === 0 ? gt`Pick a model` : gt`Add a model`}
              disabled={disabled}
              onAdd={(selection) => setModels([...models, withRememberedModelOptions(selection)])}
            />
          ) : null}
        </>
      ) : primary ? (
        <>
          <PrimaryModelRow
            config={config}
            projectId={projectId}
            roleLabel={roleLabel}
            selection={primary}
            disabled={disabled}
            onPick={setPrimary}
            onChange={(next) => replaceAt(0, next)}
          />
          {swaps.length > 0 ? (
            <Text textRole="footnote" className="px-4 pb-1 text-foreground-muted">
              {gt`If out of usage: ${{ models: swapNames }}`}
            </Text>
          ) : null}
        </>
      ) : (
        <AddModelRow
          config={config}
          projectId={projectId}
          roleLabel={roleLabel}
          models={models}
          label={gt`Pick a model`}
          disabled={disabled}
          onAdd={setPrimary}
        />
      )}
      {role === "crossCheck" && fanOutChecksOwnWork(lineup) ? (
        <Text textRole="footnote" className="px-4 pb-1 text-foreground-muted">
          {gt`Same model as the workers. A fresh agent checks it.`}
        </Text>
      ) : null}
    </View>
  );
}

function PrimaryModelRow(props: {
  readonly config: ServerConfig | null;
  readonly projectId: ProjectId | null;
  readonly roleLabel: string;
  readonly selection: ModelSelection;
  readonly disabled: boolean;
  readonly onPick: (selection: ModelSelection) => void;
  readonly onChange: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const view = fanOutModelView(props.config, props.selection, props.projectId);
  const options = fanOutModelOptions(props.config, props.projectId);
  return (
    <View className="flex-row items-center gap-1 px-2">
      <View className="min-w-0 flex-1">
        <MenuButton
          accessibilityLabel={
            view.unavailable
              ? gt`${{ role: props.roleLabel }}, ${{ model: view.name }}, unavailable`
              : gt`${{ role: props.roleLabel }}, ${{ model: view.name }}`
          }
          actions={fanOutModelMenu(options, view.option, gt`More providers`)}
          disabled={props.disabled}
          onSelect={(key) => {
            const option = options.find((candidate) => candidate.key === key);
            if (option && option.key !== view.option?.key) props.onPick(option.selection);
          }}
        >
          <ModelName view={view} />
          <MenuChevron />
        </MenuButton>
      </View>
      <EffortButton {...props} view={view} />
    </View>
  );
}

function RankedModelRow(props: {
  readonly config: ServerConfig | null;
  readonly projectId: ProjectId | null;
  readonly roleLabel: string;
  readonly selection: ModelSelection;
  readonly position: number;
  readonly count: number;
  readonly disabled: boolean;
  readonly onChange: (selection: ModelSelection) => void;
  readonly onMove: (by: -1 | 1) => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const view = fanOutModelView(props.config, props.selection, props.projectId);
  const actions: MenuAction[] = [
    ...(props.position > 1 ? [{ id: "up", title: gt`Move up`, image: "arrow.up" }] : []),
    ...(props.position < props.count
      ? [{ id: "down", title: gt`Move down`, image: "arrow.down" }]
      : []),
    {
      id: "remove",
      title: gt({ context: "verb, removes a model from a list" })`Remove`,
      image: "trash",
      attributes: { destructive: true },
    },
  ];
  return (
    <View className="flex-row items-start gap-1 px-2">
      <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-x-1">
        <View
          accessible
          accessibilityLabel={
            view.unavailable
              ? gt`${{ role: props.roleLabel }}, ${{ model: view.name }}, unavailable, position ${{ position: props.position }}`
              : gt`${{ role: props.roleLabel }}, ${{ model: view.name }}, position ${{ position: props.position }}`
          }
          accessibilityState={{ disabled: props.disabled }}
          className={cn(
            // the effort button drops to its own line before the name gets narrower than this
            "min-h-11 min-w-[160px] flex-1 flex-row items-center gap-2 px-2",
            props.disabled && "opacity-45",
          )}
        >
          <Text textRole="footnote" className="tabular-nums text-foreground-muted">
            {props.position}
          </Text>
          <ModelName view={view} />
        </View>
        <EffortButton {...props} view={view} />
      </View>
      <MenuButton
        accessibilityLabel={gt`${{ role: props.roleLabel }}, reorder or remove ${{ model: view.name }}`}
        actions={actions}
        disabled={props.disabled}
        onSelect={(action) => {
          if (action === "up") props.onMove(-1);
          else if (action === "down") props.onMove(1);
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

function AddModelRow(props: {
  readonly config: ServerConfig | null;
  readonly projectId: ProjectId | null;
  readonly roleLabel: string;
  readonly models: readonly ModelSelection[];
  readonly label: string;
  readonly disabled: boolean;
  readonly onAdd: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const options = fanOutModelOptions(props.config, props.projectId, props.models);
  return (
    <View className="px-2">
      <MenuButton
        accessibilityLabel={gt`${{ role: props.roleLabel }}, ${{ action: props.label }}`}
        actions={fanOutModelMenu(options, null, gt`More providers`)}
        disabled={props.disabled || options.length === 0}
        onSelect={(key) => {
          const option = options.find((candidate) => candidate.key === key);
          if (option) props.onAdd(option.selection);
        }}
      >
        <SymbolView
          name="plus"
          size={16}
          tintColorClassName="accent-primary-text"
          type="monochrome"
        />
        <Text textRole="footnote" className="font-t3-medium text-primary-text">
          {props.label}
        </Text>
      </MenuButton>
    </View>
  );
}

function EffortButton(props: {
  readonly roleLabel: string;
  readonly view: ReturnType<typeof fanOutModelView>;
  readonly selection: ModelSelection;
  readonly disabled: boolean;
  readonly onChange: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const { name, option, effort } = props.view;
  const tint = useEffortTint(effort?.currentValue);
  if (!option || !effort) return null;
  return (
    <MenuButton
      accessibilityLabel={gt`${{ role: props.roleLabel }}, ${{ model: name }} reasoning effort, ${{ effort: effort.currentLabel }}`}
      actions={effort.choices.map((choice) => ({
        id: choice.id,
        title: choice.label,
        ...(choice.description ? { subtitle: choice.description } : {}),
        state: choice.id === effort.currentValue ? "on" : "off",
      }))}
      disabled={props.disabled}
      onSelect={(choiceId) =>
        props.onChange(withConsultationParticipantEffort(option, props.selection, choiceId))
      }
    >
      <EffortBars
        levelIds={effort.choices.map((choice) => choice.id)}
        levelId={effort.currentValue}
        color={tint ?? themeVariables["--color-foreground-muted"]}
        height={11}
      />
      <Text
        textRole="footnote"
        className="max-w-[84px] shrink text-foreground"
        style={tint ? { color: tint } : undefined}
        numberOfLines={1}
      >
        {effort.currentLabel}
      </Text>
      <MenuChevron />
    </MenuButton>
  );
}

function ModelName(props: { readonly view: ReturnType<typeof fanOutModelView> }) {
  const gt = useGT();
  const { view } = props;
  return (
    <>
      <ProviderIcon provider={view.driver} iconUrl={view.iconUrl} size={18} />
      <Text
        textRole="footnote"
        className="min-w-0 shrink font-t3-medium text-foreground"
        numberOfLines={1}
      >
        {view.name}
      </Text>
      {view.unavailable ? (
        <Text textRole="footnote" className="shrink-0 text-warning-foreground">
          {gt`Unavailable`}
        </Text>
      ) : null}
    </>
  );
}

function MenuChevron() {
  return (
    <SymbolView
      name="chevron.up.chevron.down"
      size={10}
      tintColorClassName="accent-foreground-muted"
      type="monochrome"
    />
  );
}

/** A 44pt menu button that stays readable, but opens nothing, when disabled. */
function MenuButton(props: {
  readonly accessibilityLabel: string;
  readonly actions: MenuAction[];
  readonly disabled: boolean;
  readonly onSelect: (id: string) => void;
  readonly children: ReactNode;
}) {
  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      className={cn(
        "min-h-11 min-w-11 flex-row items-center gap-2 rounded-xl px-2 active:opacity-70",
        props.disabled && "opacity-45",
      )}
    >
      {props.children}
    </Pressable>
  );
  if (props.disabled) return button;
  return (
    <Menu
      actions={props.actions}
      onPressAction={({ nativeEvent }) => {
        void Haptics.selectionAsync();
        props.onSelect(nativeEvent.event);
      }}
    >
      {button}
    </Menu>
  );
}

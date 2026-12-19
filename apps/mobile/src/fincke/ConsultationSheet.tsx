// apps/mobile/src/fincke/ConsultationSheet.tsx
// compact native multi-model picker sheet for /consult and /debate
import { useAtomValue } from "@effect/atom-react";
import {
  consultationMinimum,
  sameParticipant,
  toggleParticipant,
} from "@t3tools/client-runtime/consultation";
import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import type { ModelSelection } from "@t3tools/contracts";
import type { StaticScreenProps } from "@react-navigation/native";
import { useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { AsyncResult } from "effect/reactivity";
import { part, plural, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, ScrollView, type TextInputInstance, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon, ProviderInstanceIcon } from "../components/ProviderIcon";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { KeyboardSheetBody } from "../components/ui/KeyboardSheetBody";
import { Menu } from "../components/ui/Menu";
import { SearchField } from "../components/ui/SearchField";
import { SheetHeader } from "../components/ui/SheetHeader";
import { cn } from "../lib/cn";
import { buildModelOptions, serverConfigForCwd, type ModelOption } from "../lib/modelOptions";
import { useEnvironmentServerConfig } from "../state/entities";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { mobilePreferencesAtom } from "../state/preferences";
import { withRememberedModelOptions } from "../state/use-model-option-memory";
import { EffortBars, useEffortTint } from "./EffortBars";
import {
  buildConsultationModelOptions,
  filterSavedConsultationModels,
  resolveConsultationEffortControl,
  submitPendingConsultation,
  withConsultationParticipantEffort,
  type ConsultationSheetParams,
} from "./consultation";

function EffortDropdown(props: {
  readonly option: ModelOption;
  readonly selection: ModelSelection;
  readonly disabled: boolean;
  readonly onChangeEffort: (choiceId: string) => void;
}) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const control = resolveConsultationEffortControl(props.option, props.selection);
  const effortTint = useEffortTint(control?.currentValue);
  if (!control) return null;

  const barColor = effortTint ?? themeVariables["--color-foreground-muted"];
  return (
    <Menu
      accessibilityLabel={gt`${{ model: props.option.label }} reasoning effort`}
      actions={control.choices.map((choice) => ({
        id: choice.id,
        title: choice.label,
        ...(choice.description ? { subtitle: choice.description } : {}),
        state: choice.id === control.currentValue ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) => {
        if (props.disabled) return;
        void Haptics.selectionAsync();
        props.onChangeEffort(nativeEvent.event);
      }}
    >
      <View
        className={cn(
          "flex-row items-center gap-1.5 rounded-full border border-border bg-subtle px-2.5 py-1.5",
          props.disabled && "opacity-50",
        )}
      >
        <EffortBars
          levelIds={control.choices.map((choice) => choice.id)}
          levelId={control.currentValue}
          color={barColor}
          height={11}
        />
        <Text
          className="max-w-[78px] text-xs font-t3-medium text-foreground"
          style={effortTint ? { color: effortTint } : undefined}
          numberOfLines={1}
        >
          {control.currentLabel}
        </Text>
        <SymbolView
          name="chevron.up.chevron.down"
          size={10}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </View>
    </Menu>
  );
}

function ConsultationModelRow(props: {
  readonly option: ModelOption;
  readonly selectedEntry: ModelSelection | undefined;
  readonly isCurrentThreadModel: boolean;
  readonly disabled: boolean;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly onToggle: () => void;
  readonly onChangeEffort: (choiceId: string) => void;
}) {
  const gt = useGT();
  const checked = props.selectedEntry !== undefined;
  const badge = props.option.providerBadge;
  const providerSubtitle = [
    props.option.providerLabel,
    props.option.subtitle || null,
    props.isCurrentThreadModel ? gt`This thread` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View
      className={cn(
        "min-h-[52px] flex-row items-center gap-2 bg-grouped-card px-3.5 py-2",
        props.isFirst && "rounded-t-2xl",
        props.isLast ? "rounded-b-2xl" : "border-b border-border-subtle",
      )}
    >
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={[props.option.label, providerSubtitle].filter(Boolean).join(", ")}
        accessibilityState={{ checked, disabled: props.disabled }}
        disabled={props.disabled}
        onPress={props.onToggle}
        className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-70"
      >
        <View
          className={cn(
            "size-5 shrink-0 items-center justify-center rounded-[6px] border",
            checked ? "border-primary bg-primary" : "border-border-strong bg-transparent",
          )}
        >
          {checked ? (
            <SymbolView
              name="checkmark"
              size={11}
              tintColorClassName="accent-primary-foreground"
              type="monochrome"
              weight="bold"
            />
          ) : null}
        </View>
        <View className="w-5 shrink-0 items-center justify-center">
          {badge?.showBadge ? (
            <ProviderInstanceIcon
              iconUrl={props.option.providerIconUrl}
              provider={props.option.providerDriver}
              displayName={badge.displayName}
              accentColor={badge.accentColor}
              showBadge
              surfaceClassName="border-grouped-card"
              size={16}
            />
          ) : (
            <ProviderIcon
              iconUrl={props.option.providerIconUrl}
              provider={props.option.providerDriver}
              size={16}
            />
          )}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
            {props.option.label}
          </Text>
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {providerSubtitle}
          </Text>
        </View>
      </Pressable>
      {props.selectedEntry ? (
        <EffortDropdown
          option={props.option}
          selection={props.selectedEntry}
          disabled={props.disabled}
          onChangeEffort={props.onChangeEffort}
        />
      ) : null}
    </View>
  );
}

export function ConsultationSheet({ route }: StaticScreenProps<ConsultationSheetParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const {
    environmentId,
    projectId,
    lead: threadModelSelection,
    cwd: selectedThreadCwd,
    mode,
    submitKey,
    explicitParticipants,
    hasExplicitMentions,
    unresolvedCount = 0,
  } = route.params;
  const serverConfig = useEnvironmentServerConfig(environmentId);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const searchInputRef = useRef<TextInputInstance>(null);
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [draftSelection, setDraftSelection] = useState<ReadonlyArray<ModelSelection> | null>(null);

  const baseOffered = buildConsultationModelOptions(serverConfig, selectedThreadCwd, projectId);
  // Keep explicitly mentioned hidden models visible so the user sees what their mention matched.
  const offered = (() => {
    if (!explicitParticipants?.length || !serverConfig) return baseOffered;
    const missingExplicit = explicitParticipants.filter(
      (pick) => !baseOffered.some((option) => sameParticipant(option.selection, pick)),
    );
    if (missingExplicit.length === 0) return baseOffered;
    const withHidden = buildModelOptions(
      serverConfigForCwd(serverConfig, selectedThreadCwd),
      null,
      undefined,
      projectId,
      true,
    );
    const extras = missingExplicit.flatMap((pick) => {
      const match = withHidden.find(
        (option) => sameParticipant(option.selection, pick) && !option.isUnavailable,
      );
      return match ? [match] : [];
    });
    return extras.length > 0 ? [...extras, ...baseOffered] : baseOffered;
  })();

  const savedForMode = AsyncResult.isSuccess(preferences)
    ? mode === "consult"
      ? preferences.value.consultationConsultModels
      : preferences.value.consultationDebateModels
    : undefined;

  const initialSelection = hasExplicitMentions
    ? filterSavedConsultationModels(explicitParticipants, offered)
    : filterSavedConsultationModels(savedForMode, offered);
  const selected = draftSelection ?? initialSelection;

  const minParticipants = consultationMinimum(mode);
  const canSubmit = selected.length >= minParticipants && !submitting;

  const trimmedQuery = searchQuery.trim();
  const visibleModels =
    trimmedQuery.length > 0
      ? rankModelPickerSearch(offered, trimmedQuery, (option) => ({
          driverKind: option.providerDriver,
          providerDisplayName: option.providerLabel,
          name: option.label,
          slug: option.slug,
          ...(option.shortName ? { shortName: option.shortName } : {}),
          ...(option.subtitle ? { subProvider: option.subtitle } : {}),
        }))
      : offered.filter(
          (option) =>
            !option.isLegacy || selected.some((pick) => sameParticipant(pick, option.selection)),
        );

  const toggleModel = (option: ModelOption) => {
    if (submitting) return;
    void Haptics.selectionAsync();
    const isChecked = selected.some((pick) => sameParticipant(pick, option.selection));
    const pick = isChecked ? option.selection : withRememberedModelOptions(option.selection);
    setDraftSelection(toggleParticipant(selected, pick));
  };

  const updateEffort = (option: ModelOption, choiceId: string) => {
    setDraftSelection(
      selected.map((entry) =>
        sameParticipant(entry, option.selection)
          ? withConsultationParticipantEffort(option, entry, choiceId)
          : entry,
      ),
    );
  };

  const handleConfirm = async () => {
    if (submittingRef.current || selected.length < minParticipants) return;
    submittingRef.current = true;
    setSubmitting(true);
    const sent = await submitPendingConsultation(submitKey, selected).catch(() => false);
    submittingRef.current = false;
    setSubmitting(false);
    if (!sent) return;
    navigation.goBack();
  };

  const title = mode === "consult" ? gt`Consult with` : gt`Debate with`;
  const actionLabel =
    mode === "consult" ? gt({ context: "verb, button" })`Consult` : gt`Start debate`;
  const countLabel =
    selected.length < minParticipants
      ? gt`${{ count: selected.length }} selected · min ${{ min: minParticipants }}`
      : gt`${plural(
          { count: selected.length },
          {
            one: part`${{ count: selected.length }} selected`,
            other: part`${{ count: selected.length }} selected`,
          },
        )}`;

  return (
    <View className="flex-1 bg-sheet">
      <SheetHeader
        title={title}
        onClose={() => navigation.goBack()}
        accessibilityLabel={gt`Close ${{ title }}`}
        dismissDisabled={submitting}
      />
      <KeyboardSheetBody
        toolbar={
          <View
            className="min-w-0 flex-1 flex-row items-center gap-3 border-t border-border-subtle pt-2.5"
            style={{ paddingBottom: keyboardVisible ? 2 : Math.max(insets.bottom - 6, 4) }}
          >
            <Text className="min-w-0 flex-1 text-sm text-foreground-muted tabular-nums">
              {countLabel}
            </Text>
            <Button
              label={actionLabel}
              tone="primary"
              size="compact"
              disabled={!canSubmit}
              loading={submitting}
              onPress={() => void handleConfirm()}
            />
          </View>
        }
      >
        <View className="pb-3">
          <View className="flex-row">
            <SearchField
              inputRef={searchInputRef}
              autoFocus={false}
              accessibilityLabel={gt`Find a model`}
              clearAccessibilityLabel={gt`Clear model search`}
              placeholder={gt`Find a model`}
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
          </View>
          {unresolvedCount > 0 ? (
            <Text className="mt-2 px-1 text-xs text-warning-foreground">
              {gt`${plural(
                { count: unresolvedCount },
                {
                  one: part`${{ count: unresolvedCount }} mentioned model is unavailable or ambiguous.`,
                  other: part`${{ count: unresolvedCount }} mentioned models are unavailable or ambiguous.`,
                },
              )}`}
            </Text>
          ) : null}
        </View>
        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 12 }}
        >
          {visibleModels.length > 0 ? (
            <View className="overflow-hidden rounded-2xl">
              {visibleModels.map((option, index) => {
                const selectedEntry = selected.find((entry) =>
                  sameParticipant(entry, option.selection),
                );
                return (
                  <ConsultationModelRow
                    key={option.key}
                    option={option}
                    selectedEntry={selectedEntry}
                    isCurrentThreadModel={sameParticipant(option.selection, threadModelSelection)}
                    disabled={submitting}
                    isFirst={index === 0}
                    isLast={index === visibleModels.length - 1}
                    onToggle={() => toggleModel(option)}
                    onChangeEffort={(choiceId) => updateEffort(option, choiceId)}
                  />
                );
              })}
            </View>
          ) : (
            <View className="rounded-2xl bg-grouped-card px-4 py-6">
              <Text className="text-center text-sm text-foreground-muted">
                {trimmedQuery.length > 0
                  ? gt`No models match "${{ query: trimmedQuery }}".`
                  : gt`No models are available for consultation.`}
              </Text>
            </View>
          )}
        </ScrollView>
      </KeyboardSheetBody>
    </View>
  );
}

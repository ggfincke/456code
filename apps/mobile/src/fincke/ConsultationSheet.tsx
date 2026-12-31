// apps/mobile/src/fincke/ConsultationSheet.tsx
// the model picker for /consult & /debate, w/ the picked models kept under its list
import { useAtomValue } from "@effect/atom-react";
import {
  consultationMinimum,
  sameParticipant,
  toggleParticipant,
} from "@456code/client-runtime/consultation";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { StaticScreenProps } from "@react-navigation/native";
import { useNavigation } from "@react-navigation/native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Haptics from "expo-haptics";
import { part, plural, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { ProviderIcon, ProviderInstanceIcon } from "../components/ProviderIcon";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { ThreadSettingsPicksPicker } from "../features/threads/ThreadSettingsSheet";
import { cn } from "../lib/cn";
import {
  buildModelOptions,
  groupByProvider,
  serverConfigForCwd,
  type ModelOption,
} from "../lib/modelOptions";
import { NativeStackScreenOptions } from "../native/StackHeader";
import { useEnvironmentServerConfig } from "../state/entities";
import { mobilePreferencesAtom } from "../state/preferences";
import { withRememberedModelOptions } from "../state/use-model-option-memory";
import {
  buildConsultationModelOptions,
  filterSavedConsultationModels,
  submitPendingConsultation,
  type ConsultationSheetParams,
} from "./consultation";
import { EffortMenu } from "./EffortMenu";

function ParticipantRow(props: {
  readonly option: ModelOption;
  readonly selection: ModelSelection;
  readonly disabled: boolean;
  readonly isFirst: boolean;
  readonly onChange: (selection: ModelSelection) => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const { option, disabled } = props;
  const stacked = useWindowDimensions().fontScale >= 1.5;
  const badge = option.providerBadge;
  return (
    <View
      className={cn("flex-row items-start pl-3", !props.isFirst && "border-t border-border-subtle")}
    >
      <View className="min-w-0 flex-1 flex-row flex-wrap items-center">
        <View
          accessible
          accessibilityLabel={[option.label, option.providerLabel].join(", ")}
          // the effort control drops to its own line before the name gets narrower than this
          className={cn(
            "min-h-11 flex-row items-center gap-2",
            stacked ? "w-full" : "min-w-[96px] flex-1",
          )}
        >
          {badge?.showBadge ? (
            <ProviderInstanceIcon
              iconUrl={option.providerIconUrl}
              provider={option.providerDriver}
              displayName={badge.displayName}
              accentColor={badge.accentColor}
              showBadge
              surfaceClassName="border-grouped-card"
              size={18}
            />
          ) : (
            <ProviderIcon
              iconUrl={option.providerIconUrl}
              provider={option.providerDriver}
              size={18}
            />
          )}
          <Text className="min-w-0 shrink text-sm font-t3-medium text-foreground" numberOfLines={1}>
            {option.shortName ?? option.label}
          </Text>
        </View>
        <EffortMenu
          option={option}
          selection={props.selection}
          accessibilityLabel={(effort) =>
            gt`${{ model: option.label }} reasoning effort, ${{ effort }}`
          }
          disabled={disabled}
          onChange={props.onChange}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Remove ${{ model: option.label }}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={props.onRemove}
        className={cn(
          "size-11 items-center justify-center active:opacity-70",
          disabled && "opacity-45",
        )}
      >
        <SymbolView
          name="xmark"
          size={13}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}

export function ConsultationSheet({ route }: StaticScreenProps<ConsultationSheetParams>) {
  const gt = useGT();
  const navigation = useNavigation();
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
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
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
      return match ? [{ ...match, isHidden: false }] : [];
    });
    return extras.length > 0 ? [...baseOffered, ...extras] : baseOffered;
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

  const toggleModel = (option: ModelOption) => {
    if (submitting) return;
    const isChecked = selected.some((pick) => sameParticipant(pick, option.selection));
    const pick = isChecked ? option.selection : withRememberedModelOptions(option.selection);
    setDraftSelection(toggleParticipant(selected, pick));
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
  const count = selected.length;
  const actionLabel =
    count === 0
      ? mode === "consult"
        ? gt({ context: "verb, button" })`Consult`
        : gt`Start debate`
      : mode === "consult"
        ? gt({ context: "verb, button" })`Consult ${{ count }}`
        : gt`Start debate ${{ count }}`;
  // one is always enough for a consult, so only a debate has to say what is missing
  const missing =
    minParticipants > 1 && count < minParticipants
      ? gt`${{ count }} selected · min ${{ min: minParticipants }}`
      : null;
  const tray = (
    <ScrollView
      className="shrink"
      style={{ flexGrow: 0 }}
      contentContainerClassName="gap-1.5 px-2 pb-1 pt-1.5"
      keyboardShouldPersistTaps="handled"
    >
      {unresolvedCount > 0 ? (
        <Text className="px-1.5 text-xs text-warning-foreground">
          {gt`${plural(
            { count: unresolvedCount },
            {
              one: part`${{ count: unresolvedCount }} mentioned model is unavailable or ambiguous.`,
              other: part`${{ count: unresolvedCount }} mentioned models are unavailable or ambiguous.`,
            },
          )}`}
        </Text>
      ) : null}
      {missing ? (
        <Text className="px-1.5 text-xs tabular-nums text-foreground-muted">{missing}</Text>
      ) : null}
      {count > 0 ? (
        <>
          <Text
            accessibilityRole="header"
            className="px-1.5 text-xs font-t3-semibold text-foreground-muted"
          >
            {gt({ context: "heading over the models a question goes to" })`Asking`}
          </Text>
          <View className="rounded-2xl bg-grouped-card">
            {selected.map((entry, index) => {
              const option = offered.find((other) => sameParticipant(other.selection, entry));
              return option ? (
                <ParticipantRow
                  key={option.key}
                  option={option}
                  selection={entry}
                  disabled={submitting}
                  isFirst={index === 0}
                  onChange={(next) =>
                    setDraftSelection(
                      selected.map((other) => (sameParticipant(other, entry) ? next : other)),
                    )
                  }
                  onRemove={() => {
                    void Haptics.selectionAsync();
                    toggleModel(option);
                  }}
                />
              ) : null;
            })}
          </View>
        </>
      ) : null}
    </ScrollView>
  );

  return (
    <>
      <NativeStackScreenOptions options={{ gestureEnabled: !submitting }} />
      <ThreadSettingsPicksPicker
        environmentId={environmentId}
        projectId={projectId}
        cwd={selectedThreadCwd}
        providerInstanceId={threadModelSelection.instanceId}
        providerGroups={groupByProvider(offered)}
        picks={{
          title,
          isPicked: (option) => selected.some((pick) => sameParticipant(pick, option.selection)),
          onPress: toggleModel,
          several: {
            busy: submitting,
            note: (option) =>
              sameParticipant(option.selection, threadModelSelection) ? gt`This thread` : null,
            tray,
            action: (
              <Button
                label={actionLabel}
                tone="primary"
                disabled={!canSubmit}
                loading={submitting}
                onPress={() => void handleConfirm()}
              />
            ),
          },
        }}
        onClose={() => navigation.goBack()}
      />
    </>
  );
}

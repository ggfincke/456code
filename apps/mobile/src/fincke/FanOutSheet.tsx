// apps/mobile/src/fincke/FanOutSheet.tsx
// bottom sheet that edits the lineup of the draft's `$fan-out`
import { fanOutRecentRows } from "@456code/client-runtime/fan-out";
import type { EnvironmentId, ProjectId, ThreadId } from "@456code/contracts/baseSchemas";
import type { FanOutModelSet } from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { ServerConfig } from "@456code/contracts/server";
import { withFanOutModelSet, workingFanOutModels } from "@456code/shared/fanOut";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { ProviderIcon } from "../components/ProviderIcon";
import { AppText as Text } from "../components/ui/AppText";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { SheetHeader } from "../components/ui/SheetHeader";
import { SheetScrollView } from "../components/ui/SheetScrollView";
import { useBarOverlap } from "../components/ui/useBarInset";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { cn } from "../lib/cn";
import { scopedThreadKey } from "../lib/scopedEntities";
import { useEnvironmentServerConfig } from "../state/entities";
import { activeComposerDraftKey, useQueuedRunEdit } from "../state/queued-run-edit";
import { updateComposerDraftSettings, useComposerDraft } from "../state/use-composer-drafts";
import { canArmFanOut, draftFanOutNote } from "./fanOut";
import { setDraftFanOut } from "./fanOutDraft";
import { FanOutLineupFields } from "./FanOutLineupFields";
import { fanOutModelView } from "./fanOutModels";
import { canSetDepth, draftFanOutLineup } from "./fanOutSend";
import { useFanOutModels } from "./fanOutState";

export type FanOutSheetParams = {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  /** Null for a new task, which has no queued message to edit. */
  readonly threadId: ThreadId | null;
  readonly draftKey: string;
};

export function FanOutSheet({ route }: StaticScreenProps<FanOutSheetParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, projectId, threadId, draftKey: requestedKey } = route.params;
  const threadKey = threadId === null ? null : scopedThreadKey(environmentId, threadId);
  const queuedEdit = useQueuedRunEdit(threadKey);
  const draftKey =
    threadKey === null ? requestedKey : activeComposerDraftKey(threadKey, requestedKey, queuedEdit);
  const { fanOutLineup: edited, text } = useComposerDraft(draftKey);
  const { last, recent } = useFanOutModels(environmentId);
  const config = useEnvironmentServerConfig(environmentId);
  const [showsRecent, setShowsRecent] = useState(false);
  const lineup = config && draftFanOutLineup({ config, edited, last });
  const title = gt`Fan-out lineup`;
  // Older servers open this from the chip, which only an armed draft has.
  const switches = canSetDepth(config);
  const armed = draftFanOutNote(text) !== null;

  return (
    <View className="flex-1 bg-sheet">
      <SheetHeader
        title={title}
        onClose={() => navigation.goBack()}
        accessibilityLabel={gt`Close ${{ title }}`}
        actions={
          recent.length > 0 && (armed || !switches)
            ? [
                {
                  icon: "clock",
                  accessibilityLabel: gt`Recent lineups`,
                  onPress: () => setShowsRecent((shown) => !shown),
                },
              ]
            : []
        }
      />
      <SheetScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12 }}
      >
        {lineup ? (
          <View className="gap-5">
            {switches ? (
              <SettingsSection>
                <ListToggleRow
                  label={gt`Fan out this message`}
                  value={armed}
                  disabled={!armed && !canArmFanOut(text)}
                  onValueChange={(on) => setDraftFanOut(draftKey, on)}
                />
              </SettingsSection>
            ) : null}
            <FanOutLineupFields
              environmentId={environmentId}
              projectId={projectId}
              pickKey={`draft:${draftKey}`}
              lineup={lineup}
              disabled={switches && !armed}
              onChange={(fanOutLineup) => updateComposerDraftSettings(draftKey, { fanOutLineup })}
            />
          </View>
        ) : null}
      </SheetScrollView>
      {lineup && showsRecent && (armed || !switches) && recent.length > 0 ? (
        <RecentLineups
          recent={recent}
          config={config}
          projectId={projectId}
          onClose={() => setShowsRecent(false)}
          onPick={(set) => {
            setShowsRecent(false);
            updateComposerDraftSettings(draftKey, {
              fanOutLineup: withFanOutModelSet(lineup, set),
            });
          }}
        />
      ) : null}
    </View>
  );
}

// a native menu only takes system symbols, & these rows show provider icons
function RecentLineups(props: {
  readonly recent: ReadonlyArray<FanOutModelSet>;
  readonly config: ServerConfig;
  readonly projectId: ProjectId | null;
  readonly onClose: () => void;
  readonly onPick: (set: FanOutModelSet) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const barOverlap = useBarOverlap();
  const viewOf = (selection: ModelSelection) =>
    fanOutModelView(props.config, selection, props.projectId);
  const rows = fanOutRecentRows(
    props.recent,
    (selection) => {
      const { name, effort } = viewOf(selection);
      return [name, effort?.currentLabel.toLowerCase()].filter(Boolean).join(" ");
    },
    m,
  );
  return (
    <View
      accessibilityViewIsModal
      onAccessibilityEscape={props.onClose}
      className="absolute inset-0 items-end px-4 pb-4"
      style={{ paddingTop: barOverlap + 4 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Close recent lineups`}
        onPress={props.onClose}
        className="absolute inset-0"
      />
      <View className="max-h-full w-80 max-w-full overflow-hidden rounded-2xl border border-border bg-sheet-solid shadow-md shadow-black/20">
        <ScrollView style={{ flexGrow: 0 }}>
          <Text
            accessibilityRole="header"
            textRole="footnote"
            className="px-4 pb-1 pt-3 text-foreground-muted"
          >
            {gt({ context: "fan-out lineups sent lately" })`Recent`}
          </Text>
          {rows.map(({ set, label, detail }, index) => {
            const working = workingFanOutModels(set).map((selection) => ({
              key: `${selection.instanceId}:${selection.model}`,
              ...viewOf(selection),
            }));
            return (
              <Pressable
                key={JSON.stringify(set)}
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onPick(set);
                }}
                className={cn(
                  "min-h-12 flex-row items-center gap-3 px-4 py-2 active:opacity-70",
                  index > 0 && "border-t border-border-subtle",
                )}
              >
                <View className="max-w-[40%] shrink-0 flex-row flex-wrap gap-1">
                  {working.map(({ key, driver, iconUrl }) => (
                    <ProviderIcon key={key} provider={driver} iconUrl={iconUrl} size={18} />
                  ))}
                </View>
                <View className="min-w-0 flex-1">
                  <Text textRole="footnote" className="text-foreground">
                    {label}
                  </Text>
                  {detail ? (
                    <Text textRole="caption" className="text-foreground-muted">
                      {detail}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}

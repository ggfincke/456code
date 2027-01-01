import {
  changeThreadSwipe,
  DEFAULT_THREAD_SWIPES,
  hasDefaultThreadSwipes,
  THREAD_SWIPE_ACTIONS,
} from "@456code/client-runtime/state/thread-list";
import { Menu } from "../../components/ui/Menu";
import { Button } from "../../components/ui/Button";
import { SettingsRow } from "./components/SettingsRow";
import { msg, useGT, useMessages } from "gt-react-native";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomValue } from "@effect/atom-react";
import type { SidebarProjectGroupingMode } from "@456code/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SettingsScreen } from "./components/SettingsScreen";
import {
  mobileProjectGroupingModePatch,
  resolveMobileProjectGroupingSettings,
} from "../../state/project-grouping";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsSection } from "./components/SettingsSection";
import { NewThreadSettingsSection, WorkingSectionSettings } from "./ThreadSettingsSections";

const GROUPING_OPTIONS: ReadonlyArray<{
  readonly mode: SidebarProjectGroupingMode;
  readonly label: string;
  readonly description: string;
}> = [
  {
    mode: "repository",
    label: msg("Group by repository"),
    description: msg("Matching repositories appear as one project."),
  },
  {
    mode: "repository_path",
    label: msg("Group by repository path"),
    description: msg("Keep monorepo paths separate."),
  },
  {
    mode: "separate",
    label: msg("Keep separate"),
    description: msg("Show every workspace as its own project."),
  },
];

export function SettingsProjectGroupingRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const swipes =
    (preferencesReady ? preferencesResult.value.threadSwipes : undefined) ?? DEFAULT_THREAD_SWIPES;
  const swipeLabels = {
    settle: gt({ context: "verb, thread action" })`Archive`,
    pin: gt({ context: "verb, thread action" })`Pin`,
    "copy-thread": gt`Copy thread`,
    "mark-unread": gt`Mark unread`,
    snooze: gt({ context: "verb, thread action" })`Snooze`,
  };
  const swipeRows = [
    { slot: "full", title: gt`Full swipe`, choices: THREAD_SWIPE_ACTIONS },
    {
      slot: "secondary",
      title: gt`Second button`,
      choices: THREAD_SWIPE_ACTIONS.filter((id) => id !== swipes.full),
    },
  ] as const;
  const selectedMode = AsyncResult.isSuccess(preferencesResult)
    ? resolveMobileProjectGroupingSettings(preferencesResult.value).sidebarProjectGroupingMode
    : null;

  return (
    <SettingsScreen title={gt`General`} subtitle={gt`This device`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-3 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection title={gt`Project grouping`}>
          {GROUPING_OPTIONS.map((option, index) => (
            <SettingsChoiceRow
              key={option.mode}
              label={m(option.label)}
              description={m(option.description)}
              selected={selectedMode === option.mode}
              separated={index > 0}
              disabled={!preferencesReady}
              onPress={() => {
                void savePreferences(mobileProjectGroupingModePatch(option.mode));
              }}
            />
          ))}
        </SettingsSection>
        <WorkingSectionSettings />
        <SettingsSection
          title={gt`Swipe actions`}
          footer={gt`A full swipe runs the first button. Snooze opens a time picker.`}
        >
          {swipeRows.map(({ slot, title, choices }) => (
            <Menu
              key={slot}
              title={title}
              actions={choices.map((id) => ({
                id,
                title: swipeLabels[id],
                state: id === swipes[slot] ? ("on" as const) : ("off" as const),
              }))}
              onPressAction={({ nativeEvent }) => {
                const id = nativeEvent.event;
                void savePreferences({
                  transform: (current) => ({
                    threadSwipes: changeThreadSwipe(
                      current.threadSwipes ?? DEFAULT_THREAD_SWIPES,
                      slot,
                      id,
                    ),
                  }),
                });
              }}
            >
              <SettingsRow
                disabled={!preferencesReady}
                icon={slot === "full" ? "arrow.left" : "ellipsis"}
                label={title}
                valuePosition="trailing"
                value={swipeLabels[swipes[slot]]}
              />
            </Menu>
          ))}
          {!hasDefaultThreadSwipes(swipes) ? (
            <Button
              label={gt`Reset swipe actions`}
              tone="text"
              fullWidth
              onPress={() => void savePreferences({ threadSwipes: DEFAULT_THREAD_SWIPES })}
            />
          ) : null}
        </SettingsSection>
        <NewThreadSettingsSection />
      </ScrollView>
    </SettingsScreen>
  );
}

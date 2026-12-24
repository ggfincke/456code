// apps/mobile/src/fincke/FanOutSheet.tsx
// bottom sheet that edits the lineup of the draft's `$fan-out`
import { resolveFanOutLineup } from "@t3tools/client-runtime/fan-out";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { ScrollView, View } from "react-native";

import { Button } from "../components/ui/Button";
import { KeyboardSheetBody } from "../components/ui/KeyboardSheetBody";
import { ListSection } from "../components/ui/ListSection";
import { SheetHeader } from "../components/ui/SheetHeader";
import { scopedThreadKey } from "../lib/scopedEntities";
import { useEnvironmentServerConfig } from "../state/entities";
import { activeComposerDraftKey, useQueuedRunEdit } from "../state/queued-run-edit";
import {
  updateComposerDraftSettings,
  useComposerDraftSettings,
} from "../state/use-composer-drafts";
import { FanOutLineupFields } from "./FanOutLineupFields";
import { useFanOutLastLineup } from "./fanOutState";

export type FanOutSheetParams = {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  /** Null for a new task, which has no earlier run to follow. */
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
  const { fanOutLineup: edited } = useComposerDraftSettings(draftKey);
  const lastLineup = useFanOutLastLineup(environmentId, threadId);
  const settings = useEnvironmentServerConfig(environmentId)?.settings;
  const title = gt`Fan-out lineup`;

  return (
    <View className="flex-1 bg-sheet">
      <SheetHeader
        title={title}
        onClose={() => navigation.goBack()}
        accessibilityLabel={gt`Close ${{ title }}`}
      />
      <KeyboardSheetBody
        toolbar={
          <Button
            label={gt({ context: "button, closes a sheet" })`Done`}
            tone="primary"
            fullWidth
            onPress={() => navigation.goBack()}
          />
        }
      >
        <ScrollView
          className="flex-1"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 12 }}
        >
          {settings ? (
            <ListSection>
              <FanOutLineupFields
                environmentId={environmentId}
                projectId={projectId}
                lineup={resolveFanOutLineup({
                  edited,
                  thread: { lastLineup },
                  settings: settings.fanOutLineup,
                })}
                onChange={(fanOutLineup) => updateComposerDraftSettings(draftKey, { fanOutLineup })}
              />
            </ListSection>
          ) : null}
        </ScrollView>
      </KeyboardSheetBody>
    </View>
  );
}

// apps/mobile/src/features/threads/ThreadDetailsPane.tsx
// the thread's changes, agents & limits as one list in the inspector
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { use, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { groupedListInsets } from "../../components/ui/listMetrics";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetPane } from "../../components/ui/SheetPane";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useSelectedThreadGitActions } from "../../state/use-selected-thread-git-actions";
import { useWorkspacePaneState } from "../layout/AdaptiveWorkspaceLayout";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import { DetailsLimitsSection } from "../usage/UsageLimitsPooled";
import { useRefreshLimits } from "../usage/UsageLimitsSection";
import type { ThreadFolderState } from "./thread-details-tools";
import { ThreadAgentsSection } from "./ThreadAgentsSheet";
import { ChangesHeader, ThreadDetailsChanges } from "./ThreadDetailsChanges";
import { ThreadFolderWaitText } from "./ThreadFolderWait";

export function ThreadDetailsPane(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly cwd: string | null;
  readonly folder: ThreadFolderState;
  /** False while another pane is in front of this one. */
  readonly active: boolean;
  /** Shows a changed file's diff in place of this list. */
  readonly onOpenChangedFile: (path: string) => void;
}) {
  const { environmentId, threadId, cwd, folder } = props;
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { panes } = useWorkspacePaneState();
  const closeInspectorSheet = use(InspectorSheetContext);
  const active = props.active && (panes.auxiliaryPaneVisible || closeInspectorSheet !== null);
  const limits = useRefreshLimits(new Set([environmentId]), active);
  const { refreshSelectedThreadGitStatus } = useSelectedThreadGitActions();
  const [filesExpanded, setFilesExpanded] = useState(false);
  const [agentsExpanded, setAgentsExpanded] = useState(false);
  const [listHeight, setListHeight] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([
      folder === "ready" ? refreshSelectedThreadGitStatus() : null,
      limits.refresh(),
    ]);
    setRefreshing(false);
  };
  return (
    <SheetPane surface="screen">
      <AppBar
        title={gt({ context: "screen title, thread details" })`Details`}
        onClose={closeInspectorSheet ?? undefined}
        refresh={{
          accessibilityLabel: gt`Refresh details`,
          disabled: refreshing,
          onPress: () => void refresh(),
        }}
      />
      <ScreenContent insetHorizontal>
        <NativeScrollView
          nestedScrollEnabled
          alwaysBounceVertical
          className="flex-1 bg-screen"
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingHorizontal: groupedListInsets(true).paddingHorizontal,
            paddingTop: 8,
            paddingBottom: Math.max(insets.bottom, 18) + 18,
          }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />
          }
        >
          {active ? (
            <View
              className="gap-6"
              onLayout={(event) => setListHeight(event.nativeEvent.layout.height)}
            >
              {folder !== "ready" ? (
                <View className="gap-2">
                  <ChangesHeader insertions={0} deletions={0} />
                  <ThreadFolderWaitText state={folder} />
                </View>
              ) : cwd !== null ? (
                <ThreadDetailsChanges
                  key={cwd}
                  environmentId={environmentId}
                  threadId={threadId}
                  cwd={cwd}
                  expanded={filesExpanded}
                  onExpandedChange={setFilesExpanded}
                  onOpenFile={props.onOpenChangedFile}
                />
              ) : null}
              <ThreadAgentsSection
                target={{ environmentId, threadId }}
                expanded={agentsExpanded}
                onExpandedChange={setAgentsExpanded}
              />
              <DetailsLimitsSection
                environmentId={environmentId}
                now={limits.now}
                failedLabels={limits.failedLabels}
              />
            </View>
          ) : (
            // out of sight it reads nothing, but keeps its height so the scroll position holds
            <View style={{ height: listHeight }} />
          )}
        </NativeScrollView>
      </ScreenContent>
    </SheetPane>
  );
}

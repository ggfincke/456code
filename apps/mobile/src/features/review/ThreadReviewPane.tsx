// apps/mobile/src/features/review/ThreadReviewPane.tsx
// the thread's diffs as one tab of the inspector
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { use, useEffect, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import {
  findAppBarMenuItem,
  menuActionsFromAppBarItems,
} from "../../components/ui/menuActionItems";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetPane } from "../../components/ui/SheetPane";
import {
  useBarOverlap,
  useContentBottomInset,
  useSheetContentBottomInset,
} from "../../components/ui/useBarInset";
import { useWorkspacePaneState } from "../layout/AdaptiveWorkspaceLayout";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import { getReviewSectionIdForCheckpoint, WORKING_TREE_REVIEW_SECTION_ID } from "./reviewModel";
import { ReviewFileList } from "./ReviewSheet";
import { useReviewDiffBody } from "./useReviewDiffBody";

export interface ReviewPaneTarget {
  readonly path: string;
  readonly turnCount?: number;
  /** Changes on every request, so the same file can be asked for twice. */
  readonly requestId: number;
}

// the sheet drops its panes when it closes; one opened again must not repeat its last request
const openedTargets = new WeakSet<ReviewPaneTarget>();

export function ThreadReviewPane(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** False while another tab of the inspector is in front; the pane stays mounted. */
  readonly active: boolean;
  /** A file in a turn, or in uncommitted changes when the turn is absent. */
  readonly target: ReviewPaneTarget | null;
}): ReactNode {
  const { environmentId, threadId, target } = props;
  const gt = useGT();
  const { panes } = useWorkspacePaneState();
  const closeSheet = use(InspectorSheetContext);
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const [showFiles, setShowFiles] = useState(false);
  const openFullReview = () => {
    const open = () =>
      navigation.dispatch(StackActions.push("ThreadReview", { environmentId, threadId }));
    if (closeSheet) closeSheet(open);
    else open();
  };
  const [openedBefore] = useState(() =>
    target !== null && openedTargets.has(target) ? target.requestId : null,
  );
  const openAt = target === null || target.requestId === openedBefore ? null : target;
  const [lastTarget, setLastTarget] = useState(target);
  if (lastTarget !== target) {
    setLastTarget(target);
    if (target) setShowFiles(false);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers the request past this mount, which the sheet ends
  useEffect(() => {
    if (openAt !== null) openedTargets.add(openAt);
  }, [openAt]);
  const topInset = useBarOverlap();
  const review = useReviewDiffBody({
    environmentId,
    threadId,
    active: isFocused && props.active && (panes.auxiliaryPaneVisible || closeSheet !== null),
    showFiles,
    openAt:
      openAt === null
        ? null
        : {
            sectionId:
              openAt.turnCount === undefined
                ? WORKING_TREE_REVIEW_SECTION_ID
                : getReviewSectionIdForCheckpoint({ checkpointTurnCount: openAt.turnCount }),
            path: openAt.path,
            requestId: openAt.requestId,
          },
    // the row below covers what the bar would
    topContentInset: 0,
    bottomContentInset: useSheetContentBottomInset(),
    overlayBottomInset: useContentBottomInset(),
  });
  const { menuItems, changedFiles } = review;
  return (
    <SheetPane surface="screen">
      <AppBar
        title={gt`Changes`}
        subtitle={review.subtitle}
        actions={[
          {
            icon: "arrow.up.left.and.arrow.down.right",
            accessibilityLabel: gt`Full review`,
            onPress: openFullReview,
          },
        ]}
      />
      <ScreenContent insetHorizontal>
        <View className="flex-1" style={{ paddingTop: topInset }}>
          {review.showSectionToolbar ? (
            <View className="flex-row items-center gap-2 border-b border-border px-3 pb-2">
              {changedFiles !== null ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={showFiles ? gt`Show diff` : gt`Show changed files`}
                  accessibilityState={{ expanded: showFiles }}
                  className="min-h-[44px] min-w-[44px] flex-row items-center justify-center gap-1 rounded-xl bg-subtle px-2 active:opacity-70"
                  onPress={() => setShowFiles(!showFiles)}
                >
                  <SymbolView
                    name={showFiles ? "file.diff" : "list.bullet"}
                    size={16}
                    tintColorClassName="accent-icon-muted"
                  />
                  <Text className="text-xs tabular-nums text-foreground">
                    {changedFiles.length}
                  </Text>
                </Pressable>
              ) : null}
              <ReviewPicker
                accessibilityLabel={gt`Select diff`}
                label={review.title}
                items={menuItems.sections}
              />
              {menuItems.repositories ? (
                <ReviewPicker
                  accessibilityLabel={gt`Repository`}
                  label={review.selectedRepository?.name ?? gt`All repositories`}
                  items={menuItems.repositories}
                />
              ) : null}
            </View>
          ) : null}
          {showFiles && changedFiles !== null ? (
            <ReviewFileList
              files={changedFiles}
              selectedFileId={review.selectedFileId}
              onSelectFile={(fileId) => {
                void review.selectFile(fileId);
                setShowFiles(false);
              }}
            />
          ) : (
            review.body
          )}
        </View>
      </ScreenContent>
    </SheetPane>
  );
}

function ReviewPicker(props: {
  readonly accessibilityLabel: string;
  readonly label: string;
  readonly items: ReadonlyArray<AppBarMenuItem>;
}) {
  return (
    <View className="min-w-0 shrink">
      <Menu
        title={props.accessibilityLabel}
        actions={menuActionsFromAppBarItems(props.items)}
        onPressAction={({ nativeEvent }) => {
          void Haptics.selectionAsync();
          findAppBarMenuItem(props.items, nativeEvent.event)?.onPress();
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.accessibilityLabel}
          accessibilityValue={{ text: props.label }}
          className="min-h-[44px] flex-row items-center gap-2 rounded-xl border-continuous bg-subtle px-3 active:opacity-70"
        >
          <Text numberOfLines={1} className="shrink text-sm font-t3-medium text-foreground">
            {props.label}
          </Text>
          <SymbolView
            name="chevron.up.chevron.down"
            size={10}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      </Menu>
    </View>
  );
}

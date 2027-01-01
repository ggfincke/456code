// apps/mobile/src/features/review/ReviewSheet.tsx
// full review & the shared virtualized list of changed files
import { formatDiffCount } from "@456code/client-runtime/diff-count";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { LegendList } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, plural, part as gtPart } from "gt-react-native";
import { use } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { PaneListItem } from "../../components/ui/PaneListItem";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetPane } from "../../components/ui/SheetPane";
import { useContentTopInset, useSheetContentBottomInset } from "../../components/ui/useBarInset";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import {
  Inspector,
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { getReviewSectionIdForCheckpoint, WORKING_TREE_REVIEW_SECTION_ID } from "./reviewModel";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import { type ReviewOpenAt, useReviewDiffBody } from "./useReviewDiffBody";
import type { useReviewDiffMenuItems } from "./useReviewDiffMenuItems";
import { useReviewHeaderPresentation } from "./useReviewHeaderPresentation";

export { ReviewSelectionActionBar } from "./ReviewSelectionActionBar";

function ReviewHeader(
  props: Parameters<typeof useReviewHeaderPresentation>[0] & {
    readonly menuItems: ReturnType<typeof useReviewDiffMenuItems>;
    readonly showSectionToolbar: boolean;
    readonly showChangedFilesToggle: boolean;
    readonly onReturnToThread: () => void;
  },
) {
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const presentation = useReviewHeaderPresentation(props);
  const gt = useGT();
  return (
    <AppBar
      title={presentation.title}
      subtitle={presentation.subtitle}
      onBack={props.onReturnToThread}
      hideBottomBorder
      backInSplitView={{ accessibilityLabel: gt`Back to chat`, icon: "chevron.left" }}
      actions={
        props.showChangedFilesToggle
          ? [
              {
                accessibilityLabel: panes.auxiliaryPaneVisible
                  ? gt`Hide changed files`
                  : gt`Show changed files`,
                icon: "sidebar.right",
                selected: panes.auxiliaryPaneVisible,
                onPress: toggleAuxiliaryPane,
              },
            ]
          : undefined
      }
      menus={[
        ...(presentation.gitMenu ? [presentation.gitMenu] : []),
        ...(props.showSectionToolbar
          ? [
              {
                title: gt`Select diff`,
                icon: presentation.menuIcon,
                items: [
                  ...props.menuItems.sections,
                  ...(props.menuItems.repositories
                    ? [
                        {
                          id: "repositories",
                          title: gt`Repository`,
                          items: props.menuItems.repositories,
                        },
                      ]
                    : []),
                  ...(presentation.refreshAction ? [presentation.refreshAction] : []),
                ],
              },
            ]
          : []),
      ]}
    />
  );
}

interface ReviewNavigatorFile {
  readonly id: string;
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
}

const ReviewFileNavigatorRow = function ReviewFileNavigatorRow(props: {
  readonly file: ReviewNavigatorFile;
  readonly selected: boolean;
  readonly onSelectFile: (fileId: string | null) => void;
}) {
  const { file, selected, onSelectFile } = props;
  const handlePress = () => {
    onSelectFile(file.id);
  };

  return (
    <PaneListItem selected={selected} onPress={handlePress}>
      <Text
        className={
          selected
            ? "text-xs font-t3-bold text-foreground"
            : "text-xs font-t3-medium text-foreground-secondary"
        }
        numberOfLines={2}
      >
        {file.path}
      </Text>
      {file.additions > 0 || file.deletions > 0 ? (
        <View className="mt-1 flex-row gap-2">
          {file.additions > 0 ? (
            <Text className="text-2xs font-t3-bold text-adaptive-emerald-700-300">
              +{formatDiffCount(file.additions)}
            </Text>
          ) : null}
          {file.deletions > 0 ? (
            <Text className="text-2xs font-t3-bold text-adaptive-rose-700-300">
              −{formatDiffCount(file.deletions)}
            </Text>
          ) : null}
        </View>
      ) : null}
    </PaneListItem>
  );
};

interface ReviewFileNavigatorProps {
  readonly files: ReadonlyArray<ReviewNavigatorFile>;
  readonly selectedFileId: string | null;
  readonly onSelectFile: (fileId: string | null) => void;
}

export function ReviewFileList({ files, selectedFileId, onSelectFile }: ReviewFileNavigatorProps) {
  const renderFile = ({ item }: { readonly item: ReviewNavigatorFile }) => (
    <ReviewFileNavigatorRow
      file={item}
      selected={selectedFileId === item.id}
      onSelectFile={onSelectFile}
    />
  );

  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      data={files}
      // recycled rows need the callback for the latest expansion state
      extraData={[selectedFileId, onSelectFile]}
      keyExtractor={(file) => file.id}
      estimatedItemSize={64}
      recycleItems
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 8 }}
      renderItem={renderFile}
    />
  );
}

function ReviewFileNavigator(props: ReviewFileNavigatorProps) {
  const gt = useGT();
  const closeSheet = use(InspectorSheetContext);
  const count = props.files.length;
  return (
    <SheetPane>
      <AppBar
        title={gt`Changed files`}
        subtitle={gt`${plural(
          { count },
          {
            one: gtPart`${{ count }} file`,
            other: gtPart`${{ count }} files`,
          },
        )}`}
        hideBottomBorder
      />
      <ScreenContent insetHorizontal>
        <ReviewFileList
          {...props}
          onSelectFile={(fileId) => {
            props.onSelectFile(fileId);
            closeSheet?.();
          }}
        />
      </ScreenContent>
    </SheetPane>
  );
}

type ReviewSheetProps = StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** A turn's changed file to open at, from a chat file link's Open diff. */
  readonly turnCount?: number;
  /** Without `turnCount`, a file of the uncommitted changes. */
  readonly path?: string;
}>;

function routeOpenAt(params: ReviewSheetProps["route"]["params"]): ReviewOpenAt | null {
  const { path, turnCount } = params;
  if (path === undefined) return null;
  return {
    path,
    requestId: JSON.stringify([turnCount, path]),
    sectionId:
      turnCount === undefined
        ? WORKING_TREE_REVIEW_SECTION_ID
        : getReviewSectionIdForCheckpoint({ checkpointTurnCount: turnCount }),
  };
}

export function ReviewSheet(props: ReviewSheetProps) {
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const insets = useSafeAreaInsets();
  const { environmentId, threadId } = props.route.params;
  const review = useReviewDiffBody({
    environmentId,
    threadId,
    active: true,
    openAt: routeOpenAt(props.route.params),
    topContentInset: useContentTopInset(),
    bottomContentInset: useSheetContentBottomInset(),
    overlayBottomInset: insets.bottom,
  });
  const { changedFiles, selectedSection, selectedRepository, headerDiffSummary } = review;
  const renderInspector = () => (
    <ReviewFileNavigator
      files={changedFiles ?? []}
      selectedFileId={review.selectedFileId}
      onSelectFile={(fileId) => void review.selectFile(fileId)}
    />
  );
  const handleReturnToThread = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    selectDetail({
      name: "Thread",
      params: { environmentId: String(environmentId), threadId: String(threadId) },
    });
  };
  const androidHeaderSubtitle = [
    selectedSection?.title,
    selectedRepository?.name,
    headerDiffSummary.additions,
    headerDiffSummary.deletions,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");

  return (
    <>
      {changedFiles !== null ? (
        <Inspector
          revealKey={`${environmentId}:${threadId}`}
          content={{ active: "changes", panes: [{ key: "changes", render: renderInspector }] }}
        />
      ) : null}
      <ReviewHeader
        environmentId={environmentId}
        threadId={threadId}
        title={review.title}
        subtitle={review.subtitle}
        androidSubtitle={androidHeaderSubtitle}
        selectedThreadCwd={review.selectedThreadCwd}
        menuItems={review.menuItems}
        selectedSection={selectedSection}
        showSectionToolbar={review.showSectionToolbar}
        showChangedFilesToggle={changedFiles !== null}
        onRefresh={review.refresh}
        onReturnToThread={handleReturnToThread}
      />
      <ScreenContent>{review.body}</ScreenContent>
    </>
  );
}

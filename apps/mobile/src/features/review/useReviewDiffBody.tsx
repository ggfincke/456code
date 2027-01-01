// apps/mobile/src/features/review/useReviewDiffBody.tsx
// a thread's diffs without a bar, shared by the full-screen review & the inspector's tab
import { settlePromise, squashAtomCommandFailure } from "@456code/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, Var, plural, part as gtPart } from "gt-react-native";
import {
  type ReactElement,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ScrollView, type NativeSyntheticEvent, StyleSheet, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import {
  ContentBand,
  ContentStatus,
  contentStatusContainerStyle,
} from "../../components/ui/ContentBand";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { Toast } from "../../components/ui/Toast";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import { useThreadDraftForThread } from "../../state/use-thread-composer-state";
import { EnvironmentConnectionNotice } from "../connection/EnvironmentConnectionNotice";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import {
  type NativeReviewDiffViewHandle,
  resolveNativeReviewDiffView,
} from "../diffs/nativeReviewDiffSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { NATIVE_REVIEW_DIFF_CONTENT_WIDTH } from "./nativeReviewDiffAdapter";
import { resolveReviewAvailability } from "./reviewAvailability";
import { useReviewFileVisibility } from "./reviewFileVisibility";
import { WORKING_TREE_REVIEW_SECTION_ID } from "./reviewModel";
import { ReviewSelectionActionBar } from "./ReviewSelectionActionBar";
import { setReviewSelectedSectionId, useReviewCacheForThread } from "./reviewState";
import { useNativeReviewDiffBridge } from "./useNativeReviewDiffBridge";
import { useReviewCommentSelectionController } from "./useReviewCommentSelectionController";
import { useReviewDiffData } from "./useReviewDiffData";
import { useReviewDiffMenuItems } from "./useReviewDiffMenuItems";
import { useReviewDiffPrewarming } from "./useReviewDiffPrewarming";
import { useReviewSections } from "./useReviewSections";

// how long a found file is followed to a newer reading of the diff
const OPENED_FILE_SETTLE_MS = 1_000;

/** A file to open the review at. */
export interface ReviewOpenAt {
  readonly sectionId: string;
  readonly path: string;
  /** Changes on every request, so the same file can be asked for twice. */
  readonly requestId: string | number;
}

const ReviewNotice = function ReviewNotice(props: { readonly notice: string }) {
  const gt = useGT();
  return (
    <ContentBand tone="warning">
      <Text className="text-xs font-t3-bold text-warning-foreground">
        {gt`Partial diff`.toUpperCase()}
      </Text>
      <Text className="text-xs leading-normal text-warning-foreground">{props.notice}</Text>
    </ContentBand>
  );
};

/** The diff's body and what the bar or row above it needs. */
export function useReviewDiffBody(options: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** While false the diff stays as it is and nothing is read. */
  readonly active: boolean;
  readonly openAt: ReviewOpenAt | null;
  /** How far a bar covers the top of the diff. */
  readonly topContentInset: number;
  readonly bottomContentInset: number;
  /** The safe area under the selection bar and the toast. */
  readonly overlayBottomInset: number;
  readonly onVisibleFileChange?: (fileId: string | null) => void;
}) {
  const {
    environmentId,
    threadId,
    active,
    openAt,
    topContentInset,
    bottomContentInset,
    overlayBottomInset,
    onVisibleFileChange,
  } = options;
  const gt = useGT();
  const reduceMotion = useReduceMotionEnabled();
  const { nativeReviewDiffStyle } = useAppearanceCodeSurface();
  const { themeAppearance: selectedTheme } = useAppearancePreferences();
  const environment = useEnvironmentPresentation(environmentId);
  const retryEnvironment = useRetryEnvironment();
  const isEnvironmentReady = environment.presentation?.connection.phase === "connected";
  const { draftMessage, draftContext } = useThreadDraftForThread({ environmentId, threadId });
  const reviewCache = useReviewCacheForThread({ environmentId, threadId });
  const { threadKey } = reviewCache;
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  // a turn's file comes with its section already picked
  const workingTreeRequestId =
    openAt?.sectionId === WORKING_TREE_REVIEW_SECTION_ID ? openAt.requestId : null;

  const {
    error,
    reviewSections,
    selectedSection,
    refreshSelectedSection,
    selectSection,
    isSelectedSectionPending,
  } = useReviewSections({
    enabled: isEnvironmentReady && active,
    environmentId,
    threadId,
    reviewCache,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a file asked for on its own picks its section before the first paint
  useLayoutEffect(() => {
    if (threadKey === null || workingTreeRequestId === null) return;
    setReviewSelectedSectionId(threadKey, WORKING_TREE_REVIEW_SECTION_ID);
  }, [threadKey, workingTreeRequestId]);
  useReviewDiffPrewarming({
    threadKey: active ? threadKey : null,
    sections: reviewSections,
    selectedSectionId: selectedSection?.id ?? null,
  });
  const [repositorySelection, setRepositorySelection] = useState<{
    readonly sectionId: string;
    readonly key: string;
  } | null>(null);
  const repositoryGroups = selectedSection?.repositoryGroups;
  const selectedRepository =
    repositorySelection !== null && repositorySelection.sectionId === selectedSection?.id
      ? (repositoryGroups?.find((group) => group.key === repositorySelection.key) ?? null)
      : null;
  // the file asked for stays shown even as a hidden test file
  const openAtHere = openAt !== null && openAt.sectionId === selectedSection?.id ? openAt : null;
  const {
    headerDiffSummary,
    nativeReviewDiffData,
    parsedDiff,
    allFiles,
    fileFilter,
    pendingReviewCommentCount,
    sectionFiles,
    loadVisibleFile,
    isPending: areFilePatchesPending,
  } = useReviewDiffData({
    threadKey: reviewCache.threadKey,
    environmentId,
    cwd: selectedThreadCwd,
    selectedSection,
    draftMessage,
    draftContext,
    includePath: openAtHere?.path,
    active,
    repositoryFilter:
      selectedRepository === null || repositoryGroups === undefined
        ? null
        : {
            folder: selectedRepository.relativePath,
            folders: repositoryGroups.map((group) => group.relativePath).join("\0"),
          },
  });
  // Expo may return null before registration or in older binaries; use the fallback.
  const NativeReviewDiffView = resolveNativeReviewDiffView();
  const nativeReviewDiffViewRef = useRef<NativeReviewDiffViewHandle>(null);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const handlePullToRefresh = async () => {
    setIsPullRefreshing(true);
    await refreshSelectedSection();
    setIsPullRefreshing(false);
  };
  const isRefreshing = isPullRefreshing || isSelectedSectionPending || areFilePatchesPending;
  const isFallbackLoadingStatus =
    selectedSection?.isLoading === true && selectedSection.diff === null && !error;
  // A refresh that starts programmatically adds its height to the native top inset and
  // subtracts it when it ends. If topContentInset changes in between, the inset ends up
  // short and the content sits under the header, so the fallback ScrollView starts over.
  const [fallbackInset, setFallbackInset] = useState(topContentInset);
  const [fallbackScrollViewKey, setFallbackScrollViewKey] = useState(0);
  if (fallbackInset !== topContentInset) {
    setFallbackInset(topContentInset);
    if (isRefreshing) setFallbackScrollViewKey((key) => key + 1);
  }
  const openAtFileId =
    openAtHere === null
      ? undefined
      : nativeReviewDiffData.files.find((file) => file.path === openAtHere.path)?.id;
  // File ids change with the diff, and the native view scrolls to each new one. Uncommitted
  // changes refresh all the time, so the id stays as it was once the file has opened.
  const [openedFile, setOpenedFile] = useState<{
    readonly requestId: string | number;
    readonly fileId: string;
  } | null>(null);
  const openedFileId =
    workingTreeRequestId !== null && openedFile?.requestId === workingTreeRequestId
      ? openedFile.fileId
      : null;
  const initialFileId = openAtHere === null ? undefined : (openedFileId ?? openAtFileId);
  const followsNewerDiff = openedFileId === null && !isSelectedSectionPending && active;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a cached diff shows before its refresh starts, so the file counts as opened only once no newer one has come
  useEffect(() => {
    if (!followsNewerDiff || workingTreeRequestId === null || openAtFileId === undefined) return;
    const timer = setTimeout(
      () => setOpenedFile({ requestId: workingTreeRequestId, fileId: openAtFileId }),
      OPENED_FILE_SETTLE_MS,
    );
    return () => clearTimeout(timer);
  }, [followsNewerDiff, openAtFileId, workingTreeRequestId]);
  const reviewFiles = parsedDiff.kind === "files" ? parsedDiff.files : [];
  // Hidden files keep their viewed and expanded state for when they are shown again.
  const fileVisibility = useReviewFileVisibility({
    threadKey: reviewCache.threadKey,
    sectionId: selectedSection?.id ?? null,
    files: allFiles,
    sectionFiles,
    cachedExpandedFileIds: selectedSection?.id
      ? reviewCache.expandedFileIdsBySection[selectedSection.id]
      : undefined,
    cachedViewedFileIds: selectedSection?.id
      ? reviewCache.viewedFileIdsBySection[selectedSection.id]
      : undefined,
  });
  const { collapsedFileIds, toggleExpandedFile, toggleViewedFile, viewedFileIds } = fileVisibility;
  const [quotedToastCount, setQuotedToastCount] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-dismisses the quote confirmation toast after a short delay
  useEffect(() => {
    if (quotedToastCount === 0) return;
    const timer = setTimeout(() => setQuotedToastCount(0), 2200);
    return () => clearTimeout(timer);
  }, [quotedToastCount]);
  const commentSelection = useReviewCommentSelectionController({
    environmentId,
    threadId,
    selectedSection,
    nativeReviewDiffData,
    onQuoted: () => setQuotedToastCount((count) => count + 1),
  });
  const selectionBottomInset =
    commentSelection.selectionAction === null
      ? 0
      : commentSelection.selectionAction.onQuote || commentSelection.selectionAction.onOpenComment
        ? 128
        : 80;
  const effectiveBottomContentInset = bottomContentInset + selectionBottomInset;
  const reviewContentKey = selectedSection
    ? `${selectedSection.id}:${selectedRepository?.key ?? ""}`
    : null;
  const nativeBridge = useNativeReviewDiffBridge({
    threadKey: reviewCache.threadKey,
    sectionId: reviewContentKey,
    diff: selectedSection?.diff,
    data: nativeReviewDiffData,
    collapsedFileIds,
    viewedFileIds,
    selectedRowIds: commentSelection.selectedRowIds,
    canHighlight: parsedDiff.kind === "files",
  });
  const handleSelectRepository = (key: string | null) => {
    commentSelection.clearSelection();
    setRepositorySelection(
      key === null || !selectedSection ? null : { sectionId: selectedSection.id, key },
    );
  };
  const scrollDiffTo = async (fileId: string | null, animated = !reduceMotion) => {
    const nativeView = nativeReviewDiffViewRef.current;
    if (!nativeView) return;
    const result = await settlePromise(() =>
      fileId === null
        ? nativeView.scrollToTop(animated)
        : nativeView.scrollToFile(fileId, animated),
    );
    if (AsyncResult.isFailure(result)) {
      console.error("[review] Failed to navigate to diff file", squashAtomCommandFailure(result));
    }
  };
  const handleSelectFile = async (fileId: string | null) => {
    loadVisibleFile(fileId, true);
    commentSelection.clearSelection();
    if (fileId !== null && collapsedFileIds.includes(fileId)) {
      toggleExpandedFile(fileId);
    }
    await scrollDiffTo(fileId);
  };
  const shownRequest = useRef<{
    readonly requestId: string | number;
    readonly fileId: string;
  } | null>(null);
  const showRequestedFile = useEffectEvent((requestId: string | number, fileId: string) => {
    const shown = shownRequest.current;
    shownRequest.current = { requestId, fileId };
    if (shown?.requestId === requestId) return;
    loadVisibleFile(fileId, true);
    if (collapsedFileIds.includes(fileId)) toggleExpandedFile(fileId);
    // the native view opens at a new id by itself, but not at the one it already has
    if (shown?.fileId === fileId) void scrollDiffTo(fileId);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expands and scrolls the native diff to a file once per request, when that file is in the diff
  useEffect(() => {
    if (workingTreeRequestId === null || initialFileId === undefined) return;
    showRequestedFile(workingTreeRequestId, initialFileId);
  }, [workingTreeRequestId, initialFileId]);
  // from the first touch on the reader decides what is on screen, however often the diff refreshes
  const handleDiffTouch = () => {
    if (workingTreeRequestId === null || openedFileId !== null || openAtFileId === undefined)
      return;
    setOpenedFile({ requestId: workingTreeRequestId, fileId: openAtFileId });
  };
  const handleNativeDebug = (event: NativeSyntheticEvent<Record<string, unknown>>) => {
    nativeBridge.onDebug(event);
    if (event.nativeEvent.message !== "rows-decoded") return;
    // a new id reaches the native view before its rows do, and a scroll to a missing file is dropped
    if (workingTreeRequestId !== null && openedFileId === null && openAtFileId !== undefined) {
      void scrollDiffTo(openAtFileId, false);
    }
  };
  const handleVisibleFileChange = (
    event: NativeSyntheticEvent<{ readonly fileId?: string | null }>,
  ) => {
    loadVisibleFile(event.nativeEvent.fileId ?? null);
    onVisibleFileChange?.(event.nativeEvent.fileId ?? null);
  };

  const handleNativeToggleFile = (event: NativeSyntheticEvent<{ readonly fileId?: string }>) => {
    const { fileId } = event.nativeEvent;
    if (fileId) {
      loadVisibleFile(fileId, true);
      toggleExpandedFile(fileId);
    }
  };

  const handleNativeToggleViewedFile = (
    event: NativeSyntheticEvent<{ readonly fileId?: string }>,
  ) => {
    const { fileId } = event.nativeEvent;
    if (fileId) {
      toggleViewedFile(fileId);
    }
  };

  const parsedDiffNotice =
    parsedDiff.kind === "files" || parsedDiff.kind === "raw" ? parsedDiff.notice : null;
  const hasCachedSelectedDiff = selectedSection?.diff != null;
  const hasAnyCachedDiff = reviewSections.some((section) => section.diff != null);
  const { showConnectionNotice, showSectionToolbar } = resolveReviewAvailability({
    hasEnvironmentPresentation: environment.isReady,
    isEnvironmentConnected: isEnvironmentReady,
    hasCachedSelectedDiff,
    hasAnyCachedDiff,
  });
  const handleRetryEnvironment = () => {
    void retryEnvironment(environmentId);
  };

  const showChangedFilesPane =
    !showConnectionNotice &&
    selectedSection !== null &&
    parsedDiff.kind === "files" &&
    NativeReviewDiffView !== null;

  const allFilesHidden = reviewFiles.length === 0 && fileFilter.hiddenCount > 0;
  const listHeader = (() => {
    const children: ReactElement[] = [];

    if (error) {
      children.push(
        <ContentBand key="review-error">
          <Text className="text-sm font-t3-bold text-foreground">
            <T>Review unavailable</T>
          </Text>
          <Text className="text-xs leading-normal text-foreground-muted">{error}</Text>
        </ContentBand>,
      );
    }

    if (parsedDiffNotice) {
      children.push(<ReviewNotice key="review-notice" notice={parsedDiffNotice} />);
    }

    if (selectedSection?.unlistedRepositories) {
      children.push(
        <ContentBand key="review-unlisted-repositories">
          <Text className="text-xs leading-normal text-foreground-muted">
            <T>
              This turn's changes in <Var>{selectedSection.unlistedRepositories.join(", ")}</Var>{" "}
              cannot be listed.
            </T>
          </Text>
        </ContentBand>,
      );
    }

    if (allFilesHidden) {
      children.push(
        <EmptyState
          key="review-tests-hidden"
          title={gt`Only test files changed`}
          detail={gt`Test files are hidden from this review.`}
          action={
            <Button label={gt`Show test files`} tone="contrast" onPress={fileFilter.showAll} />
          }
          variant="plain"
        />,
      );
    }

    if (children.length === 0) {
      return null;
    }

    return <>{children}</>;
  })();
  const subtitle = [
    selectedRepository?.name,
    headerDiffSummary.additions,
    headerDiffSummary.deletions,
    pendingReviewCommentCount > 0
      ? gt`${plural(
          { count: pendingReviewCommentCount },
          {
            one: gtPart`${{ count: pendingReviewCommentCount }} comment`,
            other: gtPart`${{ count: pendingReviewCommentCount }} comments`,
          },
        )}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const title = selectedSection?.title ?? gt`Review changes`;

  const menuItems = useReviewDiffMenuItems({
    sections: reviewSections,
    selectedSection,
    selectedRepositoryKey: selectedRepository?.key ?? null,
    fileFilter,
    onSelectSection: selectSection,
    onSelectRepository: handleSelectRepository,
  });

  const body = (
    <View className="flex-1 bg-sheet">
      {showConnectionNotice ? (
        <View className="flex-1" style={{ paddingTop: topContentInset }}>
          <EnvironmentConnectionNotice
            environmentLabel={
              environment.presentation?.entry.target.label ??
              gt({ context: "fallback name for a server" })`Environment`
            }
            connection={
              environment.presentation?.connection ?? {
                phase: "available",
                error: null,
                traceId: null,
              }
            }
            resource="review"
            onRetry={handleRetryEnvironment}
          />
        </View>
      ) : selectedSection &&
        parsedDiff.kind === "files" &&
        NativeReviewDiffView &&
        !allFilesHidden ? (
        <View
          className="flex-1"
          style={{
            backgroundColor: nativeBridge.theme.background,
          }}
        >
          <View
            className="min-w-0 flex-1"
            style={listHeader ? { paddingTop: topContentInset } : undefined}
          >
            {listHeader}
            <View className="min-w-0 flex-1" collapsable={false} onTouchStart={handleDiffTouch}>
              {/* oxlint-disable-next-line react/static-components -- The resolver returns a cached native component with stable identity. */}
              <NativeReviewDiffView
                collapsable={false}
                testID="review-native-diff-view"
                loadingFallback={
                  <View style={contentStatusContainerStyle}>
                    <ContentStatus loading detail={gt`Loading diff…`} />
                  </View>
                }
                refreshing={isPullRefreshing || isSelectedSectionPending || areFilePatchesPending}
                onPullToRefresh={() => void handlePullToRefresh()}
                style={StyleSheet.absoluteFill}
                appearanceScheme={selectedTheme}
                collapsedFileIdsJson={nativeBridge.collapsedFileIdsJson}
                collapsedCommentIdsJson={nativeBridge.collapsedCommentIdsJson}
                contentResetKey={`${reviewCache.threadKey}:${reviewContentKey}`}
                initialFileId={initialFileId ?? ""}
                contentWidth={NATIVE_REVIEW_DIFF_CONTENT_WIDTH}
                contentInsetTop={listHeader ? 0 : topContentInset}
                contentInsetBottom={effectiveBottomContentInset}
                nativeViewRef={nativeReviewDiffViewRef}
                rowHeight={nativeReviewDiffStyle.rowHeight}
                rowsJson={nativeBridge.rowsJson}
                selectedRowIdsJson={nativeBridge.selectedRowIdsJson}
                styleJson={nativeBridge.styleJson}
                themeJson={nativeBridge.themeJson}
                tokensPatchJson={nativeBridge.tokensPatchJson}
                tokensResetKey={nativeBridge.tokensResetKey}
                viewedFileIdsJson={nativeBridge.viewedFileIdsJson}
                onDebug={handleNativeDebug}
                onPressLine={commentSelection.onPressLine}
                onVisibleFileChange={handleVisibleFileChange}
                onToggleComment={nativeBridge.onToggleComment}
                onToggleFile={handleNativeToggleFile}
                onToggleViewedFile={handleNativeToggleViewedFile}
              />
            </View>
          </View>
        </View>
      ) : (
        <ScrollView
          key={fallbackScrollViewKey}
          contentContainerStyle={
            parsedDiff.kind === "empty" || !selectedSection
              ? contentStatusContainerStyle
              : undefined
          }
          contentInsetAdjustmentBehavior="never"
          contentInset={{ top: topContentInset, bottom: effectiveBottomContentInset }}
          contentOffset={{ x: 0, y: -topContentInset }}
          automaticallyAdjustsScrollIndicatorInsets={false}
          scrollIndicatorInsets={{ top: topContentInset, bottom: effectiveBottomContentInset }}
          showsVerticalScrollIndicator={false}
          className="flex-1"
          refreshControl={
            // Fallback and empty states need refresh controls; only Android has an explicit refresh menu.
            // While "Loading diff…" shows, a second spinner above it would push it down.
            <RefreshControl
              refreshing={isPullRefreshing || (isRefreshing && !isFallbackLoadingStatus)}
              onRefresh={() => void handlePullToRefresh()}
            />
          }
        >
          {listHeader}
          {!selectedSection ? (
            error ? null : (
              <ContentStatus
                title={gt`No review diffs`}
                detail={gt`This thread has no ready turn diffs and the worktree diff is empty.`}
              />
            )
          ) : error && selectedSection.diff === null ? null : isFallbackLoadingStatus ? (
            <ContentStatus loading detail={gt`Loading diff…`} />
          ) : parsedDiff.kind === "empty" ? (
            <ContentStatus
              title={gt`No changes`}
              detail={selectedSection.subtitle ?? gt`This diff is empty.`}
            />
          ) : parsedDiff.kind === "raw" ? (
            <ContentBand spacing="roomy">
              <Text className="text-xs leading-normal text-foreground-muted">
                {parsedDiff.reason}
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} bounces={false}>
                <Text selectable className="font-mono text-xs leading-relaxed text-foreground">
                  {parsedDiff.text}
                </Text>
              </ScrollView>
            </ContentBand>
          ) : parsedDiff.kind === "files" && !allFilesHidden ? (
            <ContentBand spacing="roomy">
              <Text className="text-xs leading-normal text-foreground-muted">
                <T>Native diff view unavailable. Showing the raw patch.</T>
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} bounces={false}>
                <Text selectable className="font-mono text-xs leading-relaxed text-foreground">
                  {selectedSection?.diff ?? ""}
                </Text>
              </ScrollView>
            </ContentBand>
          ) : null}
        </ScrollView>
      )}
      <ReviewSelectionActionBar
        bottomInset={overlayBottomInset}
        action={commentSelection.selectionAction}
        onClear={commentSelection.clearSelection}
      />
      {quotedToastCount > 0 ? (
        <View
          pointerEvents="none"
          className="absolute inset-x-6 z-50"
          style={{ bottom: overlayBottomInset + 12 }}
        >
          <Toast message={gt`Quoted in draft`} singleLine />
        </View>
      ) : null}
    </View>
  );
  return {
    body,
    title,
    subtitle,
    menuItems,
    showSectionToolbar,
    selectedSection,
    selectedRepository,
    headerDiffSummary,
    selectedThreadCwd,
    changedFiles: showChangedFilesPane ? nativeReviewDiffData.files : null,
    selectFile: handleSelectFile,
    refresh: handlePullToRefresh,
  };
}

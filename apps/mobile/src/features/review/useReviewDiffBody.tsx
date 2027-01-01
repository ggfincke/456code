// apps/mobile/src/features/review/useReviewDiffBody.tsx
// a thread's diffs without a bar, shared by the full-screen review & the inspector's tab
import { settlePromise, squashAtomCommandFailure } from "@456code/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { useAtom } from "@effect/atom-react";
import { isTestChangedFile } from "@456code/shared/changedFileKind";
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
import * as Dialog from "../../components/ui/Dialog";
import {
  getComposerDraftSnapshot,
  setComposerDraftContext,
  setComposerDraftText,
} from "../../state/use-composer-drafts";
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
import { reattachDraftReviewComment } from "./reviewCommentSelection";
import { useReviewFileVisibility } from "./reviewFileVisibility";
import { ReviewSelectionActionBar } from "./ReviewSelectionActionBar";
import {
  reviewFileAtom,
  reviewRepositoryAtom,
  setReviewSelectedSectionId,
  useReviewCacheForThread,
} from "./reviewState";
import { useNativeReviewDiffBridge } from "./useNativeReviewDiffBridge";
import { useReviewCommentSelectionController } from "./useReviewCommentSelectionController";
import { useReviewDiffData } from "./useReviewDiffData";
import { useReviewDiffMenuItems } from "./useReviewDiffMenuItems";
import { useReviewDiffPrewarming } from "./useReviewDiffPrewarming";
import { useReviewSections } from "./useReviewSections";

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
  readonly showFiles?: boolean;
}) {
  const {
    environmentId,
    threadId,
    active,
    openAt,
    topContentInset,
    bottomContentInset,
    overlayBottomInset,
    showFiles = false,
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
  const requestedSection = openAt?.sectionId;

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
    if (threadKey === null || !requestedSection || openAt?.requestId == null) return;
    setReviewSelectedSectionId(threadKey, requestedSection);
  }, [threadKey, requestedSection, openAt?.requestId]);
  useReviewDiffPrewarming({
    threadKey: active ? threadKey : null,
    sections: reviewSections,
    selectedSectionId: selectedSection?.id ?? null,
  });
  const sectionKey = JSON.stringify([threadKey, selectedThreadCwd, selectedSection?.id]);
  const [repositorySelection, setRepositorySelection] = useAtom(reviewRepositoryAtom(sectionKey));
  const openAtHere = openAt !== null && openAt.sectionId === selectedSection?.id ? openAt : null;
  const requestId = openAtHere?.requestId ?? null;
  const [handledRequest, setHandledRequest] = useState<string | number | null>(null);
  const requestedPath = requestId !== handledRequest ? openAtHere?.path : null;
  const repositoryGroups = selectedSection?.repositoryGroups;
  const selectedRepository = requestedPath
    ? null
    : (repositoryGroups?.find((group) => group.key === repositorySelection) ?? null);
  const reviewContentKey = JSON.stringify([sectionKey, selectedRepository?.key]);
  const [savedPath, setSavedPath] = useAtom(reviewFileAtom(reviewContentKey));
  // the file asked for stays shown even as a hidden test file
  const selectedPath = requestedPath ?? savedPath;
  const {
    headerDiffSummary,
    nativeReviewDiffData,
    parsedDiff,
    allFiles,
    fileFilter,
    pendingReviewCommentCount,
    unmatched,
    recoverableComment,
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
    includePath: selectedPath && isTestChangedFile(selectedPath) ? selectedPath : undefined,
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
  const selectedFileId = nativeReviewDiffData.files.find((file) => file.path === selectedPath)?.id;
  // changing initialFileId on every visible-file event would snap a scroll to the header
  const [anchor, setAnchor] = useState({
    reviewContentKey,
    active,
    requestId,
    showFiles,
    fileId: selectedFileId,
    path: selectedPath,
  });
  if (
    anchor.reviewContentKey !== reviewContentKey ||
    anchor.active !== active ||
    anchor.requestId !== requestId ||
    anchor.showFiles !== showFiles ||
    (anchor.fileId === undefined && selectedFileId !== undefined && anchor.path === selectedPath)
  ) {
    setAnchor({
      reviewContentKey,
      active,
      requestId,
      showFiles,
      fileId: selectedFileId,
      path: selectedPath,
    });
  }
  const initialFileId = anchor.fileId;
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
    setHandledRequest(requestId);
    commentSelection.clearSelection();
    setRepositorySelection(key);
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
  const touched = useRef(false);
  const pendingScroll = useRef<string | null>(null);
  const handleSelectFile = async (fileId: string | null) => {
    touched.current = false;
    pendingScroll.current = null;
    setHandledRequest(requestId);
    setSavedPath(nativeReviewDiffData.files.find((file) => file.id === fileId)?.path ?? null);
    loadVisibleFile(fileId, true);
    commentSelection.clearSelection();
    if (fileId !== null && collapsedFileIds.includes(fileId)) {
      toggleExpandedFile(fileId);
    }
    await scrollDiffTo(fileId);
  };
  const showRequestedFile = useEffectEvent((fileId: string) => {
    touched.current = false;
    pendingScroll.current = fileId;
    loadVisibleFile(fileId, true);
    if (requestedPath) {
      setRepositorySelection(null);
      setSavedPath(requestedPath);
      setHandledRequest(requestId);
      if (collapsedFileIds.includes(fileId)) toggleExpandedFile(fileId);
    }
    void scrollDiffTo(fileId, false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores the native reader after a fold or explicit file request
  useEffect(() => {
    if (!anchor.active || anchor.showFiles || anchor.fileId === undefined) return;
    const fileId = anchor.fileId;
    const frame = requestAnimationFrame(() => showRequestedFile(fileId));
    return () => cancelAnimationFrame(frame);
  }, [anchor]);
  const handleDiffTouch = () => {
    touched.current = true;
    pendingScroll.current = null;
  };
  const handleNativeDebug = (event: NativeSyntheticEvent<Record<string, unknown>>) => {
    nativeBridge.onDebug(event);
    if (event.nativeEvent.message !== "rows-decoded") return;
    // a new id reaches the native view before its rows do, and a scroll to a missing file is dropped
    if (active && initialFileId !== undefined && pendingScroll.current === initialFileId) {
      pendingScroll.current = null;
      void scrollDiffTo(initialFileId, false);
    }
  };
  const handleVisibleFileChange = (
    event: NativeSyntheticEvent<{ readonly fileId?: string | null }>,
  ) => {
    const fileId = event.nativeEvent.fileId ?? null;
    if (!active) return;
    loadVisibleFile(fileId);
    const file = nativeReviewDiffData.files.find((entry) => entry.id === fileId);
    if (file && !requestedPath && (touched.current || !savedPath)) setSavedPath(file.path);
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
  const [movingId, setMovingId] = useState<string | null>(null);
  const moving = recoverableComment && movingId === recoverableComment.id;
  const handlePressLine: typeof commentSelection.onPressLine = (event) => {
    if (!moving || !threadKey || !selectedSection || !recoverableComment) {
      commentSelection.onPressLine(event);
      return;
    }
    const line = nativeReviewDiffData.commentTargetsByRowId.get(event.nativeEvent.rowId ?? "");
    if (!line) return;
    void Dialog.confirm({
      title: gt`Move queued comment?`,
      message: [line.filePath, line.lines[line.lineIndex]?.content, recoverableComment.text].join(
        "\n",
      ),
      confirmText: gt`Move comment`,
      onConfirm: () => {
        const moved = reattachDraftReviewComment(
          getComposerDraftSnapshot(threadKey),
          recoverableComment,
          {
            sectionId: selectedSection.id,
            sectionTitle: selectedSection.title,
            filePath: line.filePath,
            lines: line.lines,
            startIndex: line.lineIndex,
            endIndex: line.lineIndex,
          },
        );
        setMovingId(null);
        if (!moved) return;
        setComposerDraftContext(threadKey, moved.context);
        setComposerDraftText(threadKey, moved.text);
      },
    });
  };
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

    if (selectedPath && !selectedFileId && !isRefreshing && showChangedFilesPane) {
      children.push(
        <ContentBand key="review-missing-file" tone="warning">
          <Text className="text-xs text-warning-foreground">
            {gt`${{ file: selectedPath }} is no longer in this diff.`}
          </Text>
          <Button
            label={gt`Show first file`}
            tone="text"
            onPress={() => void handleSelectFile(null)}
          />
        </ContentBand>,
      );
    }

    const missing = recoverableComment ?? unmatched[0];
    if (missing && !isSelectedSectionPending) {
      children.push(
        <ContentBand key="review-stale" tone="warning">
          <Text className="text-xs text-warning-foreground" numberOfLines={2}>
            {moving
              ? gt`Tap a new line for “${{ note: missing.text }}”.`
              : gt`Lines changed in ${{ file: missing.filePath }}. Your original comment is still in the draft.`}
          </Text>
          {recoverableComment && showChangedFilesPane ? (
            <Button
              label={moving ? gt`Cancel` : gt`Reattach comment`}
              tone="text"
              onPress={() => setMovingId(moving ? null : recoverableComment.id)}
            />
          ) : null}
        </ContentBand>,
      );
    }

    if (selectedSection?.kind === "turn") {
      children.push(
        <ContentBand key="review-turn-attribution">
          <Text className="text-xs leading-normal text-foreground-muted">
            <T>Changes recorded in this folder during the turn may include edits by others.</T>
          </Text>
        </ContentBand>,
      );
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
    selectedSection?.kind === "branch-range" ? selectedSection.subtitle : null,
    selectedRepository?.name,
    headerDiffSummary.additions,
    headerDiffSummary.deletions,
    pendingReviewCommentCount > 0
      ? gt`${plural(
          { count: pendingReviewCommentCount },
          {
            one: gtPart`${{ count: pendingReviewCommentCount }} comment queued`,
            other: gtPart`${{ count: pendingReviewCommentCount }} comments queued`,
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
                onPressLine={handlePressLine}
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
    selectedFileId: selectedFileId ?? null,
    changedFiles: showChangedFilesPane ? nativeReviewDiffData.files : null,
    selectFile: handleSelectFile,
    refresh: handlePullToRefresh,
  };
}

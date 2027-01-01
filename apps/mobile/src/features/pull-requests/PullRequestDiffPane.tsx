// apps/mobile/src/features/pull-requests/PullRequestDiffPane.tsx
// a pull request's or commit's diff, shared by the Files tab & the file route
import {
  isFileDiffCollapsed,
  withFileDiffFold,
  type FileDiffFoldChoices,
} from "@456code/client-runtime/pull-request-diff-fold";
import {
  parsePullRequestAnchor,
  pullRequestDiffPathMatches,
  pullRequestLinkCommit,
  resolvePullRequestAnchorRange,
} from "@456code/shared/pullRequestAnchor";
import { T, useGT, useMessages, useLocale, plural, part, select } from "gt-react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { guideFocusedRows, type GuideDiffFocus } from "@456code/client-runtime/review-guide-tour";
import * as Clipboard from "expo-clipboard";
import { Button } from "../../components/ui/Button";
import { usePullRequestReviewDraft } from "./usePullRequestReviewDraft";
import { usePullRequestFilesViewed } from "./usePullRequestFilesViewed";
import { usePullRequestPermissions } from "./usePullRequestPermissions";
import { annotatePullRequestDiff, reviewPosition } from "./pullRequestDiffComments";
import { usePullRequestFileFilter } from "./usePullRequestFileFilter";
import {
  handlePullRequestDiffDebugEvent,
  PULL_REQUEST_DIFF_LEAD_ROWS,
  pullRequestDiffInitialPosition,
} from "./pullRequestDiffDebug";
import { DIFF_BLOCK_REASONS, type PullRequestDiffHead } from "./pullRequestDiffHead";
import { usePullRequestDiffHighlightFiles } from "./usePullRequestDiffHighlightFiles";
import { isTestChangedFile } from "@456code/shared/changedFileKind";
import { useNavigation, useRoute } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { RegistryContext } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { executeAtomQuery, runAtomCommand } from "@456code/client-runtime/state/runtime";
import {
  pullRequestReviewKey,
  reviewDraftReplacement,
} from "@456code/client-runtime/pull-request-review-drafts";
import { use, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import type { PullRequestDetail } from "@456code/contracts/pullRequest";
import { Platform, StyleSheet, View } from "react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { IconButton } from "../../components/ui/IconButton";
import { Menu } from "../../components/ui/Menu";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import {
  resolveNativeReviewDiffView,
  type NativeReviewDiffViewHandle,
  type NativeReviewDiffViewProps,
} from "../diffs/nativeReviewDiffSurface";
import {
  getCachedNativeReviewDiffData,
  NATIVE_REVIEW_DIFF_CONTENT_WIDTH,
} from "../review/nativeReviewDiffAdapter";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { useNativeReviewDiffBridge } from "../review/useNativeReviewDiffBridge";
import {
  pullRequestTarget as requestTarget,
  usePullRequestDiff,
  usePullRequestDiffEntry,
  type PullRequestDiffParams,
  type PullRequestParams,
} from "./usePullRequestDiff";
import { ChangeBreakdownLine } from "./PullRequestFiles";
import { PullRequestDiffStats, PullRequestReadStatus } from "./PullRequestPresentation";
import { subscribePullRequestFileJump } from "./pullRequestFileJump";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";

export type PullRequestDiffPaneParams = PullRequestDiffParams & {
  readonly path: string;
  readonly replacingDraftId?: string;
  readonly focus?: GuideDiffFocus;
};

/** A flat menu row, so a bar menu and an in-page menu can both show it. */
type PullRequestDiffViewItem = Extract<AppBarMenuItem, { readonly onPress: () => void }>;

/** The diff's body and what its screen's bar needs. The screen owns the commit it is pinned to. */
export function usePullRequestDiffPane(options: {
  readonly params: PullRequestDiffPaneParams;
  readonly head: PullRequestDiffHead;
  readonly contentTopInset: number;
  readonly contentBottomInset: number;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const messages = useMessages();
  const { params, head, contentTopInset, contentBottomInset } = options;
  const commit = params.commit;
  const detail = useEnvironmentQuery(composerPullRequests.detail(requestTarget(params)));
  const terminology = sourceControlClients.get(
    (detail.data ?? params.initialSummary)?.provider,
  ).changeRequest;
  const result = usePullRequestDiff(params, terminology);
  const scopeKey = pullRequestReviewKey(params);
  const scope = `${scopeKey}:${commit ?? "all"}`;
  const [pickedPath, setJumpPath] = useState<string | null>(null);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [foldChoices, setFoldChoices] = useState<FileDiffFoldChoices>(() => new Map());
  const [revealedFileId, setRevealedFileId] = useState<string | null>(null);
  // Other screens open files with the link's params spread in; only the link's own entry follows it.
  const incoming =
    params.path === "" && (commit ?? null) === pullRequestLinkCommit(params.navigationUrl)
      ? parsePullRequestAnchor(params.navigationUrl)
      : null;
  const request = `${params.navigationUrl}:${params.navigationId ?? 0}`;
  const [followed, setFollowed] = useState({ scope, request, anchor: incoming, turn: 0 });
  const otherDiff = followed.scope !== scope;
  // every link to a file, the same one again included, replaces the file picked since the last;
  // coming back without such a link leaves the reader where they were.
  if (
    otherDiff ||
    (followed.request !== request && (incoming?.kind === "diff" || incoming?.kind === "code"))
  ) {
    setFollowed({ scope, request, anchor: incoming, turn: followed.turn + 1 });
    setJumpPath(null);
    setSelectedRowId(null);
    setRevealedFileId(null);
    if (otherDiff) setFoldChoices(new Map());
  }
  const linkAnchor = followed.anchor;
  const linkPath =
    linkAnchor?.kind === "diff" && result.parsed.kind === "files"
      ? result.parsed.files.find((file) => pullRequestDiffPathMatches(linkAnchor.digest, file.path))
          ?.path
      : undefined;
  const viewed = usePullRequestFilesViewed(params, commit ? null : detail.data);
  const registry = use(RegistryContext);
  const reviewDraft = usePullRequestReviewDraft(params);
  const filter = usePullRequestFileFilter(
    result.parsed,
    viewed,
    linkPath ?? (params.path || undefined),
    [
      params.path,
      ...reviewDraft.draft.comments.map((comment) => comment.path),
      ...(pickedPath ? [pickedPath] : []),
    ],
  );
  const { loadMore } = result;
  const parsed = filter.parsed;
  const [commitViewedPaths, setCommitViewedPaths] = useState<ReadonlySet<string>>(() => new Set());
  const permissions = usePullRequestPermissions(params, detail.data);
  const staleDiff = head.stale;
  // stays up while the reader's reload runs, since the old rows do too.
  const needsReload = staleDiff || head.reloading || head.block === "failed";
  const canCommentOnDiff =
    permissions.canInlineComment &&
    !commit &&
    head.block === null &&
    !detail.isPending &&
    !result.isPending &&
    !result.withheldRefetching &&
    !result.error;
  const activity = useEnvironmentQuery(composerPullRequests.activity(requestTarget(params)));
  const locale = useLocale();
  const baseData = useMemo(
    () => getCachedNativeReviewDiffData({ parsedDiff: parsed, locale, resolve: messages }),
    [parsed, locale, messages],
  );
  const highlightFiles = usePullRequestDiffHighlightFiles(params, parsed, baseData.files);
  const data = useMemo(
    () =>
      annotatePullRequestDiff(
        { ...baseData, files: highlightFiles },
        staleDiff || commit ? [] : (activity.data?.reviewThreads ?? []),
        commit ? [] : reviewDraft.draft.comments,
        head.sha ?? undefined,
        messages,
      ),
    [
      baseData,
      highlightFiles,
      staleDiff,
      commit,
      activity.data?.reviewThreads,
      reviewDraft.draft.comments,
      head.sha,
      messages,
    ],
  );
  const viewedIds = data.files
    .filter((file) => (commit ? commitViewedPaths.has(file.path) : viewed.isViewed(file.path)))
    .map((file) => file.id);
  const selectedRow = data.rows.find((row) => row.id === selectedRowId);
  const selectedFile = data.files.find((file) => file.id === selectedRow?.fileId);
  const { draftId: replacingDraftId, resetOnReload } = reviewDraftReplacement(
    reviewDraft.draft,
    reviewDraft.ready ? head.sha : null,
    params.replacingDraftId,
  );
  const commentOnLine = (rowId = selectedRowId) => {
    const row = data.rows.find((row) => row.id === rowId);
    const file = data.files.find((file) => file.id === row?.fileId);
    if (!row || !file || !head.sha || !canCommentOnDiff) return;
    const position = reviewPosition(row);
    if (!position) return;
    const oldPath =
      parsed.kind === "files"
        ? parsed.files.find((entry) => entry.id === file.id)?.previousPath
        : null;
    navigation.navigate("PullRequestInlineComment", {
      ...params,
      ...(replacingDraftId ? { draftId: replacingDraftId } : {}),
      path: file.path,
      ...(oldPath ? { oldPath } : {}),
      position,
      headSha: head.sha,
      code: row.content ?? "",
    });
  };
  const jumpPath = pickedPath ?? linkPath ?? params.path;
  const requestedFile =
    result.parsed.kind === "files"
      ? result.parsed.files.find((file) => file.path === jumpPath)
      : undefined;
  const targetFile =
    data.files.find((file) => file.path === jumpPath) ??
    (linkAnchor?.kind === "diff" && !linkPath
      ? undefined
      : !jumpPath || requestedFile
        ? data.files[0]
        : undefined);
  const linkRange = pickedPath === null && linkAnchor?.kind === "diff" ? linkAnchor.range : null;
  const range =
    linkRange &&
    resolvePullRequestAnchorRange(linkRange, (line) =>
      data.rows.some(
        (row) =>
          row.fileId === targetFile?.id && row.change === "delete" && row.oldLineNumber === line,
      ),
    );
  const focus =
    params.focus ??
    (range
      ? {
          side: range.side === "left" ? ("old" as const) : ("new" as const),
          start: range.start,
          end: range.end,
          endSide: range.endSide === "left" ? ("old" as const) : ("new" as const),
        }
      : undefined);
  const focusedRows = guideFocusedRows(data.rows, targetFile?.id, focus);
  const focusIndex = focusedRows.length
    ? data.rows.findIndex((row) => row.id === focusedRows[0]?.id)
    : -1;
  const requestedFileId =
    (jumpPath ? data.files.find((file) => file.path === jumpPath)?.id : null) ?? null;
  // A linked file must stay open if its Viewed response arrives after the first native draw.
  if (requestedFileId !== revealedFileId) {
    setRevealedFileId(requestedFileId);
    if (requestedFileId)
      setFoldChoices((current) => withFileDiffFold(current, requestedFileId, false));
  }
  const viewedIdSet = new Set(viewedIds);
  const collapsedIds = data.files
    .filter((file) => isFileDiffCollapsed(file.id, null, foldChoices, viewedIdSet.has(file.id)))
    .map((file) => file.id);
  const [visibleFileId, setVisibleFileId] = useState<string | null>(null);
  const nativeView = useRef<NativeReviewDiffViewHandle>(null);
  // The filters the current jump was made under. Hiding or showing files replaces the rows,
  // so a jump made under other filters has to run again. Native applies the entry
  // destination before its first viewport, so the first one counts as made.
  const filterChoice = {
    hideTestFiles: filter.hideTestFiles,
    hideViewedFiles: filter.hideViewedFiles,
  };
  const jumpedUnder = useRef<typeof filterChoice | null>(targetFile ? filterChoice : null);
  const hasTestFiles =
    result.parsed.kind === "files" &&
    result.parsed.files.some((file) => isTestChangedFile(file.path));
  const jumpStarted = () =>
    jumpedUnder.current !== null &&
    (!hasTestFiles || jumpedUnder.current.hideTestFiles === filter.hideTestFiles) &&
    (!filter.viewedCount || jumpedUnder.current.hideViewedFiles === filter.hideViewedFiles);
  const scrollToFile = (fileId: string) => {
    if (!nativeView.current) return;
    jumpedUnder.current = filterChoice;
    void nativeView.current.scrollToFile(fileId, false).catch(() => {
      jumpedUnder.current = null;
    });
  };
  // native moves on its own when a link changes the row it opens at; a link to a file, or to a line
  // too near the top for that row to change, has to be asked for.
  const followedTurn = useRef(followed.turn);
  const followLinkAgain = useEffectEvent((turn: number) => {
    if (followedTurn.current === turn) return;
    followedTurn.current = turn;
    jumpedUnder.current = null;
    if (targetFile && focusIndex <= PULL_REQUEST_DIFF_LEAD_ROWS + 1) scrollToFile(targetFile.id);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native diff once for each followed link
  useEffect(() => followLinkAgain(followed.turn), [followed.turn]);
  const routeKey = useRoute().key;
  const jumpToFile = useEffectEvent((path: string) => {
    setJumpPath(path);
    setSelectedRowId(null);
    jumpedUnder.current = null;
    const file = data.files.find((entry) => entry.path === path);
    if (!file) return;
    setFoldChoices((current) => withFileDiffFold(current, file.id, false));
    scrollToFile(file.id);
  });
  // Subscribed for the whole screen, so a pick made while the diff is still loading is kept for
  // the first draw.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to pull request file jump requests for the screen's lifetime
  useEffect(() => subscribePullRequestFileJump(routeKey, (path) => jumpToFile(path)), [routeKey]);
  const readLatest = async (onRead?: () => void) => {
    const finish = head.startRead();
    const target = requestTarget(params);
    const dropped = await runAtomCommand(
      registry,
      composerPullRequests.invalidate,
      { environmentId: target.environmentId, input: { reference: target.input } },
      { reportFailure: false },
    );
    // the server would answer with the diff it still holds, which can predate the push.
    if (dropped._tag === "Failure") return finish(null);
    // taken before the read, so the rows can be newer than this commit but never older.
    const headSha = AsyncResult.getOrElse(
      registry.get(composerPullRequests.detail(target)),
      () => null,
    )?.headSha;
    result.refresh();
    registry.refresh(composerPullRequests.filesViewed(target));
    onRead?.();
    const read = await executeAtomQuery(registry, composerPullRequests.diff(target), {
      reportFailure: false,
      reportDefect: false,
    });
    finish(read._tag === "Success" ? (headSha ?? null) : null);
  };
  const reload = () => {
    if (resetOnReload) navigation.setParams(resetOnReload);
    void readLatest(() => {
      jumpedUnder.current = null;
      setSelectedRowId(null);
      setFoldChoices(new Map());
    });
  };
  const firstReadScope = head.unread && !detail.isPending ? scope : null;
  const startFirstRead = useEffectEvent(() => void readLatest());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the diff from the server once the pull request's commit is known, since a cached diff doesn't name its own
  useEffect(() => {
    if (firstReadScope !== null) startFirstRead();
  }, [firstReadScope]);
  const { nativeReviewDiffStyle } = useAppearanceCodeSurface();
  const { themeAppearance, appearance, setCodeWordBreak } = useAppearancePreferences();
  const bridge = useNativeReviewDiffBridge({
    threadKey: null,
    sectionId: `pull-request:${params.repository}:${params.number}:${commit ?? "all"}`,
    diff: result.patch,
    data,
    collapsedFileIds: collapsedIds,
    viewedFileIds: viewedIds,
    selectedRowIds: selectedRowId ? [selectedRowId] : focusedRows.map((row) => row.id),
    canHighlight: true,
  });
  const [NativeDiffView] = useState(() => resolveNativeReviewDiffView());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests the next page of the paged diff query until the jump target file has loaded
  useEffect(() => {
    if (!targetFile) loadMore();
  }, [targetFile, loadMore]);
  const lastFileRowIndex = data.rows.findLastIndex((row) => row.kind === "file");
  const lastFileId = data.rows[lastFileRowIndex]?.fileId;
  const lastShownRowIndex =
    lastFileId && collapsedIds.includes(lastFileId) ? lastFileRowIndex : data.rows.length - 1;
  const onDebug: NonNullable<NativeReviewDiffViewProps["onDebug"]> = (event) =>
    handlePullRequestDiffDebugEvent(event, {
      rowCount: data.rows.length,
      lastShownRowIndex,
      targetFileId: targetFile?.id,
      focusIndex,
      isIos: Platform.OS === "ios",
      nativeView,
      jumpStarted,
      setJumpStarted: (started) => {
        jumpedUnder.current = started ? filterChoice : null;
      },
      onDebug: bridge.onDebug,
      loadMore,
    });
  const onToggleFile: NonNullable<NativeReviewDiffViewProps["onToggleFile"]> = (event) => {
    const id = event.nativeEvent.fileId;
    if (!id) return;
    setFoldChoices((current) =>
      withFileDiffFold(current, id, !isFileDiffCollapsed(id, null, current, viewedIdSet.has(id))),
    );
  };
  const visibleFile = data.files.find((file) => file.id === visibleFileId) ?? targetFile;
  const keepVisibleFile = () => {
    setJumpPath(visibleFile?.path ?? params.path);
    setSelectedRowId(null);
  };
  const toggleTestFiles = () => {
    keepVisibleFile();
    filter.toggle();
  };
  const toggleViewedFiles = () => {
    keepVisibleFile();
    filter.toggleViewedFiles();
  };
  const reportedFileCount =
    filter.hideTestFiles || filter.hiddenViewedCount
      ? undefined
      : commit
        ? activity.data?.commits.find((entry) => entry.oid === commit)?.changedFiles
        : detail.data?.changedFiles;
  const seekingFile = !targetFile && result.nextCursor !== null;
  const loadingDiff = (result.isPending && !data.rows.length) || (seekingFile && !result.error);
  /** What to do with the pull request, for a screen that has no such menu of its own. */
  const reviewItems: ReadonlyArray<AppBarMenuItem> = [
    ...(permissions.verdicts.length
      ? [
          {
            id: "submit-review",
            title: gt`Submit review`,
            icon: "text.bubble",
            disabled: head.block !== null,
            subtitle: head.block ? messages(DIFF_BLOCK_REASONS[head.block]) : undefined,
            onPress: () =>
              navigation.navigate("PullRequestReview", {
                ...params,
                mode: "review",
                reviewedHeadSha: head.sha ?? undefined,
              }),
          },
        ]
      : []),
    ...(permissions.canComment
      ? [
          {
            id: "comment-on-pr",
            title: gt`Add comment`,
            icon: "plus.bubble",
            onPress: () =>
              navigation.navigate("PullRequestReview", {
                ...params,
                mode: "comment",
              }),
          },
        ]
      : []),
  ];
  const viewItems: ReadonlyArray<PullRequestDiffViewItem> = [
    {
      id: "word-wrap",
      title: gt`Word wrap`,
      icon: "text.alignleft",
      selected: appearance.codeWordBreak,
      onPress: () => setCodeWordBreak(!appearance.codeWordBreak),
    },
    {
      id: "hide-tests",
      title: gt`Hide test files`,
      icon: "line.3.horizontal.decrease",
      selected: filter.hideTestFiles,
      onPress: toggleTestFiles,
    },
    ...(filter.canHideViewedFiles
      ? [
          {
            id: "hide-viewed",
            title: gt`Hide viewed files`,
            icon: "eye.slash",
            selected: filter.hideViewedFiles,
            onPress: toggleViewedFiles,
          },
        ]
      : []),
    ...(selectedRow && selectedFile && canCommentOnDiff
      ? [
          {
            id: "comment",
            title: replacingDraftId ? gt`Move draft to this line` : gt`Add review comment`,
            icon: "bubble.left",
            onPress: () => commentOnLine(),
          },
        ]
      : []),
    ...(selectedRow && selectedFile
      ? [
          {
            id: "copy",
            title: gt`Copy line`,
            icon: "document.on.document",
            onPress: () => void Clipboard.setStringAsync(selectedRow.content ?? ""),
          },
        ]
      : []),
  ];
  const summary = `${gt`${plural(
    { count: Math.max(reportedFileCount ?? 0, data.files.length) },
    {
      one: part`${{ count: Math.max(reportedFileCount ?? 0, data.files.length) }} file`,
      other: part`${{ count: Math.max(reportedFileCount ?? 0, data.files.length) }} files`,
    },
  )}`}${
    filter.hideTestFiles && filter.hiddenCount
      ? ` · ${gt`${plural(
          { count: filter.hiddenCount },
          {
            one: part`${{ count: filter.hiddenCount }} test hidden`,
            other: part`${{ count: filter.hiddenCount }} tests hidden`,
          },
        )}`}`
      : ""
  }${
    filter.hiddenViewedCount
      ? ` · ${gt`${plural(
          { count: filter.hiddenViewedCount },
          {
            one: part`${{ count: filter.hiddenViewedCount }} viewed hidden`,
            other: part`${{ count: filter.hiddenViewedCount }} viewed hidden`,
          },
        )}`}`
      : ""
  }`;
  const body = (
    <>
      {replacingDraftId ? (
        <Text className="px-4 py-2 text-xs text-foreground-muted">
          <T>Select a current line, then choose “Move draft to this line” from its menu.</T>
        </Text>
      ) : null}
      {viewed.error ? (
        <Text className="px-4 py-2 text-xs text-danger-foreground">{viewed.error}</Text>
      ) : null}
      {needsReload ? (
        <View
          className="flex-row items-center gap-2 px-4 py-2"
          style={{ paddingTop: contentTopInset + 8 }}
        >
          <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
            {messages(DIFF_BLOCK_REASONS[staleDiff ? "stale" : "failed"])}
          </Text>
          <Button label={gt`Reload changes`} loading={head.block === "loading"} onPress={reload} />
        </View>
      ) : null}
      <ScreenContent>
        <View className="flex-1" collapsable={false}>
          {loadingDiff || result.error ? (
            <View style={{ paddingTop: needsReload ? 0 : contentTopInset }}>
              <PullRequestReadStatus
                pending={loadingDiff}
                error={result.error}
                terminology={terminology}
              />
            </View>
          ) : null}
          {NativeDiffView && data.rows.length && !seekingFile ? (
            <View className="flex-1" collapsable={false}>
              <NativeDiffView
                {...pullRequestDiffInitialPosition(targetFile?.id, focusIndex, followed.turn)}
                nativeViewRef={nativeView}
                refreshing={result.refreshing}
                onPullToRefresh={result.onPullRefresh}
                style={StyleSheet.absoluteFill}
                loadingFallback={
                  <PullRequestReadStatus pending error={null} terminology={terminology} />
                }
                rowsJson={bridge.rowsJson}
                themeJson={bridge.themeJson}
                styleJson={bridge.styleJson}
                tokensPatchJson={bridge.tokensPatchJson}
                tokensResetKey={bridge.tokensResetKey}
                collapsedFileIdsJson={bridge.collapsedFileIdsJson}
                onDebug={onDebug}
                viewedFileIdsJson={bridge.viewedFileIdsJson}
                selectedRowIdsJson={bridge.selectedRowIdsJson}
                onPressLine={(event) => {
                  const rowId = event.nativeEvent.rowId ?? null;
                  setSelectedRowId(rowId);
                  if (event.nativeEvent.gesture !== "longPress") commentOnLine(rowId);
                }}
                onToggleViewedFile={(event) => {
                  const file = data.files.find((file) => file.id === event.nativeEvent.fileId);
                  if (!file || (!commit && !viewed.canToggle)) return;
                  setFoldChoices((current) => withFileDiffFold(current, file.id, undefined));
                  if (commit)
                    setCommitViewedPaths((current) => {
                      const next = new Set(current);
                      if (next.has(file.path)) next.delete(file.path);
                      else next.add(file.path);
                      return next;
                    });
                  else void viewed.toggle(file.path);
                }}
                onPressNotice={(event) => {
                  const file = data.files.find((file) => file.id === event.nativeEvent.fileId);
                  if (file) result.loadWithheldFile(file.path);
                }}
                onToggleComment={(event) => {
                  const id = event.nativeEvent.commentId;
                  if (id?.startsWith("discussion:"))
                    navigation.navigate("PullRequestDiscussion", {
                      ...params,
                      discussionId: id.slice("discussion:".length),
                    });
                  if (id?.startsWith("draft:")) {
                    const draft = reviewDraft.draft.comments.find(
                      (draft) => draft.id === id.slice("draft:".length),
                    );
                    if (draft)
                      navigation.navigate("PullRequestInlineComment", {
                        ...params,
                        ...draft,
                        draftId: draft.id,
                      });
                  }
                }}
                onToggleFile={onToggleFile}
                onVisibleFileChange={(event) => setVisibleFileId(event.nativeEvent.fileId ?? null)}
                appearanceScheme={themeAppearance}
                rowHeight={nativeReviewDiffStyle.rowHeight}
                contentWidth={NATIVE_REVIEW_DIFF_CONTENT_WIDTH}
                contentInsetTop={needsReload ? 0 : contentTopInset}
                contentInsetBottom={contentBottomInset}
                contentResetKey={`pull-request:${params.environmentId}:${params.repository}:${params.number}:${commit ?? "all"}`}
              />
            </View>
          ) : filter.hiddenViewedCount > 0 &&
            !data.rows.length &&
            !result.isPending &&
            !result.error &&
            !seekingFile ? (
            <View style={{ paddingTop: contentTopInset }}>
              <EmptyState
                title={gt`All files are hidden`}
                detail={gt`Viewed files are hidden from this review.`}
                action={
                  <Button
                    label={gt`Show viewed files`}
                    tone="contrast"
                    onPress={filter.showViewedFiles}
                  />
                }
                variant="plain"
              />
            </View>
          ) : filter.hiddenCount > 0 &&
            !data.rows.length &&
            !result.isPending &&
            !result.error &&
            !seekingFile ? (
            <View style={{ paddingTop: contentTopInset }}>
              <EmptyState
                title={gt`Only test files changed`}
                detail={gt`Test files are hidden from this review.`}
                action={
                  <Button label={gt`Show test files`} tone="contrast" onPress={filter.showAll} />
                }
                variant="plain"
              />
            </View>
          ) : !result.isPending && !result.error && !seekingFile ? (
            <EmptyState
              title={gt`Diff unavailable`}
              detail={gt`Open this ${select(
                { term: changeRequestTermKind(terminology) },
                {
                  mr: "merge request",
                  cr: "change request",
                  other: "pull request",
                },
              )} on its provider to view the changes.`}
              variant="plain"
            />
          ) : null}
          {result.nextCursor && result.isPending && data.rows.length && !seekingFile ? (
            <View className="flex-row items-center justify-center gap-2 py-2">
              <AppActivityIndicator size="small" />
              <Text className="text-xs text-foreground-muted">
                <T>Loading more files…</T>
              </Text>
            </View>
          ) : null}
          {result.error && result.nextCursor ? (
            <View className="self-center">
              <Button
                label={gt`Retry loading remaining files`}
                tone="text"
                onPress={result.retry}
              />
            </View>
          ) : null}
          {parsed.kind === "files" && parsed.notice ? (
            <Text className="px-4 py-2 text-2xs text-foreground-muted">{parsed.notice}</Text>
          ) : null}
        </View>
      </ScreenContent>
    </>
  );
  return { summary, reviewItems, viewItems, filePath: visibleFile?.path, body };
}

function FilesTabContent(props: {
  readonly pr: PullRequestDetail | null;
  readonly params: PullRequestParams;
  readonly head: PullRequestDiffHead;
  readonly contentBottomInset: number;
}) {
  const { params } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const breakdown = useEnvironmentQuery(
    composerPullRequests.changeBreakdown(requestTarget(params)),
  ).data;
  const size = props.pr ?? params.initialSummary;
  const pane = usePullRequestDiffPane({
    params: { ...params, path: "" },
    head: props.head,
    // the tabs and this strip sit above the diff, so no bar covers its first line.
    contentTopInset: 0,
    contentBottomInset: props.contentBottomInset,
  });
  return (
    <>
      <View className="flex-row items-center border-b border-border-subtle pr-1 pl-4">
        <View className="min-w-0 flex-1 gap-0.5 py-1.5">
          <View className="flex-row flex-wrap items-center gap-x-2">
            <Text textRole="caption" className="shrink font-t3-medium">
              {pane.summary}
            </Text>
            {size?.additions !== undefined && size.deletions !== undefined ? (
              <PullRequestDiffStats additions={size.additions} deletions={size.deletions} compact />
            ) : null}
          </View>
          {breakdown ? <ChangeBreakdownLine breakdown={breakdown} /> : null}
        </View>
        <IconButton
          icon="file.diff"
          accessibilityLabel={gt`Changed files`}
          onPress={() => navigation.navigate("PullRequestFiles", params)}
        />
        <Menu
          title={gt`Diff options`}
          actions={pane.viewItems.map((item) => ({
            id: item.id,
            title: item.title,
            image: item.icon,
            state: item.selected ? "on" : "off",
          }))}
          onPressAction={({ nativeEvent }) =>
            pane.viewItems.find((item) => item.id === nativeEvent.event)?.onPress()
          }
        >
          <View pointerEvents="none">
            <IconButton icon="slider.horizontal.3" accessibilityLabel={gt`Diff options`} />
          </View>
        </Menu>
      </View>
      {pane.body}
    </>
  );
}

/** The Files tab: the whole diff, under the pull request's own tabs. */
export function PullRequestFilesTab(props: {
  readonly pr: PullRequestDetail | null;
  readonly params: PullRequestParams;
  readonly head: PullRequestDiffHead;
  readonly tabs: ReactNode;
  readonly contentBottomInset: number;
}) {
  const navigation =
    useNavigation<NativeStackNavigationProp<ReactNavigation.RootParamList, "PullRequest">>();
  // a link can open the pull request on this tab, so the diff waits for that push to end.
  const ready = usePullRequestDiffEntry(navigation);
  const gt = useGT();
  return (
    <View className="flex-1 bg-screen" style={{ paddingTop: useContentTopInset() }}>
      <View className="px-4 pt-2 pb-1">{props.tabs}</View>
      {ready ? (
        <FilesTabContent
          pr={props.pr}
          params={props.params}
          head={props.head}
          contentBottomInset={props.contentBottomInset}
        />
      ) : (
        <View className="flex-1 items-center justify-center">
          <AppActivityIndicator accessibilityLabel={gt`Loading changes`} />
        </View>
      )}
    </View>
  );
}

// apps/mobile/src/features/pull-requests/PullRequestsScreen.tsx
// the pull request list: open ones in groups, any other state as one box
import { usePaneRole } from "../../components/ui/Pane";
import { Button } from "../../components/ui/Button";
import {
  applyPullRequestFilterChange,
  parsePullRequestQuery,
  pullRequestMenuFilters,
  typedAuthorsConflict,
} from "@456code/client-runtime/pull-request-query";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useNavigation } from "@react-navigation/native";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { use, useMemo, useRef, useState, type ReactNode } from "react";
import { useAtom, useAtomValue } from "@effect/atom-react";
import { Keyboard, Platform, Pressable, View } from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { SymbolView } from "../../components/ui/AppSymbol";
import { EmptyState } from "../../components/ui/EmptyState";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { FinckeSectionHeader } from "../../fincke/ProjectSidebarRows";
import { useWorkspaceState } from "../../state/workspace";
import { useProjects } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { PullRequestListRow, WorkItemListBox } from "./PullRequestListRow";
import {
  PullRequestListFilters,
  usePullRequestListFilters,
  type PullRequestFilterMenu,
} from "./PullRequestListFilters";
import { SavedViewsMenu } from "../layout/workspace/SavedViewsMenu";
import { pullRequestViewMatches } from "./pullRequestSavedViews";
import { usePullRequestList } from "./usePullRequestList";
import { usePullRequestListControls } from "./usePullRequestListControls";
import { usePullRequestListActions } from "./usePullRequestListActions";
import {
  distinctIgnoringCase,
  filterPullRequestList,
  pullRequestListCoveredRepositories,
  pullRequestListFacets,
  pullRequestListInput,
  scopedPullRequestListKey as pullRequestKey,
  type EnvironmentPullRequestListEntry,
  withoutScratchProjectScope,
  pullRequestProjectChoices,
} from "./pullRequestList";
import {
  foldedPullRequestGroupsAtom,
  pullRequestListItems,
  pullRequestListItemsAreEqual,
  type PullRequestListItem,
} from "./pullRequestListGroups";
import { useDebouncedValue } from "../../state/queries";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

function PullRequestListErrorSummary(props: {
  readonly summary: string;
  readonly details: ReadonlyArray<string>;
  readonly refreshing: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  return (
    <View className="px-4 py-2">
      <View className="min-h-11 flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.summary}
          accessibilityHint={expanded ? gt`Hides error details` : gt`Shows error details`}
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          // A long press selects the text; collapsing under that selection crashes Android's
          // smart-select animation, so it must not also count as a press.
          onLongPress={() => undefined}
          className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-70"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={18}
            tintColorClassName="accent-icon-muted"
          />
          <Text
            numberOfLines={expanded ? undefined : 2}
            ellipsizeMode="tail"
            className="min-w-0 flex-1 text-sm text-foreground-muted"
          >
            {props.summary}
          </Text>
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={11}
            tintColorClassName="accent-icon-muted"
          />
        </Pressable>
        <Button
          label={gt`Retry`}
          tone="secondary"
          disabled={props.refreshing}
          onPress={props.onRetry}
        />
      </View>
      {expanded && props.details.length > 0 ? (
        <View className="gap-1 pb-1 pl-7 pt-1">
          {props.details.map((detail) => (
            <Text key={detail} selectable className="text-xs text-foreground-muted">
              {detail}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function PullRequestsScreen(
  props: {
    readonly sidebar?: boolean;
    readonly selectedPullRequestKey?: string | null;
    /**
     * Places the list under a header that opens the full filter menu (the Android toolbar). The
     * filters live here, so the header gets them in the same render as the list.
     */
    readonly renderFrame?: (filters: PullRequestFilterMenu | null, list: ReactNode) => ReactNode;
  } = {},
) {
  const navigation = useNavigation();
  const gt = useGT();
  const messages = useMessages();
  const primaryColumn = use(NativePrimaryColumnContext);
  const workspace = useWorkspaceTabControls()!;
  const tab = useWorkspaceTabsSelector((state) => state.tabs.pullRequests)!;
  const { environments } = useWorkspaceState();
  // Without providers, so a provider status check does not re-render the list.
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  // UIKit insets the list by its column's safe area, which this context can report as 0.
  const columnSafeBottom = useNativeColumnLayoutMetrics()?.safeArea.bottom;
  const bottomSafeArea =
    Platform.OS === "ios" ? (columnSafeBottom ?? insets.bottom) : insets.bottom;
  const listRef = useRef<LegendListRef>(null);
  const [initialScrollOffset] = useState(() => workspace.getScrollOffset("pullRequests"));
  useSearchScrollRestoration(tab.searchMode, () => {
    void listRef.current?.scrollToOffset({
      offset: tab.scrollOffset - contentTopInset,
      animated: false,
    });
  });
  const maintainVisiblePosition = {
    data: tab.searchMode === "resting",
    shouldRestorePosition: () => workspace.getScrollOffset("pullRequests") > 0,
  };
  const debouncedQuery = useDebouncedValue(tab.query.trim(), 180);
  const query = tab.searchMode === "resting" ? "" : debouncedQuery;
  const typedQuery = tab.searchMode === "resting" ? "" : tab.query;
  const listControls = usePullRequestListControls();
  const selectedEnvironmentId = listControls.environmentId;
  const environmentId = environments.some((item) => item.environmentId === selectedEnvironmentId)
    ? selectedEnvironmentId
    : null;
  const selectDetail = useSelectWorkspaceDetail();
  const selectPullRequest = (item: EnvironmentPullRequestListEntry) => {
    Keyboard.dismiss();
    const params = {
      environmentId: String(item.environmentId),
      projectId: String(item.projectId),
      repository: item.repository,
      number: item.number,
      host: item.host,
      initialSummary: item,
    };
    selectDetail({ name: "PullRequest", params });
  };
  const allProjects = useProjects();
  const savedControls = listControls.controlsFor(environmentId);
  const controls = useMemo(
    () => withoutScratchProjectScope(savedControls, allProjects),
    [allProjects, savedControls],
  );
  const targets = useMemo(
    () =>
      environments
        .filter(
          (environment) =>
            configs.get(environment.environmentId) !== undefined &&
            (environmentId === null || environment.environmentId === environmentId) &&
            (!controls.projectEnvironmentId ||
              environment.environmentId === controls.projectEnvironmentId),
        )
        .sort((left, right) => left.environmentId.localeCompare(right.environmentId))
        .map((environment) => ({
          environmentId: environment.environmentId,
          input: pullRequestListInput(controls, query),
        })),
    [environments, environmentId, configs, controls, query],
  );
  const result = usePullRequestList(targets);
  const connectedTargets = targets.filter((target) =>
    environments.some(
      (environment) =>
        environment.environmentId === target.environmentId &&
        environment.connectionState === "connected",
    ),
  );
  // The header summarizes load failures with Retry, so an empty list does not repeat them.
  const hasLoadErrors = (result.data?.errors.length ?? 0) > 0;
  const loadErrorSources = distinctIgnoringCase(
    (result.data?.errors ?? []).map(
      (error) =>
        error.projectTitle ||
        environments.find((environment) => environment.environmentId === error.environmentId)
          ?.environmentLabel ||
        gt({ context: "fallback name for a server" })`Environment`,
    ),
  );
  const loadErrorSummary =
    loadErrorSources.length === 1
      ? gt`Couldn't load pull requests from ${{ source: loadErrorSources[0]! }}`
      : loadErrorSources.length === 2
        ? gt`Couldn't load pull requests from ${{ first: loadErrorSources[0]! }} and ${{ second: loadErrorSources[1]! }}`
        : loadErrorSources.length > 2
          ? gt`Couldn't load pull requests from ${{ first: loadErrorSources[0]! }} and ${plural(
              { count: loadErrorSources.length - 1 },
              {
                one: part`${{ count: loadErrorSources.length - 1 }} other`,
                other: part`${{ count: loadErrorSources.length - 1 }} others`,
              },
            )}`
          : gt`Couldn't load pull requests`;
  const loadErrorDetails = [
    ...new Set(
      (result.data?.errors ?? []).map((error) => {
        const source =
          error.projectTitle ||
          environments.find((environment) => environment.environmentId === error.environmentId)
            ?.environmentLabel ||
          gt({ context: "fallback name for a server" })`Environment`;
        return `${source}: ${error.message}`;
      }),
    ),
  ];
  const { actions, select, busyKey } = usePullRequestListActions(
    connectedTargets.map((target) => target.environmentId),
    result.updateEntry,
  );
  const paneRole = usePaneRole();
  const sidebar = props.sidebar ?? (primaryColumn !== null && paneRole === "sidebar");
  const selectedKey =
    props.selectedPullRequestKey === undefined
      ? primaryColumn?.selectedPullRequestKey
      : props.selectedPullRequestKey;
  const connectedKey = connectedTargets.map((target) => target.environmentId).join("\n");
  const connectedEnvironmentIds = useMemo(
    () => new Set(connectedKey ? connectedKey.split("\n") : []),
    [connectedKey],
  );
  const coveredRepositories = useMemo(
    () =>
      pullRequestListCoveredRepositories(
        result.answeredHeads,
        allProjects,
        connectedEnvironmentIds,
      ),
    [result.answeredHeads, allProjects, connectedEnvironmentIds],
  );
  const entries = useMemo(
    () =>
      filterPullRequestList(
        result.entries,
        controls,
        result.data?.viewers ?? {},
        query,
        result.data.localSearchHosts,
        connectedEnvironmentIds,
        coveredRepositories,
      ),
    [result.entries, controls, query, result.data, connectedEnvironmentIds, coveredRepositories],
  );
  const facets = pullRequestListFacets(result.entries);
  const [knownFacets, setKnownFacets] = useState({ environmentId, source: facets, ...facets });
  if (knownFacets.environmentId !== environmentId || knownFacets.source !== facets) {
    setKnownFacets((previous) => ({
      source: facets,
      environmentId,
      authors: distinctIgnoringCase([
        ...(previous.environmentId === environmentId ? previous.authors : []),
        ...facets.authors,
      ]).sort(),
      labels: distinctIgnoringCase([
        ...(previous.environmentId === environmentId ? previous.labels : []),
        ...facets.labels,
      ]).sort(),
      labelColors: {
        ...facets.labelColors,
        ...(previous.environmentId === environmentId ? previous.labelColors : {}),
      },
    }));
  }
  const labelColors =
    knownFacets.environmentId === environmentId ? knownFacets.labelColors : facets.labelColors;
  const projects = pullRequestProjectChoices(allProjects, {
    environmentId,
    controls,
    environmentLabels: new Map(
      environments.map((item) => [item.environmentId, item.environmentLabel]),
    ),
    servesPullRequests: (id) => configs.get(id)?.environment.capabilities.pullRequests === true,
  });
  const filters = usePullRequestListFilters({
    environments: environments.map((item) => ({
      id: item.environmentId,
      label: item.environmentLabel,
    })),
    environmentId,
    onEnvironmentChange: listControls.setEnvironmentId,
    value: {
      ...controls,
      filters: pullRequestMenuFilters(parsePullRequestQuery(typedQuery).filters, controls.filters),
    },
    hidesAuthor: typedAuthorsConflict(parsePullRequestQuery(typedQuery).filters),
    onChange: (next, reset) => {
      const update = applyPullRequestFilterChange(
        typedQuery,
        controls.filters,
        next.filters,
        reset,
      );
      listControls.setControls(environmentId, { ...next, filters: update.filters });
      if (update.query !== typedQuery)
        workspace.dispatch({ type: "query", tab: "pullRequests", query: update.query });
      void listRef.current?.scrollToOffset({
        offset: -contentTopInset,
        animated: false,
      });
    },
    authors: knownFacets.environmentId === environmentId ? knownFacets.authors : facets.authors,
    labels: knownFacets.environmentId === environmentId ? knownFacets.labels : facets.labels,
    labelColors,
    projects,
    onSearch: (kind) =>
      navigation.navigate("PullRequestFilterSearch", {
        kind,
        environmentId,
        environmentIds: targets.map((target) => String(target.environmentId)),
        suggestions: knownFacets.environmentId === environmentId ? knownFacets[kind] : facets[kind],
        labelColors,
      }),
  });
  const [folded, setFolded] = useAtom(foldedPullRequestGroupsAtom);
  // a search shows every match, whatever was folded before it.
  const foldable = query === "";
  const grouped = controls.state === "open";
  const items = useMemo(
    () =>
      pullRequestListItems({
        entries,
        viewers: result.data.viewers,
        grouped,
        folded: foldable ? folded : new Set(),
      }),
    [entries, result.data.viewers, grouped, foldable, folded],
  );
  const hidesRows = items.some((item) => item.type === "group" && item.folded);
  const renderItem = ({ item }: { readonly item: PullRequestListItem }) => {
    if (item.type === "pull-request")
      return (
        <WorkItemListBox edge={item.edge} sidebar={sidebar}>
          <PullRequestListRow
            item={item.entry}
            viewer={item.viewer}
            onSelect={selectPullRequest}
            getActions={actions}
            onAction={select}
            busy={busyKey === pullRequestKey(item.entry)}
            selected={
              selectedKey?.startsWith(`${item.entry.environmentId}:`) === true &&
              selectedKey.toLowerCase() === pullRequestKey(item.entry).toLowerCase()
            }
          />
        </WorkItemListBox>
      );
    const label = messages(item.label);
    return (
      <WorkItemListBox edge={item.edge} sidebar={sidebar}>
        <FinckeSectionHeader
          label={label}
          count={result.hasMore ? `${item.count}+` : item.count}
          disclosure={
            foldable
              ? {
                  expanded: !item.folded,
                  onToggle: () =>
                    setFolded((current) => {
                      const next = new Set(current);
                      if (!next.delete(item.group)) next.add(item.group);
                      return next;
                    }),
                  accessibilityLabel: gt`${{ group: label }}, ${plural(
                    { count: item.count },
                    {
                      one: part`${{ count: item.count }} pull request`,
                      other: part`${{ count: item.count }} pull requests`,
                    },
                  )}`,
                  accessibilityHint: item.folded
                    ? gt`Shows these pull requests.`
                    : gt`Hides these pull requests.`,
                }
              : undefined
          }
        />
      </WorkItemListBox>
    );
  };
  const list = (
    <View className={sidebar ? "flex-1 bg-drawer" : "flex-1 bg-screen"}>
      <LegendList
        ref={listRef}
        data={items}
        extraData={`${selectedKey}:${busyKey}:${sidebar}:${foldable}`}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.type}
        itemsAreEqual={pullRequestListItemsAreEqual}
        estimatedItemSize={58}
        drawDistance={1_000}
        maintainVisibleContentPosition={result.continued ? maintainVisiblePosition : false}
        // a folded group keeps the end in view, so new pages would load without end.
        onEndReached={hidesRows ? undefined : () => void result.loadMore()}
        onEndReachedThreshold={0.5}
        onViewableItemsChanged={({ viewableItems }) =>
          result.onViewableItemsChanged({
            viewableItems: viewableItems.flatMap(({ item, isViewable }) =>
              item.type === "pull-request" ? [{ item: item.entry, isViewable }] : [],
            ),
          })
        }
        refreshControl={
          <RefreshControl
            refreshing={result.refreshing}
            onRefresh={() => void result.onRefresh()}
            // The list already accounts for the navigation header in its content inset.
            progressViewOffset={Platform.OS === "ios" ? 60 : undefined}
          />
        }
        alwaysBounceVertical
        // Android flashes a list's scrollbar whenever it becomes visible, which was every return
        // to this tab. The thread list shows none either.
        showsVerticalScrollIndicator={Platform.OS !== "android"}
        recycleItems
        renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
        contentInsetAdjustmentBehavior="never"
        contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
        // A plain offset: LegendList adds the list header to an index-based restore, which
        // landed every return one header lower.
        initialScrollOffset={
          initialScrollOffset > 0 ? initialScrollOffset - contentTopInset : undefined
        }
        contentContainerStyle={{
          paddingBottom: Math.max(bottomSafeArea, workspace.bottomClearance),
        }}
        onScroll={(event) => {
          if (!items.length && (result.isPending || !targets.length)) return;
          workspace.recordScrollOffset(
            "pullRequests",
            Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
          );
        }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        renderItem={renderItem}
        // Lifted above the rows so an iOS filter menu's dismissal morph is not covered.
        ListHeaderComponentStyle={{ zIndex: 1 }}
        ListHeaderComponent={
          <>
            <PullRequestListFilters
              sidebar={sidebar}
              savedViewsMenu={
                <SavedViewsMenu
                  read={(preferences) => preferences.pullRequestSavedViews}
                  write={(pullRequestSavedViews) => ({ pullRequestSavedViews })}
                  list="pullRequest"
                  suggestedName={
                    controls.involvement === "reviewing" ? gt`PRs Requesting My Review` : ""
                  }
                  matches={pullRequestViewMatches}
                  scope={{
                    environmentId,
                    controls,
                    query: tab.searchMode === "resting" ? "" : tab.query,
                  }}
                  onApply={async (view) => {
                    await listControls.applyView(view);
                    workspace.dispatch(
                      view.query.trim()
                        ? { type: "search", tab: "pullRequests" }
                        : { type: "cancel", tab: "pullRequests", scrollToTop: true },
                    );
                    workspace.dispatch({
                      type: "query",
                      tab: "pullRequests",
                      query: view.query.trim(),
                    });
                    void listRef.current?.scrollToOffset({
                      offset: Platform.OS === "ios" ? -insets.top : 0,
                      animated: false,
                    });
                  }}
                />
              }
              filters={filters}
            />
            {hasLoadErrors ? (
              <PullRequestListErrorSummary
                key={JSON.stringify(targets)}
                summary={loadErrorSummary}
                details={loadErrorDetails}
                refreshing={result.refreshing}
                onRetry={() => void result.onRefresh()}
              />
            ) : null}
          </>
        }
        ListFooterComponent={
          result.loadingMore ? (
            <View className="items-center py-5">
              <AppActivityIndicator
                colorClassName="accent-icon"
                accessibilityLabel={gt`Loading more pull requests`}
              />
            </View>
          ) : result.loadMoreError ? (
            <View className="items-center gap-2 px-8 py-4">
              <Text className="text-xs text-foreground-muted">{result.loadMoreError}</Text>
              <Button
                label={gt`Try again`}
                accessibilityLabel={gt`Retry loading more pull requests`}
                onPress={() => void result.loadMore(true)}
              />
            </View>
          ) : result.hasMore ? (
            // A filtered page can be too short to scroll, which leaves nothing to reach the end of.
            <View className="items-center py-4">
              <Button
                label={gt`Load more`}
                accessibilityLabel={gt`Load more pull requests`}
                onPress={() => void result.loadMore()}
              />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          result.isPending && connectedTargets.length > 0 ? (
            <View className="items-center py-12">
              <AppActivityIndicator colorClassName="accent-icon" />
            </View>
          ) : hasLoadErrors ? null : (
            <View className="px-8 py-12">
              <EmptyState
                title={
                  result.error
                    ? gt`Couldn't load pull requests`
                    : targets.length && connectedTargets.length === 0
                      ? gt`Environment offline`
                      : targets.length
                        ? query
                          ? gt`No results`
                          : gt`No matching pull requests`
                        : gt`Connect an environment`
                }
                detail={
                  result.error ??
                  (targets.length && connectedTargets.length === 0
                    ? gt`Reconnect to load pull requests that aren't saved on this device.`
                    : targets.length
                      ? gt`Pull requests from the selected environments' projects appear here.`
                      : gt`Add an environment in Settings to browse its pull requests.`)
                }
                variant="plain"
              />
            </View>
          )
        }
      />
    </View>
  );
  return props.renderFrame ? props.renderFrame(filters.headerMenu, list) : list;
}

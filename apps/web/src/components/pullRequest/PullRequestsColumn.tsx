// apps/web/src/components/pullRequest/PullRequestsColumn.tsx
// pull request controls and list in the sidebar or the main workspace
import type { PullRequestInvolvement, PullRequestListState } from "@456code/contracts/pullRequest";
import { T, useGT, useMessages } from "gt-react";
import { Plug2Icon, SearchIcon } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useId,
  useState,
  type FocusEvent,
  type ReactNode,
  type RefCallback,
  type RefObject,
} from "react";

import { isElectron } from "~/env";
import { MiddleTabsHeader } from "~/fincke/MiddleTabs";
import { WORKBENCH_PANEL_CLASS } from "~/fincke/workbenchFrame";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { PullRequestCompactFilterMenu } from "./PullRequestCompactFilterMenu";
import type { PullRequestFilterOption } from "./PullRequestListFilters";
import { isPullRequestSearchShortcut } from "./pullRequestList.logic";
import {
  readPullRequestListPosition,
  restorePullRequestListPosition,
  type PullRequestListPosition,
} from "./pullRequestListPosition";
import { INVOLVEMENT_TABS, resolveFilterOptions, STATE_TABS } from "./pullRequestListOptions";

function ExpandableSearch({
  searchInput,
  searchValue,
  open,
  onOpenChange,
  onFocusWithin,
}: {
  searchInput: ReactNode;
  searchValue: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * An unmount fires no blur, which is the point: whoever unmounted this can still see the reader
   * was mid-typing and move the focus somewhere that continues the sentence.
   */
  onFocusWithin?: (focused: boolean) => void;
}) {
  const gt = useGT();
  const containerRef = useRef<HTMLDivElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the search input DOM node when the topbar search opens
  useEffect(() => {
    if (!open) return;
    containerRef.current?.querySelector("input")?.focus();
  }, [open]);
  if (open || searchValue.length > 0) {
    return (
      <div
        ref={containerRef}
        className="w-56 min-w-24 shrink"
        onFocus={() => {
          onFocusWithin?.(true);
          // Open while focused, so Escape clearing the query does not unmount the field.
          onOpenChange(true);
        }}
        onBlur={() => {
          onFocusWithin?.(false);
          onOpenChange(false);
        }}
      >
        {searchInput}
      </div>
    );
  }
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={gt`Search pull requests`}
      onClick={() => onOpenChange(true)}
    >
      <SearchIcon className="size-4" />
    </Button>
  );
}

const FIND_BLOCKER_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"], dialog[open], [data-keybinding-capture]';

export function PullRequestsColumn({
  refreshing,
  onRefresh,
  searchValue,
  involvement,
  state,
  host,
  hostMenuOptions,
  onInvolvement,
  onState,
  onHost,
  searchInput,
  sortMenu,
  filtersMenu,
  savedViewsMenu,
  rightPanelControl,
  titlebarControls,
  tabsControls,
  rightPanelOpen,
  maximizedAway,
  listBody,
  scrollRef,
  sidebarRef,
  selectionInList,
  positionRef,
  openKey,
}: {
  refreshing: boolean;
  onRefresh: () => void;
  searchValue: string;
  involvement: PullRequestInvolvement;
  state: PullRequestListState;
  host: string | undefined;
  hostMenuOptions: ReadonlyArray<PullRequestFilterOption<string>>;
  onInvolvement: (involvement: PullRequestInvolvement) => void;
  onState: (state: PullRequestListState) => void;
  onHost: (host: string | undefined) => void;
  searchInput: ReactNode;
  sortMenu: ReactNode;
  filtersMenu: ReactNode;
  savedViewsMenu: ReactNode;
  rightPanelControl: ReactNode;
  titlebarControls: ReactNode;
  /** The page's buttons, for a list that is the whole page & carries the window's tabs. */
  tabsControls: ReactNode;
  rightPanelOpen: boolean;
  maximizedAway: boolean;
  listBody: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  sidebarRef?: RefCallback<HTMLDivElement>;
  /** The open pull request has a row on screen. */
  selectionInList: boolean;
  /** The reader's place, which outlives this column as the list moves in & out of the sidebar. */
  positionRef: RefObject<PullRequestListPosition | null>;
  /** The row of the pull request that is open, or was last. */
  openKey: string | null;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const instance = useId();
  const contentArea = workspaceAreaProps("pull-requests", 1, gt`Pull requests`);
  const [listVisit, setListVisit] = useState(0);
  // a key per visit leaves F6 no older row to go back to, so it lands on the selected one
  const listFocusProps = {
    "data-workspace-focus-key": selectionInList
      ? `pull-requests:${instance}:${listVisit}`
      : "pull-requests:",
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (selectionInList && !event.currentTarget.contains(event.relatedTarget))
        setListVisit((visit) => visit + 1);
    },
  };
  const markerRef = useRef<HTMLDivElement | null>(null);
  const [scrolledPastToolbar, setScrolledPastToolbar] = useState(false);
  const carriesTabs = tabsControls !== null && sidebarRef === undefined;
  // with the tabs in the header, the toolbar stays in view by itself.
  const condensed = scrolledPastToolbar && !carriesTabs;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- IntersectionObserver on the scroll marker condenses the topbar
  useEffect(() => {
    const marker = markerRef.current;
    if (carriesTabs || !marker) return;
    const observer = new IntersectionObserver(
      ([entry]) => setScrolledPastToolbar(entry ? !entry.isIntersecting : false),
      { root: scrollRef.current },
    );
    observer.observe(marker);
    return () => observer.disconnect();
  }, [carriesTabs, scrollRef]);
  const restorePosition = useEffectEvent((scroller: HTMLElement) =>
    positionRef.current === null
      ? () => {}
      : restorePullRequestListPosition(scroller, positionRef.current, openKey),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores the browser's scroll position & focus before paint, and saves them while the rows are still in the page
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null) return;
    const stop = restorePosition(scroller);
    return () => {
      stop();
      positionRef.current = readPullRequestListPosition(scroller);
    };
  }, [positionRef, scrollRef]);
  // Typing into the topbar search narrows the list, and a short enough list un-scrolls the
  // page — which dissolves the condensed topbar and unmounts the very input being typed in.
  const topbarSearchFocusedRef = useRef(false);
  const inFlowSearchRef = useRef<HTMLDivElement | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const topbarSearchRef = useRef<HTMLDivElement | null>(null);
  const searchExpanded = searchOpen || searchValue.length > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener focuses the visible search input on Cmd/Ctrl+F
  useEffect(() => {
    if (maximizedAway) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (!isPullRequestSearchShortcut(event)) return;
      if (event.target instanceof Element && event.target.closest(FIND_BLOCKER_SELECTOR)) return;
      event.preventDefault();
      // A closed topbar search has no input yet; opening it mounts one that focuses itself.
      if (condensed) setSearchOpen(true);
      const input = (condensed ? topbarSearchRef : inFlowSearchRef).current?.querySelector("input");
      input?.focus();
      input?.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [condensed, maximizedAway]);
  if (!condensed && searchOpen) setSearchOpen(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus to the in-flow search when the topbar search it was typed in unmounts
  useEffect(() => {
    if (condensed) return;
    if (!topbarSearchFocusedRef.current) return;
    topbarSearchFocusedRef.current = false;
    const input = inFlowSearchRef.current?.querySelector("input");
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [condensed]);

  if (sidebarRef) {
    return (
      <div
        ref={sidebarRef}
        {...workspaceAreaProps("sidebar", 0, gt`Pull requests`)}
        {...listFocusProps}
        className="@container/pr-list flex min-h-0 min-w-0 flex-1 flex-col"
      >
        <div className="flex flex-wrap items-center gap-1 p-2">
          <div ref={inFlowSearchRef} className="min-w-0 flex-[1_0_7rem]">
            {searchInput}
          </div>
          {sortMenu}
          <PullRequestRefreshControl refreshing={refreshing} onRefresh={onRefresh} />
          {filtersMenu}
          {savedViewsMenu}
          {hostMenuOptions.length > 2 || host ? (
            <PullRequestCompactFilterMenu
              label={gt`Filter by provider`}
              outlined
              iconOnly
              value={host ?? ""}
              options={hostMenuOptions}
              onChange={(next) => onHost(next === "" ? undefined : next)}
            />
          ) : null}
        </div>
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          {listBody}
        </div>
      </div>
    );
  }

  return (
    <div
      {...contentArea}
      {...listFocusProps}
      inert={maximizedAway}
      className={cn(
        "@container/pr-list flex min-h-0 min-w-0 flex-col overflow-x-hidden bg-background",
        maximizedAway ? "w-0 flex-none" : ["flex-1", WORKBENCH_PANEL_CLASS],
      )}
    >
      {carriesTabs ? (
        <MiddleTabsHeader
          className="pr-3"
          activeTitle={
            <h1 className="truncate">
              <T>Pull requests</T>
            </h1>
          }
        >
          {tabsControls}
        </MiddleTabsHeader>
      ) : (
        <WorkspacePageHeader
          electron={isElectron}
          reserveNativeControls={!rightPanelOpen}
          className="relative bg-background"
        >
          {titlebarControls}
          {condensed ? (
            <WorkspaceBreadcrumb ariaLabel={gt`Pull request scope`} className="overflow-hidden">
              <WorkspaceBreadcrumbItem current className={cn(searchExpanded && "sr-only")}>
                <h1 className="truncate">
                  <T>Pull requests</T>
                </h1>
              </WorkspaceBreadcrumbItem>
              {searchExpanded ? null : <WorkspaceBreadcrumbSeparator />}
              <WorkspaceBreadcrumbItem className="shrink gap-1.5">
                <PullRequestCompactFilterMenu
                  label={gt`Filter by state`}
                  value={state}
                  options={resolveFilterOptions(STATE_TABS, resolve)}
                  onChange={onState}
                  className="shrink-0"
                />
                <PullRequestCompactFilterMenu
                  label={gt`Filter by involvement`}
                  value={involvement}
                  options={resolveFilterOptions(INVOLVEMENT_TABS, resolve)}
                  onChange={onInvolvement}
                />
                {hostMenuOptions.length > 2 ? (
                  <PullRequestCompactFilterMenu
                    label={gt`Filter by host`}
                    value={host ?? ""}
                    options={hostMenuOptions}
                    onChange={(next) => onHost(next === "" ? undefined : next)}
                  />
                ) : null}
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
          ) : (
            <WorkspaceBreadcrumb ariaLabel={gt`Pull requests breadcrumb`}>
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">
                  <T>Pull requests</T>
                </h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
          )}
          <div className="min-w-0 flex-1" />
          {condensed ? (
            <div ref={topbarSearchRef} className="flex shrink items-center gap-1.5">
              <ExpandableSearch
                searchInput={searchInput}
                searchValue={searchValue}
                open={searchOpen}
                onOpenChange={setSearchOpen}
                onFocusWithin={(focused) => {
                  topbarSearchFocusedRef.current = focused;
                }}
              />
              <PullRequestRefreshControl compact refreshing={refreshing} onRefresh={onRefresh} />
            </div>
          ) : null}
          {rightPanelControl}
        </WorkspacePageHeader>
      )}

      <div
        ref={scrollRef}
        className={cn(
          "scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto",
          // a row reached by keyboard stops below the toolbar rather than under it.
          carriesTabs ? "scroll-pt-16" : "topbar-scroll-fade",
        )}
      >
        <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
          <div
            className={cn(
              "flex flex-col gap-3",
              carriesTabs && "sticky top-0 z-10 -my-2 bg-background py-2",
            )}
            data-pull-request-toolbar={carriesTabs ? "" : undefined}
          >
            <div ref={inFlowSearchRef} className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 basis-full @lg/pr-list:min-w-48 @lg/pr-list:basis-0 @lg/pr-list:flex-1">
                {searchInput}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {sortMenu}
                {filtersMenu}
                {savedViewsMenu}
                <PullRequestCompactFilterMenu
                  label={gt`Filter by provider`}
                  outlined
                  iconOnly={host !== undefined}
                  triggerIcon={<Plug2Icon aria-hidden className="size-4" />}
                  triggerLabel={gt({ context: "all providers" })`All`}
                  value={host ?? ""}
                  options={hostMenuOptions}
                  onChange={(next) => onHost(next === "" ? undefined : next)}
                />
                <div className={cn("flex", condensed && "invisible")}>
                  <PullRequestRefreshControl refreshing={refreshing} onRefresh={onRefresh} />
                </div>
              </div>
            </div>
            {carriesTabs ? null : <div ref={markerRef} aria-hidden className="-mt-3 h-px w-full" />}
          </div>

          {listBody}
        </WorkspacePageContainer>
      </div>
    </div>
  );
}

function PullRequestRefreshControl({
  compact = false,
  refreshing,
  onRefresh,
}: {
  compact?: boolean;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const gt = useGT();
  return (
    <Button
      size={compact ? "icon-sm" : "icon"}
      variant={compact ? "ghost" : "outline"}
      aria-label={gt`Refresh pull requests`}
      onClick={onRefresh}
      disabled={refreshing}
    >
      <RefreshIcon size="md" refreshing={refreshing} />
    </Button>
  );
}

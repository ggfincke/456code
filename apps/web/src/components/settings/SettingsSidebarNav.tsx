// apps/web/src/components/settings/SettingsSidebarNav.tsx
// search and keyboard navigation for settings sections and headings
import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import {
  CircleAlertIcon,
  FlaskConicalIcon,
  BotIcon,
  PlugIcon,
  createLucideIcon,
  CalendarClockIcon,
  FileDiffIcon,
  FolderTreeIcon,
  GitBranchIcon,
  GlobeIcon,
  InfoIcon,
  MessageSquareTextIcon,
  MessagesSquareIcon,
  PanelsTopLeftIcon,
  KeyboardIcon,
  KeyRoundIcon,
  PaletteIcon,
  SearchIcon,
  ServerIcon,
  Settings2Icon,
  ShieldCheckIcon,
  SmartphoneIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { resolveEventKeys } from "@456code/shared/keybindings";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages, part, plural } from "gt-react";

import { mcpFailuresByEnvironmentAtom } from "../../state/presentation";
import {
  settingsNavChildren,
  settingsNavSection,
  settingsParentPath,
} from "../../fincke/settingsNavChildren";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { PickerRowContent } from "../ui/picker-row-content";
import {
  SidebarContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarInput,
} from "../ui/sidebar";
import { scrollToSettingsTarget } from "./settingsLayout";
import { useSettingsSectionPrefetch } from "./useSettingsSectionPrefetch";
import {
  searchSettings,
  SETTINGS_NAV_GROUPS,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
  type SettingsSearchItem,
} from "./settingsSearch";
import { useAvailableSettingsSearchItems } from "./useAvailableSettingsSearchItems";
import { handleSettingsSectionKeyDown } from "./settingsSectionNavigation";
import { workspaceAreaProps } from "../../lib/workspaceFocus";

const SnapShotIcon = createLucideIcon("snap-shot", [
  [
    "path",
    {
      d: "M8 3H6a3 3 0 0 0-3 3v2M16 3h2a3 3 0 0 1 3 3v2M21 16v2a3 3 0 0 1-3 3h-2M8 21H6a3 3 0 0 1-3-3v-2",
      key: "capture-frame",
    },
  ],
  ["rect", { width: "10", height: "8", x: "7", y: "8", rx: "2", key: "window" }],
  ["circle", { cx: "12", cy: "12", r: "1.5", key: "lens" }],
]);

const SETTINGS_SECTION_ICONS: Readonly<
  Record<SettingsPath, ComponentType<{ className?: string }>>
> = {
  "/settings/models": BotIcon,
  "/settings/general": Settings2Icon,
  "/settings/diagnostics": WrenchIcon,
  "/settings/appearance": PaletteIcon,
  "/settings/chat": MessageSquareTextIcon,
  "/settings/diffs": FileDiffIcon,
  "/settings/projects": PanelsTopLeftIcon,
  "/settings/keybindings": KeyboardIcon,
  "/settings/snap-shot": SnapShotIcon,
  "/settings/providers": BotIcon,
  "/settings/tools": PlugIcon,
  "/settings/threads": MessagesSquareIcon,
  "/settings/browser": GlobeIcon,
  "/settings/devices": SmartphoneIcon,
  "/settings/scheduled-tasks": CalendarClockIcon,
  "/settings/source-control": GitBranchIcon,
  "/settings/worktrees": FolderTreeIcon,
  "/settings/connections": ServerIcon,
  "/settings/access": ShieldCheckIcon,
  "/settings/secrets": KeyRoundIcon,
  "/settings/maintenance": WrenchIcon,
  "/settings/labs": FlaskConicalIcon,
  "/settings/about": InfoIcon,
};

const SECTION_ROW =
  "flex h-[27px] w-full min-w-0 cursor-pointer items-center gap-2 px-3 text-start text-(length:--fincke-sidebar-row-text) text-sidebar-muted-foreground outline-hidden hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:h-[44px]";

function scrollResultIntoView(row: HTMLElement | null) {
  row?.scrollIntoView({ block: "nearest" });
}

function SettingsSectionIcon({ to }: { to: SettingsPath }) {
  const Icon = SETTINGS_SECTION_ICONS[to];
  return <Icon className="size-4 shrink-0 text-(--sidebar-icon-color)" />;
}

export function SettingsSidebarNav({ pathname }: { pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const navArea = workspaceAreaProps("settings-nav", 0, gt`Settings sections`);
  const navigate = useNavigate();
  const preloadSection = useSettingsSectionPrefetch();
  const currentHash = useLocation({ select: (location) => location.hash });
  const activePath = settingsNavSection(pathname);
  const ancestorPaths = new Set<SettingsPath>();
  for (
    let parent = settingsParentPath(pathname);
    parent !== null && !ancestorPaths.has(parent);
    parent = settingsParentPath(parent)
  ) {
    ancestorPaths.add(parent);
  }
  const [focusedRow, setFocusedRow] = useState<string | null>(null);
  const [activeHeading, setActiveHeading] = useState<{
    readonly pathname: string;
    readonly hash: string;
  } | null>(null);
  const pinnedHeadingRef = useRef<{
    readonly pathname: string;
    readonly hash: string;
    readonly lockUntil: number;
  } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const compactSearchButtonRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  // Below md the nav is an icon rail; searching expands it over the page.
  const [compactSearchOpen, setCompactSearchOpen] = useState(false);
  const isNarrow = useMediaQuery("(width < 48rem)");
  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const [scrollActiveResult, setScrollActiveResult] = useState(true);
  const mcpIssues = useAtomValue(mcpFailuresByEnvironmentAtom);
  const searchableItems = useAvailableSettingsSearchItems();
  const showHeadings = !isNarrow || compactSearchOpen;
  const currentSectionChildren =
    activePath === pathname
      ? settingsNavChildren(pathname as SettingsPath, searchableItems)
      : undefined;
  const pageHeadingKey = (currentSectionChildren ?? [])
    .flatMap((child) => (child.to === pathname && child.hash ? [child.hash] : []))
    .join(",");
  const results = searchSettings(query, searchableItems, m);
  const isSearching = query.trim().length > 0;
  const hasResults = results.length > 0;
  const maxResultIndex = Math.max(results.length - 1, 0);
  // Persist the clamp so a shrink-then-recover of results keeps the clamped highlight.
  if (activeResultIndex > maxResultIndex) {
    setScrollActiveResult(true);
    setActiveResultIndex(maxResultIndex);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener for the find and slash search shortcuts
  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const eventKeys = resolveEventKeys(event);
      const isFindShortcut =
        eventKeys.has("f") && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      // Shift is allowed only when the layout types "/" with it (German Shift+7); Shift on
      // the physical Slash key types "?" or "," instead.
      const isSlashShortcut =
        eventKeys.has("/") &&
        (event.key === "/" || !event.shiftKey) &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey;
      if (!isFindShortcut && !isSlashShortcut) return;

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        ((isSlashShortcut &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)) ||
          target.closest(
            '[role="dialog"]:not([data-app-modal]), [aria-modal="true"]:not([data-app-modal]), [data-slot$="popup"]:not([data-app-modal]), [data-context-menu="true"], [data-keybinding-capture]',
          ) !== null)
      ) {
        return;
      }

      event.preventDefault();
      setCompactSearchOpen(true);
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the search input DOM node after the compact search opens
  useEffect(() => {
    if (compactSearchOpen) searchInputRef.current?.focus();
  }, [compactSearchOpen]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks the active in-page settings heading as the user scrolls
  useEffect(() => {
    const headingIds = pageHeadingKey ? pageHeadingKey.split(",") : [];
    if (headingIds.length === 0) return;
    const scrollEl = document.querySelector<HTMLElement>("[data-settings-page-scroll]");
    if (!scrollEl) return;

    const computeVisibleHeading = () => {
      const containerTop = scrollEl.getBoundingClientRect().top;
      const scrollPaddingTop = Number.parseFloat(getComputedStyle(scrollEl).scrollPaddingTop) || 0;
      const threshold = containerTop + scrollPaddingTop + 24;
      let visible = headingIds[0]!;
      for (const id of headingIds) {
        const element = document.getElementById(id);
        if (!element) continue;
        if (element.getBoundingClientRect().top <= threshold) {
          visible = id;
        }
      }
      return visible;
    };

    const syncFromScroll = () => {
      const pinned = pinnedHeadingRef.current;
      if (pinned && pinned.pathname === pathname) {
        const atBottom = scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 2;
        if (Date.now() < pinned.lockUntil || atBottom) return;
        pinnedHeadingRef.current = null;
      }
      const nextHash = computeVisibleHeading();
      setActiveHeading((current) =>
        current?.pathname === pathname && current.hash === nextHash
          ? current
          : { pathname, hash: nextHash },
      );
    };

    const releasePin = () => {
      if (pinnedHeadingRef.current?.pathname === pathname) {
        pinnedHeadingRef.current = null;
      }
    };

    const handleScrollKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "PageDown" ||
        event.key === "PageUp" ||
        event.key === "Home" ||
        event.key === "End" ||
        event.key === " "
      ) {
        releasePin();
      }
    };

    syncFromScroll();
    scrollEl.addEventListener("scroll", syncFromScroll, { passive: true });
    scrollEl.addEventListener("wheel", releasePin, { passive: true });
    scrollEl.addEventListener("touchmove", releasePin, { passive: true });
    scrollEl.addEventListener("pointerdown", releasePin, { passive: true });
    scrollEl.addEventListener("keydown", handleScrollKeyDown);
    return () => {
      scrollEl.removeEventListener("scroll", syncFromScroll);
      scrollEl.removeEventListener("wheel", releasePin);
      scrollEl.removeEventListener("touchmove", releasePin);
      scrollEl.removeEventListener("pointerdown", releasePin);
      scrollEl.removeEventListener("keydown", handleScrollKeyDown);
    };
  }, [pathname, pageHeadingKey]);

  const rowFocus = (key: string, to?: SettingsPath) => ({
    "data-settings-section": key,
    tabIndex: (focusedRow ?? activePath) === key ? 0 : -1,
    onFocus: () => {
      setFocusedRow(key);
      if (to) preloadSection(to);
    },
    onBlur: () => setFocusedRow(null),
  });

  const handleSectionClick = async (button: HTMLButtonElement, to: SettingsPath, hash = "") => {
    // safari can leave focus in a draft field until its page unmounts
    button.focus({ preventScroll: true });
    setCompactSearchOpen(false);
    if (hash) {
      pinnedHeadingRef.current = { pathname: to, hash, lockUntil: Date.now() + 700 };
      setActiveHeading({ pathname: to, hash });
      if (pathname === to && currentHash.replace(/^#/, "") === hash) {
        scrollToSettingsTarget(hash, { highlight: false });
        return;
      }
    } else {
      pinnedHeadingRef.current = null;
    }
    await navigate({
      to,
      hash,
      replace: true,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: false },
    });
    // hash targets take focus themselves. don't steal it back after a slow navigation.
    const doc = button.ownerDocument;
    if (hash || (doc.activeElement !== button && doc.activeElement !== doc.body)) return;
    const content = doc.querySelector<HTMLElement>('[data-workspace-area="settings"]');
    if (pathname === to) content?.querySelector("[data-settings-page-scroll]")?.scrollTo(0, 0);
    // the compact list closes on a pick, which takes its button away
    const target = to === settingsNavSection(to) && button.isConnected ? button : content;
    target?.focus({ preventScroll: true });
  };

  const clearSearch = () => {
    setQuery("");
    setScrollActiveResult(true);
    setActiveResultIndex(0);
  };
  // The narrow nav collapses to an icon strip with no room for results.
  if (isNarrow && isSearching && !compactSearchOpen) clearSearch();
  const handleSearchResultClick = (item: SettingsSearchItem) => {
    setCompactSearchOpen(false);
    const targetId = item.targetId ?? item.id;
    if (pathname === item.to && currentHash.replace(/^#/, "") === targetId) {
      scrollToSettingsTarget(targetId);
      return;
    }
    void navigate({
      to: item.to,
      hash: targetId,
      replace: true,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
    });
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && (query || event.repeat)) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
      return;
    }
    if (results.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = (activeResultIndex + 1) % results.length;
      setScrollActiveResult(true);
      setActiveResultIndex(next);
      const result = results[next];
      if (result) preloadSection(result.to);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const next = (activeResultIndex - 1 + results.length) % results.length;
      setScrollActiveResult(true);
      setActiveResultIndex(next);
      const result = results[next];
      if (result) preloadSection(result.to);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const result = results[activeResultIndex];
      if (result) handleSearchResultClick(result);
    }
  };

  const handleNavKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (isSearching && event.target instanceof Node && event.currentTarget.contains(event.target)) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
      searchInputRef.current?.focus();
      return;
    }
    if (!compactSearchOpen || isSearching || !window.matchMedia("(width < 48rem)").matches) return;
    event.preventDefault();
    event.stopPropagation();
    flushSync(() => setCompactSearchOpen(false));
    if (event.target === searchInputRef.current) compactSearchButtonRef.current?.focus();
  };

  return (
    <nav
      {...navArea}
      role="navigation"
      onKeyDown={handleNavKeyDown}
      onBlur={(event) => {
        if (!isSearching && !event.currentTarget.contains(event.relatedTarget)) {
          setCompactSearchOpen(false);
        }
      }}
      // Safari and macOS Firefox do not focus clicked buttons, so a blur would collapse the
      // overlay before the click lands; keep focus on the search input instead.
      onMouseDown={(event) => {
        if (compactSearchOpen && event.target !== searchInputRef.current) event.preventDefault();
      }}
      onClick={(event) => {
        if (
          !isSearching &&
          event.target instanceof Element &&
          !event.target.closest("button, input")
        ) {
          setCompactSearchOpen(false);
        }
      }}
      className={cn(
        "flex min-h-0 min-w-0 w-60 shrink-0 flex-col border-e bg-sidebar text-sidebar-foreground max-md:w-14",
        compactSearchOpen &&
          "max-md:absolute max-md:inset-y-0 max-md:start-0 max-md:z-10 max-md:w-full",
      )}
    >
      <SidebarContent className="overflow-x-hidden">
        <div className="relative w-full min-w-0 text-sm">
          <div className="flex flex-col gap-2">
            <div
              className={cn(
                "flex h-10 items-center gap-2 border-b border-(--frame-border) px-3 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                !compactSearchOpen && "max-md:hidden",
              )}
            >
              <SearchIcon className="size-4 shrink-0 text-sidebar-muted-foreground/80" />
              {/* Native search inputs clear on Escape even during IME composition. */}
              <SidebarInput
                ref={searchInputRef}
                nativeInput
                type="text"
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                  setScrollActiveResult(true);
                  setActiveResultIndex(0);
                }}
                onKeyDown={handleSearchKeyDown}
                onFocus={() => setCompactSearchOpen(true)}
                placeholder={gt`Search settings`}
                aria-label={gt`Search settings`}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={isSearching && hasResults}
                aria-controls={isSearching && hasResults ? "settings-search-results" : undefined}
                aria-activedescendant={
                  isSearching && results[activeResultIndex]
                    ? `settings-search-result-${results[activeResultIndex].id}`
                    : undefined
                }
                className="min-w-0 flex-1"
              />
              {isSearching ? (
                <Button
                  type="button"
                  size="icon-micro"
                  variant="ghost-muted"
                  className="shrink-0"
                  aria-label={gt`Clear settings search`}
                  onClick={() => {
                    clearSearch();
                    searchInputRef.current?.focus();
                  }}
                >
                  <XIcon className="size-3" />
                </Button>
              ) : (
                <Kbd>/</Kbd>
              )}
            </div>
            {isSearching && results.length === 0 ? (
              <p
                role="status"
                className="px-2 py-6 text-center text-xs text-sidebar-muted-foreground"
              >
                <T>No settings found</T>
              </p>
            ) : null}
            {isSearching ? (
              <SidebarMenu
                id={hasResults ? "settings-search-results" : undefined}
                role={hasResults ? "listbox" : undefined}
                aria-label={hasResults ? gt`Settings search results` : undefined}
              >
                {results.map((item, index) => (
                  <SidebarMenuItem
                    key={item.id}
                    role="presentation"
                    ref={
                      scrollActiveResult && index === activeResultIndex
                        ? scrollResultIntoView
                        : undefined
                    }
                  >
                    <SidebarMenuButton
                      id={`settings-search-result-${item.id}`}
                      role="option"
                      aria-selected={index === activeResultIndex}
                      tabIndex={-1}
                      size="sm"
                      isActive={index === activeResultIndex}
                      className="h-auto min-h-10"
                      onMouseMove={() => {
                        setScrollActiveResult(false);
                        setActiveResultIndex(index);
                      }}
                      onPointerEnter={() => preloadSection(item.to)}
                      onClick={() => handleSearchResultClick(item)}
                    >
                      <PickerRowContent
                        icon={<SettingsSectionIcon to={item.to} />}
                        title={
                          <span className="truncate text-sm font-medium text-sidebar-foreground">
                            {m(item.title)}
                          </span>
                        }
                        description={
                          <span className="truncate text-2xs text-sidebar-muted-foreground/75">
                            {m(SETTINGS_SECTION_LABELS[item.to])}
                          </span>
                        }
                      />
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            ) : (
              <div className="flex flex-col gap-4 max-md:gap-1.5">
                {compactSearchOpen ? null : (
                  <SidebarMenu className="h-(--workspace-topbar-height) justify-center md:hidden">
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        ref={compactSearchButtonRef}
                        aria-label={gt`Search settings`}
                        onClick={() => setCompactSearchOpen(true)}
                      >
                        <SearchIcon />
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                )}
                <div onKeyDown={handleSettingsSectionKeyDown} className="flex flex-col gap-1.5">
                  {mcpIssues.map(({ environmentId, label, failures }) => {
                    const count = new Set(
                      failures.map(({ definedBy, projectId, name }) =>
                        JSON.stringify([definedBy, projectId, name]),
                      ),
                    ).size;
                    const message = gt`${plural(
                      { count },
                      {
                        one: part`${{ count }} MCP server needs attention`,
                        other: part`${{ count }} MCP servers need attention`,
                      },
                    )}`;
                    return (
                      <SidebarMenu key={environmentId}>
                        <SidebarMenuItem>
                          <SidebarMenuButton
                            {...rowFocus(`mcp:${environmentId}`)}
                            size="lg"
                            aria-label={mcpIssues.length > 1 ? `${message} (${label})` : message}
                            onClick={() => {
                              setCompactSearchOpen(false);
                              void navigate({
                                to: "/settings/tools",
                                search: { machine: environmentId },
                                replace: true,
                              });
                            }}
                          >
                            <span className="shrink-0 text-warning">
                              <CircleAlertIcon className="size-4" />
                            </span>
                            <span
                              className={cn(
                                "min-w-0 text-xs",
                                !compactSearchOpen && "max-md:sr-only",
                              )}
                            >
                              <span className="block whitespace-normal leading-tight">
                                {message}
                              </span>
                              {mcpIssues.length > 1 ? (
                                <span className="block truncate text-muted-foreground">
                                  {label}
                                </span>
                              ) : null}
                            </span>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      </SidebarMenu>
                    );
                  })}
                  {SETTINGS_NAV_GROUPS.map((group, index) => (
                    <div
                      key={group.heading}
                      className="flex flex-col max-md:border-t max-md:border-sidebar-border max-md:pt-1.5 max-md:first:border-t-0 max-md:first:pt-0"
                    >
                      <h3
                        id={`settings-nav-group-${index}`}
                        className={cn(
                          "px-2 text-xs font-medium text-sidebar-muted-foreground/80",
                          group.headingHidden ? "sr-only" : !compactSearchOpen && "max-md:sr-only",
                        )}
                      >
                        {m(group.heading)}
                      </h3>
                      {/* The heading stays outside the group it names so NVDA does not read the name twice. */}
                      <div role="group" aria-labelledby={`settings-nav-group-${index}`}>
                        <ul>
                          {group.paths.map((to) => {
                            const Icon = SETTINGS_SECTION_ICONS[to];
                            const isActive = activePath === to;
                            const children =
                              isActive && showHeadings
                                ? settingsNavChildren(to, searchableItems)
                                : undefined;
                            const childIsOpen = children?.some(
                              (child) =>
                                !child.hash &&
                                (pathname === child.to || ancestorPaths.has(child.to)),
                            );
                            return (
                              <li key={to}>
                                <button
                                  type="button"
                                  {...rowFocus(to, to)}
                                  aria-current={
                                    isActive ? (childIsOpen ? "true" : "page") : undefined
                                  }
                                  className={cn(
                                    SECTION_ROW,
                                    !showHeadings && "justify-center",
                                    isActive &&
                                      "bg-sidebar-row-selected font-medium text-sidebar-foreground hover:bg-sidebar-row-selected",
                                  )}
                                  onPointerEnter={() => preloadSection(to)}
                                  onClick={(event) =>
                                    void handleSectionClick(event.currentTarget, to)
                                  }
                                >
                                  <Icon className="size-4 shrink-0" />
                                  <span
                                    className={cn(
                                      "truncate",
                                      !compactSearchOpen && "max-md:sr-only",
                                    )}
                                  >
                                    {m(SETTINGS_NAV_LABELS[to])}
                                  </span>
                                </button>
                                {children?.map((child, childIndex) => {
                                  const key = child.hash ?? child.to;
                                  const isInPageHeading = Boolean(child.hash);
                                  const isExactPage = !isInPageHeading && pathname === child.to;
                                  const isParentPage =
                                    !isInPageHeading && ancestorPaths.has(child.to);
                                  const isActiveHeading =
                                    isInPageHeading &&
                                    pathname === child.to &&
                                    activeHeading?.pathname === pathname &&
                                    activeHeading.hash === child.hash;
                                  const selected = isExactPage || isParentPage || isActiveHeading;
                                  const previousChild = children[childIndex - 1];
                                  const showGroupDivider =
                                    isInPageHeading &&
                                    child.to === to &&
                                    previousChild !== undefined &&
                                    !previousChild.hash;
                                  return (
                                    <div key={key}>
                                      {showGroupDivider ? (
                                        <div
                                          aria-hidden
                                          className="my-1 ms-10 me-3 h-px bg-(--frame-border)"
                                        />
                                      ) : null}
                                      <button
                                        type="button"
                                        {...rowFocus(key, child.to)}
                                        aria-current={
                                          isExactPage
                                            ? "page"
                                            : isParentPage
                                              ? "true"
                                              : isActiveHeading
                                                ? "location"
                                                : undefined
                                        }
                                        className={cn(
                                          SECTION_ROW,
                                          "relative before:absolute before:inset-y-0 before:start-[19px] before:w-px",
                                          isInPageHeading
                                            ? "ps-11 text-2xs text-sidebar-muted-foreground/85 before:bg-(--frame-border)/60"
                                            : "ps-10 text-xs before:bg-(--frame-border)",
                                          selected &&
                                            "font-semibold text-sidebar-foreground before:w-0.5 before:bg-primary",
                                        )}
                                        onPointerEnter={() => preloadSection(child.to)}
                                        onClick={(event) =>
                                          void handleSectionClick(
                                            event.currentTarget,
                                            child.to,
                                            child.hash,
                                          )
                                        }
                                      >
                                        <span className="truncate">
                                          {m(child.label ?? SETTINGS_NAV_LABELS[child.to])}
                                        </span>
                                      </button>
                                    </div>
                                  );
                                })}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </SidebarContent>
    </nav>
  );
}

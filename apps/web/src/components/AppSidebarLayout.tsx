// apps/web/src/components/AppSidebarLayout.tsx
// coordinates sidebar layout and resizing
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import * as Schema from "effect/Schema";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useLocation, useMatches, useRouter, type AnyRouter } from "@tanstack/react-router";

import { moveWorkspaceFocus, workspaceAreaProps } from "../lib/workspaceFocus";
import { isCommandPaletteOpen } from "../commandPaletteBus";
import { isElectron } from "../env";
import {
  releaseThreadUndoShortcut,
  threadUndoClaimsShortcut,
  undoLatestThreadAction,
} from "../hooks/showThreadUndoNotice";
import { getLocalStorageItem, removeLocalStorageItem } from "../hooks/useLocalStorage";
import {
  isRichTextBoldShortcut,
  isSidebarToggleShortcut,
  resolveShortcutCommand,
  shortcutLabelForCommand,
} from "../keybindings";
import { isEditableFocused } from "../lib/editableFocus";
import { isPreviewFocused } from "../lib/previewFocus";
import { isTerminalFocused } from "../lib/terminalFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { isRightPanelOpen, selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { cn, isMacPlatform } from "../lib/utils";
import { readPagePanelRef } from "../state/pagePanel";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useClientSettings, useLegacySidebarEnabled } from "../hooks/useSettings";
import {
  PanelAnimationSuppressionProvider,
  usePanelAnimationSettings,
  usePanelNavigationSuppression,
} from "../panelAnimations";
import ProjectSidebar from "../fincke/ProjectSidebar";
import { SidebarWaitingBadge } from "../fincke/SidebarWaitingBadge";
import { SidebarPageSlotHost, useSidebarPageLabel } from "../fincke/SidebarPageSlot";
import { WorkbenchRail } from "../fincke/WorkbenchRail";
import { useIsMobile, useMediaQuery } from "../hooks/useMediaQuery";
import { BackgroundThreadAnnouncer } from "./BackgroundThreadAnnouncer";
import { HistorySwipeNavigation } from "./HistorySwipeNavigation";
import { RecentThreadSwitcher } from "./recentThreads/RecentThreadSwitcher";
import ThreadSidebar from "./Sidebar";
import { SidebarBrandWidthProbe, useSidebarHeaderHeight } from "./sidebar/SidebarChrome";
import { isAppModalPage, leaveUtilityPage } from "./sidebar/mainAppLocation";
import type { SidebarRouteReveal } from "./sidebar/routeReveal";
import {
  clampThreadSidebarWidth,
  resolveInitialThreadSidebarWidth,
  resolveThreadSidebarMaximumWidth,
  resolveThreadSidebarMinimumWidth,
  THREAD_MAIN_CONTENT_MIN_WIDTH,
  THREAD_SIDEBAR_WIDTH_STORAGE_KEY,
} from "./threadSidebarWidth";
import {
  Sidebar,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useMobileSidebarSheetMounted,
  useSidebar,
} from "./ui/sidebar";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { registerCommands, registerMenuAction } from "../shortcuts/dispatcher";
import { resolveThreadRouteRef } from "../threadRoutes";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

const MACOS_TRAFFIC_LIGHTS_LEFT_INSET = "var(--desktop-window-controls-inset, 90px)";

/** The icon strip's width in px, or 0 where there is none. `--workbench-rail-width` carries it. */
const WORKBENCH_RAIL_WIDTH = 50;
const RAIL_LAYOUT_STYLE = {
  // The toggle sits over the strip's icon column.
  "--workspace-controls-left":
    "calc(env(safe-area-inset-left) + env(titlebar-area-x, 0px) + (var(--workbench-rail-width) - var(--workspace-titlebar-control-size)) / 2)",
  // Beside a collapsed sidebar, titles clear only the window controls the strip doesn't.
  "--workbench-window-title-left":
    "max(var(--workspace-titlebar-content-left) - var(--workbench-rail-width), var(--workspace-gutter-start) + var(--frame-gap) + 1px)",
};

function subscribeToViewportWidth(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

function readViewportWidth(): number {
  return window.innerWidth;
}

// Cache the synchronous fullscreen IPC read until subscription.
let windowFullscreenSnapshot: boolean | null = null;

function macosDesktopBridge() {
  if (!isMacPlatform(navigator.platform)) return null;
  return window.desktopBridge ?? null;
}

function subscribeToWindowFullscreen(onChange: () => void): () => void {
  const bridge = macosDesktopBridge();
  if (
    typeof bridge?.getWindowFullscreenState !== "function" ||
    typeof bridge.onWindowFullscreenStateChange !== "function"
  ) {
    return () => {};
  }
  const unsubscribe = bridge.onWindowFullscreenStateChange((fullscreen) => {
    windowFullscreenSnapshot = fullscreen;
    onChange();
  });
  // The window may have changed state between the first render and this subscription.
  windowFullscreenSnapshot = bridge.getWindowFullscreenState();
  return () => {
    unsubscribe();
    windowFullscreenSnapshot = null;
  };
}

function readWindowFullscreen(): boolean {
  if (windowFullscreenSnapshot === null) {
    const getWindowFullscreenState = macosDesktopBridge()?.getWindowFullscreenState;
    windowFullscreenSnapshot =
      typeof getWindowFullscreenState === "function" ? getWindowFullscreenState() : false;
  }
  return windowFullscreenSnapshot;
}

function readInitialThreadSidebarWidth(): number {
  try {
    return resolveInitialThreadSidebarWidth(
      getLocalStorageItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY, Schema.Finite),
    );
  } catch (error) {
    console.error("Could not read persisted thread sidebar width.", error);
    return resolveInitialThreadSidebarWidth(null);
  }
}

function readUsagePageOpen(router: AnyRouter) {
  return router.state.location.pathname === "/usage";
}

function isKeybindingCaptureTarget(event: KeyboardEvent) {
  return event.target instanceof HTMLElement && event.target.closest("[data-keybinding-capture]");
}

function readRoutePanelsOpen(router: AnyRouter) {
  const routeThreadRef = resolveThreadRouteRef(router.state.matches.at(-1)?.params ?? {});
  if (!routeThreadRef) {
    const rightPanelOpen = isRightPanelOpen(readPagePanelRef(router.state.location.pathname));
    return { terminalOpen: false, previewOpen: false, rightPanelOpen };
  }
  return {
    terminalOpen: selectThreadTerminalUiState(
      useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
      routeThreadRef,
    ).terminalOpen,
    previewOpen:
      selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, routeThreadRef) ===
      "preview",
    rightPanelOpen: isRightPanelOpen(routeThreadRef),
  };
}

function registerNavigationHistoryCommands(router: AnyRouter): () => void {
  return registerCommands(
    {
      "navigation.back": (event) => {
        event.preventDefault();
        event.stopPropagation();
        window.history.back();
      },
      "navigation.forward": (event) => {
        event.preventDefault();
        event.stopPropagation();
        window.history.forward();
      },
    },
    {
      capture: true,
      when: (event) => !isKeybindingCaptureTarget(event),
      context: () => ({
        ...readRoutePanelsOpen(router),
        usagePageOpen: readUsagePageOpen(router),
      }),
    },
  );
}

// Capture phase, so F6 also leaves widgets that swallow keys, such as the terminal.
function registerWorkspaceFocusCommands(router: AnyRouter): () => void {
  const move = (direction: 1 | -1) => (event: KeyboardEvent) => {
    if (event.isComposing) return false;
    // Inside a dialog the move is refused, but the key is still consumed.
    event.preventDefault();
    event.stopPropagation();
    moveWorkspaceFocus(direction);
  };
  const disposers = [
    registerCommands(
      { "workspace.focusNext": move(1), "workspace.focusPrevious": move(-1) },
      {
        capture: true,
        when: (event) => !isKeybindingCaptureTarget(event),
        context: () => readRoutePanelsOpen(router),
      },
    ),
    // A focused desktop browser forwards the keys; its renderer focus is stale.
    registerMenuAction("workspace.focusNext", () => moveWorkspaceFocus(1, "panel")),
    registerMenuAction("workspace.focusPrevious", () => moveWorkspaceFocus(-1, "panel")),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}

// Escape leaves the pull requests page when no scope (a selection, a dialog,
// a drag) claimed it, so it observes after every other scope.
function registerPullRequestsEscapeCommand(router: AnyRouter): () => void {
  return registerCommands(
    {},
    {
      observe: (event, consumed) => {
        if (
          consumed ||
          event.defaultPrevented ||
          event.repeat ||
          event.isComposing ||
          event.key !== "Escape"
        ) {
          return;
        }
        const { pathname, search } = router.state.location;
        if (pathname !== "/pull-requests") return;
        const params = search as Record<string, unknown>;
        if (params.repository !== undefined && params.number !== undefined) return;
        event.preventDefault();
        const activeElement = document.activeElement;
        if (activeElement instanceof HTMLElement) activeElement.blur();
        leaveUtilityPage(router);
      },
    },
  );
}

const MODIFIER_KEYS = new Set(["Alt", "Control", "Meta", "Shift"]);

// A held key undoes once. Module state: undoing an archive navigates, and the
// hold must survive whatever that re-renders.
let heldUndoKey: string | null = null;

// Undoes the thread actions in the sidebar's notice. Settings and Usage own
// mod+z while open. Captured so mod+z reaches it before the composer's own
// undo handler consumes the key.
function registerThreadUndoCommands(
  router: AnyRouter,
  readSidebarVisible: () => boolean,
): () => void {
  const threadSidebarShown = () => !isAppModalPage(router.state.location.pathname);
  const unregister = registerCommands(
    {},
    {
      capture: true,
      when: threadSidebarShown,
      onKeyDown: (event) => {
        // Cancel a held key's repeats so they cannot fall through to the
        // editor's own undo, even after the last notice is gone.
        if (event.repeat) {
          if (event.code !== heldUndoKey) return false;
          event.preventDefault();
          event.stopPropagation();
          return true;
        }
        // A modifier tapped mid-hold leaves the held key repeating.
        if (!MODIFIER_KEYS.has(event.key)) heldUndoKey = null;
        const command = resolveShortcutCommand(
          event,
          appAtomRegistry.get(primaryServerKeybindingsAtom),
          {
            matchCommand: (candidate) => candidate === "thread.undo",
            readContext: () => ({
              terminalFocus: isTerminalFocused(),
              previewFocus: isPreviewFocused(),
              ...readRoutePanelsOpen(router),
              // A collapsed sidebar hides the notice, so text fields keep their own undo.
              editableFocus:
                isEditableFocused(event.target) &&
                !(readSidebarVisible() && threadUndoClaimsShortcut()),
              modelPickerOpen: isModelPickerOpen(),
            }),
          },
        );
        if (command !== "thread.undo") {
          if (!MODIFIER_KEYS.has(event.key)) releaseThreadUndoShortcut();
          return false;
        }
        if (isCommandPaletteOpen() || isModelPickerOpen()) return false;
        if (!undoLatestThreadAction()) return false;
        heldUndoKey = event.code;
        event.preventDefault();
        event.stopPropagation();
        return true;
      },
    },
  );
  // Pastes from a menu, dictation and drops edit text without a keypress.
  const onInput = () => {
    if (threadSidebarShown()) releaseThreadUndoShortcut();
  };
  window.addEventListener("input", onInput, true);
  return () => {
    unregister();
    window.removeEventListener("input", onInput, true);
  };
}

// Opaque like the rest of the frame, which a theme's sidebar color may not be.
const RAIL_COLUMN_STYLE = {
  backgroundColor: "oklch(from var(--frame-background) l c h / 1)",
} as const;

/** Stays when the sidebar collapses, so it sits outside the part that slides away. */
function WorkbenchRailColumn() {
  return (
    <div
      className="surface-grain relative w-(--workbench-rail-width) shrink-0"
      style={RAIL_COLUMN_STYLE}
      data-workbench-rail-column=""
    >
      {isElectron ? (
        <div
          aria-hidden
          className="drag-region absolute inset-x-0 top-0 h-(--workbench-header-height)"
        />
      ) : null}
      {/* Above the sliding sidebar, but clipped so the wave shows over the strip. The app
          sidebar's attribute gives the icons its colors. */}
      <div
        data-app-sidebar=""
        style={RAIL_COLUMN_STYLE}
        className="surface-grain absolute inset-0 z-11 [clip-path:inset(var(--workbench-header-height)_0_0)]"
      >
        <WorkbenchRail />
      </div>
    </div>
  );
}

/** Keyboard and menu commands that live as long as the app shell. */
function registerAppShellCommands(router: AnyRouter, shellElement: Element): () => void {
  // The provider mirrors the visibility it renders onto its wrapper, so the
  // committed state is readable when a key arrives.
  const readSidebarVisible = () => {
    const wrapper = shellElement.closest('[data-slot="sidebar-wrapper"]');
    return (
      wrapper?.getAttribute("data-sidebar-state") === "expanded" &&
      wrapper.querySelector("[data-sidebar-page]") === null
    );
  };
  const disposers = [
    registerThreadUndoCommands(router, readSidebarVisible),
    registerNavigationHistoryCommands(router),
    registerWorkspaceFocusCommands(router),
    registerPullRequestsEscapeCommand(router),
    registerMenuAction("open-settings", () => {
      if (!/^\/settings(\/|$)/.test(router.state.location.pathname))
        void router.navigate({
          to: "/settings",
          replace: isAppModalPage(router.state.location.pathname),
        });
    }),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}

function SidebarControl({ showSidebar }: { readonly showSidebar: boolean }) {
  const gt = useGT();
  const router = useRouter();
  const usagePageOpen = useLocation({ select: (location) => location.pathname === "/usage" });
  // Wrapped fills the window under the dialogs, where this control would sit on top of it.
  const wrappedOpen = useLocation({ select: (location) => location.pathname === "/wrapped" });
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { isMobile, toggleSidebar } = useSidebar();
  // Settings & Usage draw their own list on narrow windows, so the thread sheet stays shut
  const pageOwnsSheet =
    useLocation({ select: (location) => isAppModalPage(location.pathname) }) && isMobile;
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  const shortcutLabel = shortcutLabelForCommand(keybindings, "sidebar.toggle", {
    context: { usagePageOpen },
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener that toggles the sidebar on its shortcut
  useEffect(() => {
    // A hidden sidebar would still save the toggle, so the shortcut does nothing without one.
    if (!showSidebar || pageOwnsSheet) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("[data-keybinding-capture]")
      ) {
        return;
      }
      if (
        isRichTextBoldShortcut(event, window.getSelection()) &&
        event.target instanceof HTMLElement &&
        event.target.closest('[data-composer-rich-text="true"]')
      ) {
        // The rich-text composer claims Mod+B only to bold selected text;
        // the toggle stays available everywhere else.
        return;
      }
      if (
        !isSidebarToggleShortcut(event, keybindings, {
          readContext: () => ({
            terminalFocus: isTerminalFocused(),
            previewFocus: isPreviewFocused(),
            ...readRoutePanelsOpen(router),
            usagePageOpen,
          }),
        })
      )
        return;

      event.preventDefault();
      event.stopPropagation();
      toggleSidebar();
    };

    window.addEventListener("keydown", onKeyDown, true);
    const unsubscribe = window.desktopBridge?.onMenuAction((action) => {
      if (action === "sidebar.toggle") toggleSidebar();
    });
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      unsubscribe?.();
    };
  }, [keybindings, pageOwnsSheet, router, showSidebar, toggleSidebar, usagePageOpen]);

  // The control lives as long as the shell, so it carries the shell's commands. Created
  // once so re-renders never re-register them.
  const [appShellCommandsRef] = useState(
    () => (node: HTMLDivElement | null) =>
      node === null ? undefined : registerAppShellCommands(router, node),
  );

  const controlsHidden = mobileSidebarSheetMounted || wrappedOpen;

  return (
    <>
      <div
        ref={appShellCommandsRef}
        className={cn(
          "pointer-events-none fixed left-[var(--workspace-controls-left)] top-[var(--workspace-controls-top)] z-50 flex h-[var(--workspace-topbar-height)] items-center",
          controlsHidden && "hidden",
        )}
        data-sidebar-control=""
      >
        {showSidebar && !pageOwnsSheet ? (
          <SharedTooltipTrigger
            render={
              <SidebarTrigger
                variant="ghost"
                className="pointer-events-auto"
                aria-label={gt`Toggle main sidebar`}
              />
            }
            label={
              shortcutLabel
                ? gt`Toggle main sidebar (${{ shortcut: shortcutLabel }})`
                : gt`Toggle main sidebar`
            }
            side="bottom"
          />
        ) : null}
      </div>
      {showSidebar && !pageOwnsSheet ? (
        // Under the sheets, unlike the toggle: on a phone it would cover the panel's first tab.
        <div
          className={cn(
            "pointer-events-none fixed left-[calc(var(--workspace-controls-left)+var(--workspace-titlebar-control-size))] top-[var(--workspace-controls-top)] z-[calc(var(--z-sheet)-1)] flex h-[var(--workspace-topbar-height)] items-center",
            controlsHidden && "hidden",
          )}
        >
          <SidebarWaitingBadge />
        </div>
      ) : null}
    </>
  );
}

export function AppSidebarLayout({
  children,
  showSidebar = true,
}: {
  children: ReactNode;
  showSidebar?: boolean;
}) {
  const gt = useGT();
  const legacySidebarEnabled = useLegacySidebarEnabled();
  const isMobile = useIsMobile();
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  const railWidth = showSidebar && !isMobile ? WORKBENCH_RAIL_WIDTH : 0;
  const headerHeight = useSidebarHeaderHeight();
  const openPageLabel = useSidebarPageLabel();
  // The sheet always shows the threads: there, a page draws its panel in place.
  const pageLabel = isMobile ? null : openPageLabel;
  const sidebarLabel = pageLabel ?? gt`Threads`;
  const sidebarArea = workspaceAreaProps("sidebar", 0, sidebarLabel);
  const [sidebarRouteReveal] = useState<SidebarRouteReveal>(() => ({
    observedKey: null,
    pendingKey: null,
  }));
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  // The rendered route, not the location: a navigation moves the location one commit before
  // its route renders, and suppressing from there rendered the outgoing thread once more.
  const renderedPathname = useMatches({ select: (matches) => matches.at(-1)?.pathname ?? "" });
  const panelAnimationsSuppressed = usePanelNavigationSuppression(
    renderedPathname,
    panelAnimationsActive,
  );
  const routePanelAnimationsActive = panelAnimationsActive && !panelAnimationsSuppressed;
  const isMacosDesktop = macosDesktopBridge() !== null;
  const [sidebarWidth, setSidebarWidth] = useState(readInitialThreadSidebarWidth);
  // A clamped drag may not change width, so viewport changes need a separate subscription.
  const viewportWidth = useSyncExternalStore(subscribeToViewportWidth, readViewportWidth);
  const [brandWidth, setBrandWidth] = useState(0);
  const interfaceFontSize = useClientSettings((settings) => settings.fontSizeInterface);
  const sidebarMinimumWidth = resolveThreadSidebarMinimumWidth(
    brandWidth,
    interfaceFontSize,
    isCoarsePointer,
  );
  const sidebarMaximumWidth = resolveThreadSidebarMaximumWidth(
    viewportWidth - railWidth,
    sidebarMinimumWidth,
  );
  const resetSidebarWidth = () => {
    try {
      removeLocalStorageItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY);
    } catch (error) {
      console.error("Could not clear persisted thread sidebar width.", error);
    }
    setSidebarWidth(resolveInitialThreadSidebarWidth(null));
  };
  const isWindowFullscreen = useSyncExternalStore(
    subscribeToWindowFullscreen,
    readWindowFullscreen,
  );
  const windowControlsInsetStyle = (
    isMacosDesktop && !isWindowFullscreen
      ? { "--workspace-controls-left": MACOS_TRAFFIC_LIGHTS_LEFT_INSET }
      : {}
  ) as CSSProperties;
  const sidebarProviderStyle = {
    "--sidebar-width": `${clampThreadSidebarWidth(sidebarWidth, sidebarMinimumWidth, sidebarMaximumWidth)}px`,
    "--panel-animation-duration": `${panelAnimationDurationMs}ms`,
    "--workbench-rail-width": `${railWidth}px`,
    "--workbench-header-height": headerHeight,
    ...(railWidth > 0 ? RAIL_LAYOUT_STYLE : {}),
    ...windowControlsInsetStyle,
  } as CSSProperties;

  return (
    <PanelAnimationSuppressionProvider value={panelAnimationsSuppressed}>
      <SidebarProvider
        className="h-dvh! min-h-0! has-[[data-sidebar-waiting]]:[--workspace-titlebar-control-gap:2.75rem] pointer-coarse:has-[[data-sidebar-waiting]]:[--workspace-titlebar-control-gap:3.5rem]"
        data-panel-animations={routePanelAnimationsActive ? "true" : "false"}
        data-window-fullscreen={isWindowFullscreen ? "" : undefined}
        storageKey="chat_thread_sidebar_open"
        style={sidebarProviderStyle}
      >
        {showSidebar ? (
          <>
            <SidebarBrandWidthProbe isElectron={isElectron} onWidthChange={setBrandWidth} />
            {isMobile ? null : <WorkbenchRailColumn />}
            <Sidebar
              side="left"
              variant="inset"
              collapsible="offcanvas"
              // An open page's panel covers all of the thread sidebar but its header.
              className="data-sidebar-page:[&_[data-sidebar-folder-drop]>:not(:first-child)]:invisible"
              data-app-sidebar=""
              data-sidebar-page={pageLabel === null ? undefined : ""}
              {...sidebarArea}
              role="navigation"
              aria-label={sidebarLabel}
              resizable={{
                collapseOnResize: true,
                maxWidth: sidebarMaximumWidth,
                minWidth: sidebarMinimumWidth,
                shouldAcceptWidth: ({ currentWidth, nextWidth, wrapper }) =>
                  nextWidth <= currentWidth ||
                  wrapper.clientWidth - railWidth - nextWidth >= THREAD_MAIN_CONTENT_MIN_WIDTH,
                storageKey: THREAD_SIDEBAR_WIDTH_STORAGE_KEY,
                onResize: setSidebarWidth,
              }}
              style={windowControlsInsetStyle}
            >
              {legacySidebarEnabled ? (
                <ProjectSidebar routeReveal={sidebarRouteReveal} />
              ) : (
                <ThreadSidebar routeReveal={sidebarRouteReveal} />
              )}
              <SidebarPageSlotHost />
              <SidebarRail
                className="group-data-[side=left]:-right-[calc(var(--spacing)*4+var(--frame-gap)/2)] after:-translate-x-1/2"
                onDoubleClick={resetSidebarWidth}
              />
            </Sidebar>
          </>
        ) : null}
        {children}
        <BackgroundThreadAnnouncer />
        <RecentThreadSwitcher />
        <SidebarControl showSidebar={showSidebar} />
        {isElectron ? <HistorySwipeNavigation /> : null}
      </SidebarProvider>
    </PanelAnimationSuppressionProvider>
  );
}

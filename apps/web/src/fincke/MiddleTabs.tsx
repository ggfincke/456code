// apps/web/src/fincke/MiddleTabs.tsx
// the row of open threads, drafts, pull requests & issues above the page
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToHorizontalAxis } from "@dnd-kit/modifiers";
import { horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMessages } from "gt-react";
import { FileDiffIcon, SquarePenIcon, XIcon } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { IssueGlyph, issueStatePresentation } from "../components/issue/issuePresentation";
import {
  PULL_REQUEST_STATE_PRESENTATION,
  PullRequestGlyph,
} from "../components/pullRequest/pullRequestIcons";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../contextMenuSource";
import { isElectron } from "../env";
import { useIsMobile } from "../hooks/useMediaQuery";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { textDirection } from "../textDirection";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import { type MiddleTab, useMiddleTabsStore } from "./middle-tabs";
import { SIDEBAR_WAIT_LABELS, SidebarStatusGlyph } from "./SidebarStatusIcon";
import {
  useMiddleTabActions,
  useMiddleTabCloseKey,
  useMiddleTabs,
  useMiddleTabsSync,
} from "./use-middle-tabs";

const DRAG_MODIFIERS = [restrictToHorizontalAxis, restrictToFirstScrollableAncestor];
const ICON_CLASS = "size-3.5 shrink-0";

/** Mount once in the window's layout, also where no bar is drawn. */
export function MiddleTabsSync() {
  useMiddleTabsSync();
  useMiddleTabCloseKey();
  return null;
}

interface MiddleTabsSlots {
  /** The page's own buttons, at the right end. */
  readonly children?: ReactNode;
  /** Drawn in place of the active tab's title, for a page whose title is a menu or a rename field. */
  readonly activeTitle?: ReactNode;
  /** Id of the page under the bar, with `role="tabpanel"`. */
  readonly panelId?: string | undefined;
  readonly className?: string | undefined;
}

export function MiddleTabs(slots: MiddleTabsSlots) {
  const { tabs, activeKey } = useMiddleTabs();
  const { select, close, closeOthers, closeToRight } = useMiddleTabActions();
  const move = useMiddleTabsStore((state) => state.move);
  return (
    <MiddleTabStrip
      {...slots}
      tabs={tabs}
      activeKey={activeKey}
      onSelect={select}
      onClose={close}
      onCloseOthers={closeOthers}
      onCloseToRight={closeToRight}
      onMove={move}
    />
  );
}

/** The bar as a page's whole header. Phones have no bar, so there the page draws its own. */
export function MiddleTabsHeader({ className, ...slots }: MiddleTabsSlots) {
  const isMobile = useIsMobile();
  if (isMobile) return null;
  return (
    <header className={cn("shrink-0", isElectron && "drag-region")}>
      <MiddleTabs
        {...slots}
        className={cn(isElectron && "wco:pr-(--workspace-native-controls-inset)", className)}
      />
    </header>
  );
}

export interface MiddleTabStripProps extends MiddleTabsSlots {
  readonly tabs: ReadonlyArray<MiddleTab>;
  readonly activeKey: string | null;
  readonly onSelect: (tab: MiddleTab) => void;
  /** Resolves once the tab is closed, which can take leaving its page first. */
  readonly onClose: (key: string) => Promise<void>;
  readonly onCloseOthers: (key: string) => Promise<void>;
  readonly onCloseToRight: (key: string) => Promise<void>;
  readonly onMove: (key: string, targetKey: string) => void;
}

function tabTitle({ target, look }: MiddleTab): string {
  if ("diff" in target && target.diff) return look.title ? `Diff · ${look.title}` : "Diff";
  switch (target.kind) {
    case "draft":
      return "New thread";
    case "thread":
      return look.title || "Thread";
    case "pull-request":
      return look.title || `${target.repository.split("/").at(-1)} #${target.number}`;
    case "issue":
      return look.title || `${target.scope.split("/").at(-1)} ${target.key}`;
  }
}

function useTabStatus({ target, look }: MiddleTab, active: boolean) {
  const m = useMessages();
  if ("diff" in target && target.diff) return { label: null, glyph: null };
  switch (target.kind) {
    case "draft":
      return { label: "Unsent draft", glyph: null };
    case "pull-request": {
      const state = look.pullRequestState;
      const name = `Pull request ${target.number}`;
      return {
        label: state ? `${name}, ${m(PULL_REQUEST_STATE_PRESENTATION[state].label)}` : name,
        glyph: null,
      };
    }
    case "issue": {
      const name = `Issue ${target.key}`;
      return { label: look.issueState ? `${name}, ${look.issueState.name}` : name, glyph: null };
    }
    case "thread": {
      const status = look.status ?? null;
      // the page itself shows a finished run, a plan or a lost connection
      const shownByPage =
        active &&
        (status?.kind === "done" ||
          status?.kind === "unread" ||
          status?.kind === "plan" ||
          status?.kind === "connection");
      if (status === null || shownByPage) return { label: null, glyph: null };
      const { kind, colorClass } = status;
      const waits = kind === "approval" || kind === "question" || kind === "action";
      const label = m(waits ? SIDEBAR_WAIT_LABELS[kind] : status.label);
      return {
        label,
        glyph: <SidebarStatusGlyph kind={kind} label={label} colorClass={colorClass} />,
      };
    }
  }
}

function TabIcon({ tab: { target, look } }: { readonly tab: MiddleTab }) {
  if ("diff" in target && target.diff) return <FileDiffIcon className={ICON_CLASS} />;
  if (target.kind === "pull-request") {
    if (look.pullRequestState === undefined) {
      return <PullRequestGlyph.pullRequest className={cn(ICON_CLASS, "text-muted-foreground")} />;
    }
    const { Icon, toneClassName } = PULL_REQUEST_STATE_PRESENTATION[look.pullRequestState];
    return <Icon className={cn(ICON_CLASS, toneClassName)} />;
  }
  if (target.kind === "issue") {
    if (look.issueState === undefined) {
      return <IssueGlyph.issue className={cn(ICON_CLASS, "text-muted-foreground")} />;
    }
    const { Icon, toneClassName } = issueStatePresentation(look.issueState);
    return <Icon className={cn(ICON_CLASS, toneClassName)} />;
  }
  if (look.provider !== undefined)
    return <ProviderInstanceIcon {...look.provider} size="compact" />;
  return target.kind === "draft" ? (
    <SquarePenIcon className={cn(ICON_CLASS, "text-muted-foreground")} />
  ) : null;
}

const isTyping = (event: { readonly target: EventTarget }) =>
  event.target instanceof Element && event.target.closest("input, textarea") !== null;

// Chromium on Linux pastes the primary selection unless the middle button's mouseup is cancelled.
function cancelMiddleButton(event: ReactMouseEvent) {
  if (event.button === 1 && !isTyping(event)) event.preventDefault();
}

interface MiddleTabItemProps {
  readonly tab: MiddleTab;
  readonly active: boolean;
  readonly tabStop: boolean;
  readonly activeTitle: ReactNode;
  readonly panelId: string | undefined;
  readonly hintId: string;
  readonly onSelect: (tab: MiddleTab) => void;
  readonly onClose: (key: string) => void;
  readonly onMenu: (event: ReactMouseEvent, key: string) => void;
  readonly onKey: (event: ReactKeyboardEvent, key: string) => void;
  readonly onFocus: (key: string) => void;
}

function MiddleTabItem(props: MiddleTabItemProps) {
  const { tab, active, onSelect, onClose, onMenu, onKey, onFocus } = props;
  const { key } = tab;
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: key });
  const title = tabTitle(tab);
  const { label, glyph } = useTabStatus(tab, active);
  return (
    <div
      ref={setNodeRef}
      role="presentation"
      data-middle-tab={key}
      data-active-middle-tab={active}
      onMouseDown={(event) => {
        cancelMiddleButton(event);
        if (!isTyping(event)) listeners?.onMouseDown?.(event);
      }}
      onTouchStart={(event) => {
        if (!isTyping(event)) listeners?.onTouchStart?.(event);
      }}
      onMouseUp={cancelMiddleButton}
      onAuxClick={(event) => {
        if (event.button !== 1 || isTyping(event)) return;
        event.preventDefault();
        event.stopPropagation();
        onClose(key);
      }}
      onContextMenu={(event) => onMenu(event, key)}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group/tab relative flex max-w-[225px] shrink items-center gap-1.75 border-r border-(--frame-border) px-2.75 text-xs select-none",
        active
          ? "min-w-32 bg-background pr-1.5 text-foreground forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid pointer-coarse:min-w-36"
          : "text-muted-foreground hover:text-foreground",
        !active && (glyph === null ? "min-w-21" : "min-w-26"),
        isDragging && "z-20 bg-background shadow-md",
      )}
    >
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={active ? props.panelId : undefined}
            aria-label={label === null ? title : `${title}, ${label}`}
            aria-describedby={props.hintId}
            tabIndex={props.tabStop ? 0 : -1}
            onClick={() => {
              if (!active) onSelect(tab);
            }}
            onFocus={() => onFocus(key)}
            onKeyDown={(event) => onKey(event, key)}
            className="absolute inset-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          />
        }
        label={<div dir={textDirection(title)}>{title}</div>}
        side="bottom"
      />
      <span aria-hidden className="pointer-events-none relative inline-flex shrink-0">
        <TabIcon tab={tab} />
      </span>
      {active && props.activeTitle && !("diff" in tab.target && tab.target.diff) ? (
        <div className="relative flex min-w-0 flex-1 items-center">{props.activeTitle}</div>
      ) : (
        <span
          aria-hidden
          dir={textDirection(title)}
          className="pointer-events-none relative min-w-0 flex-1 truncate"
        >
          {title}
        </span>
      )}
      {glyph === null ? null : (
        <span aria-hidden className="pointer-events-none relative inline-flex shrink-0">
          {glyph}
        </span>
      )}
      <button
        type="button"
        // Delete on the tab does this, so the row stays one stop for the Tab key
        tabIndex={-1}
        aria-label={`Close ${title}`}
        onMouseDown={(event) => {
          event.stopPropagation();
          // a click here must not take focus from the page
          event.preventDefault();
        }}
        onTouchStart={(event) => event.stopPropagation()}
        onClick={() => onClose(key)}
        className={cn(
          "flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground",
          active
            ? "relative pointer-coarse:size-7"
            : "pointer-events-none absolute right-1.5 bg-sidebar opacity-0 group-hover/tab:pointer-events-auto group-hover/tab:opacity-100 pointer-coarse:hidden",
        )}
      >
        <XIcon aria-hidden className="size-3.5" />
      </button>
    </div>
  );
}

/** Scroll offsets that keep the whole tab in view. */
function visibleRange(strip: HTMLElement, tab: HTMLElement) {
  const bounds = strip.getBoundingClientRect();
  const { left, right } = tab.getBoundingClientRect();
  return {
    min: strip.scrollLeft + right - bounds.right,
    max: strip.scrollLeft + left - bounds.left,
  };
}

const tabElement = (strip: HTMLElement, key: string | null) =>
  [...strip.querySelectorAll<HTMLElement>("[data-middle-tab]")].find(
    (element) => element.dataset.middleTab === key,
  ) ?? null;

function attachStrip(
  strip: HTMLDivElement,
  activeKey: string | null,
  order: string,
  showActive: boolean,
) {
  // only a plain wheel is translated: sideways input scrolls natively & may turn into Back
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? strip.clientWidth
          : 1;
    const before = strip.scrollLeft;
    strip.scrollLeft += event.deltaY * unit;
    if (strip.scrollLeft !== before) event.preventDefault();
  };
  strip.addEventListener("wheel", onWheel, { passive: false });
  const items = [...strip.querySelectorAll<HTMLElement>("[data-middle-tab]")];
  const index = activeKey === null ? -1 : (JSON.parse(order) as string[]).indexOf(activeKey);
  const active = items[index];
  let range = active && visibleRange(strip, active);
  const reveal = () => {
    if (!range) return;
    if (strip.scrollLeft > range.max) strip.scrollLeft = range.max;
    else if (strip.scrollLeft < range.min) strip.scrollLeft = range.min;
  };
  if (showActive) reveal();
  const onResize = () => {
    if (!active || !range) return;
    const offset = strip.scrollLeft;
    // only follow if the user hadn't scrolled away. scrollLeft may round to a pixel.
    const wasInView = offset >= range.min - 1 && offset <= range.max + 1;
    range = visibleRange(strip, active);
    if (wasInView) reveal();
  };
  const stopObserving = observeResize([strip, ...items.slice(0, index + 1)], onResize);
  return () => {
    strip.removeEventListener("wheel", onWheel);
    stopObserving();
  };
}

function MiddleTabStrip(props: MiddleTabStripProps) {
  const { tabs, activeKey, onMove } = props;
  const hintId = useId();
  const stripRef = useRef<HTMLDivElement>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const keys = tabs.map((tab) => tab.key);
  const order = JSON.stringify(keys);
  const tabStopKey =
    [focusedKey, activeKey].find((key) => key !== null && keys.includes(key)) ?? keys[0] ?? null;
  // touch waits, so a swipe scrolls the row & a tap stays a tap
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );

  const shownKeyRef = useRef<string | null>(null);
  const movedActiveRef = useRef(false);
  const move = (key: string, targetKey: string) => {
    movedActiveRef.current = key === activeKey;
    onMove(key, targetKey);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the strip to a newly active or moved tab, & watches the widths before it, which depend on the order
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (strip === null) return;
    // any other change of the order leaves the strip where the user scrolled it
    const showActive = movedActiveRef.current || shownKeyRef.current !== activeKey;
    movedActiveRef.current = false;
    shownKeyRef.current = activeKey;
    return attachStrip(strip, activeKey, order, showActive);
  }, [activeKey, order]);

  const tabButton = (key: string) =>
    stripRef.current === null
      ? null
      : tabElement(stripRef.current, key)?.querySelector<HTMLElement>("[role='tab']");

  const announceMove = (key: string, index: number) => {
    const moved = tabs.find((tab) => tab.key === key);
    if (moved) setAnnouncement(`${tabTitle(moved)} moved to ${index + 1} of ${tabs.length}`);
  };

  const closeFromKeyboard = async (key: string) => {
    const index = keys.indexOf(key);
    const next = key === activeKey ? null : (keys[index + 1] ?? keys[index - 1] ?? null);
    const closing = tabs[index];
    await props.onClose(key);
    if (closing) setAnnouncement(`Closed ${tabTitle(closing)}`);
    const target =
      next === null
        ? stripRef.current?.querySelector<HTMLElement>("[aria-selected='true']")
        : tabButton(next);
    target?.focus({ preventScroll: true });
  };

  const handleKey = (event: ReactKeyboardEvent, key: string) => {
    openContextMenuFromKeyboard(event);
    if (event.defaultPrevented || event.altKey) return;
    const index = keys.indexOf(key);
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    const withCommand = event.ctrlKey || event.metaKey;
    if (step !== 0 && withCommand && event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      const targetKey = keys[index + step];
      if (targetKey === undefined) return;
      move(key, targetKey);
      announceMove(key, index + step);
      return;
    }
    if (withCommand || event.shiftKey) return;
    if (event.key === "Delete") {
      event.preventDefault();
      event.stopPropagation();
      void closeFromKeyboard(key);
      return;
    }
    const nextKey =
      event.key === "Home"
        ? keys[0]
        : event.key === "End"
          ? keys.at(-1)
          : step === 0
            ? undefined
            : keys[(index + step + keys.length) % keys.length];
    if (nextKey === undefined) return;
    event.preventDefault();
    tabButton(nextKey)?.focus();
  };

  const openMenu = async (event: ReactMouseEvent, key: string) => {
    if (isTyping(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    if (!api) return;
    const action = await api.contextMenu.show(
      [
        { id: "close", label: "Close" },
        { id: "close-others", label: "Close others", disabled: tabs.length < 2 },
        { id: "close-to-right", label: "Close to the right", disabled: keys.at(-1) === key },
      ],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (action === "close") await props.onClose(key);
    else if (action === "close-others") await props.onCloseOthers(key);
    else if (action === "close-to-right") await props.onCloseToRight(key);
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || active.id === over.id) return;
    move(String(active.id), String(over.id));
    announceMove(String(active.id), keys.indexOf(String(over.id)));
  };

  return (
    <div
      data-middle-tabs
      className={cn(
        "flex h-(--workspace-topbar-height) min-w-0 shrink-0 items-stretch bg-sidebar relative isolate before:absolute before:inset-x-0 before:bottom-0 before:h-px before:bg-(--frame-border)",
        COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        props.className,
      )}
    >
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={DRAG_MODIFIERS}
        onDragEnd={handleDragEnd}
      >
        {activeKey === null && props.activeTitle ? (
          // the page is never without its title, even in a frame before its tab exists
          <div className="relative flex max-w-[225px] min-w-32 shrink-0 items-center border-r border-(--frame-border) bg-background px-2.75 text-xs text-foreground">
            {props.activeTitle}
          </div>
        ) : null}
        <SortableContext items={keys} strategy={horizontalListSortingStrategy}>
          <div
            ref={stripRef}
            role="tablist"
            aria-label="Open tabs"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setFocusedKey(null);
            }}
            // as wide as its tabs, so the rest of the row still drags the desktop window
            data-drag-region-clipped-no-drag=""
            className="flex min-w-0 items-stretch overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
          >
            {tabs.map((tab) => (
              <MiddleTabItem
                key={tab.key}
                tab={tab}
                active={tab.key === activeKey}
                tabStop={tab.key === tabStopKey}
                activeTitle={tab.key === activeKey ? props.activeTitle : null}
                panelId={props.panelId}
                hintId={hintId}
                onSelect={props.onSelect}
                onClose={(key) => void props.onClose(key)}
                onMenu={(event, key) => void openMenu(event, key)}
                onKey={handleKey}
                onFocus={setFocusedKey}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      {props.children ? (
        <div className="ml-auto flex shrink-0 items-center gap-1 pl-2">{props.children}</div>
      ) : null}
      <span id={hintId} hidden>
        Delete closes. Ctrl or Command with Shift and an arrow key moves.
      </span>
      <span role="status" className="sr-only">
        {announcement}
      </span>
    </div>
  );
}

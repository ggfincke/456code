import {
  useImperativeHandle,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type PointerEvent,
  type Ref,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
import { select, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import { observeResize } from "~/lib/observeResize";
import {
  paintThreadMarks,
  THREAD_MAP_MIN_MARKS,
  threadMapHeight,
  threadMarkAtPointer,
  type ThreadMapMark,
} from "~/fincke/thread-map";
import { ThreadMap, threadMarkTitle, type ThreadMapPreview } from "~/fincke/ThreadMap";

// A release outside the window can skip `mouseup`, so the next button-free
// `mousemove` also counts.
function onMouseButtonsReleased(target: HTMLElement, onRelease: () => void): () => void {
  const view = target.ownerDocument.defaultView ?? window;
  const check = (event: globalThis.MouseEvent) => {
    if (event.buttons !== 0) return;
    stop();
    onRelease();
  };
  const stop = () => {
    view.removeEventListener("mouseup", check);
    view.removeEventListener("mousemove", check);
  };
  view.addEventListener("mouseup", check);
  view.addEventListener("mousemove", check);
  return stop;
}

type MinimapControl = "rail" | "previous" | "next";
const BOX_DRAG_THRESHOLD_PX = 4;

export interface TimelineMinimapHandle {
  setCurrentIndex(index: number | null): void;
  setAtEnd(atEnd: boolean): void;
  /** Moves the box to the rows on screen; null when none are. */
  setVisibleRows(start: number | null, end: number | null): void;
  step(direction: "previous" | "next"): boolean;
}

export function TimelineMinimap({
  ref,
  scrollNode,
  width,
  bottomInset,
  marks,
  rowCount,
  sinceRowIndex = null,
  hasOlderHistory = false,
  loadingOlderHistory = false,
  resolvePreview,
  onSelect,
  onPrevious,
  onScrub,
}: {
  ref: Ref<TimelineMinimapHandle>;
  scrollNode: HTMLElement;
  /** Room right of the messages, or 0 to hide the map while previous and next keep working. */
  width: number;
  /** The space the message box covers. */
  bottomInset: number;
  marks: ReadonlyArray<ThreadMapMark>;
  rowCount: number;
  sinceRowIndex?: number | null;
  hasOlderHistory?: boolean;
  loadingOlderHistory?: boolean;
  /** Read once per highlighted mark, so previews cost nothing until one shows. */
  resolvePreview: (mark: ThreadMapMark) => ThreadMapPreview;
  onSelect: (mark: ThreadMapMark) => void;
  onPrevious?: () => void;
  /** Runs once when a box drag starts moving the thread. */
  onScrub?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [active, setActive] = useState<{
    readonly mark: ThreadMapMark;
    readonly preview: ThreadMapPreview;
  } | null>(null);
  // Owned here, not by the timeline, so scroll and streaming re-render only the minimap.
  const [currentIndex, setCurrentIndex] = useState<number | null>(null);
  const [atEnd, setAtEnd] = useState(false);

  const dragRef = useRef<{
    readonly pointerId: number;
    readonly startY: number;
    readonly grabOffsetY: number;
    readonly boxHeight: number;
    active: boolean;
    lastY: number;
  } | null>(null);
  const dragFrameRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [overBox, setOverBox] = useState(false);
  const cancelDragFrame = () => {
    if (dragFrameRef.current === null) return;
    const view = scrollNode.ownerDocument.defaultView ?? window;
    view.cancelAnimationFrame(dragFrameRef.current);
    dragFrameRef.current = null;
  };

  const [railHeight, setRailHeight] = useState(0);
  const railRef = (node: HTMLDivElement | null) => {
    if (!node) return;
    setRailHeight(node.getBoundingClientRect().height);
    const stopResize = observeResize(node, ([entry]) => {
      if (entry) setRailHeight(entry.contentRect.height);
    });
    return () => {
      stopResize();
      cancelDragFrame();
    };
  };

  const boxRef = useRef<HTMLSpanElement | null>(null);
  const visibleRowsRef = useRef<{ start: number; end: number } | null>(null);
  const moveBox = () => {
    const box = boxRef.current;
    if (!box) return;
    const visible = visibleRowsRef.current;
    box.style.setProperty("--map-box", visible ? "visible" : "hidden");
    if (!visible) return;
    box.style.setProperty("--map-start", String(visible.start));
    box.style.setProperty("--map-rows", String(visible.end - visible.start + 1));
  };
  const attachBox = (box: HTMLSpanElement | null) => {
    boxRef.current = box;
    moveBox();
  };

  const pressedOnStripRef = useRef(false);
  const [passThrough, setPassThrough] = useState(false);
  // The painted layer is not a descendant of the hit targets, so CSS :hover and :focus can't reach it.
  const [hoveredControl, setHoveredControl] = useState<MinimapControl | null>(null);
  const [focus, setFocus] = useState<{ control: MinimapControl; visible: boolean } | null>(null);
  const trackControl = (control: MinimapControl) => {
    const updateFocus = (event: SyntheticEvent<HTMLElement>) =>
      setFocus({
        control,
        visible: event.currentTarget.matches(":focus-visible, :has(:focus-visible)"),
      });
    return {
      onMouseEnter: () => setHoveredControl(control),
      onMouseLeave: () => setHoveredControl(null),
      onFocus: updateFocus,
      // A key press makes a mouse-focused control :focus-visible without another focus event.
      onKeyDown: updateFocus,
      onBlur: () => setFocus(null),
    };
  };

  const userMarks = marks.filter((mark) => mark.kind === "user");
  const currentMark = currentIndex === null ? null : (userMarks[currentIndex] ?? null);
  const previousMark = currentIndex === null ? null : (userMarks[currentIndex - 1] ?? null);
  const canStepPrevious = previousMark !== null || (hasOlderHistory && !loadingOlderHistory);
  const nextMark = currentIndex === null || atEnd ? null : (userMarks[currentIndex + 1] ?? null);
  // A mark keeps its highlight when rows above it load, and loses it when its row goes away.
  const activeMark = active === null ? null : marks.find(({ id }) => id === active.mark.id);
  const shown = active && activeMark ? { mark: activeMark, preview: active.preview } : null;
  const activate = (mark: ThreadMapMark | null | undefined) => {
    if (!mark) setActive(null);
    else if (mark.id !== shown?.mark.id) setActive({ mark, preview: resolvePreview(mark) });
  };
  // A focused button that becomes disabled loses focus without a blur event.
  if (
    (focus?.control === "previous" && !canStepPrevious) ||
    (focus?.control === "next" && nextMark === null)
  ) {
    setFocus(null);
  }
  useImperativeHandle(ref, () => ({
    setCurrentIndex,
    setAtEnd,
    setVisibleRows: (start, end) => {
      const previous = visibleRowsRef.current;
      if (previous?.start === (start ?? undefined) && previous?.end === (end ?? undefined)) return;
      visibleRowsRef.current = start === null || end === null ? null : { start, end };
      moveBox();
    },
    step: (direction) => {
      const mark = direction === "previous" ? previousMark : nextMark;
      if (mark) onSelect(mark);
      return mark !== null;
    },
  }));

  if (marks.length < THREAD_MAP_MIN_MARKS || width === 0) return null;

  const painted = paintThreadMarks(marks, rowCount, railHeight);
  const markAtPointer = (event: MouseEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return threadMarkAtPointer(marks, rowCount, rect.height, {
      y: event.clientY - rect.top,
      onSignalSide: event.clientX - rect.left > rect.width / 2,
    });
  };
  const moveActive = (delta: number) => {
    const from = shown?.mark ?? currentMark;
    const index = from === null ? 0 : marks.findIndex(({ id }) => id === from.id) + delta;
    activate(marks[Math.max(0, Math.min(marks.length - 1, index))]);
  };
  const activeKind = shown?.mark.kind ?? "user";
  const failed = shown?.mark.failed ?? "tool";
  const previewText =
    activeKind === "user" ? shown?.preview.userText : shown?.preview.assistantText;
  const text = previewText ?? m(threadMarkTitle(shown?.mark ?? { kind: activeKind }));
  const activeLabel =
    activeKind === "approval"
      ? gt`Jump to approval: ${{ text }}`
      : activeKind === "question"
        ? gt`Jump to question: ${{ text }}`
        : activeKind === "failure"
          ? previewText
            ? gt`Jump to ${select({ failed }, { compaction: "failed compaction", subagent: "failed subagent", error: "error", other: "failed tool" })}: ${{ text }}`
            : gt`Jump to ${select({ failed }, { compaction: "failed compaction", subagent: "failed subagent", error: "error", other: "failed tool" })}`
          : gt`Jump to message: ${{ text }}`;
  // The arrows above and below the rail need this much of the space.
  const areaStyle = {
    height: `calc(100cqh - ${bottomInset}px - var(--workspace-titlebar-scroll-fade-height, 1rem) - 3.5rem)`,
    bottom: `calc(${bottomInset}px + 1.75rem)`,
    width,
  };

  const isClientYInBox = (clientY: number) => {
    const box = boxRef.current;
    if (!box || visibleRowsRef.current === null) return false;
    const rect = box.getBoundingClientRect();
    return rect.height > 0 && clientY >= rect.top && clientY <= rect.bottom;
  };
  const endBoxDrag = (event: PointerEvent<HTMLButtonElement>, suppressClick: boolean) => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    cancelDragFrame();
    if (drag.active && suppressClick) suppressClickRef.current = true;
    dragRef.current = null;
    if (drag.active) setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const railControl = trackControl("rail");
  const hitArea = (
    <div
      className={cn(
        "pointer-events-none absolute",
        // Inside the scrollbar and any side pane, even when the scroller's lane insets differ.
        "right-[calc(50%-50cqw+(var(--chat-lane-inset-start,0px)+var(--chat-lane-inset-end,0px))/2+6px)]",
      )}
      style={areaStyle}
      role="group"
      aria-label={gt`Thread map`}
      data-testid="timeline-minimap"
    >
      <div className="relative h-full w-full select-none">
        <div
          className={cn(
            "absolute inset-x-0 top-0",
            passThrough ? "pointer-events-none" : "pointer-events-auto",
          )}
          ref={railRef}
          onMouseDown={(event) => {
            if (pressedOnStripRef.current) return;
            pressedOnStripRef.current = true;
            onMouseButtonsReleased(event.currentTarget, () => {
              pressedOnStripRef.current = false;
            });
          }}
          onMouseMove={(event) => {
            if (event.buttons === 0 || pressedOnStripRef.current || passThrough) return;
            setPassThrough(true);
            onMouseButtonsReleased(event.currentTarget, () => setPassThrough(false));
          }}
          style={{ height: threadMapHeight(rowCount) }}
        >
          <TimelineMinimapNavigationButton
            direction="previous"
            disabled={!canStepPrevious}
            loading={loadingOlderHistory && previousMark === null}
            controlProps={trackControl("previous")}
            interactive={!passThrough}
            onClick={() => {
              if (onPrevious) onPrevious();
              else if (previousMark) onSelect(previousMark);
            }}
          />
          <button
            aria-label={activeLabel}
            className={cn(
              "absolute inset-y-0 left-0 w-full bg-transparent before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] focus-visible:outline-none",
              dragging ? "cursor-grabbing" : overBox ? "cursor-grab" : "cursor-pointer",
            )}
            onBlur={() => {
              railControl.onBlur();
              setActive(null);
            }}
            onClick={(event) => {
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              const withoutPointer = event.detail === 0;
              const mark = withoutPointer
                ? (shown?.mark ?? currentMark ?? marks[0])
                : markAtPointer(event);
              if (mark) onSelect(mark);
              if (!withoutPointer) {
                setActive(null);
                event.currentTarget.blur();
              }
            }}
            onFocus={(event) => {
              railControl.onFocus(event);
              if (!shown) activate(currentMark ?? marks[0]);
            }}
            // Capture so Escape dismisses the preview before embedded side-chat bubble listeners.
            onKeyDownCapture={(event) => {
              if (event.key !== "Escape" || shown === null || event.defaultPrevented) return;
              if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
              event.preventDefault();
              event.stopPropagation();
              setActive(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                moveActive(1);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                moveActive(-1);
              } else if (event.key === "Home") {
                event.preventDefault();
                activate(marks[0]);
              } else if (event.key === "End") {
                event.preventDefault();
                activate(marks.at(-1));
              }
            }}
            onLostPointerCapture={(event) => endBoxDrag(event, false)}
            onMouseEnter={railControl.onMouseEnter}
            onMouseLeave={() => {
              railControl.onMouseLeave();
              setOverBox(false);
              setActive(null);
            }}
            onMouseMove={(event) => {
              if (dragRef.current?.active) return;
              if (event.buttons !== 0 && !pressedOnStripRef.current) return;
              setOverBox(isClientYInBox(event.clientY));
              activate(markAtPointer(event));
            }}
            onMouseDown={(event) => event.preventDefault()}
            onPointerCancel={(event) => endBoxDrag(event, false)}
            onPointerDown={(event) => {
              suppressClickRef.current = false;
              if (event.button !== 0 || !isClientYInBox(event.clientY)) return;
              const box = boxRef.current;
              if (!box) return;
              const boxRect = box.getBoundingClientRect();
              dragRef.current = {
                pointerId: event.pointerId,
                startY: event.clientY,
                grabOffsetY: event.clientY - boxRect.top,
                boxHeight: boxRect.height,
                active: false,
                lastY: event.clientY,
              };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const drag = dragRef.current;
              if (drag === null || drag.pointerId !== event.pointerId) return;
              drag.lastY = event.clientY;
              if (!drag.active) {
                if (Math.abs(event.clientY - drag.startY) < BOX_DRAG_THRESHOLD_PX) return;
                drag.active = true;
                onScrub?.();
                setDragging(true);
                setActive(null);
              }
              if (dragFrameRef.current !== null) return;
              const target = event.currentTarget;
              const view = scrollNode.ownerDocument.defaultView ?? window;
              dragFrameRef.current = view.requestAnimationFrame(() => {
                dragFrameRef.current = null;
                const current = dragRef.current;
                if (!current?.active) return;
                const railRect = target.getBoundingClientRect();
                const maxBoxTop = Math.max(0, railRect.height - current.boxHeight);
                const boxTop = current.lastY - railRect.top - current.grabOffsetY;
                const fraction = maxBoxTop > 0 ? Math.max(0, Math.min(1, boxTop / maxBoxTop)) : 0;
                const maxScrollTop = Math.max(0, scrollNode.scrollHeight - scrollNode.clientHeight);
                scrollNode.scrollTop = fraction * maxScrollTop;
              });
            }}
            onPointerUp={(event) => endBoxDrag(event, true)}
            type="button"
          />
          <TimelineMinimapNavigationButton
            direction="next"
            disabled={nextMark === null}
            controlProps={trackControl("next")}
            interactive={!passThrough}
            onClick={() => {
              if (nextMark) onSelect(nextMark);
            }}
          />
        </div>
      </div>
    </div>
  );
  return (
    <>
      {createPortal(
        <div
          data-timeline-minimap-portal
          className="pointer-events-none visible sticky bottom-0 z-40 h-0"
        >
          {hitArea}
        </div>,
        scrollNode,
      )}
      {/* Everything visible is painted outside the scroller, or macOS scroll bounce drags it with the messages. */}
      <div
        className="pointer-events-none absolute right-[calc(var(--chat-lane-inset-end,0px)+6px)] z-40 select-none"
        style={areaStyle}
      >
        <div
          className="absolute inset-x-0 top-0 border-l border-border/60"
          style={{ height: threadMapHeight(rowCount) }}
        >
          {focus?.control === "rail" && focus.visible ? (
            <span className="absolute inset-0 ring-2 ring-inset ring-ring/70" />
          ) : null}
          {hasOlderHistory ? (
            <span
              aria-hidden="true"
              data-thread-map-older-history=""
              className={cn(
                "absolute bottom-[calc(100%+4px)] left-1/2 -translate-x-1/2 text-muted-foreground/75 transition-opacity duration-150",
                hoveredControl === "previous" || focus?.control === "previous"
                  ? "opacity-0"
                  : loadingOlderHistory
                    ? "opacity-40"
                    : "opacity-100",
              )}
            >
              <svg viewBox="0 0 8 10" className="h-2.5 w-2" fill="none">
                <path
                  d="M1.5 5 4 2.5 6.5 5M1.5 8.5 4 6 6.5 8.5"
                  stroke="currentColor"
                  strokeWidth="1.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          ) : null}
          {(["previous", "next"] as const).map((direction) => (
            <TimelineMinimapNavigationIcon
              key={direction}
              direction={direction}
              disabled={direction === "previous" ? !canStepPrevious : nextMark === null}
              hovered={hoveredControl === direction}
              focused={focus?.control === direction}
              focusVisible={focus?.control === direction && focus.visible}
            />
          ))}
          <ThreadMap
            boxRef={attachBox}
            painted={painted}
            rowCount={rowCount}
            sinceRowIndex={sinceRowIndex}
            active={shown}
            dragging={dragging}
          />
        </div>
      </div>
    </>
  );
}

const NAVIGATION_PLACEMENT = {
  previous: "absolute left-1/2 z-10 inline-flex -translate-x-1/2 bottom-[calc(100%+2px)]",
  next: "absolute left-1/2 z-10 inline-flex -translate-x-1/2 top-[calc(100%+2px)]",
};

/** The invisible hit target; `TimelineMinimapNavigationIcon` paints it. */
function TimelineMinimapNavigationButton({
  direction,
  disabled,
  loading = false,
  interactive,
  controlProps,
  onClick,
}: {
  direction: "previous" | "next";
  disabled: boolean;
  loading?: boolean;
  interactive: boolean;
  controlProps: ComponentProps<"span">;
  onClick: () => void;
}) {
  const gt = useGT();
  const previous = direction === "previous";
  const label = previous ? gt`Previous turn` : gt`Next turn`;
  const tooltip = loading ? gt`Loading older turns…` : label;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            {...controlProps}
            className={cn(
              NAVIGATION_PLACEMENT[direction],
              "opacity-0",
              interactive ? "pointer-events-auto" : "pointer-events-none",
            )}
          />
        }
      >
        <Button
          aria-busy={loading || undefined}
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          size="icon-micro"
          type="button"
          variant="ghost-muted"
        />
      </TooltipTrigger>
      <TooltipPopup side={previous ? "top" : "bottom"}>{tooltip}</TooltipPopup>
    </Tooltip>
  );
}

function TimelineMinimapNavigationIcon({
  direction,
  disabled,
  hovered,
  focused,
  focusVisible,
}: {
  direction: "previous" | "next";
  disabled: boolean;
  hovered: boolean;
  focused: boolean;
  focusVisible: boolean;
}) {
  const Icon = direction === "previous" ? ChevronUpIcon : ChevronDownIcon;
  return (
    <span
      aria-hidden="true"
      className={cn(
        NAVIGATION_PLACEMENT[direction],
        "rounded-sm transition-opacity duration-150",
        focusVisible && "ring-2 ring-inset ring-ring",
        hovered || focused ? "opacity-100" : "opacity-0",
      )}
      data-minimap-navigation-icon={direction}
    >
      <Button
        aria-disabled={disabled}
        data-pressed={hovered && !disabled ? "" : undefined}
        render={<span />}
        size="icon-micro"
        variant="ghost-muted"
      >
        <Icon className="size-4 text-foreground/90" />
      </Button>
    </span>
  );
}

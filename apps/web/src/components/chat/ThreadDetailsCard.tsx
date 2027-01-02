// apps/web/src/components/chat/ThreadDetailsCard.tsx
// fits the thread details pop-up to the chat
import { useGT } from "gt-react";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { ScrollArea } from "../ui/scroll-area";
import type { DetailsPlacement } from "../../fincke/details-placement";
import { Popover, PopoverPopup, PopoverCreateHandle } from "../ui/popover";
import { selectThreadPanelOpen, useRightPanelStore } from "../../rightPanelStore";
import { useChatCanvas } from "./ChatCanvasContext";
import {
  THREAD_DETAILS_CARD_GAP,
  resolveThreadDetailsCardDensity,
} from "./threadDetailsCardLayout";
import { observeResize } from "../../lib/observeResize";
import { requestWorkspaceFocus } from "../../lib/workspaceFocus";
import { useOwnerWindow } from "../../lib/ownerWindow";

// Environment and workspace stay visible at compact density so they remain reachable by scrolling
// without pushing previously compact cards into essential density.
function compactRetainedWorkspaceHeight(element: HTMLElement) {
  const ignoredUnits = new Set<HTMLElement>();
  let total = 0;
  for (const block of element.querySelectorAll<HTMLElement>(
    "[data-thread-details-block-id='environment'], [data-thread-details-block-id='workspace']",
  )) {
    const unit = block.closest<HTMLElement>("[data-thread-details-unit]");
    if (unit && ignoredUnits.has(unit)) continue;
    const hasOtherVisibleBlock =
      unit !== null &&
      Array.from(unit.querySelectorAll<HTMLElement>("[data-thread-details-block-id]")).some(
        (candidate) =>
          candidate.dataset.threadDetailsBlockId !== "environment" &&
          candidate.dataset.threadDetailsBlockId !== "workspace" &&
          candidate.offsetHeight > 0,
      );
    if (unit && !hasOtherVisibleBlock) {
      ignoredUnits.add(unit);
      total += unit.offsetHeight;
    } else {
      total += block.offsetHeight;
    }
  }
  return total;
}

function resolveVisibleWorkspaceTargets(anchorElement: Element | null) {
  const chatColumn = anchorElement?.closest<HTMLElement>("[data-chat-column]") ?? null;
  const chatColumnVisible = chatColumn !== null && chatColumn.getBoundingClientRect().width > 0;
  const workspace = chatColumnVisible
    ? chatColumn
    : (chatColumn?.parentElement ?? anchorElement?.parentElement ?? null);
  const header = chatColumnVisible
    ? anchorElement
    : (chatColumn?.parentElement?.querySelector("[data-right-panel-tabbar]") ?? anchorElement);
  return { chatColumn, workspace, header };
}

function measureVisibleWorkspaceHeight(workspace: Element | null, header: Element | null): number {
  if (!workspace) return 0;
  const workspaceRect = workspace.getBoundingClientRect();
  if (workspaceRect.height <= 0) return 0;
  const headerRect = header?.getBoundingClientRect();
  if (headerRect && headerRect.height > 0) {
    return Math.max(0, workspaceRect.bottom - headerRect.bottom);
  }
  return workspaceRect.height;
}

export function ThreadDetailsCard({
  threadRef,
  anchor,
  handle,
  contentKey,
  placement,
  children,
}: {
  threadRef: ScopedThreadRef;
  anchor: RefObject<Element | null>;
  handle: ReturnType<typeof PopoverCreateHandle>;
  /** Changes when the set of rendered items changes, so cached heights are measured again. */
  contentKey: string;
  placement: DetailsPlacement;
  children: (density: "full" | "compact" | "essential") => ReactNode;
}) {
  const gt = useGT();
  const ownerDocument = useOwnerWindow().document;
  const detailsArea = workspaceAreaProps("details", 3, gt`Thread details`);
  const canvas = useChatCanvas();
  const topInset = canvas?.detailsCardTopInset ?? 0;
  const popoverOpen = useRightPanelStore((state) =>
    selectThreadPanelOpen(state.threadPanelVisibilityByThreadKey, threadRef, "popover"),
  );
  const measurementKey = `${threadRef.environmentId}:${threadRef.threadId}:${contentKey}`;
  const [measurements, setMeasurements] = useState({
    key: measurementKey,
    heights: { full: 0, compact: 0 },
  });
  const contentHeights =
    measurements.key === measurementKey ? measurements.heights : { full: 0, compact: 0 };
  const open = placement === "popup" && popoverOpen;
  const canvasHeight = canvas?.container.height ?? 0;
  const needsWorkspaceFallback = open && canvasHeight <= 0;
  const [fallbackHeight, setFallbackHeight] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the visible workspace when the chat canvas is hidden while the details pop-up is open
  useLayoutEffect(() => {
    if (!needsWorkspaceFallback) return;
    const measure = () => {
      const { workspace, header } = resolveVisibleWorkspaceTargets(anchor.current);
      const next = measureVisibleWorkspaceHeight(workspace, header);
      setFallbackHeight((current) => (current === next ? current : next));
    };
    measure();
    const { chatColumn, workspace, header } = resolveVisibleWorkspaceTargets(anchor.current);
    const observed = [chatColumn, chatColumn?.parentElement ?? null, workspace, header].filter(
      (element, index, list): element is Element =>
        element !== null && list.indexOf(element) === index,
    );
    if (observed.length === 0) return;
    return observeResize(observed, measure);
  }, [anchor, needsWorkspaceFallback]);
  const height = Math.max(0, (canvasHeight > 0 ? canvasHeight : fallbackHeight) - 52);
  const density = resolveThreadDetailsCardDensity(height, contentHeights);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clear the store flag on resize so narrowing again cannot reopen the pop-up
  useLayoutEffect(() => {
    if (placement === "tab" && popoverOpen) {
      useRightPanelStore.getState().setThreadPanelOpen(threadRef, "popover", false);
    }
  }, [placement, popoverOpen, threadRef]);
  const [contentElement, setContentElement] = useState<HTMLDivElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measure the rendered density as the pop-up content resizes
  useLayoutEffect(() => {
    const element = contentElement;
    if (!element || density === "essential") return;
    const measure = () => {
      const frame = element.closest<HTMLElement>("[data-thread-details-card]");
      const next = element.offsetHeight + (frame ? frame.offsetHeight - frame.clientHeight : 0);
      // PR and issue lists, servers, repositories, tasks, lineage, side chats and automations scroll as they grow.
      // Counting them toward density would hide the section and workspace controls when the user asks to see more.
      const lists = element.querySelectorAll<HTMLElement>(
        "[data-thread-relationships-panel], [data-thread-side-chats-panel], [data-thread-details-pr-list], [data-thread-details-issue-list], [data-thread-automations-panel], [data-thread-details-server-overflow], [data-thread-details-repository-overflow], [data-thread-details-task-list]",
      );
      const fittingHeight = Math.max(
        0,
        next -
          Array.from(lists).reduce((sum, list) => sum + list.offsetHeight, 0) -
          (density === "compact" ? compactRetainedWorkspaceHeight(element) : 0),
      );
      setMeasurements((current) => {
        const heights = current.key === measurementKey ? current.heights : { full: 0, compact: 0 };
        return current.key === measurementKey && heights[density] === fittingHeight
          ? current
          : { key: measurementKey, heights: { ...heights, [density]: fittingHeight } };
      });
    };
    measure();
    return observeResize(element, measure);
  }, [contentElement, density, measurementKey]);
  return (
    <Popover
      handle={handle}
      open={open}
      onOpenChange={(open, details) => {
        if (placement === "tab") return;
        // Escape during a block drag cancels the drag, which listens on the document.
        if (
          !open &&
          details.reason === "escape-key" &&
          details.event.target instanceof Element &&
          details.event.target.closest("[aria-roledescription='sortable'][aria-pressed='true']")
        ) {
          details.cancel();
          details.allowPropagation();
          return;
        }
        const target =
          details.reason === "focus-out"
            ? (details.event as FocusEvent).relatedTarget
            : details.reason === "outside-press"
              ? details.event.target
              : null;
        if (!open && target instanceof Element && target.closest("[data-thread-find-bar]")) {
          details.cancel();
          return;
        }
        useRightPanelStore.getState().setThreadPanelOpen(threadRef, "popover", open);
      }}
    >
      {/* base-ui waits for the exit animation to unmount an open popup. keep it in
          the tree across placements so switching to the tab lets that finish. */}
      <PopoverPopup
        {...(placement === "popup" ? detailsArea : {})}
        role="dialog"
        data-workspace-focus-key={`details:${threadRef.environmentId}:${threadRef.threadId}`}
        initialFocus={() => {
          requestWorkspaceFocus({ area: "details" }, ownerDocument);
          return false;
        }}
        // over the chat, the panel replaces the header with a zero-width column.
        anchor={
          canvas?.container.width === 0
            ? () =>
                anchor.current
                  ?.closest("[data-chat-column]")
                  ?.parentElement?.querySelector("[data-right-panel-tabbar]") ?? anchor.current
            : anchor
        }
        align="end"
        // Account for the find panel's 8px card padding.
        alignOffset={THREAD_DETAILS_CARD_GAP - 8}
        collisionAvoidance={{ side: "shift", align: "shift", fallbackAxisSide: "none" }}
        side="bottom"
        sideOffset={topInset}
        variant="panel"
        padding="none"
      >
        {placement === "popup" ? (
          <div data-density={density} data-thread-details-panel="popover">
            <div
              className="dropdown-glass isolate contain-paint grid max-h-[min(calc(100dvh-6.5rem),calc(var(--available-height,100dvh)-1rem))] grid-rows-[minmax(0,1fr)] overflow-hidden rounded-2xl"
              data-thread-details-card
            >
              <ScrollArea scrollFade className="min-h-0">
                <div ref={setContentElement}>{children(density)}</div>
              </ScrollArea>
            </div>
          </div>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

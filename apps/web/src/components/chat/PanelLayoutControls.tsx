import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@456code/client-runtime/environment";
import type { SubagentPreviewSummary } from "@456code/client-runtime/state/preview";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import {
  PanelBottomIcon,
  PanelRightIcon,
  SquareMenuIcon,
  Maximize2Icon,
  Minimize2Icon,
} from "lucide-react";
import { useGT } from "gt-react";
import { memo, type ReactNode, useLayoutEffect, useRef } from "react";

import { cn } from "~/lib/utils";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { requestWorkspaceContentFocus } from "~/lib/workspaceFocus";
import { previewStateAtom, type ThreadPreviewState } from "~/previewStateStore";
import { subagentPreviewSummaryAtom } from "~/state/subagentPreviews";

import type { ThreadPanelPresentation } from "../../rightPanelLayout";
import { PopoverCreateHandle, PopoverTrigger } from "../ui/popover";
import { useMobileSidebarSheetMounted } from "../ui/sidebar";
import { Toggle } from "../ui/toggle";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { preloadThreadTerminalDrawer } from "../PersistentThreadTerminals";

/** Matches the right inset of `ThreadPanelHeaderControl`. */
const THREAD_PANEL_HEADER_INSET_PX = 12;

const NO_PREVIEW_SESSIONS: Atom.Atom<Pick<ThreadPreviewState, "sessions">> = Atom.make({
  sessions: {},
});
const NO_SUBAGENT_PREVIEW_SUMMARY = Atom.make<SubagentPreviewSummary>({
  count: 0,
  needsHumanCount: 0,
});

function hasOwnPreviewNeedingHuman(state: Pick<ThreadPreviewState, "sessions">): boolean {
  for (const session of Object.values(state.sessions)) {
    if (session.needsHuman !== undefined) return true;
  }
  return false;
}

function hasSubagentPreviewNeedingHuman(summary: SubagentPreviewSummary): boolean {
  return summary.needsHumanCount > 0;
}

// leaf subscription keeps preview updates from re-rendering PanelLayoutControls or ChatView.
function RightPanelToggle({
  threadRef,
  available,
  open,
  shortcutLabel,
  unavailableLabel,
  onRememberPanelFocus,
  onToggleFromHeader,
  onToggle,
}: {
  threadRef?: ScopedThreadRef | null | undefined;
  available: boolean;
  open: boolean;
  shortcutLabel: string | null;
  unavailableLabel?: string | undefined;
  onRememberPanelFocus: (closing: boolean) => void;
  onToggleFromHeader: (event: Event, toggle: () => void) => void;
  onToggle: () => void;
}) {
  const gt = useGT();
  const watchedThreadRef = available && !open ? (threadRef ?? null) : null;
  const ownTabWaiting = useAtomValue(
    watchedThreadRef ? previewStateAtom(scopedThreadKey(watchedThreadRef)) : NO_PREVIEW_SESSIONS,
    hasOwnPreviewNeedingHuman,
  );
  const subagentTabWaiting = useAtomValue(
    watchedThreadRef ? subagentPreviewSummaryAtom(watchedThreadRef) : NO_SUBAGENT_PREVIEW_SUMMARY,
    hasSubagentPreviewNeedingHuman,
  );
  const showWaitingDot = watchedThreadRef !== null && (ownTabWaiting || subagentTabWaiting);

  const ariaLabel = showWaitingDot
    ? gt`Toggle right panel, a tab needs you`
    : gt`Toggle right panel`;
  const tooltipLabel = available
    ? showWaitingDot
      ? shortcutLabel
        ? gt`Toggle right panel, a tab needs you (${{ shortcut: shortcutLabel }})`
        : gt`Toggle right panel, a tab needs you`
      : shortcutLabel
        ? gt`Toggle right panel (${{ shortcut: shortcutLabel }})`
        : gt`Toggle right panel`
    : (unavailableLabel ?? gt`Right panel is unavailable`);

  return (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" />}
      label={tooltipLabel}
      side="bottom"
    >
      <Toggle
        className="shrink-0 [-webkit-app-region:no-drag]"
        pressed={open}
        onPointerDown={() => onRememberPanelFocus(open)}
        onPressedChange={(_pressed, { event }) => onToggleFromHeader(event, onToggle)}
        aria-label={ariaLabel}
        data-right-panel-toggle
        variant="ghost"
        size="sm"
        disabled={!available}
      >
        <PanelRightIcon className="size-4" />
        {showWaitingDot ? (
          <span
            className="pointer-events-none absolute top-1.5 right-1.5 size-1.5 rounded-full bg-(--fincke-yellow,var(--warning)) sm:top-1 sm:right-1"
            aria-hidden
          />
        ) : null}
      </Toggle>
    </SharedTooltipTrigger>
  );
}

export interface PanelLayoutControlsProps {
  threadRef?: ScopedThreadRef | null | undefined;
  showThreadPanelControl?: boolean;
  showTerminalControl?: boolean;
  showRightPanelControl?: boolean;
  terminalAvailable: boolean;
  terminalOpen: boolean;
  terminalShortcutLabel: string | null;
  threadPanelOpen: boolean;
  threadPanelPresentation: ThreadPanelPresentation;
  threadPanelPopoverHandle?: ReturnType<typeof PopoverCreateHandle>;
  threadPanelShortcutLabel: string | null;
  rightPanelAvailable: boolean;
  rightPanelOpen: boolean;
  rightPanelShortcutLabel: string | null;
  rightPanelUnavailableLabel?: string;
  onToggleTerminal: () => void;
  onToggleThreadPanel: () => void;
  onToggleRightPanel: () => void;
}

export const PanelLayoutControls = memo(function PanelLayoutControls({
  threadRef,
  showThreadPanelControl = true,
  showTerminalControl = true,
  showRightPanelControl = true,
  terminalAvailable,
  terminalOpen,
  terminalShortcutLabel,
  threadPanelOpen,
  threadPanelPresentation,
  threadPanelPopoverHandle,
  threadPanelShortcutLabel,
  rightPanelAvailable,
  rightPanelOpen,
  rightPanelShortcutLabel,
  rightPanelUnavailableLabel,
  onToggleTerminal,
  onToggleThreadPanel,
  onToggleRightPanel,
}: PanelLayoutControlsProps) {
  const gt = useGT();
  const ownerDocument = useOwnerWindow().document;
  const closeFromPanelByPointer = useRef(false);
  const rememberPanelFocus = (closing: boolean) => {
    // the press moves focus onto the button, so read where it was first.
    closeFromPanelByPointer.current =
      closing && ownerDocument.activeElement?.closest('[data-workspace-area="panel"]') != null;
  };
  const toggleFromHeader = (event: Event, toggle: () => void) => {
    // a pop-out's click belongs to its own window, so instanceof MouseEvent would miss it.
    const isPointerClick =
      "detail" in event && typeof event.detail === "number" && event.detail > 0;
    const shouldFocusChat = isPointerClick && closeFromPanelByPointer.current;
    closeFromPanelByPointer.current = false;
    toggle();
    if (shouldFocusChat) requestWorkspaceContentFocus(ownerDocument);
  };
  const threadPanelToggle = (
    <Toggle
      className="relative shrink-0 [-webkit-app-region:no-drag]"
      pressed={threadPanelOpen}
      onPointerDown={() =>
        rememberPanelFocus(threadPanelPresentation === "inline" && threadPanelOpen)
      }
      onPressedChange={
        threadPanelPresentation === "popover"
          ? undefined
          : (_pressed, { event }) => toggleFromHeader(event, onToggleThreadPanel)
      }
      aria-label={gt`Toggle thread details panel`}
      variant="ghost"
      size="sm"
    >
      <SquareMenuIcon className="size-4" />
    </Toggle>
  );
  const threadPanelControl = (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" data-thread-panel-toggle />}
      label={
        threadPanelShortcutLabel
          ? gt`Toggle thread details (${{ shortcut: threadPanelShortcutLabel }})`
          : gt`Toggle thread details`
      }
      side="bottom"
    >
      {threadPanelPresentation === "popover" ? (
        <PopoverTrigger handle={threadPanelPopoverHandle} render={threadPanelToggle} />
      ) : (
        threadPanelToggle
      )}
    </SharedTooltipTrigger>
  );

  return (
    <div
      className="flex h-full shrink-0 items-center gap-1 [-webkit-app-region:no-drag]"
      data-panel-layout-controls
    >
      {showThreadPanelControl ? threadPanelControl : null}
      {showTerminalControl ? (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={
            terminalAvailable
              ? terminalShortcutLabel
                ? gt`Toggle terminal drawer (${{ shortcut: terminalShortcutLabel }})`
                : gt`Toggle terminal drawer`
              : gt`Terminal drawer is unavailable`
          }
          side="bottom"
        >
          <Toggle
            className="shrink-0 [-webkit-app-region:no-drag]"
            pressed={terminalOpen}
            onPointerEnter={terminalAvailable ? preloadThreadTerminalDrawer : undefined}
            onFocus={terminalAvailable ? preloadThreadTerminalDrawer : undefined}
            onPressedChange={onToggleTerminal}
            aria-label={gt`Toggle terminal drawer`}
            variant="ghost"
            size="sm"
            disabled={!terminalAvailable}
          >
            <PanelBottomIcon className="size-4" />
          </Toggle>
        </SharedTooltipTrigger>
      ) : null}
      {showRightPanelControl ? (
        <RightPanelToggle
          threadRef={threadRef}
          available={rightPanelAvailable}
          open={rightPanelOpen}
          shortcutLabel={rightPanelShortcutLabel}
          unavailableLabel={rightPanelUnavailableLabel}
          onRememberPanelFocus={rememberPanelFocus}
          onToggleFromHeader={toggleFromHeader}
          onToggle={onToggleRightPanel}
        />
      ) : null}
    </div>
  );
});

export const RightPanelMaximizeControl = memo(function RightPanelMaximizeControl({
  maximized,
  onToggle,
  shortcutLabel,
}: {
  maximized: boolean;
  onToggle: () => void;
  shortcutLabel: string | null;
}) {
  const gt = useGT();
  const label = maximized ? gt`Restore panel size` : gt`Maximize panel`;
  const tooltipLabel = shortcutLabel
    ? maximized
      ? gt`Restore panel size (${{ shortcut: shortcutLabel }})`
      : gt`Maximize panel (${{ shortcut: shortcutLabel }})`
    : label;
  return (
    <SharedTooltipTrigger
      render={
        <Toggle
          className="shrink-0 [-webkit-app-region:no-drag]"
          pressed={maximized}
          onPressedChange={onToggle}
          aria-label={label}
          variant="ghost"
          size="sm"
        >
          {maximized ? <Minimize2Icon className="size-4" /> : <Maximize2Icon className="size-4" />}
        </Toggle>
      }
      label={tooltipLabel}
      side="bottom"
    />
  );
});

/** The thread panel toggle on a header whose right side the inline right panel covers. */
export function ThreadPanelHeaderControl(props: PanelLayoutControlsProps) {
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  return (
    <div
      className={cn(
        "absolute top-[var(--workspace-controls-top)] right-[calc(env(safe-area-inset-right)+0.75rem)] z-50 flex h-[var(--workspace-topbar-height)] items-center [-webkit-app-region:no-drag]",
        mobileSidebarSheetMounted && "hidden",
      )}
      data-workspace-titlebar-controls
    >
      <PanelLayoutControls {...props} showTerminalControl={false} showRightPanelControl={false} />
    </div>
  );
}

/** The window's top-right panel controls, with the maximize toggle while the panel is open. */
export function WorkspaceTitlebarControls(props: {
  /** Outside the panel frames, so its position adds the frame's border to line up with them. */
  readonly atRowRoot: boolean;
  readonly showMaximizeControl: boolean;
  readonly rightPanelOpen: boolean;
  readonly animationsActive: boolean;
  readonly maximized: boolean;
  readonly onToggleMaximized: () => void;
  readonly maximizeShortcutLabel: string | null;
  readonly children: ReactNode;
}) {
  const { rightPanelOpen, maximized } = props;
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const previous = useRef({ rightPanelOpen, maximized });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the toggle's slide before the commit that swapped it in paints; the animation is cancelled on change or unmount.
  useLayoutEffect(() => {
    const { rightPanelOpen: wasOpen, maximized: wasMaximized } = previous.current;
    previous.current = { rightPanelOpen, maximized };
    if (!wasOpen || rightPanelOpen || wasMaximized) return;
    const toggle = controlsRef.current?.querySelector("[data-thread-panel-toggle]");
    const panel = toggle?.ownerDocument.querySelector("[data-preview-panel-mode='inline']");
    const timing = panel?.getAnimations()[0]?.effect?.getTiming();
    if (!toggle || !panel || !timing) return;
    const header = panel.parentElement?.querySelector("[data-chat-header]");
    if (!header) return;
    // The header's toggle was just removed, so slide this one in from where it sat.
    const headerRight = header.getBoundingClientRect().right - THREAD_PANEL_HEADER_INSET_PX;
    const offset = headerRight - toggle.getBoundingClientRect().right;
    const animation = toggle.animate(
      [{ transform: `translateX(${offset}px)` }, { transform: "none" }],
      { ...timing, easing: getComputedStyle(panel).transitionTimingFunction },
    );
    return () => animation.cancel();
  }, [rightPanelOpen, maximized]);

  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  return (
    <div
      ref={controlsRef}
      className={cn(
        "pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] z-50 mr-px flex h-[var(--workspace-topbar-height)] items-center gap-1 md:absolute [-webkit-app-region:no-drag]",
        props.atRowRoot && "md:mt-px md:mr-[2px]",
        mobileSidebarSheetMounted && "hidden",
      )}
      data-workspace-titlebar-controls
    >
      {props.showMaximizeControl ? (
        <span
          aria-hidden={!props.rightPanelOpen}
          // Fading out on close would show it beside the thread details toggle that replaces it.
          className={cn(
            "flex shrink-0",
            props.rightPanelOpen &&
              props.animationsActive &&
              "motion-safe:transition-opacity motion-safe:duration-(--panel-animation-duration) motion-safe:ease-out",
            props.rightPanelOpen
              ? "pointer-events-auto opacity-100"
              : "pointer-events-none absolute right-full mr-1 opacity-0",
          )}
          inert={!props.rightPanelOpen}
        >
          <RightPanelMaximizeControl
            maximized={props.maximized}
            onToggle={props.onToggleMaximized}
            shortcutLabel={props.maximizeShortcutLabel}
          />
        </span>
      ) : null}
      <div className="pointer-events-auto flex h-full items-center">{props.children}</div>
    </div>
  );
}

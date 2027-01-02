import { use } from "react";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { scopedThreadKey } from "@456code/client-runtime/environment";
import { previewRuntimeTabId } from "../../browser/previewRuntimeTabId";
import { CHAT_COLUMN_MIN_WIDTH } from "../../fincke/panel-layout";
import { usePreviewPanelInlineSize } from "../../hooks/usePreviewPanelInlineSize";
import { useThreadPreviewState } from "../../previewStateStore";
import { RightPanelSheet } from "../RightPanelSheet";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";
import { HiddenThreadContext } from "./backgroundThread";

type ChatRightPanelProps = Omit<
  RightPanelTabsProps,
  | "mode"
  | "threadRef"
  | "inlineSize"
  | "maximized"
  | "previewSessions"
  | "desktopByTabId"
  | "previewRuntimeTabId"
  | "widthStorageKey"
> & {
  readonly threadRef: ScopedThreadRef;
  readonly sheet: boolean;
  /** Fills the row, over the chat column. */
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly sharedPanelWidth: boolean;
  readonly sheetAnimationDurationMs: number;
  readonly onCloseSheet: () => void;
  readonly pendingRequest: "approval" | "question" | "both" | null;
  readonly onReturnToPending: () => void;
};

/**
 * The right panel, inline beside or over the chat column, or as a sheet on phone
 * widths. Resize drag width and browser preview session state live here rather
 * than in ChatView so frequent updates stay localized to the panel.
 */
export function ChatRightPanel(props: ChatRightPanelProps) {
  const {
    threadRef,
    sheet,
    workspaceLayoutElement,
    sharedPanelWidth,
    sheetAnimationDurationMs,
    onCloseSheet,
    pendingRequest,
    onReturnToPending,
    maximized,
    layoutControls,
    ...tabs
  } = props;
  // a portalled sheet would sit over Settings & take its Escape
  const hiddenThread = use(HiddenThreadContext);
  const details = tabs.activeSurfaceId === "details";
  const widthKey = details ? "456code:details-panel-width" : "t3code:preview-panel-width";
  const inlineSize = usePreviewPanelInlineSize({
    container: workspaceLayoutElement,
    columnMinWidth: CHAT_COLUMN_MIN_WIDTH,
    widthStorageKey: sharedPanelWidth ? widthKey : `${widthKey}:${scopedThreadKey(threadRef)}`,
    defaultWidth: details ? 380 : undefined,
  });
  const previewState = useThreadPreviewState(threadRef);
  const resolvePreviewRuntimeTabId = (tabId: string) =>
    previewRuntimeTabId(threadRef, previewState.serverEpoch, tabId);
  if (!sheet) {
    return (
      <RightPanelTabs
        {...tabs}
        threadRef={threadRef}
        mode="inline"
        maximized={maximized}
        inlineSize={inlineSize}
        previewSessions={previewState.sessions}
        desktopByTabId={previewState.desktopByTabId}
        previewRuntimeTabId={resolvePreviewRuntimeTabId}
      />
    );
  }
  return (
    <RightPanelSheet
      animationDurationMs={sheetAnimationDurationMs}
      open={tabs.open === true && !hiddenThread}
      onClose={onCloseSheet}
      pendingRequest={pendingRequest}
      onReturnToPending={onReturnToPending}
    >
      <RightPanelTabs
        {...tabs}
        threadRef={threadRef}
        mode="sheet"
        inlineSize={inlineSize}
        layoutControls={layoutControls}
        previewSessions={previewState.sessions}
        desktopByTabId={previewState.desktopByTabId}
        previewRuntimeTabId={resolvePreviewRuntimeTabId}
      />
    </RightPanelSheet>
  );
}

// apps/web/src/components/device/DevicePanelOverlay.tsx
// hosts the floating device while a center tool hides the chat canvas
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { useState } from "react";

import type { PreviewMiniPlayerState } from "~/previewMiniPlayerStore";
import { ChatCanvas } from "../chat/ChatCanvas";
import { createChatCanvasStore } from "../chat/canvasStore";
import type { ChatCanvasPreview } from "../chat/chatCanvasLayout";
import { ThreadPreviewMiniPlayerHost } from "../preview/ThreadPreviewMiniPlayerHost";

export function DevicePanelOverlay(props: {
  readonly threadRef: ScopedThreadRef;
  readonly miniPlayer: PreviewMiniPlayerState;
  readonly preview: ChatCanvasPreview | null;
  readonly rightPanelOpen: boolean;
}) {
  // the hidden timeline still owns its measurements and composer clearance
  const [store] = useState(createChatCanvasStore);
  if (props.miniPlayer.source.kind !== "device" || !props.preview) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-[46] flex overflow-hidden">
      <ChatCanvas
        store={store}
        rightPanelOpen={props.rightPanelOpen}
        threadRef={null}
        preview={props.preview}
        composerOverlayElement={null}
      >
        <ThreadPreviewMiniPlayerHost threadRef={props.threadRef} miniPlayer={props.miniPlayer} />
      </ChatCanvas>
    </div>
  );
}

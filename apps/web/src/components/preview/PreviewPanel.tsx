// apps/web/src/components/preview/PreviewPanel.tsx
// presents the thread browser in its panel or a center tab
import { scopedThreadKey } from "@456code/client-runtime/environment";
import { AuthPreviewOperateScope } from "@456code/contracts/auth";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { useGT } from "gt-react";
import { PanelRight } from "lucide-react";
import type { ComponentProps } from "react";

import { APP_BASE_NAME } from "~/branding";
import { usePreviewAvailable } from "~/browser/previewRuntime";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { useThreadPreviewState } from "~/previewStateStore";
import { useEnvironmentScope } from "~/state/session";

import { PreviewPanelShell, type PreviewPanelMode } from "./PreviewPanelShell";
import { PreviewView } from "./PreviewView";
import { dispatchPreviewAction } from "./previewActionBus";
import { preventThumbButtonFocus, takeThumbButtonNavigation } from "./thumbButtons";
import { usePreviewSession } from "./usePreviewSession";

export type PreviewPanelProps = ComponentProps<typeof PreviewView> &
  ({ mode: PreviewPanelMode } | { mode: "center"; tabId: string; onReturnToPanel: () => void });

function MissingBrowser({ threadRef, loaded }: { threadRef: ScopedThreadRef; loaded: boolean }) {
  const gt = useGT();
  usePreviewSession(threadRef);
  return (
    <div role="status" className="m-auto p-8 text-center text-sm text-muted-foreground">
      {loaded ? gt`This browser session is no longer available.` : gt`Connecting…`}
    </div>
  );
}

export function PreviewPanel(props: PreviewPanelProps) {
  const { mode, threadRef, tabId, configuredUrls, visible, onSendAnnotation } = props;
  const available = usePreviewAvailable(threadRef.environmentId);
  const gt = useGT();
  const view = useOwnerWindow();
  const canOperatePreview = useEnvironmentScope(threadRef.environmentId, AuthPreviewOperateScope);
  const state = useThreadPreviewState(mode === "center" && canOperatePreview ? threadRef : null);
  // a missing center session must never fall back to a new page or the active side tab
  const content =
    !canOperatePreview || !available ? (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="max-w-sm text-sm text-muted-foreground">
          {canOperatePreview
            ? gt`Preview is only available in the ${{ app: APP_BASE_NAME }} desktop app.`
            : gt`Pair this client again with preview access to control browser previews.`}
        </p>
      </div>
    ) : props.mode === "center" && !state.sessions[props.tabId] ? (
      <MissingBrowser threadRef={threadRef} loaded={state.listLoaded} />
    ) : (
      <PreviewView
        threadRef={threadRef}
        {...(tabId !== undefined ? { tabId } : {})}
        configuredUrls={configuredUrls}
        visible={visible}
        {...(onSendAnnotation ? { onSendAnnotation } : {})}
      />
    );
  if (props.mode === "center") {
    const returnLabel = gt`Return browser to right panel`;
    return (
      <PreviewPanelShell
        mode="embedded"
        workspaceArea={visible}
        workspaceLabel={gt`Browser`}
        workspaceFocusKey={`browser:${scopedThreadKey(threadRef)}:${tabId}`}
        onMouseDown={preventThumbButtonFocus}
        onMouseUp={(event) =>
          takeThumbButtonNavigation(event, (action) => dispatchPreviewAction(action, view))
        }
      >
        <div className="relative flex min-h-0 flex-1 flex-col [&_[data-surface-subheader]]:pr-10">
          {content}
          <div className="absolute top-0 right-2 flex h-10 items-center">
            <SharedTooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={returnLabel}
                  onClick={props.onReturnToPanel}
                />
              }
              label={returnLabel}
              side="bottom"
            >
              <PanelRight />
            </SharedTooltipTrigger>
          </div>
        </div>
      </PreviewPanelShell>
    );
  }

  return <PreviewPanelShell mode={props.mode}>{content}</PreviewPanelShell>;
}

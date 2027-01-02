// apps/web/src/fincke/ChildPreviewView.tsx
// one subagent's browser tab, shown in place inside its parent's panel

import { previewStreamDownloadUrl } from "@456code/client-runtime/preview/server-browser-stream";
import { formatSubagentDisplayTitle } from "@456code/client-runtime/state/subagent-display";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { PreviewSessionSnapshot } from "@456code/contracts/preview";
import { previewPdfAssetUrl } from "@456code/shared/preview";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, Var } from "gt-react";
import { ArrowLeftIcon, XIcon } from "lucide-react";
import { type ReactNode, type RefObject, useRef } from "react";

import { APP_BASE_NAME } from "../branding";
import { BrowserSurfaceSlot } from "../browser/BrowserSurfaceSlot";
import { useRendersServerTabNatively } from "../browser/previewRuntime";
import { previewRuntimeTabId } from "../browser/previewRuntimeTabId";
import { type ServerBrowserHandle, ServerBrowserSurface } from "../browser/ServerBrowserSurface";
import { previewBridge } from "../components/preview/previewBridge";
import { PreviewFileNotShown, PreviewUnreachable } from "../components/preview/PreviewUnreachable";
import { usePreviewSession } from "../components/preview/usePreviewSession";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { cn } from "../lib/utils";
import { ensureLocalApi } from "../localApi";
import {
  selectThreadPreviewMiniPlayer,
  usePreviewMiniPlayerStore,
} from "../previewMiniPlayerStore";
import { previewNavStatus, useThreadPreviewState } from "../previewStateStore";
import { useRightPanelStore } from "../rightPanelStore";
import { useEnvironmentHttpBaseUrl } from "../state/environments";
import { previewEnvironment } from "../state/preview";
import { usePreviewStreamAccess } from "../state/previewStream";
import { useAtomCommand } from "../state/use-atom-command";
import { textDirection } from "../textDirection";
import { PreviewNeedsYouStrip } from "./PreviewNeedsYouStrip";
import { usePreviewTabCommand } from "./usePreviewTabCommand";

export interface ChildPreviewViewProps {
  /** The thread whose panel this is. */
  readonly parentRef: ScopedThreadRef;
  /** The subagent that owns the tab. */
  readonly childRef: ScopedThreadRef;
  readonly childTitle: string | null;
  readonly tab: PreviewSessionSnapshot;
  /** False while the panel is hidden or another surface is in front, so nothing streams. */
  readonly visible: boolean;
  readonly onBack: () => void;
}

type PageProps = Pick<ChildPreviewViewProps, "parentRef" | "childRef" | "tab" | "visible">;
type FailedNavStatus = Extract<PreviewSessionSnapshot["navStatus"], { _tag: "LoadFailed" }>;

export function ChildPreviewView(props: ChildPreviewViewProps) {
  const { parentRef, childRef, childTitle, tab, visible, onBack } = props;
  const native = useRendersServerTabNatively(childRef.environmentId, tab);
  const page = { parentRef, childRef, tab, visible };
  const surfaceRef = useRef<ServerBrowserHandle | null>(null);

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-testid="child-preview-view">
      <ChildPreviewHeader childRef={childRef} childTitle={childTitle} tab={tab} onBack={onBack} />
      {tab.needsHuman ? (
        <PreviewNeedsYouStrip
          threadRef={childRef}
          tabId={tab.tabId}
          needsHuman={tab.needsHuman}
          surfaceRef={surfaceRef}
        />
      ) : null}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {native ? (
          <>
            <ChildPreviewSync childRef={childRef} />
            <DesktopPage {...page} />
          </>
        ) : tab.runtime === "server" ? (
          <StreamedPage {...page} surfaceRef={surfaceRef} />
        ) : (
          <DesktopPage {...page} />
        )}
      </div>
    </div>
  );
}

/**
 * Lists the subagent's tabs under its own thread, which is what makes this window draw them.
 * Without it, a tab that has been quiet since the window loaded has no page to show.
 */
function ChildPreviewSync({ childRef }: { readonly childRef: ScopedThreadRef }) {
  usePreviewSession(childRef);
  return null;
}

function ChildPreviewHeader(
  props: Pick<ChildPreviewViewProps, "childRef" | "childTitle" | "tab" | "onBack">,
) {
  const { childRef, childTitle, tab, onBack } = props;
  const gt = useGT();
  const canClose = useAtomValue(previewEnvironment.close.permissionAtom(childRef.environmentId));
  const closePreview = useAtomCommand(previewEnvironment.close, {
    label: "subagent preview close",
    reportFailure: false,
  });
  const close = usePreviewTabCommand(
    () =>
      closePreview({
        environmentId: childRef.environmentId,
        input: { threadId: childRef.threadId, tabId: tab.tabId },
      }),
    gt`Unable to close the browser tab`,
  );

  const rawTitle = childTitle?.trim();
  const subagentTitle = rawTitle ? formatSubagentDisplayTitle(rawTitle) : gt`Subagent`;
  const pageTitle = tab.navStatus._tag === "Idle" ? "" : tab.navStatus.title.trim();
  const pageUrl = tab.navStatus._tag === "Idle" ? "" : tab.navStatus.url;
  const pageLabel = pageTitle || pageUrl || gt`Browser`;
  const backLabel = gt`Back to subagent tabs`;
  const closeLabel = gt`Close ${{ tab: pageLabel }}`;

  return (
    <div className="flex min-h-10 shrink-0 items-center gap-1.5 border-b border-border/60 px-2 py-1">
      <SharedTooltipTrigger
        render={<Button variant="ghost" size="icon-xs" aria-label={backLabel} onClick={onBack} />}
        label={backLabel}
        side="bottom"
      >
        <ArrowLeftIcon />
      </SharedTooltipTrigger>
      <div className="flex min-w-0 flex-1 flex-col">
        <span
          className="truncate text-xs font-medium text-foreground"
          dir={textDirection(subagentTitle)}
        >
          {subagentTitle}
        </span>
        <span
          className="truncate text-xs text-muted-foreground"
          dir={pageTitle || !pageUrl ? textDirection(pageLabel) : "ltr"}
        >
          {pageLabel}
        </span>
      </div>
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={closeLabel}
            disabled={!canClose || close.pending}
            onClick={() => void close.start()}
          />
        }
        label={gt`Close tab`}
        side="bottom"
      >
        <XIcon />
      </SharedTooltipTrigger>
    </div>
  );
}

function StreamedPage({
  parentRef,
  childRef,
  tab,
  visible,
  surfaceRef,
}: PageProps & { readonly surfaceRef: RefObject<ServerBrowserHandle | null> }) {
  const httpBaseUrl = useEnvironmentHttpBaseUrl(childRef.environmentId);
  const { navStatus } = tab;
  const failed = navStatus._tag === "LoadFailed" ? navStatus : null;

  return (
    <>
      <div className={cn("absolute inset-0", failed && "invisible")}>
        <ServerBrowserSurface
          ref={surfaceRef}
          environmentId={childRef.environmentId}
          threadId={childRef.threadId}
          tabId={tab.tabId}
          pdfUrl={
            navStatus._tag === "Success" ? previewPdfAssetUrl(navStatus.url, httpBaseUrl) : null
          }
          visible={visible}
          onPopup={(tabId) =>
            useRightPanelStore
              .getState()
              .selectSubagentTab(parentRef, { threadId: childRef.threadId, tabId })
          }
          className="size-full"
        />
      </div>
      {failed ? (
        <FailedPage
          childRef={childRef}
          tabId={tab.tabId}
          failed={failed}
          onReload={() => surfaceRef.current?.reload()}
        />
      ) : null}
    </>
  );
}

function DesktopPage({ parentRef, childRef, tab, visible }: PageProps) {
  const { serverEpoch, sessions, desktopByTabId } = useThreadPreviewState(childRef);
  const overlay = desktopByTabId[tab.tabId] ?? null;
  const floating = usePreviewMiniPlayerStore((state) => {
    const source = selectThreadPreviewMiniPlayer(state.byThreadKey, parentRef)?.source;
    return (
      source?.kind === "browser" &&
      source.threadId === childRef.threadId &&
      source.tabId === tab.tabId
    );
  });

  if (!previewBridge) {
    return (
      <PageNote>
        <T>
          This tab is open in the <Var>{APP_BASE_NAME}</Var> desktop app.
        </T>
      </PageNote>
    );
  }
  if (tab.runtime !== "server" && !sessions[tab.tabId]) {
    return (
      <PageNote>
        <T>This tab is open in another window or on another device.</T>
      </PageNote>
    );
  }
  if (floating) {
    return (
      <PageNote
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => usePreviewMiniPlayerStore.getState().close(parentRef)}
          >
            <T>Show it here</T>
          </Button>
        }
      >
        <T>This tab is floating over the chat.</T>
      </PageNote>
    );
  }

  const runtimeTabId = previewRuntimeTabId(childRef, serverEpoch, tab.tabId);
  const navStatus = previewNavStatus(tab, overlay);
  const failed = navStatus._tag === "LoadFailed" ? navStatus : null;
  const attached = overlay?.hasWebContents === true;
  return (
    <>
      <BrowserSurfaceSlot
        key={runtimeTabId}
        tabId={runtimeTabId}
        visible={visible && attached && !failed}
        className="absolute inset-0"
      />
      {failed ? (
        <FailedPage
          childRef={childRef}
          tabId={tab.tabId}
          failed={failed}
          onReload={() => void previewBridge?.refresh(runtimeTabId)}
        />
      ) : attached ? null : (
        <div
          role="status"
          className="pointer-events-none absolute inset-0 flex items-center justify-center bg-muted text-xs text-muted-foreground"
        >
          <T>Reconnecting preview…</T>
        </div>
      )}
    </>
  );
}

function FailedPage(props: {
  readonly childRef: ScopedThreadRef;
  readonly tabId: string;
  readonly failed: FailedNavStatus;
  readonly onReload: () => void;
}) {
  const { childRef, tabId, failed, onReload } = props;
  const access = usePreviewStreamAccess(childRef.environmentId);
  const { download } = failed;
  return (
    <div className="absolute inset-0 z-10 bg-background">
      {download ? (
        <PreviewFileNotShown
          url={failed.url}
          fileName={download.fileName}
          downloadUrl={
            access
              ? previewStreamDownloadUrl(
                  { access, threadId: childRef.threadId, tabId },
                  download.id,
                )
              : null
          }
          onOpen={() =>
            void ensureLocalApi()
              .shell.openExternal(failed.url)
              .catch(() => undefined)
          }
        />
      ) : (
        <PreviewUnreachable
          url={failed.url}
          code={failed.code}
          description={failed.description}
          onReload={onReload}
        />
      )}
    </div>
  );
}

function PageNote({
  children,
  action,
}: {
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="max-w-sm text-sm text-muted-foreground">{children}</p>
      {action}
    </div>
  );
}

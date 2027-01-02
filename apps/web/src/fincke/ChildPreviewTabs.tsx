// apps/web/src/fincke/ChildPreviewTabs.tsx
// lists direct subagents' open browser tabs inside the parent's right panel

import { thrownErrorMessage } from "@456code/client-runtime/errors";
import type { SubagentPreviewGroup } from "@456code/client-runtime/state/preview";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { formatSubagentDisplayTitle } from "@456code/client-runtime/state/subagent-display";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { PreviewSessionSnapshot } from "@456code/contracts/preview";
import { parseUrl } from "@456code/shared/url";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages } from "gt-react";
import { Globe } from "lucide-react";
import { useId, useRef, useState } from "react";

import { PreviewFaviconIcon } from "../components/preview/PreviewFaviconIcon";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "../components/ui/empty";
import { ScrollArea } from "../components/ui/scroll-area";
import { toastManager } from "../components/ui/toast";
import { cn } from "../lib/utils";
import { type SubagentTabsSurface, useRightPanelStore } from "../rightPanelStore";
import { previewEnvironment } from "../state/preview";
import { subagentPreviewsAtom } from "../state/subagentPreviews";
import { useAtomCommand } from "../state/use-atom-command";
import { textDirection } from "../textDirection";
import { ChildPreviewView } from "./ChildPreviewView";

export interface SubagentPreviewSurfaceProps {
  readonly threadRef: ScopedThreadRef;
  readonly surface: SubagentTabsSurface;
  readonly visible: boolean;
}

function formatPreviewUrlLabel(url: string): string {
  const parsed = parseUrl(url);
  if (parsed === null || parsed.host.length === 0) return url;
  const path = parsed.pathname === "/" ? "" : parsed.pathname;
  return `${parsed.host}${path}${parsed.search}${parsed.hash}`;
}

export function SubagentPreviewSurface({
  threadRef,
  surface,
  visible,
}: SubagentPreviewSurfaceProps) {
  const previews = useAtomValue(subagentPreviewsAtom(threadRef));
  const canClose = useAtomValue(previewEnvironment.close.permissionAtom(threadRef.environmentId));
  const canDismiss = useAtomValue(
    previewEnvironment.dismissNeedsHuman.permissionAtom(threadRef.environmentId),
  );

  const selected = surface.selected;
  const selectedGroup =
    selected === undefined
      ? null
      : (previews.groups.find((group) => group.threadRef.threadId === selected.threadId) ?? null);
  const selectedTab = selectedGroup?.tabs.find((tab) => tab.tabId === selected?.tabId) ?? null;

  if (selectedGroup !== null && selectedTab !== null) {
    return (
      <ChildPreviewView
        key={`${selectedGroup.threadRef.threadId}:${selectedTab.tabId}`}
        parentRef={threadRef}
        childRef={selectedGroup.threadRef}
        childTitle={selectedGroup.title}
        tab={selectedTab}
        visible={visible}
        onBack={() => useRightPanelStore.getState().selectSubagentTab(threadRef, null)}
      />
    );
  }

  if (!previews.loaded && previews.groups.length === 0) {
    return (
      <div
        role="status"
        className="flex h-full flex-col items-center justify-center p-6 text-center text-xs text-muted-foreground"
      >
        <T>Loading…</T>
      </div>
    );
  }

  if (previews.groups.length === 0) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <Empty size="compact">
          <EmptyMedia variant="icon">
            <Globe aria-hidden />
          </EmptyMedia>
          <EmptyHeader>
            <EmptyTitle>
              <T>No subagent tabs open</T>
            </EmptyTitle>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  return (
    <div data-testid="subagent-preview-tabs" className="flex h-full min-h-0 flex-col bg-background">
      <ScrollArea scrollFade className="min-h-0 flex-1">
        <div className="flex flex-col gap-4 p-3">
          {previews.groups.map((group) => (
            <SubagentPreviewGroupSection
              key={group.threadRef.threadId}
              parentRef={threadRef}
              group={group}
              canClose={canClose}
              canDismiss={canDismiss}
            />
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

function SubagentPreviewGroupSection(props: {
  readonly parentRef: ScopedThreadRef;
  readonly group: SubagentPreviewGroup;
  readonly canClose: boolean;
  readonly canDismiss: boolean;
}) {
  const { parentRef, group, canClose, canDismiss } = props;
  const gt = useGT();
  const headingId = useId();
  const rawTitle = group.title?.trim();
  const groupTitle = rawTitle ? formatSubagentDisplayTitle(rawTitle) : gt`Subagent`;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1.5">
      <h2
        id={headingId}
        dir={textDirection(groupTitle)}
        className="truncate px-1 text-xs font-medium text-muted-foreground"
      >
        {groupTitle}
      </h2>
      <ul className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-background">
        {group.tabs.map((tab) => (
          <SubagentPreviewTabRow
            key={tab.tabId}
            parentRef={parentRef}
            childRef={group.threadRef}
            tab={tab}
            canClose={canClose}
            canDismiss={canDismiss}
          />
        ))}
      </ul>
    </section>
  );
}

function SubagentPreviewTabRow(props: {
  readonly parentRef: ScopedThreadRef;
  readonly childRef: ScopedThreadRef;
  readonly tab: PreviewSessionSnapshot;
  readonly canClose: boolean;
  readonly canDismiss: boolean;
}) {
  const { parentRef, childRef, tab, canClose, canDismiss } = props;
  const gt = useGT();
  const messages = useMessages();
  const closePreview = useAtomCommand(previewEnvironment.close, {
    label: "subagent preview close",
    reportFailure: false,
  });
  const dismissNeedsHuman = useAtomCommand(previewEnvironment.dismissNeedsHuman, {
    label: "subagent preview dismiss needs human",
    reportFailure: false,
  });
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  const url = tab.navStatus._tag === "Idle" ? null : tab.navStatus.url;
  const rawTitle = tab.navStatus._tag === "Idle" ? "" : tab.navStatus.title.trim();
  const urlLabel = url !== null ? formatPreviewUrlLabel(url) : null;
  const fallbackLabel = gt`Browser`;
  const primaryLabel = rawTitle || urlLabel || fallbackLabel;
  const secondaryUrl = rawTitle && urlLabel && rawTitle !== urlLabel ? urlLabel : null;
  const needsHuman = tab.needsHuman;

  const handleView = () => {
    useRightPanelStore
      .getState()
      .selectSubagentTab(parentRef, { threadId: childRef.threadId, tabId: tab.tabId });
  };

  const handleClose = async () => {
    if (pendingRef.current || !canClose) return;
    pendingRef.current = true;
    setPending(true);
    const result = await closePreview({
      environmentId: childRef.environmentId,
      input: { threadId: childRef.threadId, tabId: tab.tabId },
    });
    pendingRef.current = false;
    setPending(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Unable to close the browser tab`,
        description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
      });
    }
  };

  const handleDismiss = async () => {
    if (pendingRef.current || !canDismiss || needsHuman === undefined) return;
    pendingRef.current = true;
    setPending(true);
    const result = await dismissNeedsHuman({
      environmentId: childRef.environmentId,
      input: {
        threadId: childRef.threadId,
        tabId: tab.tabId,
        markedAt: needsHuman.markedAt,
      },
    });
    pendingRef.current = false;
    setPending(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Unable to clear the waiting state`,
        description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
      });
    }
  };

  const viewButton = (
    <Button
      variant={needsHuman !== undefined ? "warning-outline" : "outline"}
      size="xs"
      aria-label={gt`View ${{ tab: primaryLabel }}`}
      onClick={handleView}
    >
      <T context="verb, view a browser tab">View</T>
    </Button>
  );

  const doneButton =
    needsHuman !== undefined ? (
      <Button
        variant="outline"
        size="xs"
        aria-label={gt`Done with ${{ tab: primaryLabel }}`}
        disabled={!canDismiss || pending}
        onClick={() => void handleDismiss()}
      >
        <T context="button, finish a browser task">Done</T>
      </Button>
    ) : null;

  const closeButton = (
    <Button
      variant="ghost-muted"
      size="xs"
      aria-label={gt`Close ${{ tab: primaryLabel }}`}
      disabled={!canClose || pending}
      onClick={() => void handleClose()}
    >
      <T>Close</T>
    </Button>
  );

  return (
    <li
      className={cn(
        "flex flex-col gap-2 px-3 py-2.5",
        needsHuman !== undefined && "bg-warning-surface",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <div className="flex min-w-36 flex-1 items-center gap-2.5">
          <PreviewFaviconIcon threadRef={childRef} url={url ?? ""} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span
              className="truncate text-sm font-medium text-foreground"
              dir={rawTitle ? textDirection(rawTitle) : urlLabel ? "ltr" : undefined}
            >
              {primaryLabel}
            </span>
            {secondaryUrl ? (
              <span dir="ltr" className="truncate text-xs text-muted-foreground">
                {secondaryUrl}
              </span>
            ) : null}
          </div>
        </div>
        {needsHuman === undefined ? (
          <div className="ms-auto flex shrink-0 items-center gap-1">
            {viewButton}
            {closeButton}
          </div>
        ) : null}
      </div>
      {needsHuman !== undefined ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-1">
            <div className="flex items-center">
              <Badge variant="warning" size="sm">
                <T>Needs you</T>
              </Badge>
            </div>
            <p dir="auto" className="min-w-0 text-xs wrap-anywhere text-warning-foreground">
              {needsHuman.reason}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {viewButton}
            {doneButton}
            {closeButton}
          </div>
        </div>
      ) : null}
    </li>
  );
}

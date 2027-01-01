// apps/web/src/fincke/center-sessions.ts
// keeps a live tool attached to one presentation in its owning workspace
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { useLayoutEffect } from "react";
import { readThreadPreviewState, setActivePreviewTab } from "../previewStateStore";
import { moveBrowserOutOfPanel, returnBrowserToPanel } from "../rightPanelStore";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { type MiddleResource, onMiddleResourceClosed, useMiddleTabsStore } from "./middle-tabs";
import { middleResourceThreadRef } from "./middle-resource-owner";

export function centeredBrowserIds(thread: ScopedThreadRef) {
  const ids = new Set<string>();
  for (const { target } of useMiddleTabsStore.getState().tabs) {
    if (!("resource" in target) || target.resource.kind !== "browser") continue;
    const owner = middleResourceThreadRef(target);
    if (owner?.environmentId === thread.environmentId && owner.threadId === thread.threadId) {
      ids.add(target.resource.resourceId);
    }
  }
  return ids;
}

export function useReturnClosedBrowsers() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- all close paths, including close others, publish to the window's tab history
  useLayoutEffect(
    () =>
      onMiddleResourceClosed((target) => {
        if (target.resource.kind !== "browser") return;
        const owner = middleResourceThreadRef(target);
        if (!owner) return;
        const id = target.resource.resourceId;
        const state = readThreadPreviewState(owner);
        if (!state.sessions[id] || state.closingTabIds.has(id)) return;
        setActivePreviewTab(owner, id);
        returnBrowserToPanel(owner, id);
      }),
    [],
  );
}

export function useCenterSession(
  thread: ScopedThreadRef | null,
  resource: MiddleResource | null,
  beside: boolean,
  panelBrowserId: string | null,
) {
  const browserId = resource?.kind === "browser" ? resource.resourceId : null;
  const terminalId = resource?.kind === "terminal" ? resource.resourceId : null;
  const environmentId = thread?.environmentId;
  const threadId = thread?.threadId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize history navigation with the existing panel and terminal session stores
  useLayoutEffect(() => {
    if (!environmentId || !threadId) return;
    const ref = { environmentId, threadId };
    if (browserId) {
      if (!panelBrowserId || panelBrowserId === browserId)
        moveBrowserOutOfPanel(ref, browserId, beside);
      setActivePreviewTab(ref, browserId);
    }
  }, [environmentId, threadId, browserId, beside, panelBrowserId]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- select an existing session once on entry, never launch a shell on restore
  useLayoutEffect(() => {
    if (environmentId && threadId && terminalId) {
      useTerminalUiStateStore.getState().setActiveTerminal({ environmentId, threadId }, terminalId);
    }
  }, [environmentId, threadId, terminalId]);
}

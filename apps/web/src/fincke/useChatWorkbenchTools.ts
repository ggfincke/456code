// apps/web/src/fincke/useChatWorkbenchTools.ts
// offers the open chat's files, terminal, browser, device & map to the icon strip
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { useGT } from "gt-react";

import {
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "../rightPanelStore";
import { usePublishWorkbenchTools, type WorkbenchTool } from "./workbench-tools";

interface ChatWorkbenchTools {
  /** False for a side chat, a pop-out or a chat kept alive behind a page. */
  readonly foreground: boolean;
  readonly threadRef: ScopedThreadRef | null;
  readonly shown: RightPanelSurface | null;
  readonly hasProject: boolean;
  readonly canOperateTerminal: boolean;
  readonly terminalOpen: boolean;
  readonly browserAvailable: boolean;
  readonly openMap: (() => void) | undefined;
  readonly openFiles: () => void;
  readonly openTerminal: () => void;
  readonly toggleBrowser: () => void;
  readonly openDevice: () => void;
  readonly activate: (surface: RightPanelSurface) => void;
  readonly close: () => void;
}

const NO_TOOLS: readonly WorkbenchTool[] = [];

/** The first press brings the newest tab of that kind to the front, the next one closes it. */
export function useChatWorkbenchTools(chat: ChatWorkbenchTools): void {
  const gt = useGT();
  const { threadRef, shown } = chat;
  const panelTool = (
    id: WorkbenchTool["id"],
    kinds: readonly RightPanelSurface["kind"][],
    disabledReason: string | null,
    open: () => void,
  ): WorkbenchTool => {
    const active = shown !== null && kinds.includes(shown.kind);
    return {
      id,
      active,
      disabledReason,
      run: () => {
        if (active) return chat.close();
        if (threadRef === null) return;
        const { surfaces } = selectThreadRightPanelState(
          useRightPanelStore.getState().byThreadKey,
          threadRef,
        );
        const existing = surfaces.findLast((surface) => kinds.includes(surface.kind));
        if (existing) chat.activate(existing);
        else open();
      },
    };
  };
  const needsProject = chat.hasProject ? null : gt`Available when a project is open.`;
  const rightTerminalActive = shown?.kind === "terminal";
  const tools: readonly WorkbenchTool[] = [
    panelTool("files", ["files", "file"], needsProject, chat.openFiles),
    {
      id: "terminal",
      active: chat.terminalOpen || rightTerminalActive,
      disabledReason:
        needsProject ??
        (chat.canOperateTerminal ? null : gt`You can't use terminals on this host.`),
      run: () => {
        if (chat.terminalOpen) return chat.openTerminal();
        if (rightTerminalActive) return chat.close();
        if (threadRef !== null) {
          const { surfaces } = selectThreadRightPanelState(
            useRightPanelStore.getState().byThreadKey,
            threadRef,
          );
          const existing = surfaces.findLast((surface) => surface.kind === "terminal");
          if (existing) return chat.activate(existing);
        }
        chat.openTerminal();
      },
    },
    {
      id: "browser",
      active: shown?.kind === "preview",
      disabledReason: chat.browserAvailable ? null : gt`Only available in the desktop app.`,
      run: () => {
        if (shown?.kind === "preview") return chat.close();
        chat.toggleBrowser();
      },
    },
    panelTool(
      "device",
      ["device"],
      threadRef === null ? gt`Available from a thread.` : null,
      chat.openDevice,
    ),
    ...(chat.openMap ? [panelTool("map", ["cartographer-map"], null, chat.openMap)] : []),
  ];
  usePublishWorkbenchTools(chat.foreground ? tools : NO_TOOLS);
}

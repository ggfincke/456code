// apps/web/src/fincke/AppRoutePage.tsx
// covers a mounted thread while a workspace page owns focus
import { useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { getCommandPaletteOpener } from "../commandPaletteStore";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "../components/chat/composerFocusRedirect";
import { getAppModalReturnHref, useCloseAppModal } from "../components/sidebar/mainAppLocation";
import { Button } from "../components/ui/button";
import { closeOpenPopups } from "../components/ui/open-popups";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarInset } from "../components/ui/sidebar";
import {
  markWorkspaceReturn,
  requestWorkspaceContentFocus,
  requestWorkspaceFocus,
} from "../lib/workspaceFocus";
import { isInsideKeybindingCapture, registerCommands } from "../shortcuts/dispatcher";

const PAGE_SELECTOR = "main[data-app-modal], [data-sidebar-page-slot]";

// closing steps back through history, so a second close before the page leaves goes too far
const CLOSE_SETTLE_MS = 1_000;
let closeStartedAt = Number.NEGATIVE_INFINITY;

function claimClose() {
  const now = performance.now();
  if (now - closeStartedAt < CLOSE_SETTLE_MS) return false;
  closeStartedAt = now;
  return true;
}

function releaseClose() {
  closeStartedAt = Number.NEGATIVE_INFINITY;
}

function blurPageField() {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused.closest(PAGE_SELECTOR)) focused.blur();
}

function restoreFocus(opener: HTMLElement | null) {
  if (opener?.isConnected && opener !== document.body) {
    opener.focus({ preventScroll: true });
    if (document.activeElement === opener) return;
    const area = opener.closest<HTMLElement>("[data-workspace-area]")?.dataset.workspaceArea;
    if (area) return requestWorkspaceFocus({ area });
  }
  requestWorkspaceContentFocus();
}

export function useClosePage() {
  const close = useCloseAppModal();
  return () => {
    if (!claimClose()) return;
    blurPageField();
    void close();
  };
}

function registerPageEscape(close: () => void) {
  return registerCommands(
    {},
    {
      observe(event, consumed) {
        if (
          consumed ||
          event.key !== "Escape" ||
          event.repeat ||
          event.isComposing ||
          event.keyCode === 229
        )
          return;
        const target = event.target;
        if (
          !(target instanceof Element) ||
          (target !== document.body && !target.closest(PAGE_SELECTOR)) ||
          isInsideKeybindingCapture(target) ||
          target.closest(
            '[role="dialog"], [role="alertdialog"], [role="menu"], [role="combobox"][aria-expanded="true"]',
          ) ||
          document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR)
        )
          return;
        event.preventDefault();
        close();
      },
    },
  );
}

export function AppRoutePage({ label, children }: { label: string; children: ReactNode }) {
  const router = useRouter();
  const page = useRef<HTMLElement>(null);
  const close = useClosePage();
  const [opener] = useState(
    () =>
      getCommandPaletteOpener() ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- move focus before paint and restore it after the returning thread loses inert
  useLayoutEffect(() => {
    const returnHref = getAppModalReturnHref();
    const surface = page.current;
    releaseClose();
    closeOpenPopups();
    // a linked setting takes focus as it mounts, before this runs
    if (!surface?.contains(document.activeElement)) surface?.focus({ preventScroll: true });
    return () => {
      // a notification can take the user straight to a different thread
      if (router.state.location.href !== returnHref) return;
      markWorkspaceReturn();
      queueMicrotask(() => {
        if (!surface?.isConnected) restoreFocus(opener);
      });
    };
  }, [router, opener]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- back can unmount a field before react delivers its blur
  useLayoutEffect(
    () =>
      router.subscribe("onBeforeLoad", ({ pathChanged, fromLocation, toLocation }) => {
        if (pathChanged || fromLocation?.searchStr !== toLocation.searchStr) blurPageField();
      }),
    [router],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- escape belongs to inner controls and portalled layers first
  useLayoutEffect(() => registerPageEscape(close), [close]);

  return (
    <SidebarInset
      ref={page}
      aria-label={label}
      data-app-modal=""
      tabIndex={-1}
      className="absolute inset-0 z-50 min-h-0 overflow-hidden [-webkit-app-region:no-drag]"
    >
      {children}
    </SidebarInset>
  );
}

export function AppRoutePageClose() {
  const gt = useGT();
  const close = useClosePage();
  return (
    <SharedTooltipTrigger
      render={<Button size="icon-sm" variant="ghost" aria-label={gt`Close`} onClick={close} />}
      label={<T>Close (Esc)</T>}
      side="bottom"
    >
      <XIcon />
    </SharedTooltipTrigger>
  );
}

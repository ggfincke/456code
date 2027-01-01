import { thrownErrorMessage } from "@456code/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
import {
  scopeProjectRef,
  scopedThreadKey,
  scopeThreadRef,
} from "@456code/client-runtime/environment";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { OrchestrationV2ThreadFamily } from "@456code/contracts/orchestrationV2";
import { linkOptions, useNavigate, useParams, useRouter } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useMessages, useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { useClosedViewStore } from "../closedViewStore";
import { useComposerDraftStore } from "../composerDraftStore";
import { environmentCatalog } from "../connection/catalog";
import { shownPanelStateFor } from "../fincke/details-placement";
import { useMiddleTabsStore } from "../fincke/middle-tabs";
import { useMiddleTabActions } from "../fincke/use-middle-tabs";
import { effectiveShortcutsForCommand, resolveShortcutCommand } from "../keybindings";
import { isEditableFocused } from "../lib/editableFocus";
import { onNavigationBlocked } from "../lib/navigationBlockers";
import { isPreviewFocused } from "../lib/previewFocus";
import { isTerminalFocused } from "../lib/terminalFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import {
  planNextReopen,
  issuesSearchForRestore,
  pullRequestsSearchForRestore,
  reopenClosedView,
} from "../reopenClosedView";
import {
  isRightPanelOpen,
  ISSUES_PANEL_REF,
  PULL_REQUESTS_PANEL_REF,
  selectActiveRightPanel,
  selectSelectedRightPanelSurface,
  selectThreadPanelOpen,
  useRightPanelStore,
} from "../rightPanelStore";
import { blockConfirmationShortcut } from "../shortcuts/dispatcher";
import { serverEnvironment } from "../state/server";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readPagePanelRef } from "../state/pagePanel";
import { readProject, readThreadShell } from "../state/entities";
import { previewEnvironment } from "../state/preview";
import { primaryServerKeybindingsAtom } from "../state/server";
import { environmentShell } from "../state/shell";
import { threadFamilies } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import {
  buildDraftThreadRouteParams,
  buildThreadRouteParams,
  resolveThreadRouteTarget,
} from "../threadRoutes";
import { threadPopoutWindow } from "../threadPopoutStore";
import { toastManager } from "./ui/toast";
import { readIssueListPreferences } from "./issue/issueListPreferences";
import { readPullRequestListPreferences } from "./pullRequest/pullRequestListPreferences";

declare module "@tanstack/react-router" {
  interface HistoryState {
    reopenedViewId?: string;
  }
}

const PREVIEW_FORWARDED_COMMANDS = [
  "workspace.focusNext",
  "workspace.focusPrevious",
  "sidebar.toggle",
  "sidebar.toggleView",
  "rightPanel.toggle",
  "rightPanel.toggleMaximized",
  "rightPanel.new",
  "rightPanel.close",
  "threadPanel.toggle",
  "thread.copyReference",
  "preview.focusUrl",
  "preview.zoomIn",
  "preview.zoomOut",
  "preview.resetZoom",
  "preview.find",
] as const;

const isGlobalPullRequests = (ref: ScopedThreadRef) =>
  scopedThreadKey(ref) === scopedThreadKey(PULL_REQUESTS_PANEL_REF);
const isGlobalIssues = (ref: ScopedThreadRef) =>
  scopedThreadKey(ref) === scopedThreadKey(ISSUES_PANEL_REF);

/** The thread's family, which has rows the shell leaves out, or null when it does not arrive. */
const readThreadFamily = (ref: ScopedThreadRef) =>
  Effect.runPromise(
    AtomRegistry.getResult(
      appAtomRegistry,
      threadFamilies.familyAtom(ref.environmentId, ref.threadId),
      { suspendOnWaiting: true },
    ).pipe(
      Effect.timeout("5 seconds"),
      Effect.orElseSucceed(() => null),
    ),
  );

type OwnerFamilies = ReadonlyMap<string, OrchestrationV2ThreadFamily | null>;
const familyRow = (families: OwnerFamilies, ref: ScopedThreadRef) =>
  families.get(scopedThreadKey(ref))?.threads.find((row) => row.id === ref.threadId) ?? null;

export function ReopenClosedViewShortcut() {
  const m = useMessages();
  const gt = useGT();
  const navigate = useNavigate();
  const router = useRouter();
  const params = useParams({ strict: false });
  const target = resolveThreadRouteTarget(params);
  const draft = useComposerDraftStore((state) =>
    target?.kind === "draft" ? state.getDraftSession(target.draftId) : null,
  );
  const threadRef =
    target?.kind === "server"
      ? target.threadRef
      : draft
        ? (draft.promotedTo ?? scopeThreadRef(draft.environmentId, draft.threadId))
        : null;
  const terminalOpen = useTerminalUiStateStore(
    (state) =>
      selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef).terminalOpen,
  );
  const previewOpen = useRightPanelStore(
    (state) => selectActiveRightPanel(state.byThreadKey, threadRef) === "preview",
  );
  const readRightPanelOpen = useEffectEvent(() =>
    isRightPanelOpen(threadRef ?? readPagePanelRef(router.state.location.pathname)),
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const hasClosedView = useClosedViewStore((state) => state.entries.length > 0);
  const hasClosedTab = useMiddleTabsStore((state) => state.closed.length > 0);
  const hasHistory = hasClosedView || hasClosedTab;
  const { readNewestClosed, reopen: reopenTab } = useMiddleTabActions();
  const openPreview = useAtomCommand(previewEnvironment.open);
  const pending = useRef(Promise.resolve());
  type ReopenNavigation = { location: typeof router.history.location };
  const reopenNavigation = useRef<ReopenNavigation | null>(null);

  /** Plans from live state, limited to the history this press started with. */
  const planReopen = (requested: ReadonlySet<string>, ownerFamilies: OwnerFamilies) => {
    const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
    const drafts = useComposerDraftStore.getState();
    const entries = useClosedViewStore
      .getState()
      .entries.filter((entry) => requested.has(entry.id));
    return planNextReopen(entries, (entry) => {
      const ref = entry.threadRef;
      const panel = shownPanelStateFor(ref, threadPopoutWindow(ref) ?? window);
      if (isGlobalPullRequests(ref) || isGlobalIssues(ref)) {
        return {
          environmentKnown: true,
          catalogReady: true,
          ownerExists: true,
          sideChatExists: true,
          shellLive: true,
          panel,
        };
      }
      const shellLive =
        appAtomRegistry.get(environmentShell.stateValueAtom(ref.environmentId)).status === "live";
      return {
        environmentKnown: catalog.entries.has(ref.environmentId),
        catalogReady: catalog.isReady,
        ownerExists:
          readThreadShell(ref) !== null ||
          drafts.getDraftThreadByRef(ref) !== null ||
          // The shell leaves older settled threads out. An owner it does not list counts until
          // its family read, done before restoring, says whether the thread is there.
          (ownerFamilies.has(scopedThreadKey(ref))
            ? familyRow(ownerFamilies, ref) !== null
            : shellLive),
        sideChatExists:
          entry.kind !== "panel-tab" ||
          entry.surface.kind !== "thread" ||
          readThreadShell(scopeThreadRef(ref.environmentId, entry.surface.threadId)) !== null ||
          // The shell leaves idle subagents out, so one it does not list may still exist.
          appAtomRegistry.get(serverEnvironment.configValueAtom(ref.environmentId))
            ?.shellThreadFamilies === true,
        shellLive,
        panel,
        detailsPopupOpen: selectThreadPanelOpen(
          useRightPanelStore.getState().threadPanelVisibilityByThreadKey,
          ref,
          "popover",
        ),
      };
    });
  };

  /** Navigates to a reopened view, & lets presses still queued go on from there. */
  const followReopen = async (
    request: ReopenNavigation,
    reopenedViewId: string,
    go: (state: { reopenedViewId: string }) => Promise<void>,
  ) => {
    const { history } = router;
    // An allowing blocker can defer the commit. Only the reopen's first history hop extends the queue.
    const unsubscribe = history.subscribe(({ location, action }) => {
      if (location === request.location) return;
      unsubscribe();
      if (action.type === "PUSH" && location.state.reopenedViewId === reopenedViewId) {
        request.location = location;
      }
    });
    // TanStack leaves navigate pending when a history blocker declines the push.
    const canceled = Promise.withResolvers<void>();
    const unsubscribeBlocked = onNavigationBlocked(history, (state) => {
      if (state.reopenedViewId === reopenedViewId) canceled.resolve();
    });
    const openView = async () => go({ reopenedViewId });
    await Promise.race([openView(), canceled.promise]).finally(() => {
      unsubscribeBlocked();
      unsubscribe();
    });
  };

  const reopenNext = useEffectEvent(async (request: ReopenNavigation) => {
    const requested = new Set(useClosedViewStore.getState().entries.map((entry) => entry.id));
    const ownerFamilies = new Map<string, OrchestrationV2ThreadFamily | null>();
    let plan = planReopen(requested, ownerFamilies);
    const closedTab = readNewestClosed();
    const tabIsNewer = () =>
      closedTab !== null && closedTab.closedAt > (plan.restore?.closedAt ?? -1);
    while (plan.restore && !tabIsNewer()) {
      const restore = plan.restore;
      // Only an owner about to be restored that the shell does not list needs its family read.
      const ref = restore.threadRef;
      const key = scopedThreadKey(ref);
      if (
        isGlobalPullRequests(ref) ||
        isGlobalIssues(ref) ||
        ownerFamilies.has(key) ||
        readThreadShell(ref) !== null ||
        useComposerDraftStore.getState().getDraftThreadByRef(ref) !== null
      )
        break;
      ownerFamilies.set(key, await readThreadFamily(ref));
      plan = planReopen(requested, ownerFamilies);
    }
    const { drop, restore } = plan;
    for (const entry of drop) useClosedViewStore.getState().remove(entry.id);
    if (closedTab !== null && tabIsNewer()) {
      if (router.history.location !== request.location) return;
      const { tab } = closedTab;
      await followReopen(request, tab.key, (state) => reopenTab(tab, state));
      return;
    }
    if (!restore) {
      if ([...ownerFamilies.values()].includes(null)) {
        toastManager.add({ type: "error", title: gt`Could not reopen view` });
      }
      return;
    }
    const drafts = useComposerDraftStore.getState();
    const ref = restore.threadRef;
    const globalPullRequests = isGlobalPullRequests(ref);
    const globalIssues = isGlobalIssues(ref);
    const thread = globalPullRequests || globalIssues ? null : readThreadShell(ref);
    const owner = thread ?? drafts.getDraftThreadByRef(ref) ?? familyRow(ownerFamilies, ref);
    const project = owner ? readProject(scopeProjectRef(ref.environmentId, owner.projectId)) : null;
    if (!(await reopenClosedView(restore, { openPreview, workspaceAvailable: project !== null }))) {
      useClosedViewStore.getState().defer(restore.id);
      return;
    }
    useClosedViewStore.getState().remove(restore.id);
    if (router.history.location !== request.location) return;

    let destination;
    if (globalPullRequests || globalIssues) {
      const selected = selectSelectedRightPanelSurface(
        useRightPanelStore.getState().byThreadKey,
        ref,
      );
      destination = globalPullRequests
        ? linkOptions({
            to: "/pull-requests",
            search: pullRequestsSearchForRestore(readPullRequestListPreferences(), selected),
          })
        : linkOptions({
            to: "/issues",
            search: issuesSearchForRestore(readIssueListPreferences(), selected),
          });
    } else {
      const draftId = thread === null ? drafts.getDraftIdByRef(ref) : null;
      destination =
        draftId !== null
          ? linkOptions({ to: "/draft/$draftId", params: buildDraftThreadRouteParams(draftId) })
          : linkOptions({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
    }

    const { history } = router;
    if (router.buildLocation(destination).publicHref === history.location.href) {
      const { reopenedViewId } = history.location.state;
      await navigate({ ...destination, state: reopenedViewId ? { reopenedViewId } : {} });
      return;
    }

    await followReopen(request, restore.id, (state) => navigate({ ...destination, state }));
  });

  const enqueueReopen = useEffectEvent(() => {
    const location = router.history.location;
    const previous = reopenNavigation.current;
    const request = previous?.location === location ? previous : { location };
    reopenNavigation.current = request;
    pending.current = pending.current
      .then(() => reopenNext(request))
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: gt`Could not reopen view`,
          description: thrownErrorMessage(error, m) ?? String(error),
        });
      });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to window keydown and the desktop menu action for the reopen closed view shortcut
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        isCommandPaletteOpen() ||
        (useClosedViewStore.getState().entries.length === 0 &&
          useMiddleTabsStore.getState().closed.length === 0) ||
        (event.target instanceof HTMLElement && event.target.closest("[data-keybinding-capture]"))
      )
        return;
      const command = resolveShortcutCommand(event, keybindings, {
        matchCommand: (candidate) => candidate === "view.reopenClosed",
        readContext: () => ({
          terminalFocus: isTerminalFocused(),
          terminalOpen,
          previewFocus: isPreviewFocused(),
          previewOpen,
          rightPanelOpen: readRightPanelOpen(),
          editableFocus: isEditableFocused(event.target),
          modelPickerOpen: isModelPickerOpen(),
        }),
      });
      if (command !== "view.reopenClosed") return;
      if (blockConfirmationShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) enqueueReopen();
    };
    window.addEventListener("keydown", onKeyDown, true);
    const unsubscribe = window.desktopBridge?.onMenuAction((action) => {
      if (action === "view.reopenClosed" && !isCommandPaletteOpen()) enqueueReopen();
    });
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      unsubscribe?.();
    };
  }, [keybindings, previewOpen, terminalOpen]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers forwarded shortcut chords with the desktop preview bridge and clears them on cleanup
  useEffect(() => {
    const preview = window.desktopBridge?.preview;
    if (!preview) return;
    const options = {
      context: {
        previewFocus: true,
        previewOpen: true,
        rightPanelOpen: true,
        terminalFocus: false,
        terminalOpen,
        editableFocus: false,
        modelPickerOpen: false,
        isDesktop: true,
        isWeb: false,
      },
    };
    // Guest browser processes miss app keydown listeners; desktop forwards the chords as menu actions.
    const commands = [
      ...(hasHistory ? (["view.reopenClosed"] as const) : []),
      ...PREVIEW_FORWARDED_COMMANDS,
    ];
    void preview
      .setForwardedShortcuts(
        commands.flatMap((command) =>
          effectiveShortcutsForCommand(keybindings, command, options).map((shortcut) => ({
            command,
            shortcut,
          })),
        ),
      )
      .catch(() => undefined);
    return () => {
      void preview.setForwardedShortcuts([]).catch(() => undefined);
    };
  }, [hasHistory, keybindings, terminalOpen]);

  return null;
}

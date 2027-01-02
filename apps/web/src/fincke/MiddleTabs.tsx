// apps/web/src/fincke/MiddleTabs.tsx
// the window's open conversations, tools, pull requests & issues
import { useAtomValue } from "@effect/atom-react";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@456code/client-runtime/state/project-grouping";
import { resolveCheckoutBranch } from "@456code/client-runtime/checkout-branch";
import { scopeProjectRef } from "@456code/client-runtime/environment";
import { scratchProjectDefaultLabel } from "@456code/client-runtime/state/scratch-project-title";
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToHorizontalAxis } from "@dnd-kit/modifiers";
import { horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { VcsBranchStatus } from "@456code/contracts/git";
import { truncate } from "@456code/shared/String";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  FileDiffIcon,
  FileIcon,
  GlobeIcon,
  PinIcon,
  SquarePenIcon,
  TerminalIcon,
  XIcon,
} from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useShallow } from "zustand/react/shallow";

import { resolveBranchToolbarValue } from "../components/BranchToolbar.logic";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { IssueGlyph, issueStatePresentation } from "../components/issue/issuePresentation";
import {
  PULL_REQUEST_STATE_PRESENTATION,
  PullRequestGlyph,
} from "../components/pullRequest/pullRequestIcons";
import { draftPromptPreview } from "../components/sidebar/SidebarDraftBlock";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Button } from "../components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "../components/ui/menu";
import { useComposerDraftStore } from "../composerDraftStore";
import { environmentCatalog } from "../connection/catalog";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../contextMenuSource";
import { isElectron } from "../env";
import { useIsMobile } from "../hooks/useMediaQuery";
import { useClientSettings } from "../hooks/useSettings";
import { shortcutLabelForCommand } from "../keybindings";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { useProject, useProjects, useQuietThreadShell } from "../state/entities";
import { useEnvironmentQuerySelector } from "../state/query";
import { primaryServerKeybindingsAtom } from "../state/server";
import { vcsEnvironment } from "../state/vcs";
import { textDirection } from "../textDirection";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import {
  type MiddleTab,
  keepMiddleResource,
  middleResourceOf,
  useMiddleTabsStore,
} from "./middle-tabs";
import { projectHueStyle } from "./projectHue";
import { SIDEBAR_WAIT_LABELS, SidebarStatusGlyph } from "./SidebarStatusIcon";
import {
  useMiddleTabActions,
  useMiddleTabCloseKey,
  useMiddleTabs,
  useMiddleTabsSync,
} from "./use-middle-tabs";

const DRAG_MODIFIERS = [restrictToHorizontalAxis, restrictToFirstScrollableAncestor];
const ICON_CLASS = "size-3.5 shrink-0";

/** Mount once in the window's layout, also where no bar is drawn. */
export function MiddleTabsSync() {
  useMiddleTabsSync();
  useMiddleTabCloseKey();
  return null;
}

interface MiddleTabsSlots {
  /** The page's own buttons, at the right end. */
  readonly children?: ReactNode;
  /** Drawn in place of the active tab's title, for a page whose title is a menu or a rename field. */
  readonly activeTitle?: ReactNode;
  /** Id of the page under the bar, with `role="tabpanel"`. */
  readonly panelId?: string | undefined;
  readonly className?: string | undefined;
}

export function MiddleTabs(slots: MiddleTabsSlots) {
  const { tabs, closed, activeKey } = useMiddleTabs();
  const { select, close, closeOthers, closeToRight, reopen } = useMiddleTabActions();
  const move = useMiddleTabsStore((state) => state.move);
  return (
    <MiddleTabStrip
      {...slots}
      tabs={tabs}
      closed={closed}
      onReopen={(tab) => void reopen(tab, {})}
      activeKey={activeKey}
      onSelect={select}
      onClose={close}
      onCloseOthers={closeOthers}
      onCloseToRight={closeToRight}
      onMove={move}
    />
  );
}

/** The bar as a page's whole header. Phones have no bar, so there the page draws its own. */
export function MiddleTabsHeader({ className, ...slots }: MiddleTabsSlots) {
  const isMobile = useIsMobile();
  if (isMobile) return null;
  return (
    <header className={cn("shrink-0", isElectron && "drag-region")}>
      <MiddleTabs
        {...slots}
        className={cn(isElectron && "wco:pr-(--workspace-native-controls-inset)", className)}
      />
    </header>
  );
}

export interface MiddleTabStripProps extends MiddleTabsSlots {
  readonly tabs: ReadonlyArray<MiddleTab>;
  readonly closed: ReadonlyArray<MiddleTab>;
  readonly onReopen: (tab: MiddleTab) => void;
  readonly activeKey: string | null;
  readonly onSelect: (tab: MiddleTab) => void;
  /** Resolves once the tab is closed, which can take leaving its page first. */
  readonly onClose: (key: string) => Promise<void>;
  readonly onCloseOthers: (key: string) => Promise<void>;
  readonly onCloseToRight: (key: string) => Promise<void>;
  readonly onMove: (key: string, targetKey: string) => void;
}

function tabTitle(
  { target, look }: MiddleTab,
  name: string | undefined,
  draftPreview: string | undefined,
  gt: ReturnType<typeof useGT>,
): string {
  const resource = middleResourceOf(target);
  if (resource?.kind === "file")
    return resource.relativePath.split(/[\\/]/).at(-1) || resource.relativePath;
  if (resource?.kind === "browser") return gt`Browser`;
  if (resource?.kind === "terminal") return gt`Terminal`;
  if (resource?.kind === "diff") {
    const title = look.title ?? name;
    return title ? gt`Diff · ${{ title }}` : gt`Diff`;
  }
  switch (target.kind) {
    case "draft":
      if (draftPreview) return draftPreview;
      return name ? gt`Draft · ${{ name }}` : gt`New thread`;
    case "thread":
      return look.title || gt`Thread`;
    case "pull-request":
      return look.title || `${target.repository.split("/").at(-1)} #${target.number}`;
    case "issue":
      return look.title || `${target.scope.split("/").at(-1)} ${target.key}`;
  }
}

interface TabLabel {
  title: string;
  detail: string;
  /** `detail` without the folder, for the menu, whose rows show the branch instead. */
  place: string;
  projectId: string | undefined;
}

const DRAFT_TITLE_LIMIT = 80;

/** The first line of each draft by its tab's key. Never saved with the tabs. */
function useDraftPreviews(tabs: ReadonlyArray<MiddleTab>): ReadonlyMap<string, string> {
  const m = useMessages();
  const drafts = tabs.flatMap(({ key, target }) =>
    target.kind === "draft" && !middleResourceOf(target) ? [{ key, draftId: target.draftId }] : [],
  );
  const previews = useComposerDraftStore(
    useShallow((store) =>
      drafts.map(({ draftId }) => {
        const composer = store.getComposerDraft(draftId);
        return composer ? truncate(draftPromptPreview(composer, m), DRAFT_TITLE_LIMIT) : "";
      }),
    ),
  );
  return new Map(drafts.map(({ key }, index) => [key, previews[index] ?? ""]));
}

function useTabLabels(tabs: ReadonlyArray<MiddleTab>) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const draftPreviews = useDraftPreviews(tabs);
  return new Map(
    tabs.map((tab) => {
      const { target, look } = tab;
      const environmentId = "environmentId" in target ? target.environmentId : look.environmentId;
      const projectId = "projectId" in target ? target.projectId : look.projectId;
      const project = projects.find(
        (item) => item.id === projectId && item.environmentId === environmentId,
      );
      const name = project
        ? (scratchProjectDefaultLabel(project, m) ??
          (target.kind === "draft"
            ? resolveProjectDisplayTitle(project, projects, settings)
            : project.title))
        : undefined;
      const host = environmentId
        ? (catalog.entries.get(environmentId)?.target.label ?? environmentId)
        : undefined;
      const resource = middleResourceOf(target);
      const path =
        resource?.kind === "file"
          ? resource.relativePath
          : resource && resource.kind !== "diff"
            ? resource.resourceId
            : undefined;
      const describe = (folder?: string) =>
        [
          path,
          resource ? look.title : undefined,
          name,
          host,
          folder,
          "host" in target ? target.host : undefined,
        ]
          .filter(Boolean)
          .join(" · ");
      return [
        tab.key,
        {
          title: tabTitle(tab, name, draftPreviews.get(tab.key), gt),
          detail: describe(look.checkout ?? project?.workspaceRoot),
          place: describe(),
          projectId: project?.isScratch ? undefined : projectId,
        },
      ] as const;
    }),
  );
}

const NO_STATUS = { label: null, glyph: null, yieldsToClose: false };

function useTabStatus({ target, look }: MiddleTab, active: boolean) {
  const m = useMessages();
  const gt = useGT();
  if (middleResourceOf(target)) return NO_STATUS;
  switch (target.kind) {
    case "draft":
      return { ...NO_STATUS, label: gt`Unsent draft` };
    case "pull-request": {
      const state = look.pullRequestState;
      const name = gt`Pull request ${{ number: target.number }}`;
      return {
        ...NO_STATUS,
        label: state ? `${name}, ${m(PULL_REQUEST_STATE_PRESENTATION[state].label)}` : name,
      };
    }
    case "issue": {
      const name = gt`Issue ${{ key: target.key }}`;
      return {
        ...NO_STATUS,
        label: look.issueState ? `${name}, ${look.issueState.name}` : name,
      };
    }
    case "thread": {
      const status = look.status ?? null;
      // the page itself shows a finished run, a plan or a lost connection
      const shownByPage =
        status?.kind === "done" ||
        status?.kind === "unread" ||
        status?.kind === "plan" ||
        status?.kind === "connection";
      if (status === null || (active && shownByPage)) return NO_STATUS;
      const { kind, colorClass } = status;
      const waits = kind === "approval" || kind === "question" || kind === "action";
      const label = m(waits ? SIDEBAR_WAIT_LABELS[kind] : status.label);
      return {
        label,
        glyph: <SidebarStatusGlyph kind={kind} label={label} colorClass={colorClass} />,
        // selecting the tab drops this mark, so it sits where the close button then shows
        yieldsToClose: shownByPage,
      };
    }
  }
}

function TabIcon({ tab: { target, look } }: { readonly tab: MiddleTab }) {
  const resource = middleResourceOf(target);
  if (resource?.kind === "diff") return <FileDiffIcon className={ICON_CLASS} />;
  if (resource?.kind === "file") return <FileIcon className={ICON_CLASS} />;
  if (resource?.kind === "browser") return <GlobeIcon className={ICON_CLASS} />;
  if (resource?.kind === "terminal") return <TerminalIcon className={ICON_CLASS} />;
  if (target.kind === "pull-request") {
    if (look.pullRequestState === undefined) {
      return <PullRequestGlyph.pullRequest className={cn(ICON_CLASS, "text-muted-foreground")} />;
    }
    const { Icon, toneClassName } = PULL_REQUEST_STATE_PRESENTATION[look.pullRequestState];
    return <Icon className={cn(ICON_CLASS, toneClassName)} />;
  }
  if (target.kind === "issue") {
    if (look.issueState === undefined) {
      return <IssueGlyph.issue className={cn(ICON_CLASS, "text-muted-foreground")} />;
    }
    const { Icon, toneClassName } = issueStatePresentation(look.issueState);
    return <Icon className={cn(ICON_CLASS, toneClassName)} />;
  }
  if (look.provider !== undefined)
    return <ProviderInstanceIcon {...look.provider} size="compact" />;
  return target.kind === "draft" ? (
    <SquarePenIcon className={cn(ICON_CLASS, "text-muted-foreground")} />
  ) : null;
}

const isTyping = (event: { readonly target: EventTarget }) =>
  event.target instanceof Element && event.target.closest("input, textarea") !== null;

// Chromium on Linux pastes the primary selection unless the middle button's mouseup is cancelled.
function cancelMiddleButton(event: ReactMouseEvent) {
  if (event.button === 1 && !isTyping(event)) event.preventDefault();
}

interface MiddleTabItemProps {
  readonly tab: MiddleTab;
  readonly presentation: TabLabel;
  readonly active: boolean;
  readonly tabStop: boolean;
  readonly activeTitle: ReactNode;
  readonly panelId: string | undefined;
  readonly hintId: string;
  readonly onSelect: (tab: MiddleTab) => void;
  readonly onClose: (key: string) => void;
  readonly onMenu: (event: ReactMouseEvent, key: string) => void;
  readonly onKey: (event: ReactKeyboardEvent, key: string) => void;
  readonly onFocus: (key: string) => void;
}

function MiddleTabItem(props: MiddleTabItemProps) {
  const { tab, active, onSelect, onClose, onMenu, onKey, onFocus } = props;
  const { key } = tab;
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: key });
  const gt = useGT();
  const { title, detail, projectId } = props.presentation;
  const { label, glyph, yieldsToClose } = useTabStatus(tab, active);
  const markInCloseSlot = yieldsToClose && !tab.dirty;
  const showsClose = active || (tab.preview && !markInCloseSlot);
  const pending = tab.dirty ? gt`Save or finish your work before closing this tab` : null;
  const detailId = useId();
  const description = [tab.preview ? gt`Preview` : null, pending, detail]
    .filter(Boolean)
    .join(", ");
  return (
    <div
      ref={setNodeRef}
      role="presentation"
      data-middle-tab={key}
      data-active-middle-tab={active}
      onMouseDown={(event) => {
        cancelMiddleButton(event);
        if (!isTyping(event)) listeners?.onMouseDown?.(event);
      }}
      onTouchStart={(event) => {
        if (!isTyping(event)) listeners?.onTouchStart?.(event);
      }}
      onMouseUp={cancelMiddleButton}
      onAuxClick={(event) => {
        if (event.button !== 1 || isTyping(event)) return;
        event.preventDefault();
        event.stopPropagation();
        onClose(key);
      }}
      onContextMenu={(event) => onMenu(event, key)}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group/tab relative flex w-max min-w-32 max-w-68 shrink-0 items-center gap-1.75 border-r border-(--frame-border) pr-1.5 pl-2.75 text-xs whitespace-nowrap select-none pointer-coarse:min-w-36",
        active
          ? "bg-background text-foreground forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid"
          : "text-muted-foreground hover:text-foreground",
        tab.preview && "italic",
        isDragging && "z-20 bg-background shadow-md",
      )}
    >
      {projectId ? (
        <span
          aria-hidden
          style={projectHueStyle({ id: projectId })}
          className="pointer-events-none absolute inset-y-2.5 left-0 w-0.5 rounded-full bg-(--project-hue,var(--muted-foreground))"
        />
      ) : null}
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={active ? props.panelId : undefined}
            aria-label={label === null ? title : `${title}, ${label}`}
            aria-describedby={`${detailId} ${props.hintId}`}
            tabIndex={props.tabStop ? 0 : -1}
            onClick={() => {
              if (!active) onSelect(tab);
            }}
            onDoubleClick={tab.preview ? () => keepMiddleResource(key) : undefined}
            onFocus={() => onFocus(key)}
            onKeyDown={(event) => onKey(event, key)}
            className="absolute inset-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          />
        }
        label={
          <>
            <div dir={textDirection(title)}>{title}</div>
            {detail ? (
              <div dir="ltr" className="max-w-96 wrap-anywhere">
                {detail}
              </div>
            ) : null}
            {pending}
          </>
        }
        side="bottom"
      />
      <span hidden id={detailId}>
        {description}
      </span>
      <span aria-hidden className="pointer-events-none relative inline-flex shrink-0">
        <TabIcon tab={tab} />
      </span>
      {active &&
      props.activeTitle &&
      tab.target.kind !== "draft" &&
      !middleResourceOf(tab.target) ? (
        <div className="relative flex min-w-0 flex-1 items-center">{props.activeTitle}</div>
      ) : (
        <span
          aria-hidden
          dir={middleResourceOf(tab.target)?.kind === "file" ? "auto" : textDirection(title)}
          className={cn(
            "pointer-events-none relative min-w-0 flex-1 truncate",
            // the last italic letter leans past its own width
            tab.preview && "pe-0.5",
          )}
        >
          {title}
        </span>
      )}
      {glyph === null || markInCloseSlot ? null : (
        <span aria-hidden className="pointer-events-none relative inline-flex shrink-0">
          {glyph}
        </span>
      )}
      {tab.preview ? (
        <div
          className="relative"
          onMouseDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
        >
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Keep ${{ title }} open`}
            title={gt`Keep open`}
            onClick={() => keepMiddleResource(key)}
          >
            <PinIcon aria-hidden />
          </Button>
        </div>
      ) : null}
      {/* the same width in every state, so selecting a tab never moves the ones after it */}
      <span className="pointer-events-none relative flex size-5 shrink-0 items-center justify-center pointer-coarse:size-7">
        {tab.dirty ? (
          <span aria-hidden className="size-1.5 rounded-full bg-current" />
        ) : (
          <>
            {markInCloseSlot ? (
              <span aria-hidden className="absolute inline-flex group-hover/tab:opacity-0">
                {glyph}
              </span>
            ) : null}
            <button
              type="button"
              // Delete on the tab does this, so the row stays one stop for the Tab key
              tabIndex={-1}
              aria-label={gt`Close ${{ title }}`}
              onMouseDown={(event) => {
                event.stopPropagation();
                // a click here must not take focus from the page
                event.preventDefault();
              }}
              onTouchStart={(event) => event.stopPropagation()}
              onClick={() => onClose(key)}
              className={cn(
                "relative flex size-full cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground",
                showsClose
                  ? "pointer-events-auto"
                  : "opacity-0 group-hover/tab:pointer-events-auto group-hover/tab:opacity-100 pointer-coarse:invisible",
              )}
            >
              <XIcon aria-hidden className="size-3.5" />
            </button>
          </>
        )}
      </span>
    </div>
  );
}

/** Scroll offsets that keep the whole tab in view. */
function visibleRange(strip: HTMLElement, tab: HTMLElement) {
  const bounds = strip.getBoundingClientRect();
  const { left, right } = tab.getBoundingClientRect();
  return {
    min: strip.scrollLeft + right - bounds.right,
    max: strip.scrollLeft + left - bounds.left,
  };
}

const tabElement = (strip: HTMLElement, key: string | null) =>
  [...strip.querySelectorAll<HTMLElement>("[data-middle-tab]")].find(
    (element) => element.dataset.middleTab === key,
  ) ?? null;

function attachStrip(
  strip: HTMLDivElement,
  activeKey: string | null,
  order: string,
  showActive: boolean,
  remounted: boolean,
) {
  const selected = useMiddleTabsStore.getState().tabs.find((tab) => tab.key === activeKey);
  if (showActive && selected?.scrollLeft !== undefined) strip.scrollLeft = selected.scrollLeft;
  const remember = () => {
    if (activeKey && strip.clientWidth > 0) {
      useMiddleTabsStore.getState().rememberScroll(activeKey, Math.max(0, strip.scrollLeft));
    }
  };
  strip.addEventListener("scrollend", remember);
  strip.ownerDocument.defaultView?.addEventListener("pagehide", remember);
  // only a plain wheel is translated: sideways input scrolls natively & may turn into Back
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? strip.clientWidth
          : 1;
    const before = strip.scrollLeft;
    strip.scrollLeft += event.deltaY * unit;
    if (strip.scrollLeft !== before) event.preventDefault();
  };
  strip.addEventListener("wheel", onWheel, { passive: false });
  const items = [...strip.querySelectorAll<HTMLElement>("[data-middle-tab]")];
  const index = activeKey === null ? -1 : (JSON.parse(order) as string[]).indexOf(activeKey);
  const active = items[index];
  let range = active && visibleRange(strip, active);
  const reveal = () => {
    if (!range) return;
    if (strip.scrollLeft > range.max) strip.scrollLeft = range.max;
    else if (strip.scrollLeft < range.min) strip.scrollLeft = range.min;
  };
  if (showActive && (!remounted || selected?.scrollLeft === undefined)) reveal();
  const onResize = () => {
    if (!active || !range) return;
    const offset = strip.scrollLeft;
    // only follow if the user hadn't scrolled away. scrollLeft may round to a pixel.
    const wasInView = offset >= range.min - 1 && offset <= range.max + 1;
    range = visibleRange(strip, active);
    if (wasInView) reveal();
  };
  const stopObserving = observeResize([strip, ...items.slice(0, index + 1)], onResize);
  return () => {
    remember();
    strip.removeEventListener("scrollend", remember);
    strip.ownerDocument.defaultView?.removeEventListener("pagehide", remember);
    strip.removeEventListener("wheel", onWheel);
    stopObserving();
  };
}

const selectBranch = (result: AsyncResult.AsyncResult<VcsBranchStatus, unknown>) =>
  resolveCheckoutBranch(
    AsyncResult.getOrElse(result, () => null),
    null,
  );

/** The branch the breadcrumb would show. Watches Git, so only for rows of the open menu. */
function useCheckoutBranch({ target }: MiddleTab): string | null {
  const shell = useQuietThreadShell(target.kind === "thread" ? target : null);
  const draft = useComposerDraftStore((store) =>
    target.kind === "draft" ? store.getDraftSession(target.draftId) : null,
  );
  const owner = shell ?? draft;
  const project = useProject(owner && scopeProjectRef(owner.environmentId, owner.projectId));
  const cwd = owner?.worktreePath ?? project?.workspaceRoot;
  const currentGitBranch = useEnvironmentQuerySelector(
    owner && cwd
      ? vcsEnvironment.branch({ environmentId: owner.environmentId, input: { cwd } })
      : null,
    selectBranch,
  );
  return (
    currentGitBranch &&
    resolveBranchToolbarValue({
      envMode: draft?.envMode ?? "local",
      activeWorktreePath: owner?.worktreePath ?? null,
      activeThreadBranch: owner?.branch ?? null,
      currentGitBranch,
    })
  );
}

function TabPickerRow({
  tab,
  label,
  active,
  onPick,
}: {
  tab: MiddleTab;
  label: TabLabel;
  active?: boolean;
  onPick: (tab: MiddleTab) => void;
}) {
  const { title, detail, place } = label;
  const branch = useCheckoutBranch(tab);
  const line = [place, branch].filter(Boolean).join(" · ");
  return (
    <MenuItem title={detail || undefined} onClick={() => onPick(tab)}>
      <TabIcon tab={tab} />
      <span className="min-w-0 flex-1">
        <span
          className={cn("block truncate", tab.preview && "pe-0.5 italic")}
          dir={textDirection(title)}
        >
          {title}
        </span>
        {line ? (
          <span
            dir="ltr"
            className="block text-xs wrap-anywhere whitespace-normal text-muted-foreground"
          >
            {line}
          </span>
        ) : null}
      </span>
      {active ? <CheckIcon aria-hidden /> : null}
    </MenuItem>
  );
}

function TabPicker({
  tabs,
  closed,
  labels,
  activeKey,
  onSelect,
  onReopen,
}: Pick<MiddleTabStripProps, "tabs" | "closed" | "activeKey" | "onSelect" | "onReopen"> & {
  labels: ReadonlyMap<string, TabLabel>;
}) {
  const gt = useGT();
  const bindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcut = shortcutLabelForCommand(bindings, "view.reopenClosed");
  const label = gt`Open and recently closed tabs`;
  return (
    <Menu>
      <MenuTrigger
        render={<Button variant="ghost-muted" size="icon-sm" aria-label={label} title={label} />}
      >
        <ChevronDownIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end" className="w-88">
        {tabs.length ? (
          <MenuGroup>
            <MenuGroupLabel>{gt`Open tabs`}</MenuGroupLabel>
            {tabs.map((tab) => (
              <TabPickerRow
                key={tab.key}
                tab={tab}
                label={labels.get(tab.key)!}
                active={tab.key === activeKey}
                onPick={onSelect}
              />
            ))}
          </MenuGroup>
        ) : null}
        {tabs.length && closed.length ? <MenuSeparator /> : null}
        {closed.length ? (
          <MenuGroup>
            <MenuGroupLabel className="flex items-center">
              {gt`Recently closed`}
              {shortcut ? <MenuShortcut>{shortcut}</MenuShortcut> : null}
            </MenuGroupLabel>
            {closed.map((tab) => (
              <TabPickerRow
                key={tab.key}
                tab={tab}
                label={labels.get(tab.key)!}
                onPick={onReopen}
              />
            ))}
          </MenuGroup>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

function MiddleTabStrip(props: MiddleTabStripProps) {
  const { tabs, activeKey, onMove } = props;
  const gt = useGT();
  const labels = useTabLabels([...tabs, ...props.closed]);
  const hasPicker = tabs.length > 1 || props.closed.length > 0;
  const hintId = useId();
  const stripRef = useRef<HTMLDivElement>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const keys = tabs.map((tab) => tab.key);
  const order = JSON.stringify(keys);
  const tabStopKey =
    [focusedKey, activeKey].find((key) => key !== null && keys.includes(key)) ?? keys[0] ?? null;
  // touch waits, so a swipe scrolls the row & a tap stays a tap
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );

  const shownKeyRef = useRef<string | null>(null);
  const movedActiveRef = useRef(false);
  const move = (key: string, targetKey: string) => {
    movedActiveRef.current = key === activeKey;
    onMove(key, targetKey);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the strip to a newly active or moved tab, & watches the widths before it, which depend on the order
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (strip === null) return;
    // any other change of the order leaves the strip where the user scrolled it
    const remounted = shownKeyRef.current === null;
    const showActive = movedActiveRef.current || shownKeyRef.current !== activeKey;
    movedActiveRef.current = false;
    shownKeyRef.current = activeKey;
    return attachStrip(strip, activeKey, order, showActive, remounted);
  }, [activeKey, order]);

  const tabButton = (key: string) =>
    stripRef.current === null
      ? null
      : tabElement(stripRef.current, key)?.querySelector<HTMLElement>("[role='tab']");

  const announceMove = (key: string, index: number) => {
    const title = labels.get(key)?.title;
    if (title)
      setAnnouncement(
        gt`${{ title }} moved to ${{ position: index + 1 }} of ${{ count: tabs.length }}`,
      );
  };

  const closeFromKeyboard = async (key: string) => {
    const index = keys.indexOf(key);
    const next = key === activeKey ? null : (keys[index + 1] ?? keys[index - 1] ?? null);
    const closing = tabs[index];
    await props.onClose(key);
    if (closing?.dirty) {
      setAnnouncement(gt`Save or finish your work before closing this tab`);
      return;
    }
    if (closing) setAnnouncement(gt`Closed ${{ title: labels.get(key)!.title }}`);
    const target =
      next === null
        ? stripRef.current?.querySelector<HTMLElement>("[aria-selected='true']")
        : tabButton(next);
    target?.focus({ preventScroll: true });
  };

  const handleKey = (event: ReactKeyboardEvent, key: string) => {
    openContextMenuFromKeyboard(event);
    if (event.defaultPrevented || event.altKey) return;
    const index = keys.indexOf(key);
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    const withCommand = event.ctrlKey || event.metaKey;
    if (step !== 0 && withCommand && event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      const targetKey = keys[index + step];
      if (targetKey === undefined) return;
      move(key, targetKey);
      announceMove(key, index + step);
      return;
    }
    if (withCommand || event.shiftKey) return;
    if (event.key === "Delete") {
      event.preventDefault();
      event.stopPropagation();
      void closeFromKeyboard(key);
      return;
    }
    const nextKey =
      event.key === "Home"
        ? keys[0]
        : event.key === "End"
          ? keys.at(-1)
          : step === 0
            ? undefined
            : keys[(index + step + keys.length) % keys.length];
    if (nextKey === undefined) return;
    event.preventDefault();
    tabButton(nextKey)?.focus();
  };

  const openMenu = async (event: ReactMouseEvent, key: string) => {
    if (isTyping(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    if (!api) return;
    const current = tabs.find((tab) => tab.key === key);
    const action = await api.contextMenu.show(
      [
        ...(current?.preview ? [{ id: "keep", label: gt`Keep open` }] : []),
        { id: "close", label: gt`Close`, disabled: !!current?.dirty },
        { id: "close-others", label: gt`Close others`, disabled: tabs.length < 2 },
        { id: "close-to-right", label: gt`Close to the right`, disabled: keys.at(-1) === key },
      ],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (action === "keep") keepMiddleResource(key);
    else if (action === "close") await props.onClose(key);
    else if (action === "close-others") await props.onCloseOthers(key);
    else if (action === "close-to-right") await props.onCloseToRight(key);
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || active.id === over.id) return;
    move(String(active.id), String(over.id));
    announceMove(String(active.id), keys.indexOf(String(over.id)));
  };

  return (
    <div
      data-middle-tabs
      className={cn(
        "flex h-(--workspace-topbar-height) min-w-0 shrink-0 items-stretch bg-sidebar relative isolate before:absolute before:inset-x-0 before:bottom-0 before:h-px before:bg-(--frame-border)",
        COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        props.className,
      )}
    >
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={DRAG_MODIFIERS}
        onDragEnd={handleDragEnd}
      >
        {activeKey === null && props.activeTitle ? (
          // the page is never without its title, even in a frame before its tab exists
          <div className="relative flex max-w-[225px] min-w-32 shrink-0 items-center border-r border-(--frame-border) bg-background px-2.75 text-xs text-foreground">
            {props.activeTitle}
          </div>
        ) : null}
        <SortableContext items={keys} strategy={horizontalListSortingStrategy}>
          <div
            ref={stripRef}
            role="tablist"
            aria-label={gt`Open tabs`}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setFocusedKey(null);
            }}
            // as wide as its tabs, so the rest of the row still drags the desktop window
            data-drag-region-clipped-no-drag=""
            className="flex min-w-0 flex-nowrap items-stretch overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none]"
          >
            {tabs.map((tab) => (
              <MiddleTabItem
                key={tab.key}
                tab={tab}
                presentation={labels.get(tab.key)!}
                active={tab.key === activeKey}
                tabStop={tab.key === tabStopKey}
                activeTitle={tab.key === activeKey ? props.activeTitle : null}
                panelId={props.panelId}
                hintId={hintId}
                onSelect={props.onSelect}
                onClose={(key) => void props.onClose(key)}
                onMenu={(event, key) => void openMenu(event, key)}
                onKey={handleKey}
                onFocus={setFocusedKey}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      {hasPicker || props.children ? (
        <div
          className={cn(
            "ml-auto flex shrink-0 items-center gap-1 pl-2",
            // with no page buttons after it, the picker would touch the frame
            !props.children && "pr-2",
          )}
        >
          {hasPicker ? (
            <TabPicker
              tabs={tabs}
              closed={props.closed}
              labels={labels}
              activeKey={activeKey}
              onSelect={props.onSelect}
              onReopen={props.onReopen}
            />
          ) : null}
          {props.children}
        </div>
      ) : null}
      <span id={hintId} hidden>
        <T>Delete closes. Ctrl or Command with Shift and an arrow key moves.</T>
      </span>
      <span role="status" className="sr-only">
        {announcement}
      </span>
    </div>
  );
}

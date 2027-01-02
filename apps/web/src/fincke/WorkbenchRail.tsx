// apps/web/src/fincke/WorkbenchRail.tsx
// keyboard navigation & chat tools on the left edge of the workbench
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { FilesIcon, GlobeIcon, MapIcon, SmartphoneIcon, TerminalIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { ScrollArea } from "../components/ui/scroll-area";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useThreadRouteRef } from "../hooks/useThreadRouteTarget";
import { shortcutLabelForCommand } from "../keybindings";
import { cn } from "../lib/utils";
import { primaryServerKeybindingsAtom } from "../state/server";
import { NeedsYouCount } from "./NeedsYouCount";
import { useNeedsYouCount } from "./useSidebarAttention";
import { useWorkbenchNavigation, type WorkbenchNavigationEntry } from "./useWorkbenchNavigation";
import { useWorkbenchTools, type WorkbenchTool } from "./workbench-tools";

type RailItem = Omit<WorkbenchNavigationEntry, "id"> & {
  readonly id: WorkbenchNavigationEntry["id"] | WorkbenchTool["id"];
  readonly disabledReason?: string | null;
};

const BADGE_CLASS =
  "absolute top-px right-px h-[15px] min-w-[15px] rounded-full px-0.75 text-center text-3xs leading-3.75 font-bold tabular-nums";

const ACCENT_CLASS =
  "[--rail-active:color-mix(in_srgb,var(--primary)_65%,var(--sidebar-foreground))] dark:[--rail-active:var(--fincke-wave-highlight,color-mix(in_srgb,var(--primary)_55%,white))]";

function useToolItems(): RailItem[] {
  const tools = useWorkbenchTools();
  const gt = useGT();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const thread = useThreadRouteRef();
  const kinds = [
    { id: "files", Icon: FilesIcon, label: gt`Files` },
    { id: "terminal", Icon: TerminalIcon, label: gt`Terminal` },
    { id: "browser", Icon: GlobeIcon, label: gt`Browser` },
    { id: "device", Icon: SmartphoneIcon, label: gt`Device` },
    { id: "map", Icon: MapIcon, label: gt`Repository map` },
  ] as const;
  const items: RailItem[] = [];
  for (const kind of kinds) {
    const tool = tools.find((candidate) => candidate.id === kind.id);
    if (!tool) continue;
    items.push({
      ...kind,
      active: tool.active,
      disabledReason: tool.disabledReason,
      onClick: tool.run,
      shortcut:
        kind.id === "browser" && thread && !tool.disabledReason
          ? shortcutLabelForCommand(keybindings, "preview.toggle")
          : null,
    });
  }
  return items;
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key === " " && event.target instanceof HTMLAnchorElement) {
    event.preventDefault();
    if (!event.repeat) event.target.click();
    return;
  }
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-rail-item]"));
  const current = items.findIndex((item) => item === event.target);
  if (current < 0) return;
  const last = items.length - 1;
  let next: number;
  switch (event.key) {
    case "Home":
      next = 0;
      break;
    case "End":
      next = last;
      break;
    case "ArrowUp":
      next = current === 0 ? last : current - 1;
      break;
    case "ArrowDown":
      next = current === last ? 0 : current + 1;
      break;
    default:
      return;
  }
  event.preventDefault();
  event.stopPropagation();
  items[next]?.focus();
}

function RailControl({
  item,
  tabStop,
  onFocus,
}: {
  item: RailItem;
  tabStop: boolean;
  onFocus: () => void;
}) {
  const gt = useGT();
  const disabled = item.disabledReason != null;
  // a tool opens beside the page, so it never looks like the page itself
  const isPage = item.href !== undefined || item.id === "threads";
  const notice =
    item.badge?.description ??
    (item.dot === "warning" ? gt`MCP failures` : item.dot === "primary" ? gt`Unopened` : undefined);
  const description = item.disabledReason ?? notice;
  const tooltip = item.shortcut
    ? gt`${{ label: item.label }} (${{ shortcut: item.shortcut }})`
    : item.label;
  const props = {
    "data-rail-item": item.id,
    "aria-label": item.label,
    "aria-description": description,
    tabIndex: tabStop ? 0 : -1,
    onFocus: () => {
      onFocus();
      item.prefetch?.();
    },
    onMouseEnter: item.prefetch,
    className: cn(
      "relative grid size-[36px] shrink-0 place-items-center rounded-lg outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-safe:transition-colors pointer-coarse:size-[44px] [-webkit-app-region:no-drag]",
      disabled ? "cursor-not-allowed text-sidebar-muted-foreground" : "cursor-pointer",
      item.active && ACCENT_CLASS,
      item.active && isPage
        ? "bg-sidebar-row-selected text-(--rail-active)"
        : !disabled && "hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
      item.active && !isPage && "text-sidebar-foreground",
    ),
  };
  return (
    <SharedTooltipTrigger
      side="right"
      label={
        item.disabledReason != null
          ? gt`${{ tooltip }} (${{ description: item.disabledReason }})`
          : notice
            ? gt`${{ tooltip }}, ${{ notice }}`
            : tooltip
      }
      render={
        item.href ? (
          <a
            {...props}
            href={item.href}
            aria-current={item.active ? "page" : undefined}
            onClick={(event) => {
              if (
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
              )
                return;
              event.preventDefault();
              item.onClick();
            }}
          />
        ) : (
          <button
            {...props}
            type="button"
            aria-disabled={disabled || undefined}
            aria-pressed={item.id === "threads" ? undefined : item.active}
            aria-current={item.id === "threads" && item.active ? "page" : undefined}
            onClick={disabled ? undefined : item.onClick}
          />
        )
      }
    >
      {item.active && !isPage ? (
        <span
          aria-hidden
          className="absolute inset-y-2.5 left-0 w-0.5 rounded-full bg-(--rail-active)"
        />
      ) : null}
      <item.Icon aria-hidden className="size-[20px]" />
      {item.badge?.attention ? (
        <NeedsYouCount
          className={cn(BADGE_CLASS, "bg-(--fincke-yellow,var(--warning)) text-black")}
          count={item.badge.count}
        />
      ) : item.badge ? (
        <span aria-hidden className={cn(BADGE_CLASS, "bg-muted text-foreground")}>
          {item.badge.count > 99 ? "99+" : item.badge.count}
        </span>
      ) : null}
      {item.dot ? (
        <span
          aria-hidden
          className={cn(
            "absolute top-1 right-1 size-2 rounded-full ring-2 ring-(--frame-background)",
            item.dot === "warning" ? "bg-warning" : "bg-primary",
          )}
        />
      ) : null}
    </SharedTooltipTrigger>
  );
}

export function WorkbenchRail() {
  const gt = useGT();
  const { entries } = useWorkbenchNavigation(useNeedsYouCount());
  const tools = useToolItems();
  const [focused, setFocused] = useState<RailItem["id"]>("threads");
  const top: RailItem[] = [];
  // tools come & go with the page, so they sit last & nothing above them moves
  const middle: RailItem[] = [];
  const bottom: RailItem[] = [];
  let showsTools = false;
  for (const entry of entries) {
    if (entry.id === "scheduled" || entry.id === "usage") {
      middle.push(entry);
    } else if (entry.id === "settings" || entry.id === "wrapped") {
      bottom.push(entry);
    } else {
      top.push(entry);
      if (entry.id === "threads") showsTools = entry.active;
    }
  }
  if (showsTools) middle.push(...tools);
  const tabStop = [...top, ...middle, ...bottom].some((item) => item.id === focused)
    ? focused
    : "threads";
  const control = (item: RailItem) => (
    <RailControl
      key={item.id}
      item={item}
      tabStop={item.id === tabStop}
      onFocus={() => setFocused(item.id)}
    />
  );

  return (
    <div
      role="toolbar"
      aria-orientation="vertical"
      aria-label={gt`Workbench`}
      data-workbench-rail=""
      onKeyDown={moveFocus}
      className="flex h-full min-h-0 w-(--workbench-rail-width) shrink-0 flex-col items-center gap-1 pb-(--frame-gap) text-sidebar-muted-foreground pt-(--workbench-header-height,var(--workspace-topbar-height))"
    >
      {top.map(control)}
      <ScrollArea
        className="mt-2 flex-1"
        scrollFade
        hideScrollbars
        focusRing={false}
        observeContent
      >
        <div className="flex w-full flex-col items-center gap-1">{middle.map(control)}</div>
      </ScrollArea>
      {bottom.map(control)}
    </div>
  );
}

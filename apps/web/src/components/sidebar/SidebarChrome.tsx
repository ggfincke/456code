// apps/web/src/components/sidebar/SidebarChrome.tsx
// renders the fork brand and sidebar utilities
import { ArrowLeftIcon, ArrowRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { T, useGT } from "gt-react";
import { memo } from "react";
import { Link, useRouter } from "@tanstack/react-router";

import { useAtomValue } from "@effect/atom-react";
import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { isHomeDraftOpen } from "../../homeDraft";
import { shortcutLabelForCommand } from "../../keybindings";
import {
  navigateHistory,
  useCanNavigateHistory,
  type HistoryDirection,
} from "../../navigationHistory";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { cn } from "../../lib/utils";
import { APP_BASE_NAME } from "../../branding";
import {
  resolveEnvironmentIdentificationPillLabel,
  getSidebarStageBackdropVariant,
  SidebarStageBackdrop,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebarMobile,
} from "../ui/sidebar";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarHostPressureWarning } from "./SidebarHostPressureWarning";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SidebarUpdateArchitectureWarning, SidebarUpdatePill } from "./SidebarUpdatePill";
import { FinckeWordmark } from "~/fincke/FinckeWordmark";
import { useWorkbenchNavigation } from "~/fincke/useWorkbenchNavigation";
import { observeResize } from "~/lib/observeResize";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** The header row plus the wave under it, where the icon strip and the panels start. */
export function useSidebarHeaderHeight(): string {
  const artwork = useEnvironmentIdentificationMode() === "artwork";
  return getSidebarStageBackdropVariant(artwork)
    ? "calc(var(--workspace-topbar-height) + var(--workbench-wave-band, 4.5rem))"
    : "var(--workspace-topbar-height)";
}

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
}: {
  isElectron: boolean;
}) {
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const gt = useGT();
  const backdropVariant = getSidebarStageBackdropVariant(
    environmentIdentificationMode === "artwork",
  );

  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 pr-3",
        // reaches over the icon strip to the window's edge
        "md:-ml-(--workbench-rail-width,0px)",
        // the wave hangs below the row
        backdropVariant && "mb-[var(--workbench-wave-band,4.5rem)]",
        isElectron && "drag-region",
      )}
    >
      {backdropVariant ? <SidebarStageBackdrop variant={backdropVariant} /> : null}
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] z-10 ml-[calc(var(--workspace-controls-left)-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger aria-label={gt`Toggle main sidebar`} />
      </div>
      {/* AppSidebarLayout draws the wide layout's toggle over the margin at the start. */}
      <div className="relative z-10 flex h-8 min-w-0 flex-1 flex-wrap content-start items-center justify-end gap-x-2 overflow-hidden py-0.5 md:ml-[var(--workspace-titlebar-content-left)]">
        <div className="flex shrink-0 items-center gap-1">
          <SidebarBrand />
          {isElectron ? (
            <div className="hidden items-center md:flex">
              <HistoryNavigationButton direction="back" />
              <HistoryNavigationButton direction="forward" />
            </div>
          ) : null}
        </div>
        <SidebarVersionPill />
      </div>
    </div>
  );
});

function SidebarVersionPill() {
  const stageLabel = useEnvironmentStageLabel();
  const showPill = useEnvironmentIdentificationMode() === "pill";
  const pillLabel = showPill ? resolveEnvironmentIdentificationPillLabel(stageLabel) : null;
  return pillLabel ? (
    <div className="ml-1 flex h-7 items-center">
      <Badge data-environment-identification="pill" size="sm" variant="secondary">
        {pillLabel}
      </Badge>
    </div>
  ) : null;
}

export function SidebarBrandWidthProbe({
  isElectron,
  onWidthChange,
}: {
  isElectron: boolean;
  onWidthChange: (width: number) => void;
}) {
  const observeWidth = (probe: HTMLDivElement) => {
    return observeResize(probe, ([entry]) => {
      if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth);
    });
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-3"
      ref={observeWidth}
    >
      <div className="ml-[var(--workspace-titlebar-content-left)] flex gap-2">
        <div className="flex gap-1">
          <FinckeWordmark />
          {isElectron ? (
            <div className="w-[calc(2*var(--workspace-titlebar-control-size))]" />
          ) : null}
        </div>
        <SidebarVersionPill />
      </div>
    </div>
  );
}

function HistoryNavigationButton({ direction }: { direction: HistoryDirection }) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const enabled = useCanNavigateHistory(direction);
  const gt = useGT();
  const label = direction === "back" ? gt`Go back` : gt`Go forward`;
  const shortcutLabel = shortcutLabelForCommand(
    keybindings,
    direction === "back" ? "navigation.back" : "navigation.forward",
  );
  const Icon = direction === "back" ? ArrowLeftIcon : ArrowRightIcon;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          className="[-webkit-app-region:no-drag]"
          disabled={!enabled}
          onClick={() => navigateHistory(direction)}
          size="icon-sm"
          variant="ghost"
        />
      }
      label={
        <>
          {label}
          {shortcutLabel ? ` (${shortcutLabel})` : ""}
        </>
      }
      side="bottom"
    >
      <Icon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

function SidebarBrand() {
  const gt = useGT();
  const router = useRouter();
  return (
    <Link
      aria-label={gt`${{ app: APP_BASE_NAME }} home`}
      className="relative z-10 hidden h-7 w-fit min-w-0 shrink-0 items-center overflow-hidden rounded-md text-sidebar-foreground outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset md:flex"
      onClick={(event) => {
        // Modified clicks open another tab or window.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        // Home would replace itself with this same draft, leaving a duplicate Back stop.
        if (isHomeDraftOpen(router)) event.preventDefault();
      }}
      to="/"
    >
      <FinckeWordmark />
    </Link>
  );
}

function SidebarUtilityItem({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    // Shrinks only when the footer row runs out of room.
    <SidebarMenuItem className="min-w-0 *:max-w-full">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            aria-label={label}
            className="pointer-coarse:size-11"
            onClick={onClick}
            size="icon"
          >
            {icon}
          </SidebarMenuButton>
        }
        label={label}
      />
    </SidebarMenuItem>
  );
}

/** The sidebar's links in the sheet. Wider layouts have them in the icon strip. */
function SidebarUtilityLinks() {
  const { footerEntries, isOnUtilityPage, back } = useWorkbenchNavigation();
  if (isOnUtilityPage) {
    return (
      <SidebarMenuItem className="min-w-0 flex-1">
        <SidebarMenuButton className="pointer-coarse:h-11" onClick={back}>
          <ArrowLeftIcon />
          <span>
            <T>Back</T>
          </span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  }
  return footerEntries.map(({ id, Icon, dot, label, onClick }) => (
    <SidebarUtilityItem
      key={id}
      icon={
        <>
          <Icon />
          {dot ? (
            <span
              aria-hidden
              className={cn(
                "absolute right-1 top-1 size-2 rounded-full ring-2 ring-sidebar",
                dot === "warning" ? "bg-warning" : "bg-primary",
              )}
            />
          ) : null}
        </>
      }
      label={label}
      onClick={onClick}
    />
  ));
}

const SidebarUtilityMenu = memo(function SidebarUtilityMenu() {
  const { isMobile } = useSidebarMobile();
  return (
    // Keep room for undo and updates at the minimum sidebar width.
    <SidebarMenu className="flex-row flex-wrap items-center pointer-fine:@max-[14.5rem]:has-[[data-host-pressure]]:[&_[data-size=icon]]:max-w-6">
      {isMobile ? <SidebarUtilityLinks /> : null}
      <SidebarThreadUndoNotice />
      <SidebarHostPressureWarning />
      <SidebarUpdatePill />
    </SidebarMenu>
  );
});

export const SidebarChromeFooter = memo(function SidebarChromeFooter({
  isElectron,
}: {
  isElectron: boolean;
}) {
  return (
    // Only notices are left beside the icon strip, so without one the footer takes no space.
    <SidebarFooter className="@container md:not-has-[li,[data-sidebar-notices]>*]:hidden">
      {/* Half the footer's gap: the icon buttons below already have space above their icons. */}
      <div data-sidebar-notices="" className="-mb-1 flex flex-col gap-2 empty:hidden">
        <SidebarProviderUpdatePill />
        <SidebarUpdateArchitectureWarning />
      </div>
      <div className={cn(isElectron && "drag-region")}>
        <SidebarUtilityMenu />
      </div>
    </SidebarFooter>
  );
});

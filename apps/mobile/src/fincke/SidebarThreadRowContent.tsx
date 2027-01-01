// apps/mobile/src/fincke/SidebarThreadRowContent.tsx
// compact sidebar row bodies: desktop's two-line activity row, one-line settled & project rows

import { resolveThreadWorkingStartedAt } from "@456code/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@456code/client-runtime/state/shell";
import { finckeFolderTint } from "@456code/shared/fincke-folder-tint";
import { useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { cn } from "../lib/cn";
import type { MobileThemeVariables } from "../lib/mobileTheme";
import type { IosNavRowReason } from "./ios-nav-row-reason";
import { IosNavInterruptedGlyph, IosNavReasonTime, IosNavRunningTime } from "./IosNavRowParts";
import { SidebarStatusGlyph, sidebarStatusColor, type SidebarStatus } from "./SidebarStatusGlyph";

export type SidebarRowLayout = "activity" | "project";

// fincke.dev's teal & muted; other themes keep their drawer roles
const OCEAN_ACCENT = "#80cbc4";
const OCEAN_MUTED = "#8f93a2";
const OCEAN_EMPHASIS = "#ffffff";

// the open thread gets a straight inset bar over the selected wash, like desktop
export function SidebarSelectionBar(props: {
  readonly ocean: boolean;
  readonly theme: MobileThemeVariables;
  // ocean's project hue; teal when the thread has no project folder
  readonly hue?: string | null;
}) {
  return (
    <View
      pointerEvents="none"
      className="absolute bottom-1.5 left-0 top-1.5 w-0.5 rounded-full"
      style={{
        backgroundColor: props.ocean ? (props.hue ?? OCEAN_ACCENT) : props.theme["--color-primary"],
      }}
    />
  );
}

export function SidebarThreadRowContent(props: {
  readonly layout: SidebarRowLayout;
  readonly thread: EnvironmentThreadShell;
  readonly projectTitle: string | null;
  // tints the project name w/ its folder hue under ocean; null keeps it muted
  readonly projectId?: string | null;
  readonly selected: boolean;
  readonly recede: boolean;
  readonly emphasized: boolean;
  readonly ocean: boolean;
  readonly theme: MobileThemeVariables;
  readonly status: SidebarStatus | null;
  readonly timeLabel: string;
  // leads line two & dates it; the one-line shapes only take its stop mark
  readonly reason?: IosNavRowReason | null;
  // names the machine after the project, where threads come from more than one
  readonly hostLabel?: string | null;
  readonly pinned: boolean;
  // desktop's one-line settled row, led by the project icon
  readonly slim?: boolean;
  readonly projectIcon?: ReactNode;
  // ahead of the project name on line two, e.g. the machine of a project-less thread
  readonly metaLeading?: ReactNode;
  // replaces the status glyph, e.g. the dismissable Woke badge
  readonly statusSlot?: ReactNode;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  readonly footer?: ReactNode;
}) {
  const { ocean, theme, status } = props;
  const reason = props.reason ?? null;
  const m = useMessages();
  const hue = ocean && props.projectId ? finckeFolderTint(props.projectId).color : null;
  const titleClassName = props.selected
    ? "text-thread-selected-foreground"
    : props.recede
      ? "text-drawer-foreground-muted"
      : "text-drawer-foreground";
  const titleColor = ocean
    ? props.selected
      ? (hue ?? OCEAN_ACCENT)
      : props.emphasized && !props.recede
        ? OCEAN_EMPHASIS
        : undefined
    : undefined;
  const pin = props.pinned ? (
    <SymbolView
      name="pin"
      size={10}
      tintColorClassName="accent-drawer-foreground-muted"
      type="monochrome"
    />
  ) : null;
  const statusGlyph =
    props.statusSlot ??
    (reason?.interrupted ? (
      <IosNavInterruptedGlyph />
    ) : status ? (
      <SidebarStatusGlyph status={status} color={sidebarStatusColor(status.tone, theme)} />
    ) : null);
  const title = (
    <Text
      className={cn("min-w-0 flex-1 text-[14px]", titleClassName)}
      numberOfLines={1}
      style={titleColor ? { color: titleColor } : undefined}
    >
      {props.thread.title}
    </Text>
  );

  if (props.layout === "activity" && props.slim) {
    return (
      <View className="relative">
        {props.selected ? <SidebarSelectionBar ocean={ocean} theme={theme} hue={hue} /> : null}
        <View className="h-9 flex-row items-center gap-2.5 px-2.5">
          {props.projectIcon}
          {title}
          {pin}
          {props.leading}
          {props.trailing}
          {props.statusSlot ?? (
            <Text className="min-w-8 text-right text-xs tabular-nums text-drawer-foreground-muted">
              {props.timeLabel}
            </Text>
          )}
        </View>
        {props.footer ? <View className="pb-1.5 pl-[42px] pr-2.5">{props.footer}</View> : null}
      </View>
    );
  }

  if (props.layout === "project") {
    return (
      <View className="relative">
        {props.selected ? <SidebarSelectionBar ocean={ocean} theme={theme} hue={hue} /> : null}
        <View className="h-[34px] flex-row items-center gap-1.5 pl-8 pr-2.5">
          {pin}
          {title}
          {props.leading}
          {statusGlyph ?? (
            <Text className="text-[11px] tabular-nums text-drawer-foreground-muted">
              {props.timeLabel}
            </Text>
          )}
        </View>
        {props.footer ? <View className="pb-1.5 pl-8 pr-2.5">{props.footer}</View> : null}
      </View>
    );
  }

  // line one carries the glyph instead of a status label, so the working
  // duration (or the usual relative time) moves to line two
  const runningSince =
    status?.tone === "working" || status?.tone === "preparing"
      ? resolveThreadWorkingStartedAt(props.thread)
      : status?.tone === "waiting"
        ? (props.thread.latestRun?.completedAt ?? null)
        : null;
  const timeText = reason ? (
    <IosNavReasonTime reason={reason} />
  ) : runningSince !== null ? (
    <IosNavRunningTime environmentId={props.thread.environmentId} startedAt={runningSince} />
  ) : (
    props.timeLabel
  );
  // the project icon spans both lines, centered on them; a footer stays under the text column
  return (
    <View className="relative flex-row gap-2.5 px-2.5 py-1.5">
      {props.selected ? <SidebarSelectionBar ocean={ocean} theme={theme} hue={hue} /> : null}
      {props.projectIcon ? (
        <View className="h-[38px] justify-center">{props.projectIcon}</View>
      ) : null}
      <View className="min-w-0 flex-1">
        <View className="h-5 flex-row items-center gap-1.5">
          {pin}
          {title}
          {props.leading}
          {statusGlyph}
        </View>
        <View className="mt-0.5 h-4 flex-row items-center gap-1.5">
          {props.metaLeading}
          <Text
            className="min-w-0 flex-1 text-xs tabular-nums text-drawer-foreground-muted"
            numberOfLines={1}
          >
            {reason ? (
              <Text
                className="text-xs text-drawer-foreground-muted"
                style={
                  reason.asksUser && status && !props.selected
                    ? { color: sidebarStatusColor(status.tone, theme) }
                    : undefined
                }
              >
                {m(reason.label)}
              </Text>
            ) : null}
            {reason && props.projectTitle ? " · " : null}
            {props.projectTitle ? (
              <Text
                className="text-xs text-drawer-foreground-muted"
                style={
                  ocean
                    ? {
                        color: hue ?? OCEAN_MUTED,
                      }
                    : undefined
                }
              >
                {props.projectTitle}
              </Text>
            ) : null}
            {reason && props.hostLabel ? ` · ${props.hostLabel}` : null}
            {!reason && props.projectTitle && timeText ? " · " : null}
            {reason ? null : timeText}
          </Text>
          {reason ? (
            <Text className="shrink-0 text-xs tabular-nums text-drawer-foreground-muted">
              {timeText}
            </Text>
          ) : null}
          {props.trailing}
        </View>
        {props.footer ? <View className="mt-1">{props.footer}</View> : null}
      </View>
    </View>
  );
}

// unsent drafts & queued tasks use the same compact shapes, marked by a pencil or clock
export function SidebarPendingRowContent(props: {
  readonly layout: SidebarRowLayout;
  readonly title: string;
  readonly projectTitle: string | null;
  readonly draft: boolean;
  readonly selected: boolean;
  readonly ocean: boolean;
  readonly theme: MobileThemeVariables;
}) {
  const marker = (
    <SymbolView
      name={props.draft ? "square.and.pencil" : "clock"}
      size={11}
      tintColorClassName={
        props.draft ? "accent-adaptive-amber-700-300" : "accent-drawer-foreground-muted"
      }
      type="monochrome"
    />
  );
  const title = (
    <Text
      className={cn(
        "min-w-0 flex-1 text-[14px]",
        props.selected ? "text-thread-selected-foreground" : "text-drawer-foreground",
      )}
      numberOfLines={1}
      style={props.ocean && props.selected ? { color: OCEAN_ACCENT } : undefined}
    >
      {props.title}
    </Text>
  );
  const stateLabel = props.draft ? "Draft" : "Sends on reconnect";

  if (props.layout === "project") {
    return (
      <View className="relative">
        {props.selected ? <SidebarSelectionBar ocean={props.ocean} theme={props.theme} /> : null}
        <View className="h-[34px] flex-row items-center gap-1.5 pl-8 pr-2.5">
          {title}
          {marker}
        </View>
      </View>
    );
  }
  return (
    <View className="relative px-2.5 py-1.5">
      {props.selected ? <SidebarSelectionBar ocean={props.ocean} theme={props.theme} /> : null}
      <View className="h-5 flex-row items-center gap-1.5">
        {title}
        {marker}
      </View>
      <Text className="mt-0.5 h-4 text-xs text-drawer-foreground-muted" numberOfLines={1}>
        {props.projectTitle ? (
          <Text
            className="text-xs text-drawer-foreground-muted"
            style={props.ocean ? { color: OCEAN_MUTED } : undefined}
          >
            {props.projectTitle}
          </Text>
        ) : null}
        {props.projectTitle ? " · " : null}
        {stateLabel}
      </Text>
    </View>
  );
}

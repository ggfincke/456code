// apps/mobile/src/fincke/ProjectSidebarRows.tsx
// boxes, headers & two-line rows for the projects view

import { groupIconFallbacks } from "@456code/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@456code/client-runtime/state/shell";
import { useMessages } from "gt-react-native";
import { memo, type ReactNode } from "react";
import { Pressable, useWindowDimensions, View, type ViewStyle } from "react-native";

import { ProjectFavicon } from "../components/ProjectFavicon";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import type { HomeProjectScope } from "../features/home/homeThreadList";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../lib/cn";
import type { MobileThemeVariables } from "../lib/mobileTheme";
import type { IosNavRowReason } from "./ios-nav-row-reason";
import { IosNavInterruptedGlyph, IosNavReasonTime } from "./IosNavRowParts";
import { ProjectDiffStat, projectChangesSpeech, useProjectChanges } from "./ProjectDiffStat";
import type {
  FinckeProjectHeaderItem,
  FinckeProjectMoreItem,
  ListBoxEdge,
} from "./project-sidebar";
import { SidebarStatusGlyph, sidebarStatusColor, type SidebarStatus } from "./SidebarStatusGlyph";
import { SidebarSelectionBar } from "./SidebarThreadRowContent";

const BOX_RADIUS = 14;
const BOX_GAP = 10;
const ROW_STYLE = { paddingVertical: 9, paddingLeft: 13, paddingRight: 14 } satisfies ViewStyle;
const NESTED_ROW_STYLE = { ...ROW_STYLE, paddingLeft: 25 } satisfies ViewStyle;

// each list row draws its share of the section's box, which also clips an open swipe to it
export function FinckeListBox(props: {
  readonly edge: ListBoxEdge | undefined;
  readonly children: ReactNode;
}) {
  const { edge } = props;
  if (edge === undefined) return props.children;
  const first = edge === "top" || edge === "only";
  const last = edge === "bottom" || edge === "only";
  return (
    <View
      className="overflow-hidden border-frame-border bg-drawer"
      style={{
        borderLeftWidth: 1,
        borderRightWidth: 1,
        // a later row's top edge is the line between it & the row above
        borderTopWidth: 1,
        borderBottomWidth: last ? 1 : 0,
        borderTopLeftRadius: first ? BOX_RADIUS : 0,
        borderTopRightRadius: first ? BOX_RADIUS : 0,
        borderBottomLeftRadius: last ? BOX_RADIUS : 0,
        borderBottomRightRadius: last ? BOX_RADIUS : 0,
        marginBottom: last ? BOX_GAP : 0,
      }}
    >
      {/* with mixed corner radii the border draws behind the rows, so they clip to its inner edge */}
      <View
        className="overflow-hidden"
        style={{
          borderTopLeftRadius: first ? BOX_RADIUS - 1 : 0,
          borderTopRightRadius: first ? BOX_RADIUS - 1 : 0,
          borderBottomLeftRadius: last ? BOX_RADIUS - 1 : 0,
          borderBottomRightRadius: last ? BOX_RADIUS - 1 : 0,
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

export function FinckeSectionHeader(props: {
  readonly label: string;
  readonly count?: number | string | undefined;
  /** Says what part of the count means, just before it. */
  readonly note?: string | undefined;
  readonly disclosure?:
    | {
        readonly expanded: boolean;
        readonly disabled?: boolean | undefined;
        readonly onToggle: () => void;
        readonly accessibilityLabel: string;
        readonly accessibilityHint: string;
      }
    | undefined;
}) {
  const { label, count, note, disclosure } = props;
  const content = (
    <>
      <Text className="min-w-0 flex-1 text-xs font-t3-bold text-drawer-foreground-muted">
        {label}
      </Text>
      {note === undefined ? null : (
        <Text className="text-xs tabular-nums text-drawer-foreground-muted">{note}</Text>
      )}
      {count === undefined ? null : (
        <View className="min-w-5 items-center rounded-full bg-frame-border px-1.5">
          <Text className="text-2xs font-t3-medium tabular-nums text-drawer-foreground">
            {count}
          </Text>
        </View>
      )}
      {disclosure ? (
        <SymbolView
          name="chevron.down"
          size={11}
          tintColorClassName="accent-drawer-foreground-muted"
          type="monochrome"
          weight="semibold"
          style={{ transform: [{ rotate: disclosure.expanded ? "0deg" : "-90deg" }] }}
        />
      ) : null}
    </>
  );
  // with a 44pt target even where the label is small
  const className = "min-h-11 flex-row items-center gap-2.5 px-3.5 py-2";
  return disclosure ? (
    <Pressable
      accessibilityHint={disclosure.accessibilityHint}
      accessibilityLabel={disclosure.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled: disclosure.disabled, expanded: disclosure.expanded }}
      className={className}
      disabled={disclosure.disabled}
      onPress={disclosure.onToggle}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      {content}
    </Pressable>
  ) : (
    <View
      accessible
      accessibilityLabel={[label, count, note].filter((part) => part !== undefined).join(", ")}
      accessibilityRole="header"
      className={className}
    >
      {content}
    </View>
  );
}

export const FinckeProjectHeaderRow = memo(function FinckeProjectHeaderRow(props: {
  readonly item: FinckeProjectHeaderItem;
  readonly scope: HomeProjectScope | undefined;
  readonly theme: MobileThemeVariables;
  readonly onToggle: (scopeKey: string) => void;
  /** Left out where this device may not start threads in the project. */
  readonly newThreadProject: EnvironmentProject | undefined;
  readonly onNewThread: (project: EnvironmentProject) => void;
}) {
  const { item, scope, newThreadProject, onNewThread } = props;
  const { status } = item;
  const titleLines = useTitleLines();
  const { monoFontFamily } = useAppearancePreferences();
  const changes = useProjectChanges(item.diffFolder);
  const threads = `${item.threadCount} ${item.threadCount === 1 ? "thread" : "threads"}`;
  return (
    <View className="flex-row items-center">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          item.title,
          threads,
          status?.label,
          changes ? projectChangesSpeech(changes) : null,
          item.timeLabel,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityState={{ disabled: item.disabled, expanded: !item.collapsed }}
        accessibilityHint={`${item.collapsed ? "Shows" : "Hides"} this project's threads.`}
        className="min-w-0 flex-1 flex-row items-center gap-[11px]"
        disabled={item.disabled}
        onPress={() => props.onToggle(item.scopeKey)}
        style={({ pressed }) => ({
          ...ROW_STYLE,
          paddingRight: newThreadProject ? 4 : ROW_STYLE.paddingRight,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <ProjectFavicon
          environmentId={item.project.environmentId}
          faviconPath={item.project.faviconPath}
          projectIcon={item.project.projectIcon}
          projectId={item.project.id}
          open={!item.collapsed}
          size={20}
          projectTitle={item.title}
          workspaceRoot={item.project.workspaceRoot}
          fallbackProjects={scope ? groupIconFallbacks(scope.projects, item.project) : []}
        />
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-1.5">
            <Text
              className="shrink text-base font-t3-medium text-drawer-foreground"
              numberOfLines={titleLines}
            >
              {item.title}
            </Text>
            <SymbolView
              name="chevron.right"
              size={9}
              tintColorClassName="accent-drawer-foreground-muted"
              type="monochrome"
              weight="semibold"
              style={{ transform: [{ rotate: item.collapsed ? "0deg" : "90deg" }] }}
            />
            <View className="flex-1" />
            {status ? (
              <SidebarStatusGlyph
                status={status}
                color={sidebarStatusColor(status.tone, props.theme)}
              />
            ) : null}
            {changes ? <ProjectDiffStat changes={changes} /> : null}
          </View>
          <View className="flex-row items-center gap-1.5">
            <Text className="min-w-0 flex-1 text-xs text-drawer-foreground-muted" numberOfLines={1}>
              {threads}
            </Text>
            <RowTime label={item.timeLabel} fontFamily={monoFontFamily} />
          </View>
        </View>
      </Pressable>
      {newThreadProject ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`New thread in ${item.title}`}
          className="w-11 items-center justify-center self-stretch"
          onPress={() => onNewThread(newThreadProject)}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <SymbolView
            name="square.and.pencil"
            size={14}
            tintColorClassName="accent-drawer-foreground-muted"
            type="monochrome"
          />
        </Pressable>
      ) : null}
    </View>
  );
});

export const FinckeProjectMoreRow = memo(function FinckeProjectMoreRow(props: {
  readonly item: FinckeProjectMoreItem;
  readonly onToggle: (scopeKey: string) => void;
}) {
  const { item } = props;
  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-11 justify-center py-2 pl-14 pr-3.5"
      onPress={() => props.onToggle(item.scopeKey)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Text className="text-xs text-drawer-foreground-muted">
        {item.hiddenCount > 0 ? `Show more (${item.hiddenCount})` : "Show less"}
      </Text>
    </Pressable>
  );
});

// a title that no longer fits one line at a large text size wraps before it cuts off
function useTitleLines() {
  return useWindowDimensions().fontScale > 1.3 ? 2 : 1;
}

function RowTime(props: {
  readonly label: ReactNode;
  readonly fontFamily: string;
  readonly className?: string;
}) {
  if (props.label === "") return null;
  return (
    <Text
      className={cn(
        "shrink-0 text-right text-2xs tabular-nums",
        props.className ?? "text-drawer-foreground-muted",
      )}
      maxFontSizeMultiplier={1.6}
      style={{ fontFamily: props.fontFamily }}
    >
      {props.label}
    </Text>
  );
}

/**
 * Two lines beside a status slot that stays centered on them. Under its project's header the
 * title says enough, so a nested row keeps to one.
 */
export function FinckeTwoLineRow(props: {
  readonly title: string;
  /** The project & host. A nested row doesn't draw it. */
  readonly detail: string | null;
  /** Replaces the detail's color, for an error. */
  readonly detailClassName?: string;
  readonly timeLabel: string;
  readonly status: SidebarStatus | null;
  /** Leads the detail & replaces the time with its own, which ticks. */
  readonly reason?: IosNavRowReason | null;
  /** Replaces the status glyph, for a draft's pencil. */
  readonly statusSlot?: ReactNode;
  /** Under its project's header, so it steps in & takes one line. */
  readonly nested?: boolean;
  readonly selected: boolean;
  readonly recede: boolean;
  readonly emphasized: boolean;
  readonly ocean: boolean;
  readonly theme: MobileThemeVariables;
  readonly titleTrailing?: ReactNode;
  readonly detailLeading?: ReactNode;
  readonly detailTrailing?: ReactNode;
  /** At the row's end, beside both lines. */
  readonly trailing?: ReactNode;
  readonly footer?: ReactNode;
}) {
  const { status, ocean, theme } = props;
  const reason = props.reason ?? null;
  const m = useMessages();
  const mutedText = props.selected
    ? "text-thread-selected-foreground-muted"
    : "text-drawer-foreground-muted";
  const titleLines = useTitleLines();
  const { monoFontFamily } = useAppearancePreferences();
  const time = (
    <RowTime
      label={reason ? <IosNavReasonTime reason={reason} /> : props.timeLabel}
      fontFamily={monoFontFamily}
      className={mutedText}
    />
  );
  return (
    <View
      className={cn("relative flex-row items-center gap-[11px]", props.nested && "min-h-11")}
      style={props.nested ? NESTED_ROW_STYLE : ROW_STYLE}
    >
      {props.selected ? <SidebarSelectionBar ocean={ocean} theme={theme} /> : null}
      <View className="w-5 items-center justify-center">
        {props.statusSlot ??
          (reason?.interrupted ? (
            <IosNavInterruptedGlyph />
          ) : status ? (
            <SidebarStatusGlyph status={status} color={sidebarStatusColor(status.tone, theme)} />
          ) : null)}
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-1.5">
          <Text
            className={cn(
              "min-w-0 flex-1 text-base",
              props.emphasized && "font-t3-medium",
              props.selected
                ? "text-thread-selected-foreground"
                : props.recede
                  ? "text-drawer-foreground-muted"
                  : "text-drawer-foreground",
            )}
            numberOfLines={titleLines}
          >
            {props.title}
          </Text>
          {props.titleTrailing}
          {props.nested && !reason?.asksUser && !reason?.running ? (
            <>
              {props.detailTrailing}
              {time}
            </>
          ) : null}
        </View>
        {props.nested && !reason?.asksUser && !reason?.running ? null : (
          <View className="flex-row items-center gap-1.5">
            {props.detailLeading}
            <Text
              className={cn("min-w-0 flex-1 text-xs", props.detailClassName ?? mutedText)}
              // the reason leads, so a narrow row cuts the host off first
              numberOfLines={reason ? titleLines : 1}
            >
              {reason ? (
                <Text
                  className={cn("text-xs", mutedText)}
                  style={
                    reason.asksUser && status && !props.selected
                      ? { color: sidebarStatusColor(status.tone, theme) }
                      : undefined
                  }
                >
                  {m(reason.label)}
                </Text>
              ) : null}
              {reason && props.detail ? " · " : null}
              {props.detail}
            </Text>
            {props.detailTrailing}
            {time}
          </View>
        )}
        {props.footer}
      </View>
      {props.trailing}
    </View>
  );
}

/** A small warning in a target as tall as its two-line row & 44pt wide. */
export function FinckeRowWarningButton(props: {
  readonly accessibilityLabel: string;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      // the margins cancel the row's own gap & padding, so the target reaches its edges
      className="min-h-11 w-11 items-center justify-center self-stretch"
      style={({ pressed }) => ({
        marginVertical: -ROW_STYLE.paddingVertical,
        marginLeft: -11,
        marginRight: -ROW_STYLE.paddingRight,
        opacity: pressed ? 0.6 : 1,
      })}
      onPress={props.onPress}
      // a long press opens the row's menu, so its release mustn't open this too
      onLongPress={() => undefined}
    >
      <SymbolView
        name="exclamationmark.triangle"
        size={13}
        tintColorClassName={
          props.selected ? "accent-thread-selected-foreground" : "accent-warning-foreground"
        }
        type="monochrome"
      />
    </Pressable>
  );
}

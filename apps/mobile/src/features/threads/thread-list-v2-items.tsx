// apps/mobile/src/features/threads/thread-list-v2-items.tsx
// native project navigation and presentation

import { useNavigation } from "@react-navigation/native";
import { formatModelSlugName } from "@t3tools/shared/model";
import type { ThreadGroupRow } from "@t3tools/client-runtime/state/thread-groups";
import { useAtomValue } from "@effect/atom-react";
import * as Dialog from "../../components/ui/Dialog";
import type { ThreadRowProviderInstance } from "./thread-provider-instance";
import {
  THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME,
  THREAD_LIST_V2_ROW_DIVIDERS,
  selectedThreadRowColors,
  getThreadListV2NewBranchMenuTitle,
  getThreadListV2RowAppearance,
} from "./thread-list-v2-row-appearance";
import { RowPressable } from "../../components/ui/RowPressable";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadArrangementOpenAtom } from "../../state/thread-order";
import { staleThreadRowEnvironmentIdsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useVisibleSecondClock } from "./use-visible-second-clock";
import type { ThreadMoveDestination } from "./threadOrder";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentThreadSearchMatch } from "@t3tools/client-runtime/state/thread-search";
import {
  formatWorkingDurationLabel,
  resolveThreadWorkingStartedAt,
  workingDurationShownMs,
} from "@t3tools/client-runtime/state/models";
import { type EnvironmentId, type EnvironmentMachineKind } from "@t3tools/contracts";
import { toServerClock } from "@t3tools/client-runtime/clock";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import { canSnooze, type SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import type { MenuAction } from "@react-native-menu/menu";
import { msg, T, useGT, useMessages, plural, part, type Msg } from "gt-react-native";
import { memo, useCallback, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { Platform, Pressable, Text as RNText, useWindowDimensions, View } from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import type { ThreadListProvider } from "../../state/thread-list-environments";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import type {
  ProjectFolderDot,
  ThreadListV2ProjectFolderListItem,
  ThreadListV2ProjectFolderMoreListItem,
  ThreadListV2Variant,
} from "@t3tools/client-runtime/state/thread-list";
import type { HomeProjectScope } from "../home/homeThreadList";
import {
  ProviderIcon,
  ProviderInstanceIcon,
  providerInstanceNameLabel,
} from "../../components/ProviderIcon";
import { useNowAfter } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { copyThreadReference } from "../../lib/copyThreadReference";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { resolveSidebarStatus } from "../../fincke/SidebarStatusGlyph";
import { finckePrStateColor } from "../../fincke/ocean-colors";
import {
  SidebarPendingRowContent,
  SidebarThreadRowContent,
  type SidebarRowLayout,
} from "../../fincke/SidebarThreadRowContent";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  pendingDraftBranchNeedsRefs,
  resolvePendingDraftBranch,
} from "../../state/pending-new-tasks-model";
import { useBranches } from "../../state/queries";
import { useNewTaskProjectDefaults } from "./use-new-task-project-defaults";
import {
  resolveThreadPrBadgeAction,
  type ThreadPrPresentation,
} from "../../state/thread-pr-presentation";
import { useThreadPr } from "../../state/use-thread-pr";
import { useSwipeRowDormant } from "../home/swipe-row-activation";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { buildThreadTitleRegenerationMenuItems } from "./thread-title-regeneration-menu";
import { useCanMoveThreadWorkspace } from "./useThreadWorkspace";
import { canTurnThreadIntoProject, turnThreadIntoProject } from "./turnThreadIntoProject";
import { threadCanArchive } from "../home/threadArchive";
import { threadCanStartHandoff } from "@t3tools/client-runtime/state/peerLinks";
import {
  THREAD_LIST_V2_SETTLED_PAGE_COUNT,
  threadListV2ShowMoreAccessibilityLabel,
  resolveThreadListV2SnoozeGateExpiryMs,
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2SnoozePresets,
  threadHasUnseenCompletion,
  threadIsUnread,
  resolveThreadListV2RowStatus,
  resolveThreadListV2Status,
  resolveThreadListV2ProviderStack,
  resolveThreadListV2SwipeActions,
  layoutThreadListV2RowMenuActions,
  threadListV2RowAccessibilityLabel,
  type ThreadListV2Status,
} from "./threadListV2";
import { QueuedMessageIcon } from "./queued-message-icon";
import { shouldFadeThreadRow } from "./thread-row-emphasis";
import { ThreadSearchMatchExcerpt } from "./thread-search-match";
import {
  ThreadHostPressureIcon,
  showThreadHostPressureNote,
  useThreadHostPressureNote,
} from "./ThreadHostPressureIcon";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";

interface StatusLabel {
  // Null when the icon and timer carry the status on their own.
  readonly label: string | Msg | null;
  readonly icon: AppSymbolName;
  readonly className: string;
  readonly iconTintClassName: string;
}
const STATUS_LABEL_BY_STATUS: Partial<Record<ThreadListV2Status, StatusLabel>> = {
  connecting: {
    label: msg({ context: "connection status" })`Connecting`,
    icon: "wifi.slash",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
  },
  reconnecting: {
    label: msg({ context: "connection status" })`Reconnecting`,
    icon: "wifi.slash",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
  },
  offline: {
    label: msg({ context: "connection status" })`Offline`,
    icon: "wifi.slash",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
  },
  approval: {
    label: msg({ context: "thread status, waiting for approval" })`Approval`,
    icon: "exclamationmark.shield",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
  input: {
    label: msg({ context: "thread status, waiting for user input" })`Input`,
    icon: "questionmark.bubble",
    className: "text-adaptive-indigo-600-300",
    iconTintClassName: "accent-adaptive-indigo-600-300",
  },
  preparing: {
    label: msg({ context: "thread status, its workspace is being set up" })`Setting up`,
    icon: "circle.dashed",
    className: "text-adaptive-sky-600-400",
    iconTintClassName: "accent-adaptive-sky-600-400",
  },
  working: {
    label: null,
    icon: "circle.dashed",
    className: "text-adaptive-sky-600-400",
    iconTintClassName: "accent-adaptive-sky-600-400",
  },
  waiting: {
    label: null,
    icon: "circle.dashed.inset.filled",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
  },
  failed: {
    label: msg({ context: "thread status" })`Failed`,
    icon: "exclamationmark.circle",
    className: "text-danger-foreground",
    iconTintClassName: "accent-danger-foreground",
  },
  limited: {
    label: msg({ context: "thread status, usage limit reached" })`Limited`,
    icon: "exclamationmark.circle",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
};
/** A row whose environment is checking in, so its content can be out of date. */
const SYNC_DIMMED_STYLE = { opacity: 0.76 } as const;
const DONE_STATUS_LABEL: StatusLabel = {
  label: msg({ context: "thread status, turn finished" })`Done`,
  icon: "checkmark.circle",
  className: "text-adaptive-emerald-700-300",
  iconTintClassName: "accent-adaptive-emerald-700-300",
};

// DM Sans has no tabular figures, so a ticking timer in it reflows the row every second.
const TABULAR_DURATION_STYLE = {
  fontFamily: Platform.OS === "ios" ? "System" : "sans-serif",
  fontWeight: "700",
  fontVariant: ["tabular-nums"],
} as const;

function ThreadListV2Duration(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string | null;
  readonly leadingSpace: boolean;
}) {
  const messages = useMessages();
  const startedAtMs = Date.parse(props.startedAt ?? "");
  const active = Number.isFinite(startedAtMs);
  const shownMs = useVisibleSecondClock(active, (nowMs) =>
    active ? workingDurationShownMs(toServerClock(props.environmentId, nowMs) - startedAtMs) : 0,
  );
  if (!active) return null;
  return (
    <>
      {props.leadingSpace ? " " : null}
      <RNText style={TABULAR_DURATION_STYLE}>
        {formatWorkingDurationLabel(shownMs, messages)}
      </RNText>
    </>
  );
}

/** A menu action as a table holds it: its `title` is a `msg()` message until the menu opens. */
type UnresolvedMenuAction = Omit<MenuAction, "title"> & { readonly title: string | Msg };

const CARD_MENU_ACTIONS: UnresolvedMenuAction[] = [
  { id: "settle", title: msg({ context: "verb, thread action" })`Archive`, image: "archivebox" },
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

const SLIM_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "unsettle",
    title: msg({ context: "verb, thread action" })`Unarchive`,
    image: "arrow.uturn.backward",
  },
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

const SNOOZED_MENU_ACTIONS: UnresolvedMenuAction[] = [
  { id: "unsnooze", title: msg("Wake thread"), image: "clock" },
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

const LEGACY_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "archive",
    title: msg({ context: "verb, thread action" })`Archive`,
    image: "archivebox",
  },
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

function ThreadListV2Section(props: {
  readonly label: string;
  readonly pane?: "screen" | "sidebar";
  // fincke: "working" is teal, & large labels mark Needs you, the Working shelf & the Active list
  readonly tone?: "default" | "snoozed" | "working";
  readonly large?: boolean;
  readonly disclosure?: {
    readonly expanded: boolean;
    readonly disabled?: boolean;
    readonly onToggle: () => void;
    readonly accessibilityLabel: string;
    readonly accessibilityHint: string;
  };
}) {
  const snoozed = props.tone === "snoozed";
  const working = props.tone === "working";
  const sidebarPane = props.pane === "sidebar";
  const className = cn(
    // fincke: the Active heading follows a row's own bottom padding, so it needs less above it
    props.large && !props.disclosure ? "mt-2.5" : "mt-4",
    "mb-1.5 flex-row items-center gap-2.5",
    props.pane === "sidebar" ? "px-3" : "px-5",
  );
  const content = (
    <>
      <Text
        className={cn(
          props.large ? "text-sm" : "text-xs",
          "font-t3-medium",
          working
            ? "text-primary-text"
            : sidebarPane
              ? "text-drawer-foreground-muted"
              : snoozed
                ? "text-foreground-secondary"
                : "text-foreground-tertiary",
        )}
      >
        {props.label}
      </Text>
      <View
        className={cn(
          "h-px flex-1",
          snoozed || working ? "bg-primary/20" : sidebarPane ? "bg-drawer-border" : "bg-border",
        )}
      />
      {props.disclosure ? (
        <SymbolView
          name="chevron.down"
          size={10}
          tintColorClassName={
            working
              ? "accent-primary-text"
              : sidebarPane
                ? "accent-drawer-foreground-muted"
                : snoozed
                  ? "accent-icon-muted"
                  : "accent-foreground-muted"
          }
          type="monochrome"
          style={{ transform: [{ rotate: props.disclosure.expanded ? "180deg" : "0deg" }] }}
        />
      ) : null}
    </>
  );

  return props.disclosure ? (
    <Pressable
      accessibilityHint={props.disclosure.accessibilityHint}
      accessibilityLabel={props.disclosure.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{
        disabled: props.disclosure.disabled,
        expanded: props.disclosure.expanded,
      }}
      className={className}
      disabled={props.disclosure.disabled}
      onPress={props.disclosure.onToggle}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      {content}
    </Pressable>
  ) : (
    <View className={className}>{content}</View>
  );
}

const ThreadListV2SectionDivider = memo(function ThreadListV2SectionDivider(props: {
  readonly label: string;
  readonly pane?: "screen" | "sidebar";
}) {
  return <ThreadListV2Section {...props} />;
});

type ThreadListV2ShelfHeaderProps = {
  readonly count: number;
  readonly disabled?: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly pane?: "screen" | "sidebar";
};

const TRIAGE_MENU_ACTION_IDS = new Set(["select", "settle", "snooze", "unsettle", "unsnooze"]);

const SHELF_COPY = {
  working: {
    label: msg({ context: "thread list section" })`Working`,
    count: ({ count }: { count: number }) =>
      msg`${plural(
        { count },
        {
          one: part`${{ count }} working thread`,
          other: part`${{ count }} working threads`,
        },
      )}`,
    collapse: msg("Collapses the working threads."),
    expand: msg("Expands the working threads."),
  },
  snoozed: {
    label: msg({ context: "thread list section" })`Snoozed`,
    count: ({ count }: { count: number }) =>
      msg`${plural(
        { count },
        {
          one: part`${{ count }} snoozed thread`,
          other: part`${{ count }} snoozed threads`,
        },
      )}`,
    collapse: msg("Collapses the snoozed threads."),
    expand: msg("Expands the snoozed threads."),
  },
  settled: {
    label: msg({ context: "thread list section" })`Archived`,
    count: ({ count }: { count: number }) =>
      msg`${plural(
        { count },
        {
          one: part`${{ count }} archived thread`,
          other: part`${{ count }} archived threads`,
        },
      )}`,
    collapse: msg("Collapses the archived threads."),
    expand: msg("Expands the archived threads."),
  },
} as const;

function ThreadListV2ShelfHeader(
  props: ThreadListV2ShelfHeaderProps & { readonly kind: keyof typeof SHELF_COPY },
) {
  const gt = useGT();
  const m = useMessages();
  const copy = SHELF_COPY[props.kind];
  const label = m(copy.label);
  return (
    <ThreadListV2Section
      label={props.expanded ? label : gt`${{ label }} (${{ count: props.count }})`}
      pane={props.pane}
      tone={props.kind === "settled" ? "default" : props.kind}
      large={props.kind === "working"}
      disclosure={{
        expanded: props.expanded,
        disabled: props.disabled,
        onToggle: props.onToggle,
        accessibilityLabel: m(copy.count({ count: props.count })),
        accessibilityHint: m(props.expanded ? copy.collapse : copy.expand),
      }}
    />
  );
}

// fincke: Needs you always lists its rows, so it has no disclosure and always shows its count
export const ThreadListV2NeedsYouHeader = memo(function ThreadListV2NeedsYouHeader(props: {
  readonly count: number;
  readonly pane?: "screen" | "sidebar";
}) {
  return (
    <ThreadListV2Section
      label={`Needs you (${props.count})`}
      pane={props.pane}
      tone="working"
      large
    />
  );
});

export const ThreadListV2WorkingShelfHeader = memo(function ThreadListV2WorkingShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="working" />;
});

export const ThreadListV2SnoozedShelfHeader = memo(function ThreadListV2SnoozedShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="snoozed" />;
});

export const ThreadListV2SettledShelfHeader = memo(function ThreadListV2SettledShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="settled" />;
});

const FOLDER_DOT_CLASS_NAME: Record<ProjectFolderDot, string> = {
  attention: "bg-warning-foreground",
  failed: "bg-danger-foreground",
  unread: "bg-adaptive-emerald-600-400",
  working: "bg-adaptive-sky-600-400",
};

const ThreadListV2ProjectFolderHeader = memo(function ThreadListV2ProjectFolderHeader(props: {
  readonly scope: HomeProjectScope;
  readonly collapsed: boolean;
  readonly hiddenCount: number;
  readonly dot: ProjectFolderDot | null;
  readonly disabled?: boolean;
  readonly pane?: "screen" | "sidebar";
  readonly onToggle: (folderKey: string) => void;
  readonly targetProject?: EnvironmentProject | undefined;
  readonly onNewThreadInProject?: ((project: EnvironmentProject) => void) | undefined;
}) {
  const gt = useGT();
  const { scope, targetProject, onNewThreadInProject } = props;
  const project = scope.representative;
  const sidebarPane = props.pane === "sidebar";
  const mutedText = sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted";
  const mutedTint = sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted";
  const folderLabel =
    props.dot === "attention"
      ? gt`${{ project: scope.title }}, needs you`
      : props.dot === "failed"
        ? gt`${{ project: scope.title }}, failed`
        : props.dot === "unread"
          ? gt`${{ project: scope.title }}, done`
          : props.dot === "working"
            ? gt`${{ project: scope.title }}, working`
            : scope.title;
  return (
    <View className={cn("mt-2 flex-row items-center", sidebarPane ? "pl-3 pr-1" : "pl-5 pr-3")}>
      <Pressable
        accessibilityLabel={folderLabel}
        accessibilityRole="button"
        accessibilityState={{ disabled: props.disabled, expanded: !props.collapsed }}
        className="min-h-10 flex-1 flex-row items-center gap-2 pr-2"
        disabled={props.disabled}
        onPress={() => props.onToggle(scope.key)}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <ProjectFavicon
          environmentId={project.environmentId}
          faviconPath={project.faviconPath}
          projectIcon={project.projectIcon}
          size={20}
          projectTitle={project.title}
          workspaceRoot={project.workspaceRoot}
          fallbackProjects={groupIconFallbacks(scope.projects, project)}
        />
        <Text
          className={cn(
            "min-w-0 flex-1 text-base font-t3-medium",
            sidebarPane ? "text-drawer-foreground" : "text-foreground",
          )}
          numberOfLines={1}
        >
          {scope.title}
        </Text>
        {props.dot ? (
          <View className={cn("h-1.5 w-1.5 rounded-full", FOLDER_DOT_CLASS_NAME[props.dot])} />
        ) : null}
        {props.collapsed && props.hiddenCount > 0 ? (
          <Text className={cn("shrink-0 text-xs tabular-nums", mutedText)}>
            {props.hiddenCount}
          </Text>
        ) : null}
      </Pressable>
      {targetProject && onNewThreadInProject ? (
        <Pressable
          accessibilityLabel={gt`New thread in ${{ project: scope.title }}`}
          accessibilityRole="button"
          className="h-10 w-8 items-center justify-center"
          onPress={() => onNewThreadInProject(targetProject)}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <SymbolView name="plus" size={14} tintColorClassName={mutedTint} type="monochrome" />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityElementsHidden
        importantForAccessibility="no"
        className="h-10 w-7 items-center justify-center"
        disabled={props.disabled}
        onPress={() => props.onToggle(scope.key)}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <SymbolView
          name="chevron.down"
          size={12}
          tintColorClassName={mutedTint}
          type="monochrome"
          style={{ transform: [{ rotate: props.collapsed ? "-90deg" : "0deg" }] }}
        />
      </Pressable>
    </View>
  );
});

const ThreadListV2ProjectFolderMoreRow = memo(function ThreadListV2ProjectFolderMoreRow(props: {
  readonly folderKey: string;
  readonly hiddenCount: number;
  readonly pane?: "screen" | "sidebar";
  readonly onPress: (folderKey: string) => void;
}) {
  const gt = useGT();
  const sidebarPane = props.pane === "sidebar";
  const count = props.hiddenCount;
  const label =
    count > 0
      ? gt`${plural({ count }, { one: part`Show ${{ count }} more`, other: part`Show ${{ count }} more` })}`
      : gt`Show less`;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={() => props.onPress(props.folderKey)}
      className={cn(
        "min-h-9 flex-row items-center gap-2",
        sidebarPane ? "pl-[38px] pr-3" : "pl-[45px] pr-5",
      )}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <SymbolView
        name="chevron.down"
        size={13}
        tintColorClassName={
          sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
        }
        type="monochrome"
        style={{ transform: [{ rotate: count === 0 ? "180deg" : "0deg" }] }}
      />
      <Text
        className={cn(
          "text-sm",
          sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted",
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
});

export function renderThreadListV2ProjectFolderRow(input: {
  readonly item: ThreadListV2ProjectFolderListItem | ThreadListV2ProjectFolderMoreListItem;
  readonly scopeByKey: ReadonlyMap<string, HomeProjectScope>;
  readonly resolveNewThreadProject: (scope: HomeProjectScope) => EnvironmentProject | undefined;
  readonly onNewThreadInProject: (project: EnvironmentProject) => void;
  readonly onToggle: (folderKey: string) => void;
  readonly onToggleShowAll: (folderKey: string) => void;
  readonly pane: "screen" | "sidebar";
}) {
  if (input.item.type === "v2-project-folder-more") {
    return (
      <ThreadListV2ProjectFolderMoreRow
        folderKey={input.item.folderKey}
        hiddenCount={input.item.hiddenCount}
        onPress={input.onToggleShowAll}
        pane={input.pane}
      />
    );
  }
  const scope = input.scopeByKey.get(input.item.folderKey);
  if (scope === undefined) return null;
  const targetProject = input.resolveNewThreadProject(scope);
  return (
    <ThreadListV2ProjectFolderHeader
      scope={scope}
      collapsed={input.item.collapsed}
      hiddenCount={input.item.hiddenCount}
      dot={input.item.dot}
      disabled={input.item.disabled}
      onToggle={input.onToggle}
      targetProject={targetProject}
      onNewThreadInProject={input.onNewThreadInProject}
      pane={input.pane}
    />
  );
}

export const ThreadListV2ShowMoreRow = memo(function ThreadListV2ShowMoreRow(props: {
  readonly pane?: "screen" | "sidebar";
  readonly hiddenCount: number;
  /** Older settled threads are loading, or their last read failed. */
  readonly state?: "loading" | "failed";
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const sidebarPane = props.pane === "sidebar";
  const nextPageCount = Math.min(props.hiddenCount, THREAD_LIST_V2_SETTLED_PAGE_COUNT);
  const label =
    props.state === "loading"
      ? gt({ context: "older threads are loading" })`Loading`
      : props.state === "failed"
        ? gt`Could not load older threads. Retry`
        : gt`${plural(
            { count: nextPageCount },
            {
              one: part`Show ${{ count: nextPageCount }} more`,
              other: part`Show ${{ count: nextPageCount }} more`,
            },
          )}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        props.state === undefined
          ? threadListV2ShowMoreAccessibilityLabel(props.hiddenCount, messages)
          : label
      }
      disabled={props.state === "loading"}
      onPress={props.onPress}
      className={cn("min-h-9 flex-row items-center gap-2.5", sidebarPane ? "px-3" : "px-5")}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <SymbolView
        name="chevron.down"
        size={14}
        tintColorClassName={
          sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
        }
        type="monochrome"
      />
      <Text
        className={cn(
          "min-w-0 flex-1 text-sm",
          sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted",
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
});

const PENDING_TASK_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

const DRAFT_TASK_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Discard`,
    image: "trash",
    attributes: { destructive: true },
  },
];

export const ThreadListV2PendingRow = memo(function ThreadListV2PendingRow(props: {
  readonly pendingTask: PendingNewTask;
  readonly selected?: boolean;
  readonly project: EnvironmentProject | null;
  /** Projects whose icons the row tries, in order, when its own checkout has none. */
  readonly projectIconFallbacks: ReadonlyArray<EnvironmentProject> | undefined;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind;
  readonly pane?: "screen" | "sidebar";
  readonly sidebarLayout?: SidebarRowLayout;
  readonly showPendingDivider: boolean;
  readonly showTrailingDivider?: boolean;
  readonly onSelectPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingNewTask) => void;
  readonly fullSwipeWidth?: number;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly activationKey?: string;
  readonly simultaneousSwipeGesture?: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
}) {
  const { pendingTask, onSelectPendingTask, onDeletePendingTask } = props;
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const titleTypography = useScaledTextRole("body");
  const metadataTypography = useScaledTextRole("label");
  const projectIconSize = titleTypography.fontSize * 1.25 * fontScale;
  const machineIconSize = metadataTypography.fontSize * fontScale;
  // Android's nonlinear system text scaling can differ from the fontScale estimate.
  const [androidTitleLineHeight, setTitleLineHeight] = useState(
    titleTypography.lineHeight * fontScale,
  );
  const titleLineHeight =
    Platform.OS === "android" ? androidTitleLineHeight : titleTypography.lineHeight * fontScale;
  const dormant = useSwipeRowDormant(props.activationKey);
  const theme = useUniwindTheme();
  const sidebarPane = props.pane === "sidebar";
  const { themeId } = useAppearancePreferences();
  const selected = props.selected ?? false;
  const rowAppearance = getThreadListV2RowAppearance(theme, sidebarPane, selected);
  const gt = useGT();
  const m = useMessages();
  const isDraft = pendingTask.kind === "draft";
  const deleteLabel = isDraft
    ? gt({ context: "verb, thread action" })`Discard`
    : gt({ context: "verb, thread action" })`Delete`;
  const handleDelete = useCallback(
    () => onDeletePendingTask(pendingTask),
    [onDeletePendingTask, pendingTask],
  );
  const deleteAction = useMemo(
    () => ({
      accessibilityLabel: isDraft
        ? gt`Discard ${{ title: pendingTask.title }}`
        : gt`Delete ${{ title: pendingTask.title }}`,
      destructive: true,
      icon: "trash" as const,
      label: deleteLabel,
      onPress: handleDelete,
    }),
    [deleteLabel, gt, handleDelete, isDraft, pendingTask.title],
  );
  const projectCwd = props.project?.workspaceRoot || null;
  // Drafts only; the reads are shared per-project atoms, and queued rows skip them.
  const projectDefaults = useNewTaskProjectDefaults(isDraft ? props.project : null);
  const draftDefaults = {
    canChooseWorkspace: !projectDefaults.isScratch,
    defaultMode: projectDefaults.defaultWorkspaceMode,
    defaultModeSettled: projectDefaults.defaultWorkspaceModeSettled,
  };
  const draftBranchRefs = useBranches({
    environmentId: pendingTask.environmentId,
    cwd:
      isDraft && pendingDraftBranchNeedsRefs(pendingTask.draft, draftDefaults) ? projectCwd : null,
  });
  const branch = isDraft
    ? resolvePendingDraftBranch({
        draft: pendingTask.draft,
        defaults: draftDefaults,
        isGitRepo: draftBranchRefs.data?.isRepo ?? true,
        branches: draftBranchRefs.data?.refs ?? [],
        projectCwd,
      })
    : pendingTask.branch;

  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      if (nativeEvent.event === "delete") onDeletePendingTask(pendingTask);
    },
    [onDeletePendingTask, pendingTask],
  );

  const projectTitle = props.project?.title ?? pendingTask.projectTitle ?? "";
  const titleTextInset = props.project ? projectIconSize + 8 : 0;
  const rowContent = (
    <>
      <View className="flex-row items-start gap-2">
        {props.project ? (
          <View className="justify-center" style={{ height: titleLineHeight }}>
            <ProjectFavicon
              environmentId={pendingTask.environmentId}
              faviconPath={props.project.faviconPath}
              projectIcon={props.project.projectIcon}
              projectId={props.project.id}
              size={projectIconSize}
              projectTitle={props.project.title}
              workspaceRoot={props.project.workspaceRoot}
              fallbackProjects={props.projectIconFallbacks ?? []}
            />
          </View>
        ) : null}
        <Text
          className={cn(
            "flex-1 text-base font-t3-medium",
            selected
              ? selectedThreadRowColors.foregroundClassName
              : rowAppearance.foregroundClassName,
          )}
          numberOfLines={2}
          onTextLayout={
            Platform.OS === "android"
              ? ({ nativeEvent }) => {
                  const firstLine = nativeEvent.lines[0];
                  if (firstLine && Math.abs(firstLine.height - titleLineHeight) > 0.5) {
                    setTitleLineHeight(firstLine.height);
                  }
                }
              : undefined
          }
        >
          {pendingTask.title}
        </Text>
        {isDraft ? (
          <View className="flex-row items-center gap-1" style={{ minHeight: titleLineHeight }}>
            <SymbolView
              name="square.and.pencil"
              size={13}
              tintColorClassName={
                selected
                  ? selectedThreadRowColors.iconTintClassName
                  : "accent-adaptive-amber-700-300"
              }
              type="monochrome"
              weight="semibold"
            />
            <Text
              className={cn(
                "text-xs font-t3-bold",
                selected
                  ? selectedThreadRowColors.foregroundClassName
                  : "text-adaptive-amber-700-300",
              )}
            >
              <T>Draft</T>
            </Text>
          </View>
        ) : null}
      </View>
      {!isDraft ? (
        <View className="mt-1" style={{ paddingLeft: titleTextInset }}>
          <Text
            className={cn(
              "text-xs",
              selected
                ? selectedThreadRowColors.foregroundClassName
                : rowAppearance.tertiaryForegroundClassName,
            )}
          >
            <T>Sends on reconnect</T>
          </Text>
        </View>
      ) : null}
      {branch || props.environmentLabel ? (
        <View className="mt-1 flex-row items-center gap-1" style={{ paddingLeft: titleTextInset }}>
          {props.environmentLabel && props.environmentMachine ? (
            <EnvironmentMachineSymbol
              kind={props.environmentMachine}
              size={machineIconSize}
              tintColorClassName={
                selected
                  ? selectedThreadRowColors.mutedIconTintClassName
                  : rowAppearance.tertiaryIconTintClassName
              }
            />
          ) : null}
          <Text
            className={cn(
              "shrink text-xs text-foreground-muted",
              selected
                ? selectedThreadRowColors.mutedForegroundClassName
                : rowAppearance.mutedForegroundClassName,
            )}
            numberOfLines={1}
          >
            {branch ? (
              <Text
                className={cn(
                  "font-mono text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.mutedForegroundClassName,
                )}
              >
                {branch}
              </Text>
            ) : null}
            {branch && props.environmentLabel ? "  ·  " : null}
            {props.environmentLabel ? (
              <Text
                className={cn(
                  "text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
              >
                {props.environmentLabel}
              </Text>
            ) : null}
          </Text>
        </View>
      ) : null}
    </>
  );

  return (
    <>
      {props.showPendingDivider ? (
        <ThreadListV2SectionDivider
          label={gt({ context: "section of tasks not yet sent" })`Unsent`}
          pane={props.pane}
        />
      ) : null}
      <ThreadSwipeable
        dormant={dormant}
        threadKey={pendingTask.key}
        backgroundColor={rowAppearance.swipeBackgroundColor}
        containerStyle={rowAppearance.swipeContainerStyle}
        enableTrackpadSwipe
        fullSwipeAction="primary"
        fullSwipeWidth={props.fullSwipeWidth ?? windowWidth - 32}
        listAnimatesLayout
        onDelete={handleDelete}
        onSwipeableClose={props.onSwipeableClose}
        onSwipeableWillOpen={props.onSwipeableWillOpen}
        primaryAction={deleteAction}
        secondaryAction={null}
        resetKey={pendingTask.key}
        simultaneousWith={props.simultaneousSwipeGesture}
        threadTitle={pendingTask.title}
      >
        {() => (
          <Menu
            actions={(isDraft ? DRAFT_TASK_MENU_ACTIONS : PENDING_TASK_MENU_ACTIONS).map(
              (action) => ({
                ...action,
                title: m(action.title),
              }),
            )}
            onPressAction={handleMenuAction}
            shouldOpenOnLongPress
          >
            <RowPressable
              accessibilityHint={
                isDraft
                  ? gt`Opens the draft in the new task composer. Swipe left to discard.`
                  : gt`Sends when the environment reconnects. Opens the task for editing. Swipe left to delete.`
              }
              accessibilityLabel={pendingTask.title}
              accessibilityRole="button"
              accessibilityState={{ selected: props.selected ?? false }}
              key={pendingTask.key}
              className={rowAppearance.className}
              interactionClassName={rowAppearance.interactionClassName}
              interactionOpacity={rowAppearance.interactionOpacity}
              onPress={() => onSelectPendingTask(pendingTask)}
              style={rowAppearance.cardStyle}
            >
              {sidebarPane ? (
                <SidebarPendingRowContent
                  layout={props.sidebarLayout ?? "activity"}
                  title={pendingTask.title}
                  projectTitle={projectTitle || null}
                  draft={isDraft}
                  selected={props.selected ?? false}
                  ocean={themeId === "fincke-ocean"}
                  theme={theme}
                />
              ) : (
                <View>
                  <View className={THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME}>{rowContent}</View>
                  {THREAD_LIST_V2_ROW_DIVIDERS && props.showTrailingDivider !== false ? (
                    <View className="ml-5 h-px bg-border-subtle" />
                  ) : null}
                </View>
              )}
            </RowPressable>
          </Menu>
        )}
      </ThreadSwipeable>
    </>
  );
});

// the group name over its first row, with a rule down the side of every member
function ThreadGroupOutline(props: {
  readonly heading: string | null;
  readonly headingClassName: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <View>
      {props.heading ? (
        <Text className={cn("font-t3-medium", props.headingClassName)} numberOfLines={1}>
          {props.heading}
        </Text>
      ) : null}
      <View className={cn("border-l border-border-subtle", props.className)}>{props.children}</View>
    </View>
  );
}

export const ThreadListV2Row = memo(function ThreadListV2Row(props: {
  readonly outline?: ThreadGroupRow | undefined;
  readonly thread: EnvironmentThreadShell;
  readonly variant: ThreadListV2Variant;
  readonly hasQueuedMessages?: boolean;
  readonly snoozed?: boolean;
  readonly pinned?: boolean;
  readonly wokeAt: string | null;
  readonly snoozeWakeLabelText?: string;
  readonly timeLabel: string;
  readonly snoozePresetMinute: string | undefined;
  readonly resolvedSnoozePresets: ReadonlyArray<SnoozePreset> | undefined;
  readonly project: EnvironmentProject | null;
  /** Projects whose icons the row tries, in order, when its own checkout has none. */
  readonly projectIconFallbacks: ReadonlyArray<EnvironmentProject> | undefined;
  readonly projectTitle?: string;
  readonly providers: ReadonlyArray<ThreadListProvider> | undefined;
  readonly providerInstance: ThreadRowProviderInstance | null;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind;
  readonly pane?: "screen" | "sidebar";
  readonly sidebarLayout?: SidebarRowLayout;
  readonly showTrailingDivider?: boolean;
  // fincke: Active heading above the first active row, closing the Working shelf
  readonly showActiveHeading?: boolean;
  readonly selected?: boolean;
  readonly selectionMode?: boolean;
  readonly multiSelected?: boolean;
  readonly onStartMultiSelect?: (thread: EnvironmentThreadShell) => void;
  readonly onToggleMultiSelect?: (thread: EnvironmentThreadShell) => void;
  readonly fullSwipeWidth?: number;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenThreadPullRequests: (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
  readonly onRegenerateThreadTitle: (thread: EnvironmentThreadShell) => void;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (thread: EnvironmentThreadShell, snoozedUntil: string) => void;
  readonly onUnsnoozeThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnsettleThread: (thread: EnvironmentThreadShell) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onPinThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => void;
  readonly onSetThreadAutoSettle: (thread: EnvironmentThreadShell, enabled: boolean) => void;
  readonly settlementSupported: boolean;
  readonly snoozeSupported: boolean;
  readonly snoozePresets: ReadonlyArray<SnoozePresetSetting> | undefined;
  readonly pinningSupported: boolean;
  readonly autoSettleOptOutSupported: boolean;
  readonly titleRegenerationSupported: boolean;
  readonly canOperateThread: boolean;
  readonly triageOnly: boolean;
  readonly canMoveThreads: boolean;
  readonly reorderSupported?: boolean;
  readonly onMoveThread?: (
    thread: EnvironmentThreadShell,
    direction: ThreadMoveDestination,
  ) => void;
  readonly canMoveUp?: boolean;
  readonly canMoveDown?: boolean;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly activationKey?: string;
  readonly searchMatch?: EnvironmentThreadSearchMatch;
  readonly searchQuery?: string;
  readonly simultaneousSwipeGesture?: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
}) {
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const titleTypography = useScaledTextRole("body");
  const metadataTypography = useScaledTextRole("label");
  const projectIconSize = titleTypography.fontSize * 1.25 * fontScale;
  const machineIconSize = metadataTypography.fontSize * fontScale;
  // Android's nonlinear system text scaling can differ from the fontScale estimate.
  const [androidTitleLineHeight, setTitleLineHeight] = useState(
    titleTypography.lineHeight * fontScale,
  );
  const titleLineHeight =
    Platform.OS === "android" ? androidTitleLineHeight : titleTypography.lineHeight * fontScale;
  const gt = useGT();
  const m = useMessages();
  const {
    thread,
    variant,
    onSelectThread,
    onOpenThreadPullRequests,
    onDeleteThread,
    onRenameThread,
    onRegenerateThreadTitle,
    onNewThreadOnBranch,
    onSettleThread,
    onSnoozeThread,
    onUnsnoozeThread,
    onUnsettleThread,
    onArchiveThread,
    onPinThread,
    onUnpinThread,
    onSetThreadAutoSettle,
    onMoveThread,
    onStartMultiSelect,
    onToggleMultiSelect,
  } = props;
  const snoozedRow = props.snoozed === true;
  const pinnedRow = props.pinned === true;
  const selectionMode = props.selectionMode === true;
  const multiSelected = selectionMode && props.multiSelected === true;
  const inFolder = variant === "folder";
  const dormant = useSwipeRowDormant(props.activationKey);

  const selectThread = () => onSelectThread(thread);
  const { providerStack, providerIconUrl } = useMemo(() => {
    const provider = props.providers?.find(
      (candidate) =>
        candidate.instanceId ===
        (thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId),
    );
    return {
      providerStack: resolveThreadListV2ProviderStack(thread, props.providers),
      providerIconUrl: provider?.iconUrl,
    };
  }, [thread, props.providers]);

  const providerInstance = props.providerInstance;
  const providerNameLabel = providerInstance
    ? providerInstanceNameLabel({
        provider: providerInstance.driverKind,
        iconUrl: providerIconUrl,
        displayName: providerInstance.displayName,
        showBadge: providerInstance.showBadge,
      })
    : null;
  const pr = useThreadPr(thread);
  const prBadgeLabel = pr ? resolveThreadPrBadgeAction(pr, m).accessibilityLabel : null;
  const handleOpenPullRequests = useCallback(() => {
    if (pr) onOpenThreadPullRequests(thread, pr);
  }, [onOpenThreadPullRequests, pr, thread]);

  const theme = useUniwindTheme();
  const sidebarPane = props.pane === "sidebar";
  const selected = props.selected === true;
  const { themeId, monoFontFamily } = useAppearancePreferences();
  const ocean = themeId === "fincke-ocean";
  const rowAppearance = getThreadListV2RowAppearance(theme, sidebarPane, selected);

  const rawStatus = resolveThreadListV2Status(thread);
  const status = resolveThreadListV2RowStatus(thread);
  const isUnread = status === "ready" && threadHasUnseenCompletion(thread);
  const baseStatusLabel = STATUS_LABEL_BY_STATUS[status];
  const workingLabel =
    ocean && baseStatusLabel && (status === "working" || status === "input")
      ? {
          ...baseStatusLabel,
          className: status === "working" ? "text-primary-text" : "text-warning-foreground",
          iconTintClassName:
            status === "working" ? "accent-primary-text" : "accent-warning-foreground",
        }
      : baseStatusLabel;
  const showsWoke = status === "ready" && props.wokeAt !== null;
  const syncing = useAtomValue(staleThreadRowEnvironmentIdsAtom, (ids) =>
    ids.has(thread.environmentId),
  );
  // A completion read from rows that are still checking in can be old news.
  const showsUnread = isUnread && !syncing;
  const statusEntry =
    (status === "working" && workingLabel !== undefined && thread.goal?.status === "active"
      ? {
          ...workingLabel,
          label: msg({ context: "thread status, working toward a goal" })`Goal`,
        }
      : workingLabel) ??
    (showsUnread
      ? ocean
        ? {
            ...DONE_STATUS_LABEL,
            className: "text-update-foreground",
            iconTintClassName: "accent-update-foreground",
          }
        : DONE_STATUS_LABEL
      : undefined);
  const statusLabel = statusEntry && {
    ...statusEntry,
    label: statusEntry.label === null ? null : m(statusEntry.label),
  };
  const recede = shouldFadeThreadRow({ status, selected });
  const pendingSync = useAtomValue(
    threadEnvironment.pendingSyncAtom(thread.environmentId),
    (threads) => threads.has(thread.id),
  );
  // Busy rows already fade, and rows that ask for something or wait to send stay clear.
  const syncDimmed = syncing && status === "ready" && !pendingSync;
  const isRegeneratingTitle = thread.titleRegeneration != null;
  const pendingLabel = gt({ context: "thread waiting to sync with its environment" })`Pending`;
  const timeLabel = pendingSync ? pendingLabel : props.timeLabel;
  const { snoozeWakeLabelText } = props;
  const hostPressure = useThreadHostPressureNote(thread.environmentId, thread.id);
  const baseAccessibilityLabel = threadListV2RowAccessibilityLabel(
    {
      title: thread.title,
      variant,
      woke: !pendingSync && showsWoke,
      // Working and waiting rows show only an icon and a duration, so name them for speech.
      statusLabel:
        statusLabel &&
        (statusLabel.label ??
          (status === "waiting"
            ? gt({ context: "thread status" })`Waiting`
            : gt({ context: "thread status" })`Working`)),
      timeLabel,
      snoozeWakeLabel: snoozedRow && !pendingSync ? snoozeWakeLabelText : undefined,
      providerNameLabel,
      hasQueuedMessages: props.hasQueuedMessages === true,
      regeneratingTitle: isRegeneratingTitle,
    },
    m,
  );
  const threadAccessibilityLabel =
    hostPressure === null
      ? baseAccessibilityLabel
      : `${baseAccessibilityLabel}, ${hostPressure.title}`;
  // The group heading is drawn inside its first row, so that row announces it.
  const rowAccessibilityLabel = props.outline?.heading
    ? `${props.outline.heading}, ${threadAccessibilityLabel}`
    : threadAccessibilityLabel;

  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const markThreadUnread = useAtomCommand(threadEnvironment.markUnread, { reportFailure: false });
  const handleAcknowledgeWoke = useCallback(() => {
    if (selectionMode) {
      onToggleMultiSelect?.(thread);
      return;
    }
    if (props.wokeAt === null) return;
    void visitThread({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, visitedAt: props.wokeAt },
    });
  }, [onToggleMultiSelect, props.wokeAt, selectionMode, thread, visitThread]);
  const unread = threadIsUnread(thread, props.wokeAt);
  // Older servers cannot persist read state, so their rows get no read toggle.
  // Mark unread needs a completed run to fall back to.
  const readToggleAvailable =
    thread.lastVisitedAt !== undefined &&
    (unread || (thread.latestRun?.completedAt != null && threadCanArchive(thread.runtime)));
  const readToggleSupported = readToggleAvailable && variant !== "slim";
  const handleToggleRead = useCallback(() => {
    if (!unread) {
      void markThreadUnread({
        environmentId: thread.environmentId,
        input: { threadId: thread.id },
      });
      return;
    }
    // Visit at the shell's own timestamps so client clock skew cannot leave it unread.
    const visitedAt = [thread.latestRun?.completedAt, props.wokeAt].reduce<string>(
      (latest, candidate) =>
        candidate != null && Date.parse(candidate) > Date.parse(latest) ? candidate : latest,
      thread.updatedAt,
    );
    void visitThread({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, visitedAt },
    });
  }, [markThreadUnread, props.wokeAt, thread, unread, visitThread]);
  const leadingAction = useMemo(
    () =>
      !readToggleSupported
        ? undefined
        : unread
          ? {
              accessibilityLabel: `Mark ${thread.title} read`,
              icon: "checkmark.circle" as const,
              label: "Read",
              onPress: handleToggleRead,
            }
          : {
              accessibilityLabel: `Mark ${thread.title} unread`,
              icon: "circle.fill" as const,
              label: "Unread",
              onPress: handleToggleRead,
            },
    [handleToggleRead, readToggleSupported, thread.title, unread],
  );
  // VoiceOver cannot focus buttons inside the accessible row.
  const rowAccessibilityActions = useMemo(
    () => [
      ...(prBadgeLabel ? [{ name: "openPullRequests", label: prBadgeLabel }] : []),
      ...(showsWoke ? [{ name: "dismissWoke", label: gt`Dismiss Woke notification` }] : []),
      ...(hostPressure ? [{ name: "hostPressure", label: hostPressure.title }] : []),
      ...(leadingAction
        ? [{ name: "toggleRead", label: unread ? gt`Mark read` : gt`Mark unread` }]
        : []),
    ],
    [gt, hostPressure, leadingAction, prBadgeLabel, showsWoke, unread],
  );

  const handleDelete = useCallback(() => onDeleteThread(thread), [onDeleteThread, thread]);
  const handleRename = useCallback(() => onRenameThread(thread), [onRenameThread, thread]);
  const { canOperateThread, triageOnly } = props;
  const canContinueElsewhere = props.canMoveThreads && threadCanStartHandoff(thread.handoff);
  const canMoveWorkspace =
    useCanMoveThreadWorkspace(thread.environmentId) &&
    thread.lineage.relationshipToParent !== "subagent" &&
    threadCanStartHandoff(thread.handoff) &&
    thread.archivedAt === null;
  const navigation = useNavigation();
  const handleRegenerateTitle = useCallback(
    () => onRegenerateThreadTitle(thread),
    [onRegenerateThreadTitle, thread],
  );
  const handleSettle = useCallback(() => onSettleThread(thread), [onSettleThread, thread]);
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  // Recycling changes identity without remounting; clear local UI directly because equality may skip the render closure.
  const rowIdentity = `${thread.environmentId}:${thread.id}`;
  const [boundIdentity, setBoundIdentity] = useState(rowIdentity);
  if (boundIdentity !== rowIdentity) {
    setBoundIdentity(rowIdentity);
    setCustomSnoozeOpen(false);
  }
  const handleSnooze = useCallback(
    (snoozedUntil: string) => onSnoozeThread(thread, snoozedUntil),
    [onSnoozeThread, thread],
  );
  const handleUnsnooze = useCallback(() => onUnsnoozeThread(thread), [onUnsnoozeThread, thread]);
  const handleUnsettle = useCallback(() => onUnsettleThread(thread), [onUnsettleThread, thread]);
  const handlePin = useCallback(() => onPinThread(thread), [onPinThread, thread]);
  const handleUnpin = useCallback(() => onUnpinThread(thread), [onUnpinThread, thread]);
  const handleSetAutoSettle = useCallback(
    (enabled: boolean) => onSetThreadAutoSettle(thread, enabled),
    [onSetThreadAutoSettle, thread],
  );
  const handleMoveUp = useCallback(() => onMoveThread?.(thread, "up"), [onMoveThread, thread]);
  const handleMoveDown = useCallback(() => onMoveThread?.(thread, "down"), [onMoveThread, thread]);
  const handleArchive = useCallback(() => onArchiveThread(thread), [onArchiveThread, thread]);

  const canUnsettle = variant === "slim";
  // The gate's only time-dependent edge is the queued-turn grace window, so its
  // expiry is known without a clock: evaluate at the message's own timestamp.
  // A gate held by runtime status has no expiry, and no clock tick opens it.
  const snoozeGateExpiryMs = props.snoozeSupported
    ? resolveThreadListV2SnoozeGateExpiryMs(thread, { now: thread.latestUserMessageAt ?? "" })
    : null;
  // The window is inclusive, so wake just past it.
  const snoozeGateNowMs = useNowAfter(snoozeGateExpiryMs === null ? null : snoozeGateExpiryMs + 1);
  const snoozeGateNow = new Date(snoozeGateNowMs).toISOString();
  const swipeActions = resolveThreadListV2SwipeActions({
    variant,
    settlementSupported: props.settlementSupported,
    snoozeSupported: props.snoozeSupported,
    snoozable: canSnooze(thread, { now: snoozeGateNow }),
    snoozed: snoozedRow,
  });
  const snoozePresets =
    swipeActions.secondary === "snooze" && props.snoozePresetMinute && props.resolvedSnoozePresets
      ? props.resolvedSnoozePresets
      : resolveThreadListV2SnoozePresets(
          {
            secondary: swipeActions.secondary,
            now: props.snoozePresetMinute ?? snoozeGateNow,
            presets: props.snoozePresets,
          },
          m,
        );
  const snoozePresetActions = useMemo<MenuAction[]>(
    () => [
      ...snoozePresets.map((preset) => ({
        id: `snooze:${preset.id}`,
        title: preset.label,
        subtitle: preset.whenLabel,
      })),
      { id: "snooze:custom", title: gt({ context: "custom snooze time" })`Custom…` },
    ],
    [gt, snoozePresets],
  );
  const reorderMenuItems = useMemo<MenuAction[]>(
    () =>
      props.reorderSupported === true
        ? [
            { id: "arrange", title: gt`Arrange threads…`, image: "line.3.horizontal" },
            {
              id: "move-up",
              title: gt`Move up`,
              image: "arrow.up",
              attributes: { disabled: props.canMoveUp !== true },
            } satisfies MenuAction,
            {
              id: "move-down",
              title: gt`Move down`,
              image: "arrow.down",
              attributes: { disabled: props.canMoveDown !== true },
            } satisfies MenuAction,
          ]
        : props.pinningSupported
          ? [{ id: "arrange", title: gt`Arrange threads…`, image: "line.3.horizontal" }]
          : [],
    [gt, props.canMoveDown, props.canMoveUp, props.pinningSupported, props.reorderSupported],
  );
  const pinMenuItems = useMemo<MenuAction[]>(
    () =>
      props.pinningSupported
        ? [
            thread.pinnedAt != null
              ? {
                  id: "unpin",
                  title: gt({ context: "verb, thread action" })`Unpin`,
                  image: "pin.slash",
                }
              : { id: "pin", title: gt({ context: "verb, thread action" })`Pin`, image: "pin" },
          ]
        : [],
    [gt, props.pinningSupported, thread.pinnedAt],
  );
  const autoSettleMenuItems = useMemo<MenuAction[]>(
    () =>
      props.autoSettleOptOutSupported
        ? [
            {
              id: "auto-settle",
              title: gt`Auto-archive`,
              image: "timer",
              subactions: [
                {
                  id: "auto-settle:enabled",
                  title: gt`Follow settings`,
                  state: thread.autoSettleDisabledAt == null ? "on" : "off",
                },
                {
                  id: "auto-settle:disabled",
                  title: gt({ context: "never auto-settle this thread" })`Never`,
                  state: thread.autoSettleDisabledAt == null ? "off" : "on",
                },
              ],
            } satisfies MenuAction,
          ]
        : [],
    [gt, props.autoSettleOptOutSupported, thread.autoSettleDisabledAt],
  );
  const canTurnIntoProject = canTurnThreadIntoProject(thread);
  const secondaryMetaItems = useMemo<MenuAction[]>(
    () => [
      ...(readToggleAvailable
        ? [
            {
              id: "toggle-read",
              title: unread ? gt`Mark read` : gt`Mark unread`,
              image: unread ? "checkmark.circle" : "envelope.badge",
            } satisfies MenuAction,
          ]
        : []),
      ...buildThreadTitleRegenerationMenuItems(
        {
          supported: props.titleRegenerationSupported,
          isRegenerating: isRegeneratingTitle,
        },
        m,
      ),
    ],
    [gt, m, props.titleRegenerationSupported, readToggleAvailable, isRegeneratingTitle, unread],
  );
  const menuActions = useMemo<MenuAction[]>(() => {
    const localized = (action: UnresolvedMenuAction): MenuAction => ({
      ...action,
      title: m(action.title),
    });
    const quickTail: MenuAction[] = [
      ...(onStartMultiSelect
        ? [
            {
              id: "select",
              title: gt({ context: "verb, enters multi-select mode for threads" })`Select`,
              image: "checkmark.circle",
            },
          ]
        : []),
      {
        id: "rename",
        title: gt({ context: "verb, thread action" })`Rename`,
        image: "square.and.pencil",
      },
    ];
    const organizeBase: MenuAction[] = [
      ...(canMoveWorkspace
        ? [
            {
              id: "move-workspace",
              title: gt`Move to project…`,
              image: "folder",
              attributes: { disabled: !threadCanArchive(thread.runtime) },
            } satisfies MenuAction,
          ]
        : []),
      ...(canTurnIntoProject
        ? [
            {
              id: "turn-into-project",
              title: gt`Turn into project`,
              image: "folder.badge.plus",
              attributes: { disabled: !threadCanArchive(thread.runtime) },
            } satisfies MenuAction,
          ]
        : []),
      ...(thread.branch
        ? [
            {
              id: "new-thread-on-branch",
              title: getThreadListV2NewBranchMenuTitle(thread.branch, m),
              image: "square.and.pencil",
            },
          ]
        : []),
    ];
    const handOffActions: MenuAction[] = canContinueElsewhere
      ? [
          {
            id: "continue-elsewhere",
            title: gt`Continue on another machine`,
            image: "arrow.up.right",
            // The server refuses a move while a turn runs.
            attributes: { disabled: !threadCanArchive(thread.runtime) },
          },
        ]
      : [];
    const copyActions: MenuAction[] = [
      { id: "copy-thread", title: gt`Copy thread`, image: "text.bubble" },
      { id: "copy-thread-id", title: gt`Copy thread ID`, image: "doc.on.doc" },
    ];
    const archiveAction = localized(LEGACY_MENU_ACTIONS[0]!);
    const shared = {
      secondary: secondaryMetaItems,
      handOff: handOffActions,
    };
    const trailingWithArchive = [...copyActions, ...autoSettleMenuItems, archiveAction];
    if (snoozedRow) {
      return layoutThreadListV2RowMenuActions(
        {
          ...shared,
          direct: [localized(SNOOZED_MENU_ACTIONS[0]!), ...quickTail],
          organize: organizeBase,
          trailing: trailingWithArchive,
          destructive: [localized(SNOOZED_MENU_ACTIONS[1]!)],
        },
        m,
      );
    }
    if (!props.settlementSupported) {
      return layoutThreadListV2RowMenuActions(
        {
          ...shared,
          direct: [archiveAction, ...pinMenuItems, ...quickTail],
          organize: [...organizeBase, ...reorderMenuItems],
          trailing: copyActions,
          destructive: [localized(LEGACY_MENU_ACTIONS[1]!)],
        },
        m,
      );
    }
    if (canUnsettle) {
      return layoutThreadListV2RowMenuActions(
        {
          ...shared,
          direct: [localized(SLIM_MENU_ACTIONS[0]!), ...pinMenuItems, ...quickTail],
          organize: [
            ...organizeBase,
            ...reorderMenuItems.filter(
              (action) => action.id !== "move-up" && action.id !== "move-down",
            ),
          ],
          trailing: trailingWithArchive,
          destructive: [localized(SLIM_MENU_ACTIONS[1]!)],
        },
        m,
      );
    }
    return layoutThreadListV2RowMenuActions(
      {
        ...shared,
        direct: [
          localized(CARD_MENU_ACTIONS[0]!),
          ...(swipeActions.secondary === "snooze"
            ? [
                {
                  id: "snooze",
                  title: gt({ context: "verb, thread action" })`Snooze`,
                  image: "clock",
                  subactions: snoozePresetActions,
                },
              ]
            : []),
          ...pinMenuItems,
          ...quickTail,
        ],
        organize: [...organizeBase, ...reorderMenuItems],
        trailing: trailingWithArchive,
        destructive: [localized(CARD_MENU_ACTIONS[1]!)],
      },
      m,
    );
  }, [
    autoSettleMenuItems,
    canContinueElsewhere,
    canMoveWorkspace,
    canTurnIntoProject,
    onStartMultiSelect,
    thread.runtime,
    canUnsettle,
    pinMenuItems,
    props.settlementSupported,
    reorderMenuItems,
    secondaryMetaItems,
    snoozePresetActions,
    snoozedRow,
    gt,
    m,
    swipeActions.secondary,
    thread.branch,
  ]);
  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      if (nativeEvent.event === "select") {
        onStartMultiSelect?.(thread);
        return;
      }
      if (nativeEvent.event === "new-thread-on-branch") onNewThreadOnBranch(thread);
      if (nativeEvent.event === "settle") handleSettle();
      if (nativeEvent.event === "unsettle") handleUnsettle();
      if (nativeEvent.event === "unsnooze") handleUnsnooze();
      if (nativeEvent.event === "pin") handlePin();
      if (nativeEvent.event === "unpin") handleUnpin();
      if (nativeEvent.event === "auto-settle:enabled") handleSetAutoSettle(true);
      if (nativeEvent.event === "auto-settle:disabled") handleSetAutoSettle(false);
      if (nativeEvent.event === "arrange") appAtomRegistry.set(threadArrangementOpenAtom, true);
      if (nativeEvent.event === "move-up") handleMoveUp();
      if (nativeEvent.event === "move-down") handleMoveDown();
      if (nativeEvent.event === "archive") handleArchive();
      if (nativeEvent.event === "rename") handleRename();
      if (nativeEvent.event === "regenerate-title") handleRegenerateTitle();
      if (nativeEvent.event === "turn-into-project") void turnThreadIntoProject(thread);
      if (nativeEvent.event === "toggle-read") handleToggleRead();
      if (nativeEvent.event === "copy-thread") {
        const target = threadChipCopyTarget(
          { environmentId: thread.environmentId, threadId: thread.id },
          thread.title,
          m,
        );
        void copyThreadReference(target).then((didCopy) => {
          if (!didCopy) Dialog.alert(target.failureTitle, gt`Try copying this thread again.`);
        });
      }
      if (nativeEvent.event === "copy-thread-id") {
        copyTextWithHaptic(thread.id, { target: "thread-id" });
      }
      if (nativeEvent.event === "move-workspace") {
        navigation.navigate("ThreadWorkspace", {
          environmentId: thread.environmentId,
          threadId: thread.id,
          mode: "project",
        });
      }
      if (nativeEvent.event === "continue-elsewhere") {
        navigation.navigate("ThreadHandoff", {
          environmentId: thread.environmentId,
          threadId: thread.id,
        });
      }
      if (nativeEvent.event === "delete") handleDelete();
      if (nativeEvent.event === "snooze:custom") {
        setCustomSnoozeOpen(true);
        return;
      }
      const snoozeSelection = resolveThreadListV2SnoozeMenuSelection({
        event: nativeEvent.event,
        displayedPresets: snoozePresets,
        now: new Date(),
        presets: props.snoozePresets,
      });
      if (snoozeSelection._tag === "selected") {
        handleSnooze(snoozeSelection.preset.snoozedUntil);
      } else if (snoozeSelection._tag === "expired") {
        Dialog.alert(
          gt`Could not snooze thread`,
          gt`That snooze time has passed. Choose another time.`,
        );
      }
    },
    [
      gt,
      m,
      navigation,
      onNewThreadOnBranch,
      onStartMultiSelect,
      thread,
      handleArchive,
      handleDelete,
      handleRegenerateTitle,
      handleRename,
      handleMoveDown,
      handleMoveUp,
      handlePin,
      handleSettle,
      handleSnooze,
      handleSetAutoSettle,
      handleUnpin,
      handleUnsettle,
      handleUnsnooze,
      handleToggleRead,
      setCustomSnoozeOpen,
      snoozePresets,
      props.snoozePresets,
    ],
  );
  const primaryAction = useMemo(() => {
    if (swipeActions.primary === "archive") {
      return {
        accessibilityLabel: gt`Archive ${{ title: thread.title }}`,
        icon: "archivebox" as const,
        label: gt({ context: "verb, thread action" })`Archive`,
        swipeHint: gt`Opens the thread. Swipe left to archive.`,
        swipeSnoozeHint: gt`Opens the thread. Swipe left for archive and snooze actions.`,
        onPress: handleArchive,
      };
    }
    if (swipeActions.primary === "unsnooze") {
      return {
        accessibilityLabel: gt`Wake ${{ title: thread.title }} now`,
        icon: "clock" as const,
        label: gt({ context: "verb, thread action" })`Wake`,
        swipeHint: gt`Opens the thread. Swipe left to wake.`,
        swipeSnoozeHint: gt`Opens the thread. Swipe left for wake and snooze actions.`,
        onPress: handleUnsnooze,
      };
    }
    return swipeActions.primary === "unsettle"
      ? {
          accessibilityLabel: gt`Unarchive ${{ title: thread.title }}`,
          icon: "arrow.uturn.backward" as const,
          label: gt({ context: "verb, thread action" })`Unarchive`,
          swipeHint: gt`Opens the thread. Swipe left to unarchive.`,
          swipeSnoozeHint: gt`Opens the thread. Swipe left for unarchive and snooze actions.`,
          onPress: handleUnsettle,
        }
      : {
          accessibilityLabel: gt`Archive ${{ title: thread.title }}`,
          icon: "archivebox" as const,
          label: gt({ context: "verb, thread action" })`Archive`,
          swipeHint: gt`Opens the thread. Swipe left to archive.`,
          swipeSnoozeHint: gt`Opens the thread. Swipe left for archive and snooze actions.`,
          onPress: handleSettle,
        };
  }, [
    gt,
    handleArchive,
    handleSettle,
    handleUnsettle,
    handleUnsnooze,
    swipeActions.primary,
    thread.title,
  ]);
  const secondaryAction = useMemo(
    () =>
      swipeActions.secondary === "snooze"
        ? {
            accessibilityLabel: gt`Choose when to snooze ${{ title: thread.title }}`,
            icon: "clock" as const,
            label: gt({ context: "verb, thread action" })`Snooze`,
            menu: {
              actions: snoozePresetActions,
              onPressAction: handleMenuAction,
              title: gt`Snooze until`,
            },
            onPress: () => undefined,
          }
        : null,
    [gt, handleMenuAction, snoozePresetActions, swipeActions.secondary, thread.title],
  );
  const canSwipe =
    canOperateThread || (triageOnly && TRIAGE_MENU_ACTION_IDS.has(swipeActions.primary));
  const swipeAccessibilityHint = !canSwipe
    ? gt`Opens the thread`
    : secondaryAction === null
      ? primaryAction.swipeHint
      : primaryAction.swipeSnoozeHint;

  // fincke: ocean's material green, red & purple; drafts & unknown states stay muted
  const oceanPrColor =
    ocean && pr && pr.state !== null && !pr.isDraft ? finckePrStateColor(pr.state) : null;
  const prBadge = pr ? (
    <Pressable
      // Padding cancelled by negative margin grows the touch target into
      // the row padding without moving the badge.
      className="-m-2.5 flex-row items-center gap-1 p-2.5"
      accessibilityRole="button"
      accessibilityLabel={prBadgeLabel ?? undefined}
      onPress={handleOpenPullRequests}
      // Handle long-press so opening the iOS row menu cannot also open the PR on release.
      onLongPress={() => undefined}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <SymbolView
        name={
          pr.kind === "stack"
            ? PullRequestGlyph.stack
            : pr.state === null
              ? PullRequestGlyph.pullRequest
              : pullRequestStatus({ state: pr.state, isDraft: pr.isDraft }).icon
        }
        size={12}
        {...(oceanPrColor
          ? { tintColor: oceanPrColor }
          : {
              tintColorClassName:
                pr.state === null || pr.isDraft
                  ? rowAppearance.mutedIconTintClassName
                  : pr.state === "open"
                    ? "accent-adaptive-emerald-600-400"
                    : pr.state === "closed"
                      ? "accent-adaptive-rose-600-400"
                      : "accent-adaptive-violet-600-400",
            })}
      />
      <Text
        accessibilityLabel={pr.accessibilityLabel}
        className={cn("text-xs", pr.textClassName)}
        style={{ fontFamily: monoFontFamily, ...(oceanPrColor ? { color: oceanPrColor } : null) }}
      >
        {pr.label}
      </Text>
    </Pressable>
  ) : null;

  // a group's rows share their heading's traits, so each shows only what sets it apart
  const groupDifferences = props.outline?.differences;
  const cardProject = groupDifferences && !groupDifferences.project ? null : props.project;
  const cardEnvironmentLabel =
    groupDifferences && !groupDifferences.environment ? null : props.environmentLabel;
  const cardPrBadge = groupDifferences && !groupDifferences.pullRequest ? null : prBadge;
  const cardProviderInstance =
    groupDifferences && !groupDifferences.model ? null : providerInstance;
  const cardProviderLabel = groupDifferences
    ? formatModelSlugName(thread.modelSelection.model)
    : providerNameLabel;
  const cardError =
    rawStatus === "failed" || rawStatus === "limited" ? (thread.runtime?.lastError ?? null) : null;
  const showsCardDetails =
    groupDifferences === undefined ||
    Boolean(
      cardError || cardEnvironmentLabel || hostPressure || cardPrBadge || cardProviderInstance,
    );
  const titleTextInset = cardProject ? projectIconSize + 8 : 0;
  const cardContent = (
    <>
      <View className="flex-row items-start gap-2">
        {cardProject ? (
          <View className="justify-center" style={{ height: titleLineHeight }}>
            <ProjectFavicon
              environmentId={thread.environmentId}
              faviconPath={cardProject.faviconPath}
              projectIcon={cardProject.projectIcon}
              projectId={cardProject.id}
              size={projectIconSize}
              projectTitle={cardProject.title}
              workspaceRoot={cardProject.workspaceRoot}
              fallbackProjects={props.projectIconFallbacks ?? []}
            />
          </View>
        ) : null}
        <Text
          className={cn(
            "flex-1 text-base",
            !recede && "font-t3-medium",
            selected
              ? selectedThreadRowColors.foregroundClassName
              : rowAppearance.foregroundClassName,
            isRegeneratingTitle && "opacity-55",
          )}
          numberOfLines={2}
          onTextLayout={
            Platform.OS === "android"
              ? ({ nativeEvent }) => {
                  const firstLine = nativeEvent.lines[0];
                  if (firstLine && Math.abs(firstLine.height - titleLineHeight) > 0.5) {
                    setTitleLineHeight(firstLine.height);
                  }
                }
              : undefined
          }
        >
          {thread.title}
        </Text>
        <View className="flex-row items-center gap-1.5" style={{ minHeight: titleLineHeight }}>
          {props.hasQueuedMessages ? <QueuedMessageIcon selected={selected} /> : null}
          {pinnedRow ? (
            <SymbolView
              name="pin"
              size={11}
              tintColorClassName={rowAppearance.mutedIconTintClassName}
              type="monochrome"
            />
          ) : null}
          {showsWoke ? (
            <Pressable
              className="-m-2.5 flex-row items-center gap-1 p-2.5"
              accessibilityRole="button"
              accessibilityLabel={gt`Dismiss Woke notification`}
              onPress={handleAcknowledgeWoke}
              onLongPress={() => undefined}
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <SymbolView
                name="alarm"
                size={13}
                tintColorClassName={
                  selected ? selectedThreadRowColors.iconTintClassName : "accent-warning-foreground"
                }
                type="monochrome"
                weight="semibold"
              />
              <Text
                className={cn(
                  "text-xs font-t3-bold",
                  selected
                    ? selectedThreadRowColors.foregroundClassName
                    : "text-warning-foreground",
                )}
              >
                {gt({ context: "thread came back from snooze" })`Woke`}
              </Text>
            </Pressable>
          ) : statusLabel ? (
            <View className="flex-row items-center gap-1">
              <SymbolView
                name={statusLabel.icon}
                size={13}
                tintColorClassName={
                  selected
                    ? selectedThreadRowColors.iconTintClassName
                    : statusLabel.iconTintClassName
                }
                type="monochrome"
                weight="semibold"
              />
              <Text
                className={cn(
                  "text-xs font-t3-bold",
                  selected ? selectedThreadRowColors.foregroundClassName : statusLabel.className,
                )}
              >
                {statusLabel.label}
                {status === "preparing" || status === "working" ? (
                  <ThreadListV2Duration
                    environmentId={thread.environmentId}
                    startedAt={resolveThreadWorkingStartedAt(thread)}
                    leadingSpace={statusLabel.label !== null}
                  />
                ) : status === "waiting" ? (
                  <ThreadListV2Duration
                    environmentId={thread.environmentId}
                    startedAt={thread.latestRun?.completedAt ?? null}
                    leadingSpace={statusLabel.label !== null}
                  />
                ) : null}
              </Text>
            </View>
          ) : (
            <Text
              className={cn(
                "text-xs tabular-nums",
                selected
                  ? selectedThreadRowColors.foregroundClassName
                  : rowAppearance.tertiaryForegroundClassName,
              )}
            >
              {timeLabel}
            </Text>
          )}
        </View>
      </View>
      {props.searchMatch ? (
        <View className="mt-1" style={{ paddingLeft: titleTextInset }}>
          <ThreadSearchMatchExcerpt
            sidebar={sidebarPane}
            match={props.searchMatch}
            query={props.searchQuery ?? ""}
            selected={selected}
          />
        </View>
      ) : null}
      {showsCardDetails ? (
        <View className="mt-1 flex-row items-center gap-2" style={{ paddingLeft: titleTextInset }}>
          {cardError ? (
            <Text
              className={cn(
                "flex-1 text-xs",
                selected
                  ? selectedThreadRowColors.mutedForegroundClassName
                  : status === "limited"
                    ? "text-warning-foreground"
                    : "text-danger-foreground",
              )}
              numberOfLines={1}
            >
              {cardError}
            </Text>
          ) : cardEnvironmentLabel ? (
            <View className="min-w-0 flex-1 flex-row items-center gap-1">
              {props.environmentMachine ? (
                <EnvironmentMachineSymbol
                  kind={props.environmentMachine}
                  size={machineIconSize}
                  tintColorClassName={
                    selected
                      ? selectedThreadRowColors.mutedIconTintClassName
                      : rowAppearance.tertiaryIconTintClassName
                  }
                />
              ) : null}
              <Text
                className={cn(
                  "shrink text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
                numberOfLines={1}
              >
                {cardEnvironmentLabel}
              </Text>
            </View>
          ) : (
            <View className="flex-1" />
          )}
          {hostPressure ? (
            <ThreadHostPressureIcon
              note={hostPressure}
              tintColorClassName={
                selected ? selectedThreadRowColors.iconTintClassName : "accent-warning-foreground"
              }
            />
          ) : null}
          {cardPrBadge}
          {cardProviderInstance ? (
            <View className="flex-row items-center">
              {(props.outline ? [] : providerStack.slice(0, -1)).map((provider) => (
                <View key={provider.instanceId} className="-mr-1 opacity-30">
                  <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={12} />
                </View>
              ))}
              <ProviderInstanceIcon
                iconUrl={providerIconUrl}
                provider={cardProviderInstance.driverKind}
                size={14}
                displayName={cardProviderInstance.displayName}
                accentColor={cardProviderInstance.accentColor}
                showBadge={cardProviderInstance.showBadge}
                surfaceColor={rowAppearance.providerIconSurfaceColor}
              />
              {cardProviderLabel ? (
                <Text
                  className={cn(
                    "ml-1.5 text-xs",
                    selected
                      ? selectedThreadRowColors.mutedForegroundClassName
                      : rowAppearance.tertiaryForegroundClassName,
                  )}
                  ellipsizeMode="middle"
                  numberOfLines={1}
                  style={{ maxWidth: 140 }}
                >
                  {cardProviderLabel}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </>
  );

  // fincke: sidebar panes use desktop's compact rows. A project-less thread names
  // its machine up front, so the trailing machine icon is not repeated
  const compactMachine =
    props.environmentLabel && props.environmentMachine ? (
      <EnvironmentMachineSymbol
        kind={props.environmentMachine}
        size={11}
        tintColorClassName={rowAppearance.tertiaryIconTintClassName}
      />
    ) : null;
  const compactScratchMachine = props.project?.isScratch === true && !thread.branch;
  // a group's rows share a project, so models under comparison take its place
  const compactModelName =
    groupDifferences?.model && !groupDifferences.project
      ? formatModelSlugName(thread.modelSelection.model)
      : null;
  const compactRow = (
    <SidebarThreadRowContent
      layout={inFolder ? "project" : (props.sidebarLayout ?? "activity")}
      thread={thread}
      projectTitle={compactModelName ?? props.projectTitle ?? props.project?.title ?? null}
      projectId={
        compactModelName === null && props.project && !props.project.isScratch
          ? props.project.id
          : null
      }
      selected={selected}
      recede={recede || variant === "slim"}
      emphasized={showsUnread || showsWoke || status === "input"}
      ocean={ocean}
      theme={theme}
      status={
        showsWoke
          ? null
          : resolveSidebarStatus(status, showsUnread, thread.goal?.status === "active")
      }
      timeLabel={
        !pendingSync && snoozedRow && snoozeWakeLabelText !== undefined
          ? snoozeWakeLabelText
          : timeLabel
      }
      pinned={pinnedRow}
      slim={variant === "slim"}
      projectIcon={
        props.project ? (
          <ProjectFavicon
            environmentId={thread.environmentId}
            faviconPath={props.project.faviconPath}
            projectIcon={props.project.projectIcon}
            projectId={props.project.id}
            size={projectIconSize}
            projectTitle={props.project.title}
            workspaceRoot={props.project.workspaceRoot}
            fallbackProjects={props.projectIconFallbacks ?? []}
          />
        ) : null
      }
      metaLeading={compactScratchMachine ? compactMachine : null}
      statusSlot={
        showsWoke ? (
          <Pressable
            className="-m-2.5 flex-row items-center gap-1 p-2.5"
            accessibilityRole="button"
            accessibilityLabel="Dismiss Woke notification"
            onPress={handleAcknowledgeWoke}
            onLongPress={() => undefined}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <SymbolView
              name="alarm"
              size={12}
              tintColorClassName="accent-warning-foreground"
              type="monochrome"
              weight="semibold"
            />
            <Text className="text-xs font-t3-bold text-warning-foreground">Woke</Text>
          </Pressable>
        ) : undefined
      }
      leading={props.hasQueuedMessages ? <QueuedMessageIcon selected={selected} /> : null}
      trailing={
        variant === "slim" ? (
          prBadge
        ) : (
          <>
            {thread.worktreePath?.trim() ? (
              <SymbolView
                name="arrow.triangle.branch"
                size={11}
                tintColorClassName={rowAppearance.tertiaryIconTintClassName}
                type="monochrome"
              />
            ) : null}
            {prBadge}
            {compactScratchMachine ? null : compactMachine}
          </>
        )
      }
      footer={
        props.searchMatch ? (
          <ThreadSearchMatchExcerpt
            sidebar
            match={props.searchMatch}
            query={props.searchQuery ?? ""}
            selected={selected}
          />
        ) : null
      }
    />
  );
  const dimmedCompactRow = syncDimmed ? (
    <View style={SYNC_DIMMED_STYLE}>{compactRow}</View>
  ) : (
    compactRow
  );
  const compactContent = props.outline ? (
    <ThreadGroupOutline
      heading={props.outline.heading}
      headingClassName="px-2.5 pb-1 pt-2 text-xs text-drawer-foreground-muted"
      className="ml-3"
    >
      {dimmedCompactRow}
    </ThreadGroupOutline>
  ) : (
    dimmedCompactRow
  );

  const fadedCardContent = props.outline ? (
    <ThreadGroupOutline
      heading={props.outline.heading}
      headingClassName={cn(
        "mb-2 text-sm",
        selected ? selectedThreadRowColors.foregroundClassName : rowAppearance.foregroundClassName,
      )}
      className="ml-1 pl-3"
    >
      {recede ? (
        <View style={{ opacity: 0.55 }}>{cardContent}</View>
      ) : syncDimmed ? (
        <View style={SYNC_DIMMED_STYLE}>{cardContent}</View>
      ) : (
        cardContent
      )}
      {snoozedRow && snoozeWakeLabelText ? (
        <Text
          className={cn(
            "text-xs",
            selected
              ? selectedThreadRowColors.mutedForegroundClassName
              : rowAppearance.tertiaryForegroundClassName,
          )}
        >
          {snoozeWakeLabelText}
        </Text>
      ) : null}
    </ThreadGroupOutline>
  ) : recede ? (
    <View style={{ opacity: 0.55 }}>{cardContent}</View>
  ) : syncDimmed ? (
    <View style={SYNC_DIMMED_STYLE}>{cardContent}</View>
  ) : (
    cardContent
  );

  const slimAccessibilityActions = useMemo(
    () => (hostPressure ? [{ name: "hostPressure", label: hostPressure.title }] : []),
    [hostPressure],
  );

  const selectionCheckbox = selectionMode ? (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      className="justify-center"
      style={variant !== "slim" && !sidebarPane ? { height: titleLineHeight } : undefined}
    >
      <View
        className={cn(
          "items-center justify-center",
          multiSelected ? "border-primary bg-primary" : "border-secondary-border bg-transparent",
        )}
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          borderWidth: 1.75,
        }}
      >
        {multiSelected ? (
          <SymbolView
            name="checkmark"
            size={12}
            tintColorClassName="accent-primary-foreground"
            type="monochrome"
            weight="bold"
          />
        ) : null}
      </View>
    </View>
  ) : null;
  const selectableCompactContent = selectionMode ? (
    <View className="flex-row items-center gap-3 pl-3">
      {selectionCheckbox}
      <View className="min-w-0 flex-1">{compactContent}</View>
    </View>
  ) : (
    compactContent
  );
  const selectableCardContent = selectionMode ? (
    <View className="flex-row items-start gap-3">
      {selectionCheckbox}
      <View className="min-w-0 flex-1">{fadedCardContent}</View>
    </View>
  ) : (
    fadedCardContent
  );
  const selectionHint = multiSelected ? gt`Deselects this thread.` : gt`Selects this thread.`;
  const cardStyle =
    multiSelected && !selected
      ? { ...rowAppearance.cardStyle, backgroundColor: theme["--color-thread-hover"] }
      : rowAppearance.cardStyle;
  const slimStyle =
    multiSelected && !selected
      ? { ...rowAppearance.style, backgroundColor: theme["--color-thread-hover"] }
      : rowAppearance.style;

  const rowContent = (close: () => void) =>
    variant !== "slim" || (props.outline && !sidebarPane) ? (
      <RowPressable
        key={`${thread.environmentId}:${thread.id}`}
        interactionClassName={rowAppearance.interactionClassName}
        interactionOpacity={rowAppearance.interactionOpacity}
        className={rowAppearance.className}
        accessibilityHint={selectionMode ? selectionHint : swipeAccessibilityHint}
        accessibilityLabel={rowAccessibilityLabel}
        accessibilityRole={selectionMode ? "checkbox" : "button"}
        accessibilityState={selectionMode ? { checked: multiSelected } : { selected }}
        accessibilityActions={selectionMode ? undefined : rowAccessibilityActions}
        onAccessibilityAction={
          selectionMode
            ? undefined
            : (event) => {
                if (event.nativeEvent.actionName === "openPullRequests") handleOpenPullRequests();
                if (event.nativeEvent.actionName === "dismissWoke") handleAcknowledgeWoke();
                if (event.nativeEvent.actionName === "toggleRead") handleToggleRead();
                if (event.nativeEvent.actionName === "hostPressure" && hostPressure)
                  showThreadHostPressureNote(hostPressure);
              }
        }
        onPress={() => {
          close();
          if (selectionMode) onToggleMultiSelect?.(thread);
          else selectThread();
        }}
        style={cardStyle}
      >
        {sidebarPane ? (
          selectableCompactContent
        ) : (
          <View>
            <View className={THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME}>{selectableCardContent}</View>
            {THREAD_LIST_V2_ROW_DIVIDERS && props.showTrailingDivider !== false ? (
              <View className="ml-5 h-px bg-border-subtle" />
            ) : null}
          </View>
        )}
      </RowPressable>
    ) : (
      <RowPressable
        key={`${thread.environmentId}:${thread.id}`}
        interactionClassName={rowAppearance.interactionClassName}
        interactionOpacity={rowAppearance.interactionOpacity}
        accessibilityHint={selectionMode ? selectionHint : swipeAccessibilityHint}
        accessibilityLabel={rowAccessibilityLabel}
        accessibilityRole={selectionMode ? "checkbox" : "button"}
        accessibilityState={selectionMode ? { checked: multiSelected } : { selected }}
        accessibilityActions={selectionMode ? undefined : slimAccessibilityActions}
        onAccessibilityAction={
          selectionMode
            ? undefined
            : (event) => {
                if (event.nativeEvent.actionName === "hostPressure" && hostPressure) {
                  showThreadHostPressureNote(hostPressure);
                }
              }
        }
        className={rowAppearance.className}
        onPress={() => {
          close();
          if (selectionMode) onToggleMultiSelect?.(thread);
          else selectThread();
        }}
        style={slimStyle}
      >
        {sidebarPane ? (
          selectableCompactContent
        ) : (
          <View
            style={syncDimmed ? SYNC_DIMMED_STYLE : undefined}
            className={cn(
              "min-h-[44px] flex-row items-center gap-2.5 py-2",
              sidebarPane ? "px-3" : "px-5",
            )}
          >
            {selectionCheckbox}
            {props.project ? (
              <ProjectFavicon
                environmentId={thread.environmentId}
                faviconPath={props.project.faviconPath}
                projectIcon={props.project.projectIcon}
                projectId={props.project.id}
                size={projectIconSize}
                projectTitle={props.project.title}
                workspaceRoot={props.project.workspaceRoot}
                fallbackProjects={props.projectIconFallbacks ?? []}
              />
            ) : null}
            <View className="min-w-0 flex-1">
              <Text
                className={cn(
                  "text-base",
                  selected
                    ? selectedThreadRowColors.foregroundClassName
                    : rowAppearance.mutedForegroundClassName,
                )}
                numberOfLines={1}
              >
                {thread.title}
              </Text>
              {props.searchMatch ? (
                <ThreadSearchMatchExcerpt
                  sidebar={sidebarPane}
                  match={props.searchMatch}
                  query={props.searchQuery ?? ""}
                  selected={selected}
                />
              ) : null}
            </View>
            {pinnedRow ? (
              <SymbolView
                name="pin"
                size={11}
                tintColorClassName={
                  selected
                    ? selectedThreadRowColors.mutedIconTintClassName
                    : rowAppearance.mutedIconTintClassName
                }
                type="monochrome"
              />
            ) : null}
            {hostPressure ? (
              <ThreadHostPressureIcon
                note={hostPressure}
                tintColorClassName={
                  selected ? selectedThreadRowColors.iconTintClassName : "accent-warning-foreground"
                }
              />
            ) : null}
            {props.hasQueuedMessages ? <QueuedMessageIcon selected={selected} /> : null}
            {!pendingSync && snoozedRow && snoozeWakeLabelText !== undefined ? (
              <View className="flex-row items-center gap-1">
                <SymbolView
                  name="alarm"
                  size={12}
                  tintColorClassName={
                    selected
                      ? selectedThreadRowColors.mutedIconTintClassName
                      : "accent-adaptive-sky-600-400"
                  }
                  type="monochrome"
                />
                <Text
                  className={cn(
                    "text-sm tabular-nums",
                    selected
                      ? selectedThreadRowColors.mutedForegroundClassName
                      : "text-adaptive-sky-600-400",
                    isRegeneratingTitle && "opacity-55",
                  )}
                  style={{ fontFamily: monoFontFamily }}
                >
                  {snoozeWakeLabelText}
                </Text>
              </View>
            ) : (
              <Text
                className={cn(
                  "text-sm tabular-nums",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                  isRegeneratingTitle && "opacity-55",
                )}
                style={{ fontFamily: monoFontFamily }}
              >
                {timeLabel}
              </Text>
            )}
          </View>
        )}
      </RowPressable>
    );

  // sits outside the swipeable so it stays put
  const activeHeading = props.showActiveHeading ? (
    <ThreadListV2Section label="Active" pane={props.pane} large />
  ) : null;

  if (selectionMode || !canSwipe)
    return (
      <>
        {activeHeading}
        <View style={rowAppearance.swipeContainerStyle}>{rowContent(() => {})}</View>
      </>
    );

  return (
    <View collapsable={false}>
      {activeHeading}
      {customSnoozeOpen && (
        <CustomSnoozeSheet onClose={() => setCustomSnoozeOpen(false)} onSnooze={handleSnooze} />
      )}
      <ThreadSwipeable
        dormant={dormant}
        threadKey={`${thread.environmentId}:${thread.id}`}
        backgroundColor={rowAppearance.swipeBackgroundColor}
        compactActions={variant !== "card"}
        containerStyle={rowAppearance.swipeContainerStyle}
        enableTrackpadSwipe
        fullSwipeAction="primary"
        fullSwipeWidth={props.fullSwipeWidth ?? windowWidth - 32}
        leadingAction={triageOnly ? undefined : leadingAction}
        listAnimatesLayout
        onDelete={handleDelete}
        onSwipeableClose={props.onSwipeableClose}
        onSwipeableWillOpen={props.onSwipeableWillOpen}
        primaryAction={primaryAction}
        secondaryAction={secondaryAction}
        resetKey={`${thread.environmentId}:${thread.id}:${variant}:${snoozedRow}:${thread.settledAt}:${thread.unsettledAt}:${thread.snoozedUntil}:${thread.pinnedAt}`}
        simultaneousWith={props.simultaneousSwipeGesture}
        threadTitle={thread.title}
      >
        {(close) => (
          <Menu
            accessibilityLabel={rowAccessibilityLabel}
            actions={
              triageOnly
                ? menuActions.filter((action) => TRIAGE_MENU_ACTION_IDS.has(action.id ?? ""))
                : menuActions
            }
            onPressAction={handleMenuAction}
            shouldOpenOnLongPress
          >
            {rowContent(close)}
          </Menu>
        )}
      </ThreadSwipeable>
    </View>
  );
});

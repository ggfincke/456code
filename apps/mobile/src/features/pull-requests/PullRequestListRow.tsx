// apps/mobile/src/features/pull-requests/PullRequestListRow.tsx
// two lines per pull request, w/ what it is waiting on & a static icon centered beside them
import {
  pullRequestListGroup,
  pullRequestOwnerGroup,
} from "@456code/client-runtime/pull-request-list";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { useGT, useMessages, select } from "gt-react-native";
import { memo, type ReactNode } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { MenuProps } from "../../components/ui/Menu.types";
import { FinckeListBox } from "../../fincke/ProjectSidebarRows";
import type { ListBoxEdge } from "../../fincke/project-sidebar";
import type { MessageResolver } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import { RelativeTime } from "../../components/RelativeTime";
import { selectedThreadRowColors } from "../threads/thread-list-row-appearance";
import {
  pullRequestListDiffStatsLabel,
  pullRequestListReviewStatus,
  pullRequestListRowsAreEqual,
  type EnvironmentPullRequestListEntry,
} from "./pullRequestList";
import {
  pullRequestChecksStatus,
  pullRequestConflict,
  pullRequestStatus,
} from "./pullRequestStatus";
import { PullRequestGlyph } from "./pullRequestGlyphs";

/** The icon and words of a row. `covers` is what they already say, so VoiceOver skips it. */
function pullRequestRowStatus(
  item: EnvironmentPullRequestListEntry,
  viewer: string | null,
  resolve: MessageResolver,
): {
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly tint: string;
  readonly text: string | null;
  readonly covers: "checks" | "conflict" | "review" | null;
} {
  const lifecycle = pullRequestStatus(item, resolve);
  const group = pullRequestListGroup(item, viewer);
  if (group === null)
    return {
      label: lifecycle.label,
      icon: lifecycle.icon,
      tint: lifecycle.tint,
      text: null,
      covers: null,
    };
  const label = resolve(group.reason);
  const checks = item.checksState ? pullRequestChecksStatus(item.checksState) : null;
  if (!item.isDraft && pullRequestOwnerGroup(item, viewer) === "reviewRequested")
    return {
      label,
      icon: "eye",
      tint: "accent-icon-muted",
      text: null,
      // somebody else's verdict isn't in these words.
      covers:
        item.reviewDecision === "approved" || item.reviewDecision === "changes-requested"
          ? null
          : "review",
    };
  if (checks && item.checksState === "failing")
    return { label, ...checks, text: "text-danger-foreground", covers: "checks" };
  if (item.mergeability === "conflicting")
    return {
      label,
      icon: PullRequestGlyph.conflicting,
      tint: "accent-warning-foreground",
      text: "text-warning-foreground",
      covers: "conflict",
    };
  if (item.isDraft)
    return { label, icon: lifecycle.icon, tint: lifecycle.tint, text: null, covers: null };
  if (group.group === "ready")
    return {
      label,
      ...pullRequestChecksStatus("passing"),
      text: "text-adaptive-emerald-600-400",
      covers: "checks",
    };
  const review =
    item.reviewDecision === "changes-requested" ? pullRequestListReviewStatus(item, resolve) : null;
  if (review) return { label, icon: review.icon, tint: review.tint, text: null, covers: "review" };
  return {
    label,
    icon: checks?.icon ?? lifecycle.icon,
    tint: checks?.tint ?? lifecycle.tint,
    text: null,
    covers: group.cause === "checks-running" ? "checks" : null,
  };
}

/** The two lines pull request and issue rows share. Everything wraps once the text is large. */
export function WorkItemRowLines(props: {
  readonly icon: AppSymbolName;
  readonly iconTint: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly detail: string;
  readonly trailing?: ReactNode;
  readonly selected: boolean;
}) {
  const largeText = useWindowDimensions().fontScale > 1.3;
  const lines = largeText ? undefined : 1;
  const muted = props.selected
    ? selectedThreadRowColors.mutedForegroundClassName
    : "text-drawer-foreground-muted";
  return (
    <>
      <View className="w-5 items-center justify-center">
        <SymbolView name={props.icon} size={18} tintColorClassName={props.iconTint} />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-1.5">
          <Text
            className={cn(
              "min-w-0 flex-1 text-[15px]",
              props.selected
                ? selectedThreadRowColors.foregroundClassName
                : "text-drawer-foreground",
            )}
            numberOfLines={lines}
          >
            {props.title}
          </Text>
          <Text className={cn("shrink-0 text-2xs tabular-nums", muted)}>
            <RelativeTime timestamp={props.updatedAt} />
          </Text>
        </View>
        <View className={cn("flex-row items-center gap-1.5", largeText && "flex-wrap")}>
          <Text
            className={cn("min-w-0 text-xs", largeText ? "shrink" : "flex-1", muted)}
            numberOfLines={lines}
          >
            {props.detail}
          </Text>
          {props.trailing}
        </View>
      </View>
    </>
  );
}

/** A row's part of its box, set in from the column's edges. */
export function WorkItemListBox(props: {
  readonly edge: ListBoxEdge;
  readonly sidebar: boolean;
  readonly children: ReactNode;
}) {
  return (
    <View className={props.sidebar ? "px-2" : "px-4"}>
      <FinckeListBox edge={props.edge}>{props.children}</FinckeListBox>
    </View>
  );
}

export const WORK_ITEM_ROW_CLASS_NAME =
  "min-h-11 flex-row items-center gap-[11px] py-[9px] pl-[13px] pr-3.5";

export const PullRequestListRow = memo(
  function PullRequestListRow(props: {
    readonly item: EnvironmentPullRequestListEntry;
    readonly viewer: string | null;
    readonly onSelect: (item: EnvironmentPullRequestListEntry) => void;
    readonly selected: boolean;
    readonly busy: boolean;
    readonly getActions: (item: EnvironmentPullRequestListEntry) => MenuProps["actions"];
    readonly onAction: (item: EnvironmentPullRequestListEntry, action: string) => void;
  }) {
    const { item } = props;
    const gt = useGT();
    const m = useMessages();
    const status = pullRequestRowStatus(item, props.viewer, m);
    const conflict = pullRequestConflict(item, m);
    const review = pullRequestListReviewStatus(item, m);
    const checksSpoken = item.checksState
      ? {
          passing: gt`checks passing`,
          failing: gt`checks failing`,
          pending: gt`checks pending`,
        }[item.checksState]
      : null;
    const ownAuthor = pullRequestOwnerGroup(item, props.viewer) === "authored";
    return (
      <Menu
        shouldOpenOnLongPress
        title={`#${item.number} · ${item.repository}`}
        actions={props.getActions(item)}
        onPressAction={({ nativeEvent }) => props.onAction(item, nativeEvent.event)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: props.selected, busy: props.busy }}
          accessibilityLabel={[
            gt`${select(
              {
                term: changeRequestTermKind(sourceControlClients.get(item.provider).changeRequest),
              },
              {
                mr: "Merge request",
                cr: "Change request",
                other: "Pull request",
              },
            )} ${{ number: item.number }}`,
            item.title,
            item.repository,
            status.label,
            item.visibility === "private" ? gt`Private` : null,
            conflict && status.covers !== "conflict" ? conflict.label.toLowerCase() : null,
            gt`by ${{ author: item.author?.login ?? gt`unknown author` }}`,
            review && status.covers !== "review" ? review.accessibleLabel : null,
            status.covers === "checks" ? null : checksSpoken,
            item.stack
              ? gt`stack ${{ position: item.stack.position }} of ${{ size: item.stack.size }}`
              : null,
            item.labels.length ? item.labels.map((label) => label.name).join(", ") : null,
            pullRequestListDiffStatsLabel(item, m),
          ]
            .filter((part) => part !== null)
            .join(", ")}
          accessibilityHint={gt`Double tap to open. Touch and hold for quick actions.`}
          onPress={() => props.onSelect(item)}
          disabled={props.busy}
          className={cn(
            WORK_ITEM_ROW_CLASS_NAME,
            props.selected ? "bg-thread-selected" : "bg-drawer active:bg-thread-hover",
            props.busy && "opacity-50",
          )}
        >
          <WorkItemRowLines
            icon={status.icon}
            iconTint={status.tint}
            title={item.title}
            updatedAt={item.updatedAt}
            detail={[
              `#${item.number}`,
              item.repository.split("/").at(-1),
              ownAuthor ? null : item.author?.login,
            ]
              .filter(Boolean)
              .join(" · ")}
            selected={props.selected}
            trailing={
              <Text
                className={cn(
                  "shrink text-xs font-t3-medium",
                  status.text ??
                    (props.selected
                      ? selectedThreadRowColors.mutedForegroundClassName
                      : "text-drawer-foreground-muted"),
                )}
              >
                {status.label}
              </Text>
            }
          />
        </Pressable>
      </Menu>
    );
  },
  (previous, next) =>
    pullRequestListRowsAreEqual(previous.item, next.item) &&
    previous.viewer === next.viewer &&
    previous.selected === next.selected &&
    previous.busy === next.busy &&
    previous.onSelect === next.onSelect &&
    previous.onAction === next.onAction &&
    previous.getActions === next.getActions,
);

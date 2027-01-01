// apps/mobile/src/features/issues/IssueListRow.tsx
// two lines per issue, w/ its state icon centered beside them
import type { EnvironmentIssueEntry } from "@456code/client-runtime/issue-list";
import { issueDisplayKey } from "@456code/client-runtime/issue-presentation";
import { useGT, plural, part } from "gt-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { WORK_ITEM_ROW_CLASS_NAME, WorkItemRowLines } from "../pull-requests/PullRequestListRow";
import { selectedThreadRowColors } from "../threads/thread-list-row-appearance";
import { issueStatus } from "./issuePresentation";

export const IssueListRow = memo(function IssueListRow(props: {
  readonly item: EnvironmentIssueEntry;
  readonly onSelect: (item: EnvironmentIssueEntry) => void;
  readonly selected: boolean;
}) {
  const gt = useGT();
  const { item } = props;
  const status = issueStatus(item.state);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      accessibilityLabel={[
        gt`Issue ${{ key: issueDisplayKey(item) }}`,
        item.title,
        status.label,
        gt`by ${{ author: item.author?.login ?? gt`unknown author` }}`,
        item.labels.length ? item.labels.map((label) => label.name).join(", ") : null,
        item.commentCount
          ? gt`${plural(
              { count: item.commentCount },
              {
                one: part`${{ count: item.commentCount }} comment`,
                other: part`${{ count: item.commentCount }} comments`,
              },
            )}`
          : null,
      ]
        .filter(Boolean)
        .join(", ")}
      onPress={() => props.onSelect(item)}
      className={cn(
        WORK_ITEM_ROW_CLASS_NAME,
        props.selected ? "bg-thread-selected" : "bg-drawer active:bg-thread-hover",
      )}
    >
      <WorkItemRowLines
        icon={status.icon}
        iconTint={status.tint}
        title={item.title}
        updatedAt={item.updatedAt}
        detail={[issueDisplayKey(item), item.author?.login].filter(Boolean).join(" · ")}
        selected={props.selected}
        trailing={
          item.commentCount > 0 ? (
            <View className="shrink-0 flex-row items-center gap-1">
              <SymbolView name="bubble.left" size={12} tintColorClassName="accent-icon-muted" />
              <Text
                className={cn(
                  "text-2xs tabular-nums",
                  props.selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : "text-drawer-foreground-muted",
                )}
              >
                {item.commentCount}
              </Text>
            </View>
          ) : undefined
        }
      />
    </Pressable>
  );
});

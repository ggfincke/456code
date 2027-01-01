// apps/mobile/src/features/pull-requests/pullRequestListGroups.ts
// the open pull request groups as list rows, & which of them are folded
import {
  groupPullRequestList,
  pullRequestEntryViewer,
  type PullRequestListGroup,
} from "@456code/client-runtime/pull-request-list";
import type { PullRequestListResult } from "@456code/contracts/pullRequest";
import * as Atom from "effect/reactivity/Atom";
import type { Msg } from "gt-react-native";

import type { ListBoxEdge } from "../../fincke/project-sidebar";
import {
  pullRequestListRowsAreEqual,
  scopedPullRequestListKey,
  type EnvironmentPullRequestListEntry,
} from "./pullRequestList";

/** Shared by the compact and split lists, so a layout change keeps what is folded. */
export const foldedPullRequestGroupsAtom = Atom.make<ReadonlySet<PullRequestListGroup>>(
  new Set<PullRequestListGroup>(),
).pipe(Atom.keepAlive, Atom.withLabel("mobile:pull-requests:folded-groups"));

export type PullRequestListItem =
  | {
      readonly type: "group";
      readonly key: string;
      readonly group: PullRequestListGroup;
      readonly label: string | Msg;
      readonly count: number;
      readonly folded: boolean;
      readonly edge: ListBoxEdge;
    }
  | {
      readonly type: "pull-request";
      readonly key: string;
      readonly entry: EnvironmentPullRequestListEntry;
      readonly viewer: string | null;
      readonly edge: ListBoxEdge;
    };

/** Where row `index` of `count` sits in its box. */
export function listBoxEdge(index: number, count: number): ListBoxEdge {
  if (count === 1) return "only";
  if (index === 0) return "top";
  return index === count - 1 ? "bottom" : "middle";
}

export function pullRequestListItems(input: {
  readonly entries: readonly EnvironmentPullRequestListEntry[];
  readonly viewers: PullRequestListResult["viewers"];
  /** Only open pull requests group; any other listing is one plain box. */
  readonly grouped: boolean;
  readonly folded: ReadonlySet<PullRequestListGroup>;
}): readonly PullRequestListItem[] {
  const viewerOf = (entry: EnvironmentPullRequestListEntry) =>
    pullRequestEntryViewer(entry, input.viewers);
  const row = (entry: EnvironmentPullRequestListEntry, edge: ListBoxEdge): PullRequestListItem => ({
    type: "pull-request",
    key: scopedPullRequestListKey(entry),
    entry,
    viewer: viewerOf(entry),
    edge,
  });
  if (!input.grouped)
    return input.entries.map((entry, index) =>
      row(entry, listBoxEdge(index, input.entries.length)),
    );
  return groupPullRequestList(input.entries, viewerOf).flatMap((group) => {
    const folded = input.folded.has(group.key);
    const rows = folded ? [] : group.entries;
    return [
      {
        type: "group" as const,
        key: `group:${group.key}`,
        group: group.key,
        label: group.label,
        count: group.entries.length,
        folded,
        edge: listBoxEdge(0, rows.length + 1),
      },
      ...rows.map((entry, index) => row(entry, listBoxEdge(index + 1, rows.length + 1))),
    ];
  });
}

export function pullRequestListItemsAreEqual(
  previous: PullRequestListItem,
  next: PullRequestListItem,
) {
  if (previous.key !== next.key || previous.edge !== next.edge) return false;
  if (previous.type === "group")
    return (
      next.type === "group" && previous.count === next.count && previous.folded === next.folded
    );
  return (
    next.type === "pull-request" &&
    previous.viewer === next.viewer &&
    pullRequestListRowsAreEqual(previous.entry, next.entry)
  );
}

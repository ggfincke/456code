// apps/mobile/src/features/issues/issueListFilters.ts
// share the current queue between the full list and the sidebar
import type {
  HeldIssuePage,
  IssueListFilters,
  IssueProjectFilter,
} from "@456code/client-runtime/issue-list";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { IssueInvolvement, IssueListSort, IssueListState } from "@456code/contracts/issue";
import * as Atom from "effect/reactivity/Atom";

export { issueSearchQuery, unofferedIssueFilters } from "@456code/client-runtime/issue-list";

export const issueStateAtom = Atom.make<IssueListState>("open").pipe(Atom.keepAlive);
export const issueInvolvementAtom = Atom.make<IssueInvolvement>("all").pipe(Atom.keepAlive);
export const issueSortAtom = Atom.make<IssueListSort>("updated").pipe(Atom.keepAlive);

// the saved scroll position can be several pages past the first answer
export const issuePagesFamily = Atom.family((_listKey: string) =>
  Atom.make<ReadonlyMap<EnvironmentId, HeldIssuePage>>(new Map()).pipe(Atom.setIdleTTL(5 * 60_000)),
);

/** Shared by the list and the sheets that search a tracker for a label or person. */
export const issueListFiltersAtom = Atom.make<IssueListFilters>({
  labels: [],
  assignee: null,
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:issues:list-filters"));

/** Shared across compact and split issue lists so workspace layout changes keep the selected project. */
export const issueProjectFilterAtom = Atom.make<IssueProjectFilter | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:issues:project-filter"),
);

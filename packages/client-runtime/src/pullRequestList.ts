import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import {
  PullRequestInvolvement,
  PullRequestListFilters,
  PullRequestListState,
  resolvePullRequestAuthorFilter,
  type PullRequestListEntry,
  type PullRequestListMergeFields,
  type PullRequestListResult,
  type PullRequestSummary,
} from "@456code/contracts/pullRequest";
import { foldPullRequestCompletionSearch } from "@456code/shared/pullRequestComposerTrigger";
import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-i18n";

import { pullRequestFilterProjects } from "./pullRequestProjectFilter.ts";
import { combinePullRequestFilters, parsePullRequestQuery } from "./pullRequestQuery.ts";
import { SavedViewIdentity } from "./savedViews.ts";
import { sourceControlClients } from "./sourceControlClients.ts";

/** Newest update first, parsing each row's time once; an unreadable time sorts as 0. */
export function sortByUpdatedAtDesc<T extends Pick<PullRequestListEntry, "updatedAt">>(
  entries: ReadonlyArray<T>,
): Array<T> {
  return entries
    .map((entry) => ({ entry, updatedAtMs: Date.parse(entry.updatedAt) || 0 }))
    .sort((left, right) => right.updatedAtMs - left.updatedAtMs)
    .map(({ entry }) => entry);
}

/** A pull request list's saved filters, per environment scope. */
export const PullRequestListControls = Schema.Struct({
  state: PullRequestListState,
  involvement: PullRequestInvolvement,
  filters: PullRequestListFilters,
  projectId: Schema.optional(Schema.String),
  projectEnvironmentId: Schema.optional(Schema.String),
  sort: Schema.Union([
    Schema.Literals(["updated", "created", "oldest"]),
    Schema.Literals(["ready", "blocked"]).transform(["updated", "updated"]),
  ]),
});
export type PullRequestListControls = typeof PullRequestListControls.Type;

export const PullRequestSavedView = Schema.Struct({
  ...SavedViewIdentity.fields,
  environmentId: Schema.NullOr(Schema.String),
  controls: PullRequestListControls,
  query: Schema.String,
});
export type PullRequestSavedView = typeof PullRequestSavedView.Type;

export const DEFAULT_PR_LIST_CONTROLS: PullRequestListControls = {
  state: "open",
  involvement: "all",
  filters: {},
  sort: "updated",
};

const parseTimestamp = (value: string) => Date.parse(value) || 0;

export function withoutScratchProjectScope(
  controls: PullRequestListControls,
  projects: readonly { id: string; environmentId: string; isScratch?: true }[],
): PullRequestListControls {
  return projects.some(
    (project) =>
      project.isScratch &&
      project.id === controls.projectId &&
      project.environmentId === controls.projectEnvironmentId,
  )
    ? { ...controls, projectId: undefined, projectEnvironmentId: undefined }
    : controls;
}

type FilterProject = Parameters<typeof pullRequestFilterProjects>[0][number];

export function pullRequestProjectChoices<
  Project extends FilterProject & { readonly isScratch?: true },
>(
  projects: readonly Project[],
  input: {
    readonly environmentId: string | null;
    readonly controls: PullRequestListControls;
    readonly environmentLabels: ReadonlyMap<EnvironmentId, string>;
    readonly servesPullRequests: (environmentId: EnvironmentId) => boolean;
  },
) {
  const isSelected = (project: Project) =>
    project.id === input.controls.projectId &&
    project.environmentId === input.controls.projectEnvironmentId;
  return pullRequestFilterProjects(
    projects.filter(
      (project) =>
        !project.isScratch &&
        (input.environmentId === null || project.environmentId === input.environmentId) &&
        (input.servesPullRequests(project.environmentId) || isSelected(project)),
    ),
    input.environmentLabels,
    projects.find(isSelected),
  );
}

export function pullRequestListKey(
  item: Pick<PullRequestListEntry, "host" | "repository" | "number">,
) {
  return `${item.host.toLowerCase()}:${item.repository.toLowerCase()}:${item.number}`;
}

export const PULL_REQUEST_GROUP_ORDER = ["needs-you", "ready", "waiting", "drafts"] as const;
export type PullRequestListGroup = (typeof PULL_REQUEST_GROUP_ORDER)[number];
const PULL_REQUEST_GROUP_LABELS = {
  "needs-you": msg("Needs you"),
  ready: msg("Ready to merge"),
  waiting: msg("Waiting"),
  drafts: msg("Drafts"),
} satisfies Record<PullRequestListGroup, string>;

type ScopedEntry = PullRequestListEntry & { readonly environmentId?: string };

export function pullRequestEntryViewer(
  entry: ScopedEntry,
  viewers: PullRequestListResult["viewers"],
) {
  const key = entry.environmentId ? `${entry.environmentId} ${entry.host}` : entry.host;
  return (entry.viewer ?? viewers[key])?.trim().toLowerCase() || null;
}

type GroupRow = Pick<
  PullRequestSummary,
  | "author"
  | "state"
  | "isDraft"
  | "baseBranch"
  | "mergeability"
  | "checksState"
  | "reviewDecision"
  | "rebaseRequired"
> &
  PullRequestListMergeFields & {
    readonly viewer?: string | undefined;
    readonly viewerReviewRequested?: boolean;
    readonly stack?: { readonly base: string } | null | undefined;
    readonly checksHeld?: boolean | undefined;
  };

export function pullRequestOwnerGroup(entry: GroupRow, viewer: string | null) {
  const login = (entry.viewer ?? viewer)?.trim().toLowerCase();
  if (login && login === entry.author?.login.toLowerCase()) return "authored";
  return entry.viewerReviewRequested ? "reviewRequested" : "others";
}

/** Only start or extend a close sweep for the same non-null key. */
export function pullRequestBulkCloseKey(entry: ScopedEntry, viewer: string | null) {
  if (entry.state !== "open" || pullRequestOwnerGroup(entry, viewer) !== "authored") return null;
  return JSON.stringify([
    entry.environmentId,
    entry.host.toLowerCase(),
    entry.author?.login.toLowerCase(),
  ]);
}

/** What a row's reason is about, for its color and icon. Absent when the reason is neutral. */
export type PullRequestListCause =
  | "review-requested"
  | "checks-failed"
  | "conflicts"
  | "changes-requested"
  | "checks-running"
  | "checks-waiting"
  | "ready";

/** A list rollup says only that something failed. A watch or detail read can supply the count. */
export function pullRequestListGroup(
  entry: GroupRow,
  viewer: string | null,
  failedCheckCount = 0,
): {
  group: PullRequestListGroup;
  reason: string | Msg;
  shortReason?: string | Msg;
  cause?: PullRequestListCause;
} | null {
  if (entry.state !== "open") return null;
  const owner = pullRequestOwnerGroup(entry, viewer);
  if (!entry.isDraft && owner === "reviewRequested")
    return {
      group: "needs-you",
      reason: msg("Review requested"),
      shortReason: msg("Review"),
      cause: "review-requested",
    };
  const action = owner === "authored" ? "needs-you" : "waiting";
  const queue = entry.autoMergeEnabled === false ? undefined : entry.mergeQueue;
  const problem = entry.isDraft ? "drafts" : action;
  if (entry.checksState === "failing")
    return {
      group: problem,
      cause: "checks-failed",
      reason:
        failedCheckCount > 0 ? msg`${{ count: failedCheckCount }} failed` : msg("Checks failed"),
      ...(failedCheckCount > 0 ? {} : { shortReason: msg("Failed") }),
    };
  if (entry.mergeability === "conflicting")
    return { group: problem, reason: msg("Conflicts"), cause: "conflicts" };
  if (entry.isDraft) return { group: "drafts", reason: msg("Draft") };
  if (entry.reviewDecision === "changes-requested")
    return {
      group: action,
      reason: msg("Changes requested"),
      shortReason: msg("Changes"),
      cause: "changes-requested",
    };
  if (queue?.state === "unmergeable") return { group: action, reason: msg("Cannot merge") };
  if (queue) return { group: "waiting", reason: msg("Queued") };
  if (entry.checksState === "pending")
    return entry.checksHeld
      ? {
          group: "waiting",
          reason: msg("Waiting on checks"),
          shortReason: msg("Waiting"),
          cause: "checks-waiting",
        }
      : { group: "waiting", reason: msg("Running"), cause: "checks-running" };
  if (entry.viewerCanMerge === false)
    return {
      group: "waiting",
      reason: msg("Waiting on maintainer"),
      shortReason: msg("Maintainer"),
    };
  if (entry.mergeState === "behind" || entry.rebaseRequired)
    return { group: action, reason: msg("Behind") };
  if (entry.reviewDecision === "review-required")
    return { group: "waiting", reason: msg("Waiting on review"), shortReason: msg("Review") };
  if (entry.mergeState === "blocked")
    return { group: entry.checksState === "passing" ? action : "waiting", reason: msg("Blocked") };
  if (entry.autoMergeEnabled)
    return { group: "waiting", reason: msg("Auto-merge on"), shortReason: msg("Auto-merge") };
  if (entry.stack && entry.baseBranch !== entry.stack.base)
    return { group: "waiting", reason: msg("Stacked") };
  // older servers and other forges never send these, so there is no answer to wait for
  if (
    entry.viewerCanMerge === undefined ||
    entry.mergeState === undefined ||
    entry.autoMergeEnabled === undefined
  )
    return { group: "waiting", reason: msg("Open") };
  if (
    entry.viewerCanMerge !== true ||
    entry.mergeability !== "mergeable" ||
    entry.mergeState !== "clear" ||
    entry.autoMergeEnabled !== false
  )
    return { group: "waiting", reason: msg("Checking") };
  return {
    group: "ready",
    cause: "ready",
    reason: entry.checksState === "passing" ? msg("All passed") : msg("No checks"),
    shortReason: msg("Ready"),
  };
}

const OWNER_RANK = { authored: 0, reviewRequested: 1, others: 2 };

/** Prefer the author's account, then a requested reviewer, then the first environment.
 * Only combine team review evidence from the same account. A newer copy from another server of
 * that account updates the row, but the first server stays its identity and routing target.
 */
export function mergePullRequestGroupEntries<Entry extends ScopedEntry>(
  entries: readonly Entry[],
  viewerOf: (entry: Entry) => string | null,
  reachable?: (entry: Entry) => boolean,
): Entry[] {
  const unique = new Map<string, Entry>();
  for (const entry of entries) {
    const key = pullRequestListKey(entry);
    const held = unique.get(key);
    if (!held || (reachable && !reachable(held) && reachable(entry))) {
      unique.set(key, entry);
      continue;
    }
    if (reachable && reachable(held) && !reachable(entry)) continue;
    const viewer = (entry.viewer ?? viewerOf(entry))?.trim().toLowerCase();
    const previous = (held.viewer ?? viewerOf(held))?.trim().toLowerCase();
    if (viewer && viewer === previous) {
      const newer = parseTimestamp(entry.updatedAt) - parseTimestamp(held.updatedAt);
      // an older server's row lacks the merge fields, so it must not replace one that has them
      const fuller =
        Number(entry.viewerCanMerge !== undefined) - Number(held.viewerCanMerge !== undefined);
      const newest =
        newer > 0 ||
        (newer === 0 &&
          (fuller > 0 || (fuller === 0 && (entry.observedAt ?? 0) > (held.observedAt ?? 0))))
          ? entry
          : held;
      const latest =
        newest.environmentId === held.environmentId
          ? newest
          : {
              ...newest,
              environmentId: held.environmentId,
              projectId: held.projectId,
              projectTitle: held.projectTitle,
              host: held.host,
              repository: held.repository,
            };
      unique.set(
        key,
        !latest.viewerReviewRequested && (held.viewerReviewRequested || entry.viewerReviewRequested)
          ? { ...latest, viewerReviewRequested: true }
          : latest,
      );
    } else if (
      OWNER_RANK[pullRequestOwnerGroup(entry, viewer ?? null)] <
      OWNER_RANK[pullRequestOwnerGroup(held, previous ?? null)]
    ) {
      unique.set(key, entry);
    }
  }
  return [...unique.values()];
}

export function groupPullRequestList<Entry extends ScopedEntry>(
  entries: readonly Entry[],
  viewerOf: (entry: Entry) => string | null,
) {
  const groups: Record<PullRequestListGroup, Entry[]> = {
    "needs-you": [],
    ready: [],
    waiting: [],
    drafts: [],
  };
  for (const entry of mergePullRequestGroupEntries(entries, viewerOf)) {
    const result = pullRequestListGroup(entry, viewerOf(entry));
    if (result) groups[result.group].push(entry);
  }
  return PULL_REQUEST_GROUP_ORDER.flatMap((key) =>
    groups[key].length
      ? [{ key, label: PULL_REQUEST_GROUP_LABELS[key], entries: groups[key] }]
      : [],
  );
}

/** Include a missing result for each expected host or partition still loading or unavailable. */
export function pullRequestListCountIsPartial(
  results: readonly (
    | (Pick<PullRequestListResult, "truncated" | "errors" | "providers"> & {
        readonly nextCursors: Readonly<Record<string, unknown>>;
      })
    | null
    | undefined
  )[],
) {
  return results.some(
    (result) =>
      !result ||
      result.truncated ||
      result.errors.length > 0 ||
      Object.keys(result.nextCursors).length > 0 ||
      result.providers.some((provider) => !provider.configured),
  );
}

const FILTER_CHOICE_LIMIT = 100;

/**
 * A filter picker's rows: what is picked stays in view, then the loaded rows' values that match,
 * then the host's answers, each once. The host matched its own way (an author's display name, say),
 * so its answers are not narrowed again here.
 */
export function pullRequestFilterChoices(input: {
  readonly selected: readonly string[];
  readonly suggestions: readonly string[];
  readonly hosted: readonly string[];
  readonly query: string;
}): readonly string[] {
  const plain = input.query.trim().toLowerCase();
  const folded = foldPullRequestCompletionSearch(input.query.trim());
  const loaded = input.suggestions.filter(
    (value) =>
      value.toLowerCase().includes(plain) ||
      foldPullRequestCompletionSearch(value).includes(folded),
  );
  return distinctIgnoringCase([
    ...input.selected,
    // Loaded matches alone could fill the list, so the host's answers get room after the first half.
    ...loaded.slice(0, FILTER_CHOICE_LIMIT / 2),
    ...input.hosted,
    ...loaded.slice(FILTER_CHOICE_LIMIT / 2),
  ]).slice(0, FILTER_CHOICE_LIMIT);
}

/** Each value once whatever its case; the first spelling wins. Hosts match labels and logins that way. */
export function distinctIgnoringCase(values: readonly string[]) {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const includesIgnoringCase = (values: readonly string[], value: string) =>
  values.some((held) => held.toLowerCase() === value.toLowerCase());

/** The labels picked after `label` is tapped: tapping one already picked, in any case, drops it. */
export function toggledPullRequestLabels(selected: readonly string[], label: string) {
  return includesIgnoringCase(selected, label)
    ? selected.filter((held) => held.toLowerCase() !== label.toLowerCase())
    : [...selected, label].slice(0, 10);
}

export function pullRequestListFacets(entries: readonly PullRequestListEntry[]) {
  return {
    authors: distinctIgnoringCase(
      entries.flatMap((entry) => (entry.author ? [entry.author.login] : [])),
    ).sort((a, b) => a.localeCompare(b)),
    labels: distinctIgnoringCase(
      entries.flatMap((entry) => entry.labels.map((label) => label.name)),
    ).sort((a, b) => a.localeCompare(b)),
    labelColors: pullRequestLabelColors(entries.flatMap((entry) => entry.labels)),
  };
}

/** Each label's dot color by lowercased name; the first usable color a name carries wins. */
export function pullRequestLabelColors(
  labels: readonly { readonly name: string; readonly color: string | null }[],
): Readonly<Record<string, string>> {
  const colors: Record<string, string> = Object.create(null);
  for (const label of labels) {
    const key = label.name.toLowerCase();
    const color = pullRequestLabelColor(label.color);
    if (color && !(key in colors)) colors[key] = color;
  }
  return colors;
}

export function pullRequestLabelColor(color: string | null) {
  const hex = color?.replace(/^#/, "");
  return hex && /^[\da-f]{6}$/i.test(hex) ? `#${hex}` : null;
}

export interface PullRequestListAnsweredHead {
  readonly environmentId: string;
  readonly projectId?: string | undefined;
  readonly projectIds?: readonly string[] | undefined;
  readonly head: Pick<PullRequestListResult, "errors" | "providers" | "viewers">;
}

/**
 * Canonical repository keys (`host/path`, lowercased) mapped to the lowercased viewer logins that
 * listed them without error on a connected environment, so an offline environment's cached rows do
 * not keep closed or merged pull requests in the list for those repositories.
 */
export function pullRequestListCoveredRepositories(
  answeredHeads: readonly PullRequestListAnsweredHead[],
  projects: readonly {
    readonly id: string;
    readonly environmentId: string;
    readonly isScratch?: true;
    readonly repositoryIdentity?: { readonly canonicalKey?: string | null } | null;
  }[],
  connectedEnvironmentIds: ReadonlySet<string>,
): ReadonlyMap<string, ReadonlySet<string>> {
  const covered = new Map<string, Set<string>>();
  for (const source of answeredHeads) {
    if (!connectedEnvironmentIds.has(source.environmentId)) continue;
    const resolveProject = (project: (typeof projects)[number]) => {
      const rawCanonicalKey = project.repositoryIdentity?.canonicalKey?.toLowerCase();
      if (!rawCanonicalKey) return null;
      const slash = rawCanonicalKey.indexOf("/");
      if (slash <= 0) return null;
      const rawHost = rawCanonicalKey.slice(0, slash);
      const rawPath = rawCanonicalKey.slice(slash + 1);
      const provider =
        source.head.providers.find((item) => item.projectIds?.some((id) => id === project.id)) ??
        source.head.providers.find((item) => item.host.toLowerCase() === rawHost);
      const host = provider ? provider.host.toLowerCase() : rawHost;
      return {
        key: sourceControlClients.canonicalRepositoryKey(`${host}/${rawPath}`),
        provider,
        host,
      };
    };
    const failedProjectIds = new Set<string>(source.head.errors.map((error) => error.projectId));
    // The server reads each repository once through the first project that holds it, so an error
    // carries only that project's id; suppress coverage for every checkout of that repository.
    const failedRepositoryKeys = new Set<string>();
    for (const project of projects) {
      if (project.environmentId !== source.environmentId || !failedProjectIds.has(project.id))
        continue;
      const resolved = resolveProject(project);
      if (resolved) failedRepositoryKeys.add(resolved.key);
    }
    const viewersByHost = new Map(
      Object.entries(source.head.viewers).map(([host, viewer]) => [
        host.toLowerCase(),
        viewer.trim().toLowerCase(),
      ]),
    );
    for (const project of projects) {
      if (project.isScratch || project.environmentId !== source.environmentId) continue;
      if (source.projectId !== undefined && project.id !== source.projectId) continue;
      if (source.projectIds !== undefined && !source.projectIds.includes(project.id)) continue;
      if (failedProjectIds.has(project.id)) continue;
      const resolved = resolveProject(project);
      if (!resolved?.provider?.configured || failedRepositoryKeys.has(resolved.key)) continue;
      let viewers = covered.get(resolved.key);
      if (viewers === undefined) {
        viewers = new Set();
        covered.set(resolved.key, viewers);
      }
      const viewer = viewersByHost.get(resolved.host);
      if (viewer) viewers.add(viewer);
    }
  }
  return covered;
}

function pullRequestListEntryRepositoryKey(
  entry: Pick<PullRequestListEntry, "host" | "repository" | "url">,
): string {
  const parsed = sourceControlClients.parseChangeRequestUrl(entry.url);
  if (parsed !== null) {
    const parsedHost = (parsed.link.authority ?? parsed.link.host).toLowerCase();
    const canonicalParsed = sourceControlClients.canonicalRepositoryKey(
      `${parsedHost}/${parsed.link.repository}`.toLowerCase(),
    );
    const entryHost = entry.host.toLowerCase();
    if (parsedHost === entryHost || canonicalParsed.startsWith(`${entryHost}/`)) {
      return canonicalParsed;
    }
  }
  return sourceControlClients.canonicalRepositoryKey(
    `${entry.host}/${entry.repository}`.toLowerCase(),
  );
}

export function filterPullRequestList<
  Entry extends PullRequestListEntry & { environmentId?: string },
>(
  entries: readonly Entry[],
  controls: PullRequestListControls,
  viewers: PullRequestListResult["viewers"],
  query: string,
  localSearchHosts: ReadonlySet<string>,
  connectedEnvironmentIds?: ReadonlySet<string>,
  coveredRepositories?: ReadonlyMap<string, ReadonlySet<string>>,
) {
  const normalize = (value: string) => value.toLowerCase();
  const parsed = parsePullRequestQuery(query);
  const words = foldPullRequestCompletionSearch(parsed.text).split(/\s+/).filter(Boolean);
  const filters = combinePullRequestFilters(controls.filters, parsed.filters);
  const hasLabelFilter =
    (filters.labels !== undefined && filters.labels.length > 0) ||
    (filters.excludedLabels !== undefined && filters.excludedLabels.length > 0);
  const included = filters.labels?.map((group) => group.map(normalize));
  const excluded = filters.excludedLabels?.map(normalize);
  const viewerScoped =
    controls.involvement === "authored" ||
    controls.involvement === "reviewing" ||
    (filters.author !== undefined && /^@?me$/i.test(filters.author.trim()));
  const reachable = (entry: Entry) =>
    !connectedEnvironmentIds ||
    (entry.environmentId !== undefined && connectedEnvironmentIds.has(entry.environmentId));
  const viewerOf = (entry: Entry) => pullRequestEntryViewer(entry, viewers);
  const filtered = entries.filter((entry) => {
    if (controls.state !== "all" && entry.state !== controls.state) return false;
    if (controls.projectId && entry.projectId !== controls.projectId) return false;
    if (controls.projectEnvironmentId && entry.environmentId !== controls.projectEnvironmentId)
      return false;
    const viewerKey = entry.environmentId ? `${entry.environmentId} ${entry.host}` : entry.host;
    const viewer = viewerOf(entry);
    if (controls.involvement === "reviewing" && !entry.viewerReviewRequested) return false;
    if (
      controls.involvement === "authored" &&
      (!viewer || normalize(entry.author?.login ?? "") !== normalize(viewer))
    )
      return false;
    if ((filters.draft === "only" && !entry.isDraft) || (filters.draft === "hide" && entry.isDraft))
      return false;
    if (filters.author) {
      const author = resolvePullRequestAuthorFilter(filters.author, viewer);
      if (normalize(entry.author?.login ?? "") !== normalize(author)) return false;
    }
    if (filters.review && entry.reviewDecision && entry.reviewDecision !== filters.review)
      return false;
    if (filters.review === "none" && entry.reviewDecision) return false;
    if (filters.checks && entry.checksState && entry.checksState !== filters.checks) return false;
    if (hasLabelFilter) {
      const labels = new Set(entry.labels.map((label) => normalize(label.name)));
      if (included?.some((group) => !group.some((label) => labels.has(label)))) return false;
      if (excluded?.some((label) => labels.has(label))) return false;
    }
    if (words.length && localSearchHosts.has(viewerKey)) {
      const text = foldPullRequestCompletionSearch(
        `${entry.repository} #${entry.number} ${entry.title} ${entry.author?.login ?? ""} ${entry.headBranch} ${entry.baseBranch} ${entry.labels.map((label) => label.name).join(" ")}`,
      );
      if (!words.every((word) => text.includes(word))) return false;
    }
    if (coveredRepositories && !reachable(entry)) {
      const coveredViewers = coveredRepositories.get(pullRequestListEntryRepositoryKey(entry));
      if (coveredViewers && (!viewerScoped || (viewer && coveredViewers.has(viewer)))) return false;
    }
    return true;
  });
  const unique = mergePullRequestGroupEntries(filtered, viewerOf, reachable);
  if (unique.length < 2) return unique;
  const sortByCreated = controls.sort === "created";
  const direction = controls.sort === "oldest" ? 1 : -1;
  return unique
    .map((entry) => ({
      entry,
      timestamp: parseTimestamp(sortByCreated ? entry.createdAt : entry.updatedAt),
    }))
    .sort((a, b) => direction * (a.timestamp - b.timestamp))
    .map(({ entry }) => entry);
}

export type PullRequestSavedViewScope = Pick<
  PullRequestSavedView,
  "environmentId" | "controls" | "query"
>;

export function pullRequestViewMatches(
  view: PullRequestSavedViewScope,
  scope: PullRequestSavedViewScope,
) {
  const key = ({ environmentId, controls, query }: PullRequestSavedViewScope) =>
    JSON.stringify([
      environmentId,
      query.trim(),
      controls.state,
      controls.involvement,
      controls.sort,
      controls.projectId,
      controls.projectEnvironmentId,
      controls.filters.draft,
      controls.filters.review,
      controls.filters.checks,
      controls.filters.author,
      controls.filters.labels
        ?.map((group) => [...group].sort())
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      controls.filters.excludedLabels ? [...controls.filters.excludedLabels].sort() : undefined,
    ]);
  return key(view) === key(scope);
}

/** Whether a list row would draw the same; rows are rebuilt on every answer. */
export function pullRequestListRowsAreEqual(
  previous: PullRequestListEntry & {
    readonly environmentId?: string;
    readonly checksHeld?: boolean;
  },
  next: PullRequestListEntry & {
    readonly environmentId?: string;
    readonly checksHeld?: boolean;
  },
) {
  return (
    previous === next ||
    (previous.environmentId === next.environmentId &&
      previous.projectId === next.projectId &&
      previous.host === next.host &&
      previous.repository === next.repository &&
      previous.number === next.number &&
      previous.title === next.title &&
      previous.url === next.url &&
      previous.state === next.state &&
      previous.visibility === next.visibility &&
      previous.isDraft === next.isDraft &&
      previous.mergeability === next.mergeability &&
      previous.viewer === next.viewer &&
      previous.viewerCanMerge === next.viewerCanMerge &&
      previous.mergeState === next.mergeState &&
      previous.autoMergeEnabled === next.autoMergeEnabled &&
      previous.mergeQueue?.state === next.mergeQueue?.state &&
      previous.mergeQueue?.position === next.mergeQueue?.position &&
      previous.rebaseRequired === next.rebaseRequired &&
      previous.stack?.base === next.stack?.base &&
      previous.baseBranch === next.baseBranch &&
      previous.updatedAt === next.updatedAt &&
      previous.additions === next.additions &&
      previous.deletions === next.deletions &&
      previous.checksState === next.checksState &&
      previous.checksHeld === next.checksHeld &&
      previous.reviewDecision === next.reviewDecision &&
      previous.viewerReviewRequested === next.viewerReviewRequested &&
      previous.author?.login === next.author?.login &&
      previous.author?.avatarUrl === next.author?.avatarUrl &&
      previous.stack?.position === next.stack?.position &&
      previous.stack?.size === next.stack?.size &&
      previous.labels.length === next.labels.length &&
      previous.labels.every(
        (label, index) =>
          label.name === next.labels[index]?.name && label.color === next.labels[index]?.color,
      ))
  );
}

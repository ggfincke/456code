// apps/web/src/fincke/middle-tabs.ts
// rules & storage for the tabs above the chat: which are open, in what order, & which closed
import { scopedThreadKey } from "@456code/client-runtime/environment";
import { sourceControlClients } from "@456code/client-runtime/source-control-clients";
import { EnvironmentId, ProjectId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { IssueState } from "@456code/contracts/issue";
import { ProviderDriverKind } from "@456code/contracts/providerInstance";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { DraftId } from "../composerDraftStore";
import { createMemoryStorage, resolveStorage, type StateStorage } from "../lib/storage";
import type { SidebarStatusKind } from "./SidebarStatusIcon";

const MIDDLE_TAB_LIMIT = 24;
const CLOSED_TAB_LIMIT = 20;
const STORAGE_KEY = "456code:middle-tabs:v1";

export type MiddleTabTarget =
  | {
      readonly kind: "thread";
      readonly diff?: true;
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      /** A linked thread keeps its place when the client connects to it directly. */
      readonly viaEnvironmentId?: EnvironmentId;
      readonly connect?: true;
    }
  | { readonly kind: "draft"; readonly draftId: DraftId; readonly diff?: true }
  | {
      readonly kind: "pull-request";
      readonly environmentId?: EnvironmentId | undefined;
      /** Missing on a plain link, where the page finds a project itself. */
      readonly projectId?: ProjectId | undefined;
      readonly host?: string | undefined;
      readonly repository: string;
      readonly number: number;
    }
  | {
      readonly kind: "issue";
      readonly environmentId?: EnvironmentId | undefined;
      readonly projectId: ProjectId;
      readonly host?: string | undefined;
      readonly tracker: string;
      readonly scope: string;
      readonly key: string;
    };

type PageTarget = Extract<MiddleTabTarget, { readonly kind: "pull-request" | "issue" }>;

export interface MiddleTabStatus {
  readonly kind: SidebarStatusKind;
  readonly label: string;
  readonly colorClass: string;
}

/** Enough of a provider to draw its icon while its machine is away. */
export interface MiddleTabProvider {
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor?: string | undefined;
  readonly acpRegistryAgentId?: string | undefined;
  readonly acpRegistryIconUrl?: string | undefined;
}

export type MiddleTabPullRequestState = "open" | "draft" | "closed" | "merged";

/** What a tab last showed, for when nothing loaded says what it is now. */
export interface MiddleTabLook {
  readonly title?: string | undefined;
  /** Null is a thread with nothing to report. */
  readonly status?: MiddleTabStatus | null | undefined;
  readonly provider?: MiddleTabProvider | undefined;
  readonly pullRequestState?: MiddleTabPullRequestState | undefined;
  readonly issueState?: IssueState | undefined;
}

export interface MiddleTab {
  readonly key: string;
  readonly target: MiddleTabTarget;
  readonly look: MiddleTabLook;
  /** Grows with every visit: the highest is the tab the user is on or came from. */
  readonly used: number;
}

export interface ClosedMiddleTab {
  readonly tab: MiddleTab;
  readonly index: number;
  /** Wall-clock ms, comparable with the times of other closed views. */
  readonly closedAt: number;
}

export interface MiddleTabsState {
  readonly tabs: ReadonlyArray<MiddleTab>;
  /** Newest first. */
  readonly closed: ReadonlyArray<ClosedMiddleTab>;
}

const EMPTY: MiddleTabsState = { tabs: [], closed: [] };

export const threadTabTarget = (ref: ScopedThreadRef): MiddleTabTarget => ({
  kind: "thread",
  environmentId: ref.environmentId,
  threadId: ref.threadId,
});

const ownerKey = (target: PageTarget) => [
  target.host?.toLowerCase() ?? "",
  target.environmentId ?? "",
  target.projectId ?? "",
];

/** The thing itself, without the host & project it is read through. */
const subjectKey = (target: PageTarget) =>
  target.kind === "pull-request"
    ? `pull-request:${target.repository.toLowerCase()}#${target.number}`
    : `issue:${JSON.stringify([
        target.tracker,
        target.scope.toLowerCase(),
        target.key.toLowerCase(),
      ])}`;

export function middleTabKey(target: MiddleTabTarget): string {
  switch (target.kind) {
    case "thread":
      return `${target.diff ? "diff:" : ""}thread:${scopedThreadKey(target)}`;
    case "draft":
      return `${target.diff ? "diff:" : ""}draft:${target.draftId}`;
    case "pull-request":
    case "issue":
      return `${subjectKey(target)}:${JSON.stringify(ownerKey(target))}`;
  }
}

const isPageTarget = (target: MiddleTabTarget): target is PageTarget =>
  target.kind === "pull-request" || target.kind === "issue";

const isPublicHost = (host: string, target: PageTarget) =>
  target.kind === "issue" && target.tracker === "linear"
    ? host === "linear.app"
    : sourceControlClients.findByPublicHost(host) !== undefined;

/** A missing host is the public one of its kind. */
function sameHost(left: PageTarget, right: PageTarget): boolean {
  const [a, b] = [left.host?.toLowerCase(), right.host?.toLowerCase()];
  if (a === b) return true;
  if (a !== undefined && b !== undefined) return false;
  return isPublicHost((a ?? b)!, left);
}

const agree = (left: string | undefined, right: string | undefined) =>
  left === undefined || right === undefined || left === right;

/**
 * The tab a selection belongs to. An enterprise host left out of a link still finds its tab, but
 * only within the same project: one tab's host never ends up with another's project.
 */
export function findMiddleTab(
  tabs: ReadonlyArray<MiddleTab>,
  target: MiddleTabTarget | null,
): MiddleTab | null {
  if (target === null) return null;
  const key = middleTabKey(target);
  const exact = tabs.find((tab) => tab.key === key);
  if (exact) return exact;
  if (!isPageTarget(target)) return null;

  const subject = subjectKey(target);
  const sameOwner: MiddleTab[] = [];
  const sameHostOnly: MiddleTab[] = [];
  for (const tab of tabs) {
    const other = tab.target;
    if (!isPageTarget(other) || subjectKey(other) !== subject) continue;
    const isSameHost = sameHost(other, target);
    if (
      target.projectId !== undefined &&
      other.projectId === target.projectId &&
      other.environmentId === target.environmentId
    ) {
      if (isSameHost || other.host === undefined || target.host === undefined) sameOwner.push(tab);
    } else if (
      isSameHost &&
      agree(other.projectId, target.projectId) &&
      agree(other.environmentId, target.environmentId)
    ) {
      sameHostOnly.push(tab);
    }
  }
  for (const candidates of [sameOwner, sameHostOnly]) {
    const onHost = candidates.filter((tab) => sameHost(tab.target as PageTarget, target));
    const latest = onHost.toSorted((left, right) => right.used - left.used)[0];
    if (latest) return latest;
    // never pick between two hosts by tab order
    if (candidates.length > 0) return candidates.length === 1 ? candidates[0]! : null;
  }
  return null;
}

/** Keeps the host the joined tab already knew. `findMiddleTab` made sure it is this one's too. */
function withKnownHost(target: MiddleTabTarget, tab: MiddleTab | null): MiddleTabTarget {
  const known = tab?.target;
  return isPageTarget(target) &&
    target.host === undefined &&
    known !== undefined &&
    isPageTarget(known) &&
    known.host !== undefined
    ? { ...target, host: known.host }
    : target;
}

const lastUsed = (tabs: ReadonlyArray<MiddleTab>) =>
  tabs.reduce((highest, tab) => Math.max(highest, tab.used), 0);

/** Drops the longest unused tabs over the limit, never the one named. */
function withinLimit(
  tabs: ReadonlyArray<MiddleTab>,
  keepKey: string | null,
): ReadonlyArray<MiddleTab> {
  if (tabs.length <= MIDDLE_TAB_LIMIT) return tabs;
  const dropped = new Set(
    tabs
      .filter((tab) => tab.key !== keepKey)
      .toSorted((left, right) => left.used - right.used)
      .slice(0, tabs.length - MIDDLE_TAB_LIMIT)
      .map((tab) => tab.key),
  );
  return tabs.filter((tab) => !dropped.has(tab.key));
}

const insertAt = <T>(items: ReadonlyArray<T>, index: number, item: T): ReadonlyArray<T> => [
  ...items.slice(0, index),
  item,
  ...items.slice(index),
];

const sameJson = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** Selects the target's tab, or adds it after the one used last. */
export function openMiddleTab(state: MiddleTabsState, target: MiddleTabTarget): MiddleTabsState {
  const highest = lastUsed(state.tabs);
  const open = findMiddleTab(state.tabs, target);
  const previousTab = findMiddleTab(
    state.closed.map((entry) => entry.tab),
    target,
  );
  const known = withKnownHost(target, open ?? previousTab);
  const key = middleTabKey(known);
  const previous = state.closed.find((entry) => entry.tab === previousTab);
  const closed = previous ? state.closed.filter((entry) => entry !== previous) : state.closed;
  if (open !== null) {
    const isLatest =
      open.used === highest &&
      state.tabs.every((tab) => tab.key === open.key || tab.used !== highest);
    if (isLatest && closed === state.closed && sameJson(open.target, known)) return state;
    const visited = {
      ...open,
      key,
      target: known,
      used: isLatest ? open.used : highest + 1,
    };
    return { tabs: state.tabs.map((tab) => (tab.key === open.key ? visited : tab)), closed };
  }
  const look = previous?.tab.look ?? {};
  // -1 without tabs, so the first one lands at the start
  const from = state.tabs.findIndex((tab) => tab.used === highest);
  const added = insertAt(state.tabs, from + 1, { key, target: known, look, used: highest + 1 });
  return { tabs: withinLimit(added, key), closed };
}

/** A sent draft's tab becomes its thread's, in the same place & also among the closed ones. */
export function promoteMiddleTab(
  state: MiddleTabsState,
  draftId: DraftId,
  threadRef: ScopedThreadRef,
): MiddleTabsState {
  const next = promoteDraftView(state, draftId, threadRef, false);
  return promoteDraftView(next, draftId, threadRef, true);
}

function promoteDraftView(
  state: MiddleTabsState,
  draftId: DraftId,
  threadRef: ScopedThreadRef,
  diff: boolean,
): MiddleTabsState {
  const view = diff ? { diff: true as const } : {};
  const draftKey = middleTabKey({ kind: "draft", draftId, ...view });
  const target: MiddleTabTarget = {
    kind: "thread",
    environmentId: threadRef.environmentId,
    threadId: threadRef.threadId,
    ...view,
  };
  const key = middleTabKey(target);
  const isOpen = state.tabs.some((tab) => tab.key === draftKey);
  const isClosed = state.closed.some((entry) => entry.tab.key === draftKey);
  if (!isOpen && !isClosed) return state;
  const duplicate = state.tabs.find((tab) => tab.key === key);
  const become = (tab: MiddleTab): MiddleTab => ({
    key,
    target,
    // the draft's own title ("New thread") says nothing about the thread
    look: duplicate?.look ?? { provider: tab.look.provider },
    used: Math.max(tab.used, duplicate?.used ?? 0),
  });
  const tabs = isOpen
    ? state.tabs
        .filter((tab) => tab.key !== key)
        .map((tab) => (tab.key === draftKey ? become(tab) : tab))
    : state.tabs;
  const threadIsOpen = tabs.some((tab) => tab.key === key);
  const closed = state.closed.flatMap((entry) => {
    if (entry.tab.key === key && (threadIsOpen || isClosed)) return [];
    if (entry.tab.key !== draftKey) return [entry];
    return threadIsOpen ? [] : [{ ...entry, tab: become(entry.tab) }];
  });
  return { tabs, closed };
}

/** Where closing leaves the user: the neighbor they came from, else the next one, else none. */
export function middleTabAfterClosing(
  tabs: ReadonlyArray<MiddleTab>,
  key: string,
): MiddleTab | null {
  const index = tabs.findIndex((tab) => tab.key === key);
  if (index < 0) return null;
  const cameFrom = tabs
    .filter((tab) => tab.key !== key)
    .reduce<MiddleTab | null>(
      (latest, tab) => (latest === null || tab.used > latest.used ? tab : latest),
      null,
    );
  const before = tabs[index - 1] ?? null;
  const after = tabs[index + 1] ?? null;
  return cameFrom === before && before !== null ? before : (after ?? before);
}

function closeMiddleTabs(
  state: MiddleTabsState,
  keys: ReadonlySet<string>,
  closedAt: number,
): MiddleTabsState {
  const closing = state.tabs.flatMap((tab, index) =>
    keys.has(tab.key) ? [{ tab, index, closedAt }] : [],
  );
  if (closing.length === 0) return state;
  return {
    tabs: state.tabs.filter((tab) => !keys.has(tab.key)),
    closed: [
      // a group comes back from the left, so each one's saved place still fits
      ...closing,
      ...state.closed.filter((entry) => !keys.has(entry.tab.key)),
    ].slice(0, CLOSED_TAB_LIMIT),
  };
}

/** Puts a closed tab back where it was. Going there is the caller's. */
function restoreMiddleTab(state: MiddleTabsState, key: string): MiddleTabsState {
  const entry = state.closed.find((closed) => closed.tab.key === key);
  if (entry === undefined) return state;
  const closed = state.closed.filter((other) => other !== entry);
  if (findMiddleTab(state.tabs, entry.tab.target) !== null) return { ...state, closed };
  const added = insertAt(state.tabs, Math.min(entry.index, state.tabs.length), entry.tab);
  return { tabs: withinLimit(added, key), closed };
}

/** Drops tabs whose thread or draft is gone, without a way to reopen them. */
export function forgetMiddleTabs(
  state: MiddleTabsState,
  keys: ReadonlySet<string>,
): MiddleTabsState {
  const tabs = state.tabs.filter((tab) => !keys.has(tab.key));
  const closed = state.closed.filter((entry) => !keys.has(entry.tab.key));
  return tabs.length === state.tabs.length && closed.length === state.closed.length
    ? state
    : { tabs, closed };
}

/** Moves a tab to the place of another one. */
function moveMiddleTab(state: MiddleTabsState, key: string, targetKey: string): MiddleTabsState {
  const from = state.tabs.findIndex((tab) => tab.key === key);
  const to = state.tabs.findIndex((tab) => tab.key === targetKey);
  const moving = state.tabs[from];
  if (moving === undefined || to < 0 || from === to) return state;
  const rest = state.tabs.filter((tab) => tab !== moving);
  return { ...state, tabs: insertAt(rest, to, moving) };
}

export function describeMiddleTab(
  state: MiddleTabsState,
  key: string,
  look: MiddleTabLook,
): MiddleTabsState {
  const current = state.tabs.find((tab) => tab.key === key);
  if (current === undefined) return state;
  const next = { ...current.look, ...look };
  if (sameJson(next, current.look)) return state;
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab === current ? { ...tab, look: next } : tab)),
  };
}

const optionalText = Schema.optional(Schema.NonEmptyString);
const isTarget = Schema.is(
  Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("thread"),
      diff: Schema.optional(Schema.Literal(true)),
      environmentId: EnvironmentId,
      threadId: ThreadId,
      viaEnvironmentId: Schema.optional(EnvironmentId),
      connect: Schema.optional(Schema.Literal(true)),
    }),
    Schema.Struct({
      kind: Schema.Literal("draft"),
      draftId: Schema.NonEmptyString,
      diff: Schema.optional(Schema.Literal(true)),
    }),
    Schema.Struct({
      kind: Schema.Literal("pull-request"),
      environmentId: Schema.optional(EnvironmentId),
      projectId: Schema.optional(ProjectId),
      host: optionalText,
      repository: Schema.NonEmptyString,
      number: Schema.Int,
    }),
    Schema.Struct({
      kind: Schema.Literal("issue"),
      environmentId: Schema.optional(EnvironmentId),
      projectId: ProjectId,
      host: optionalText,
      tracker: Schema.NonEmptyString,
      scope: Schema.NonEmptyString,
      key: Schema.NonEmptyString,
    }),
  ]),
);
const isStatus = Schema.is(
  Schema.Struct({
    kind: Schema.Literals([
      "working",
      "approval",
      "question",
      "action",
      "failed",
      "unread",
      "done",
      "idle",
      "limited",
      "woke",
      "plan",
      "connection",
    ]),
    label: Schema.String,
    colorClass: Schema.String,
  }),
);
const isProvider = Schema.is(
  Schema.Struct({
    driverKind: ProviderDriverKind,
    displayName: Schema.String,
    accentColor: Schema.optional(Schema.String),
    acpRegistryAgentId: Schema.optional(Schema.String),
    acpRegistryIconUrl: Schema.optional(Schema.String),
  }),
);
const isPullRequestState = Schema.is(Schema.Literals(["open", "draft", "closed", "merged"]));
const isIssueState = Schema.is(IssueState);

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const listOf = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);

function decodeLook(value: unknown): MiddleTabLook {
  const { title, status, provider, pullRequestState, issueState } = recordOf(value);
  return {
    ...(typeof title === "string" ? { title } : {}),
    ...(status === null || isStatus(status) ? { status } : {}),
    ...(isProvider(provider) ? { provider } : {}),
    ...(isPullRequestState(pullRequestState) ? { pullRequestState } : {}),
    ...(isIssueState(issueState) ? { issueState } : {}),
  };
}

function decodeTab(value: unknown): MiddleTab | null {
  const { target, look, used } = recordOf(value);
  if (!isTarget(target)) return null;
  const known = target as MiddleTabTarget;
  return {
    // rebuilt, so a changed key format can't split one thing over two tabs
    key: middleTabKey(known),
    target: known,
    look: decodeLook(look),
    used: Number.isSafeInteger(used) && (used as number) > 0 ? (used as number) : 0,
  };
}

/** Whatever of a saved state is usable. Never throws. */
function decodeMiddleTabs(value: unknown): MiddleTabsState {
  const saved = recordOf(value);
  const seen = new Set<string>();
  const isNew = (key: string) => !seen.has(key) && seen.add(key) !== undefined;
  const tabs = listOf(saved.tabs).flatMap((entry) => {
    const tab = decodeTab(entry);
    return tab !== null && isNew(tab.key) ? [tab] : [];
  });
  const closed = listOf(saved.closed).flatMap((entry) => {
    const { tab: savedTab, index, closedAt } = recordOf(entry);
    const tab = decodeTab(savedTab);
    if (tab === null || !Number.isSafeInteger(index) || !Number.isFinite(closedAt)) return [];
    if ((index as number) < 0 || !isNew(tab.key)) return [];
    return [{ tab, index: index as number, closedAt: closedAt as number }];
  });
  return { tabs: withinLimit(tabs, null), closed: closed.slice(0, CLOSED_TAB_LIMIT) };
}

export interface MiddleTabsStore extends MiddleTabsState {
  readonly open: (target: MiddleTabTarget) => void;
  readonly promote: (draftId: DraftId, threadRef: ScopedThreadRef) => void;
  readonly close: (keys: ReadonlySet<string>) => void;
  readonly restore: (key: string) => void;
  readonly forget: (keys: ReadonlySet<string>) => void;
  readonly move: (key: string, targetKey: string) => void;
  readonly describe: (key: string, look: MiddleTabLook) => void;
}

/** `storage` is the window's own, so two windows never see each other's tabs. */
function createMiddleTabsStore(storage: () => Partial<StateStorage> | undefined) {
  return create<MiddleTabsStore>()(
    persist(
      (set, get) => {
        // persist writes even when a set updater returns its input
        const update = (next: MiddleTabsState) => {
          if (next !== get()) set(next);
        };
        return {
          ...EMPTY,
          open: (target) => update(openMiddleTab(get(), target)),
          promote: (draftId, threadRef) => update(promoteMiddleTab(get(), draftId, threadRef)),
          close: (keys) => update(closeMiddleTabs(get(), keys, Date.now())),
          restore: (key) => update(restoreMiddleTab(get(), key)),
          forget: (keys) => update(forgetMiddleTabs(get(), keys)),
          move: (key, targetKey) => update(moveMiddleTab(get(), key, targetKey)),
          describe: (key, look) => update(describeMiddleTab(get(), key, look)),
        };
      },
      {
        name: STORAGE_KEY,
        version: 1,
        storage: createJSONStorage(() => {
          try {
            return resolveStorage(storage());
          } catch {
            return createMemoryStorage();
          }
        }),
        partialize: ({ tabs, closed }) => ({ tabs, closed }),
        // merge sees every version, so it alone checks what was saved
        migrate: (saved) => saved as MiddleTabsState,
        merge: (saved, current) => ({ ...current, ...decodeMiddleTabs(saved) }),
      },
    ),
  );
}

export const useMiddleTabsStore = createMiddleTabsStore(() =>
  typeof window === "undefined" ? undefined : window.sessionStorage,
);

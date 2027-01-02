// apps/mobile/src/state/subagentPreviews.ts
// a thread's own server browser tabs together w/ the ones its direct subagents have open

import { parseScopedThreadKey, scopedThreadKey } from "@456code/client-runtime/environment";
import { arrayElementsEqual } from "@456code/client-runtime/state/entities";
import {
  createSubagentPreviewAtoms,
  type SubagentPreviewGroup,
} from "@456code/client-runtime/state/preview";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { PreviewSessionSnapshot } from "@456code/contracts/preview";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "./atom-registry";
import { previewEnvironment, serverBrowserTabsAtom } from "./preview";
import { environmentThreadShells, threadFamilies } from "./threads";

const { subagentPreviewsAtom } = createSubagentPreviewAtoms({
  preview: previewEnvironment,
  directSubagentsAtom: environmentThreadShells.directSubagentsAtom,
  mountFamilyAtom: threadFamilies.mountAtom,
});

interface ThreadBrowserTabGroups {
  readonly own: ReadonlyArray<PreviewSessionSnapshot>;
  /** Groups that wait for the user come first. Only tabs this app can show. */
  readonly subagents: ReadonlyArray<SubagentPreviewGroup>;
  /** Whether both lists have answered, so empty groups mean there are no tabs. */
  readonly loaded: boolean;
}

interface ThreadBrowserSummary {
  readonly count: number;
  readonly needsHuman: boolean;
}

const EMPTY_GROUPS: ThreadBrowserTabGroups = { own: [], subagents: [], loaded: false };
const EMPTY_SUMMARY: ThreadBrowserSummary = { count: 0, needsHuman: false };

const waits = (tab: PreviewSessionSnapshot) => tab.needsHuman !== undefined;

const serverGroup = (group: SubagentPreviewGroup): ReadonlyArray<SubagentPreviewGroup> => {
  const tabs = group.tabs.filter((tab) => tab.runtime === "server");
  if (tabs.length === group.tabs.length) return [group];
  return tabs.length === 0 ? [] : [{ ...group, tabs, needsHuman: tabs.some(waits) }];
};

const browserTabGroupsAtom = Atom.family((threadKey: string) =>
  Atom.make((get): ThreadBrowserTabGroups => {
    const ref = parseScopedThreadKey(threadKey);
    if (ref === null) return EMPTY_GROUPS;
    const own = get(serverBrowserTabsAtom(threadKey));
    const subagents = get(subagentPreviewsAtom(ref));
    return {
      own: own.tabs,
      subagents: subagents.groups.flatMap(serverGroup),
      loaded: own.loaded && subagents.loaded,
    };
  }).pipe(
    Atom.withEquality<ThreadBrowserTabGroups>(
      (left, right) =>
        left.loaded === right.loaded &&
        arrayElementsEqual(left.own, right.own) &&
        arrayElementsEqual(left.subagents, right.subagents),
    ),
    Atom.setIdleTTL(1_000),
  ),
);

const browserSummaryAtom = Atom.family((threadKey: string) =>
  Atom.make((get): ThreadBrowserSummary => {
    const { own, subagents } = get(browserTabGroupsAtom(threadKey));
    const tabs = [...own, ...subagents.flatMap((group) => group.tabs)];
    return { count: tabs.length, needsHuman: tabs.some(waits) };
  }).pipe(
    Atom.withEquality<ThreadBrowserSummary>(
      (left, right) => left.count === right.count && left.needsHuman === right.needsHuman,
    ),
  ),
);

const noGroupsAtom = Atom.make(EMPTY_GROUPS);
const noSummaryAtom = Atom.make(EMPTY_SUMMARY);

interface ThreadBrowserInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly enabled: boolean;
}

export function useThreadBrowserTabGroups(input: ThreadBrowserInput): ThreadBrowserTabGroups {
  return useAtomValue(input.enabled ? browserTabGroupsAtom(scopedThreadKey(input)) : noGroupsAtom);
}

/** For screens that only show how many tabs there are and whether one waits for the user. */
export function useThreadBrowserSummary(input: ThreadBrowserInput): ThreadBrowserSummary {
  return useAtomValue(input.enabled ? browserSummaryAtom(scopedThreadKey(input)) : noSummaryAtom);
}

/** The tab to open first: one that waits for the user, in the thread itself or a subagent. */
export function readWaitingBrowserTabId(ref: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}): string | null {
  const { own, subagents } = appAtomRegistry.get(browserTabGroupsAtom(scopedThreadKey(ref)));
  return [...own, ...subagents.flatMap((group) => group.tabs)].find(waits)?.tabId ?? null;
}

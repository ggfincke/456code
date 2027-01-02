import { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type {
  PreviewEvent,
  PreviewListResult,
  PreviewSessionSnapshot,
} from "@456code/contracts/preview";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import { createSubagentPreviewAtoms } from "./subagentPreviews.ts";

const parentRef = {
  environmentId: EnvironmentId.make("environment-previews"),
  threadId: ThreadId.make("parent"),
};
const shell = (id: string) => ({ id: ThreadId.make(id), title: `Title of ${id}` });
const tab = (
  threadId: string,
  tabId: string,
  overrides: Partial<PreviewSessionSnapshot> = {},
): PreviewSessionSnapshot => ({
  threadId,
  tabId,
  navStatus: { _tag: "Idle" },
  canGoBack: false,
  canGoForward: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
  runtime: "server",
  ...overrides,
});

function harness() {
  let reads = 0;
  let answer: (revision: number, sessions: ReadonlyArray<PreviewSessionSnapshot>) => void = () => {
    throw new Error("The list was not read.");
  };
  const listAtom = Atom.make<AsyncResult.AsyncResult<PreviewListResult, never>>((get) => {
    reads += 1;
    answer = (revision, sessions) =>
      get.setSelf(AsyncResult.success({ serverEpoch: "epoch", revision, sessions }));
    return AsyncResult.initial(true);
  });
  const eventsAtom = Atom.make<AsyncResult.AsyncResult<PreviewEvent, never>>(AsyncResult.initial());
  const shellsAtom = Atom.make([shell("first"), shell("second")]);
  const { subagentPreviewsAtom } = createSubagentPreviewAtoms({
    preview: { list: () => listAtom, events: () => eventsAtom },
    directSubagentsAtom: () => shellsAtom,
    mountFamilyAtom: () => Atom.make(null),
  });
  const registry = AtomRegistry.make();
  const atom = subagentPreviewsAtom(parentRef);
  registry.mount(atom);
  return {
    registry,
    shellsAtom,
    answer: (revision: number, sessions: ReadonlyArray<PreviewSessionSnapshot>) =>
      answer(revision, sessions),
    emit: (type: "opened" | "navigated", revision: number, snapshot: PreviewSessionSnapshot) =>
      registry.set(
        eventsAtom,
        AsyncResult.success({
          type,
          threadId: snapshot.threadId,
          tabId: snapshot.tabId,
          createdAt: snapshot.updatedAt,
          serverEpoch: "epoch",
          revision,
          snapshot,
        }),
      ),
    reads: () => reads,
    groups: () =>
      registry
        .get(atom)
        .groups.map(({ title, needsHuman, tabs }) => [
          title,
          needsHuman,
          tabs.map(({ tabId }) => tabId),
        ]),
  };
}

const needsHuman = { reason: "Sign in", markedAt: "2026-01-01T00:00:00.000Z" };

describe("createSubagentPreviewAtoms", () => {
  it("groups tabs by subagent and puts waiting groups and tabs first", () => {
    const h = harness();
    h.answer(1, [
      tab("parent", "tab_1"),
      tab("first", "tab_2"),
      tab("second", "tab_3"),
      tab("second", "tab_4", { needsHuman }),
    ]);

    expect(h.groups()).toEqual([
      ["Title of second", true, ["tab_4", "tab_3"]],
      ["Title of first", false, ["tab_2"]],
    ]);
    h.registry.dispose();
  });

  it("shows the tab of a subagent created after the first list with one refetch", () => {
    const h = harness();
    h.answer(1, []);
    expect(h.reads()).toBe(1);

    const opened = tab("late", "tab_5");
    h.emit("opened", 2, opened);
    h.emit("navigated", 3, { ...opened, canGoBack: true });
    expect(h.groups()).toEqual([]);

    h.answer(3, [{ ...opened, canGoBack: true }]);
    h.registry.set(h.shellsAtom, [shell("first"), shell("second"), shell("late")]);
    expect(h.groups()).toEqual([["Title of late", false, ["tab_5"]]]);
    expect(h.reads()).toBe(2);
    h.registry.dispose();
  });
});

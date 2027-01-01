// apps/web/src/fincke/workbench-tools.ts
// the foreground chat's tools for each workbench window
import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useOwnerWindow } from "~/lib/ownerWindow";

export interface WorkbenchTool {
  readonly id: "files" | "terminal" | "browser" | "device" | "map";
  readonly active: boolean;
  readonly disabledReason: string | null;
  readonly run: () => void;
}

type Tools = readonly WorkbenchTool[];
const EMPTY: Tools = [];

function sameTools(previous: Tools, next: Tools) {
  return (
    previous.length === next.length &&
    previous.every((item, index) => {
      const tool = next[index];
      return (
        item.id === tool?.id &&
        item.active === tool.active &&
        item.disabledReason === tool.disabledReason
      );
    })
  );
}

function createStore() {
  const publishers = new Map<symbol, Tools>();
  const listeners = new Set<() => void>();
  let snapshot = EMPTY;

  const latest = () => Array.from(publishers.values()).at(-1) ?? EMPTY;

  function update() {
    const next = latest();
    if (sameTools(snapshot, next)) return;

    snapshot = next.map(({ id, active, disabledReason }) => ({
      id,
      active,
      disabledReason,
      run() {
        const current = latest().find((tool) => tool.id === id);
        if (current?.disabledReason === null) current.run();
      },
    }));
    for (const listener of listeners) listener();
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publish(owner: symbol, tools: Tools) {
      const previous = publishers.get(owner) ?? EMPTY;
      // replacing callbacks alone must not move a second chat to the front on every render
      if (sameTools(previous, tools)) {
        if (tools.length) publishers.set(owner, tools);
        return;
      }
      publishers.delete(owner);
      if (tools.length > 0) publishers.set(owner, tools);
      update();
    },
    remove(owner: symbol) {
      if (publishers.delete(owner)) update();
    },
  };
}

const stores = new WeakMap<Window, ReturnType<typeof createStore>>();

function storeFor(view: Window) {
  let store = stores.get(view);
  if (!store) {
    store = createStore();
    stores.set(view, store);
  }
  return store;
}

export function usePublishWorkbenchTools(tools: Tools): void {
  const store = storeFor(useOwnerWindow());
  const [owner] = useState(() => Symbol());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publish only committed actions before the rail paints
  useLayoutEffect(() => store.publish(owner, tools), [store, owner, tools]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the slot on unmount, not on every change of handlers
  useLayoutEffect(() => () => store.remove(owner), [store, owner]);
}

export function useWorkbenchTools(): Tools {
  const store = storeFor(useOwnerWindow());
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

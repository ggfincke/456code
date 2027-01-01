// apps/mobile/src/features/layout/native-tools-selection.ts
// the terminal, browser tab & device each thread last showed, shared by every presentation
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../state/atom-registry";

export interface NativeToolTarget {
  readonly tool: "terminal" | "browser" | "device";
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

// Folding swaps the inspector's sheet and column, which remounts its panes. Only ids live here:
// a launch or a start request would run again in the next presentation.
const selectionAtom = Atom.family((key: string) =>
  Atom.make<string | null>(null).pipe(
    Atom.keepAlive,
    Atom.withLabel(`mobile-native-tool-selection:${key}`),
  ),
);

const atomFor = (target: NativeToolTarget) =>
  selectionAtom(JSON.stringify([target.tool, target.environmentId, target.threadId]));

export function useNativeToolSelection(target: NativeToolTarget): string | null {
  return useAtomValue(atomFor(target));
}

/** Also moves a mounted pane to `id`, so a caller can choose it before opening the tool. */
export function rememberNativeToolSelection(target: NativeToolTarget, id: string): void {
  appAtomRegistry.set(atomFor(target), id);
}

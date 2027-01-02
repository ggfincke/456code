// apps/web/src/state/subagentPreviews.ts
// browser tabs a thread's direct subagents have open

import { createSubagentPreviewAtoms } from "@456code/client-runtime/state/preview";

import { previewEnvironment } from "./preview";
import { environmentThreadShells, threadFamilies } from "./threads";

export const { subagentPreviewsAtom, subagentPreviewSummaryAtom } = createSubagentPreviewAtoms({
  preview: previewEnvironment,
  directSubagentsAtom: environmentThreadShells.directSubagentsAtom,
  mountFamilyAtom: threadFamilies.mountAtom,
});

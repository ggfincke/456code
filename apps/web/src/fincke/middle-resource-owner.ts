// apps/web/src/fincke/middle-resource-owner.ts
// resolves a tool's thread across draft promotion
import type { ScopedThreadRef } from "@456code/contracts/environment";
import { useComposerDraftStore } from "../composerDraftStore";
import type { MiddleTabTarget } from "./middle-tabs";

/** The thread a tab would show, which a draft has too. */
export function middleResourceThreadRef(target: MiddleTabTarget): ScopedThreadRef | null {
  if (target.kind === "thread") return target;
  if (target.kind !== "draft") return null;
  const store = useComposerDraftStore.getState();
  const promoted = store.getPromotedDraftRedirect(target.draftId);
  if (promoted) {
    return "resource" in target && target.environmentId !== promoted.environmentId
      ? null
      : promoted;
  }
  const draft = store.getDraftSession(target.draftId);
  if (!draft) return null;
  if (
    "resource" in target &&
    (target.environmentId !== draft.environmentId || target.projectId !== draft.projectId)
  )
    return null;
  return { environmentId: draft.environmentId, threadId: draft.threadId };
}

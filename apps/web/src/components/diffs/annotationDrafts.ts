import { scopedThreadKey, scopeThreadRef } from "@456code/client-runtime/environment";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { subscribeLocalStorageKey } from "~/hooks/useLocalStorage";
import { createTabMergedStorage } from "~/lib/storage";
import { type ReviewCommentContext, ReviewCommentContextSchema } from "~/reviewCommentContext";

/** A comment on lines that has not been added to the message yet. */
export interface AnnotationDraft {
  /** The thread it belongs to, as `useAnnotationDraftOwner` names it. */
  readonly owner: string;
  /** A diff's section id, or `fileAnnotationScope` for a file. */
  readonly scope: string;
  /** The lines and the code they held. Its `text` stays empty: see `texts`. */
  readonly comment: ReviewCommentContext;
  readonly hasText: boolean;
}

interface AnnotationDraftState {
  readonly drafts: Readonly<Record<string, AnnotationDraft>>;
  /** Kept apart from the drafts so typing redraws only the form, not the viewer around it. */
  readonly texts: Readonly<Record<string, string>>;
}

const STORAGE_KEY = "t3code.annotationDrafts";

const isAnnotationDraft = Schema.is(
  Schema.Struct({
    owner: Schema.String,
    scope: Schema.String,
    comment: ReviewCommentContextSchema,
    hasText: Schema.Boolean,
  }),
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function restoreDrafts(persisted: unknown): AnnotationDraftState {
  const drafts: Record<string, AnnotationDraft> = {};
  const texts: Record<string, string> = {};
  if (isRecord(persisted) && isRecord(persisted.drafts) && isRecord(persisted.texts)) {
    for (const [id, draft] of Object.entries(persisted.drafts)) {
      const text = persisted.texts[id];
      if (!isAnnotationDraft(draft) || typeof text !== "string") continue;
      drafts[id] = draft;
      texts[id] = text;
    }
  }
  return { drafts, texts };
}

export const useAnnotationDraftStore = create<AnnotationDraftState>()(
  persist((): AnnotationDraftState => ({ drafts: {}, texts: {} }), {
    name: STORAGE_KEY,
    version: 1,
    storage: createTabMergedStorage(),
    partialize: ({ drafts, texts }) => {
      const written = Object.entries(drafts).filter(([, draft]) => draft.hasText);
      return {
        drafts: Object.fromEntries(written),
        texts: Object.fromEntries(written.map(([id]) => [id, texts[id] ?? ""])),
      };
    },
    merge: (persisted, current) => {
      const saved = restoreDrafts(persisted);
      // Another tab's write must not close a form that was opened here and is still empty.
      const empty = Object.entries(current.drafts).filter(([, draft]) => !draft.hasText);
      return { drafts: { ...Object.fromEntries(empty), ...saved.drafts }, texts: saved.texts };
    },
  }),
);

if (typeof window !== "undefined") {
  const unsubscribe = subscribeLocalStorageKey(STORAGE_KEY, () => {
    void useAnnotationDraftStore.persist.rehydrate();
  });
  import.meta.hot?.dispose(unsubscribe);
}

/** Opens a draft, and forgets the ones in the same place that were left empty. */
export function beginAnnotationDraft({
  owner,
  scope,
  comment,
}: Omit<AnnotationDraft, "hasText">): void {
  useAnnotationDraftStore.setState(({ drafts }) => ({
    drafts: {
      ...Object.fromEntries(
        Object.entries(drafts).filter(
          ([, draft]) => draft.hasText || draft.owner !== owner || draft.scope !== scope,
        ),
      ),
      [comment.id]: { owner, scope, comment, hasText: false },
    },
  }));
}

/** Points open drafts at other lines. A comment whose draft is gone is ignored. */
export function moveAnnotationDrafts(comments: ReadonlyArray<ReviewCommentContext>): void {
  useAnnotationDraftStore.setState((state) => {
    const moved: Record<string, AnnotationDraft> = {};
    for (const comment of comments) {
      const draft = state.drafts[comment.id];
      if (
        !draft ||
        (draft.comment.filePath === comment.filePath &&
          draft.comment.startIndex === comment.startIndex &&
          draft.comment.endIndex === comment.endIndex &&
          draft.comment.diff === comment.diff)
      ) {
        continue;
      }
      moved[comment.id] = { ...draft, comment: { ...comment, text: "" } };
    }
    return Object.keys(moved).length === 0 ? state : { drafts: { ...state.drafts, ...moved } };
  });
}

export function setAnnotationDraftText(id: string, text: string): void {
  useAnnotationDraftStore.setState((state) => {
    const draft = state.drafts[id];
    if (!draft) return state;
    const hasText = text.trim().length > 0;
    return {
      texts: { ...state.texts, [id]: text },
      ...(hasText === draft.hasText
        ? {}
        : { drafts: { ...state.drafts, [id]: { ...draft, hasText } } }),
    };
  });
}

function removeDrafts(isRemoved: (id: string, draft: AnnotationDraft) => boolean): void {
  useAnnotationDraftStore.setState((state) => {
    const kept = Object.entries(state.drafts).filter(([id, draft]) => !isRemoved(id, draft));
    if (kept.length === Object.keys(state.drafts).length) return state;
    return {
      drafts: Object.fromEntries(kept),
      texts: Object.fromEntries(kept.map(([id]) => [id, state.texts[id] ?? ""])),
    };
  });
}

export function removeAnnotationDraft(id: string): void {
  removeDrafts((candidate) => candidate === id);
}

/** For a deleted thread. */
export function removeThreadAnnotationDrafts(ref: ScopedThreadRef): void {
  const owner = scopedThreadKey(ref);
  removeDrafts((_id, draft) => draft.owner === owner);
}

export function fileAnnotationScope(cwd: string): string {
  return `files:${cwd}`;
}

/** Names a new thread by the id it keeps once its first message is sent, so its drafts stay. */
export function useAnnotationDraftOwner(target: ScopedThreadRef | DraftId): string {
  return useComposerDraftStore((store) => {
    if (typeof target !== "string") return scopedThreadKey(target);
    const thread = store.getDraftThread(target);
    const ref = thread
      ? scopeThreadRef(thread.environmentId, thread.threadId)
      : store.getPromotedDraftRedirect(target);
    return ref ? scopedThreadKey(ref) : target;
  });
}

export function useAnnotationDrafts(
  owner: string,
  scope: string,
  filePath?: string,
): ReadonlyArray<AnnotationDraft> {
  return useAnnotationDraftStore(
    useShallow((state) =>
      Object.values(state.drafts).filter(
        (draft) =>
          draft.owner === owner &&
          draft.scope === scope &&
          (filePath === undefined || draft.comment.filePath === filePath),
      ),
    ),
  );
}

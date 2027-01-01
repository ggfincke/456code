// apps/web/src/components/issue/issue-edit-draft.ts
// keep issue edits across panel changes and reloads in this window
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { useContext } from "react";

type Edit = { readonly text: string; readonly saving: boolean };

function readEdit(key: string): Edit | null {
  try {
    const text = sessionStorage.getItem(key);
    return text === null ? null : { text, saving: false };
  } catch {
    return null;
  }
}

function rememberEdit(key: string, text: string | null) {
  try {
    if (text === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, text);
  } catch {
    // the live draft still survives navigation when storage is blocked or full
  }
}

const edits = Atom.make(new Map<string, Edit>()).pipe(Atom.keepAlive);
const editFor = Atom.family((key: string) =>
  Atom.writable(
    (get) => get(edits).get(key) ?? readEdit(key),
    (context, edit: Edit | null) => {
      const next = new Map(context.get(edits));
      if (edit === null) next.delete(key);
      else next.set(key, edit);
      context.set(edits, next);
    },
  ),
);
const noEdit = Atom.make<Edit | null>(null);

export function useIssueEditDraft(issue: string | null, field: "title" | "body") {
  const registry = useContext(RegistryContext);
  const key = `456code:issue-edit:${issue}:${field}`;
  const atom = editFor(key);
  const edit = useAtomValue(issue === null ? noEdit : atom);
  const change = (text: string | null) => {
    rememberEdit(key, text);
    registry.set(atom, text === null ? null : { text, saving: false });
  };
  return {
    value: edit?.text ?? null,
    saving: edit?.saving === true,
    // opening the editor pins its initial value across tracker refreshes
    begin: (text: string) => registry.set(atom, { text, saving: false }),
    change,
    beginSave: () => {
      const current = registry.get(atom);
      if (!current || current.saving) return null;
      const pending = { ...current, saving: true };
      registry.set(atom, pending);
      return (saved: boolean) => {
        if (registry.get(atom) !== pending) return;
        if (saved) change(null);
        else registry.set(atom, current);
      };
    },
  };
}

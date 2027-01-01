// apps/mobile/src/state/issues.ts
// mobile tracker queries and in-session edits
import {
  createIssueEnvironmentAtoms,
  createMergedIssueCandidatesAtoms,
  createMergedIssueListAtoms,
  type IssueCandidatesTarget,
  type IssueListTarget,
} from "@456code/client-runtime/state/issues";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { useContext } from "react";
import { useMessages } from "gt-react-native";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { IssueRef } from "@456code/contracts/issue";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "./atom-registry";
import { formatEnvironmentQueryError } from "./query";

export const issueEnvironment = createIssueEnvironmentAtoms(connectionAtomRuntime);

const mergedIssueLists = createMergedIssueListAtoms(issueEnvironment);

type IssueEdit = {
  readonly original: string;
  readonly text: string;
  readonly saving: boolean;
};

const issueEdits = Atom.make<ReadonlyMap<string, IssueEdit>>(new Map()).pipe(Atom.keepAlive);

export function clearIssueEditsEnvironment(environmentId: EnvironmentId) {
  const prefix = `${JSON.stringify(environmentId)}:`;
  appAtomRegistry.update(
    issueEdits,
    (edits) => new Map([...edits].filter(([key]) => !key.startsWith(prefix))),
  );
}

export function useIssueEditDraft(
  environmentId: EnvironmentId,
  issue: IssueRef,
  field: "title" | "body",
) {
  const registry = useContext(RegistryContext);
  // a title change can change a tracker's URL slug while the editor is open
  const key = `${JSON.stringify(environmentId)}:${JSON.stringify([
    issue.projectId,
    issue.tracker,
    issue.host?.toLowerCase(),
    issue.scope.toLowerCase(),
    issue.key,
    field,
  ])}`;
  const draft = useAtomValue(issueEdits, (edits) => edits.get(key));
  const replace = (expected: IssueEdit | undefined, next: IssueEdit | undefined) => {
    const edits = registry.get(issueEdits);
    if (edits.get(key) !== expected) return;
    const updated = new Map(edits);
    if (next) updated.set(key, next);
    else updated.delete(key);
    registry.set(issueEdits, updated);
  };
  return {
    draft,
    change: (original: string, text: string) => {
      const current = registry.get(issueEdits).get(key);
      if (current?.saving) return;
      replace(
        current,
        text === original
          ? undefined
          : {
              original: current?.original ?? original,
              text,
              saving: false,
            },
      );
    },
    discard: () => {
      if (!draft?.saving) replace(draft, undefined);
    },
    beginSave: () => {
      if (!draft || draft.saving || registry.get(issueEdits).get(key) !== draft) return null;
      const pending = { ...draft, saving: true };
      replace(draft, pending);
      return (saved: boolean) => replace(pending, saved ? undefined : draft);
    },
  };
}

/** One listing read across every environment asked. */
export function useIssueList(targets: ReadonlyArray<IssueListTarget>) {
  const list = mergedIssueLists.atom(targets);
  const { failure, ...view } = useAtomValue(list);
  const m = useMessages();
  return {
    ...view,
    error: failure === null ? null : formatEnvironmentQueryError(failure, m),
    readAnswers: () => appAtomRegistry.get(list).answers,
    refresh: () => mergedIssueLists.refresh(appAtomRegistry, targets, "manual"),
  };
}

/** After a write the list cannot see, such as a new issue filed from a sheet. */
export function refreshIssueLists(environmentId: EnvironmentId, issueUrl: string | undefined) {
  mergedIssueLists.refreshEnvironment(appAtomRegistry, environmentId, issueUrl);
}

const mergedIssueCandidates = createMergedIssueCandidatesAtoms(issueEnvironment.candidates);

/** The labels and people of every scope a list filter covers; no targets reads nothing. */
export function useIssueFilterCandidates(targets: ReadonlyArray<IssueCandidatesTarget>) {
  const { failure, ...view } = useAtomValue(mergedIssueCandidates.atom(targets));
  const m = useMessages();
  return { ...view, error: failure === null ? null : formatEnvironmentQueryError(failure, m) };
}

/** Asks again only the scopes that failed; the ones that answered keep their answer. */
export function refreshIssueFilterCandidates(targets: ReadonlyArray<IssueCandidatesTarget>) {
  mergedIssueCandidates.retry(appAtomRegistry, targets);
}

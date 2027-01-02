// apps/web/src/fincke/ProjectDiffStat.tsx
// uncommitted lines in a project's own folder, at the right end of its sidebar header

import type { EnvironmentPresentation } from "@456code/client-runtime/connection";
import { repositorySectionSummary } from "@456code/client-runtime/state/thread-repositories";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, useGT } from "gt-react";
import { useSyncExternalStore } from "react";

import { useDiffTotalFormat } from "~/components/chat/DiffStatLabel";
import { useSidebarRowSubscriptionLease } from "~/components/Sidebar.logic";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useStableCallback } from "~/hooks/useStableCallback";
import { getDocumentActivity, subscribeDocumentActivity } from "~/lib/documentActivity";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { environmentPresentations } from "~/state/presentation";
import { vcsEnvironment } from "~/state/vcs";

interface FolderChanges {
  readonly files: number;
  readonly insertions: number;
  readonly deletions: number;
}

const NO_CHANGES_ATOM = Atom.make<FolderChanges | null>(null);

// only the totals, so a new file list or branch doesn't re-render the header.
// a failed read keeps its last value, so anything but a success counts as unknown
const folderChangesAtom = Atom.family((status: ReturnType<typeof vcsEnvironment.status>) =>
  Atom.map(status, (result): FolderChanges | null => {
    const summary = AsyncResult.isSuccess(result) ? repositorySectionSummary(result.value) : null;
    if (!summary?.isRepository || summary.changedFiles === 0) return null;
    const { changedFiles: files, insertions, deletions } = summary;
    return { files, insertions, deletions };
  }).pipe(Atom.withEquality(Equal.equals)),
);

// servers from before includeRemote (6 October 2026) ignore it & poll the remote per folder.
// it has no flag of its own; storageCleanupRun came 3 days later, so its senders all know it
const servesLocalStatus = (presentation: EnvironmentPresentation | null) =>
  presentation?.connection.phase === "connected" &&
  presentation.serverConfig?.environment.capabilities.storageCleanupRun === true;

const readWindowVisible = () => getDocumentActivity().visible;

function FolderDiffStat(props: { environmentId: EnvironmentId; cwd: string }) {
  const gt = useGT();
  const format = useDiffTotalFormat();
  const windowVisible = useSyncExternalStore(subscribeDocumentActivity, readWindowVisible);
  const { leaseLiveStatus, rowRef } = useSidebarRowSubscriptionLease(false);
  // a new ref callback would detach & reattach the row, and each reattach sets lease state
  const markerRef = useStableCallback((marker: HTMLSpanElement | null) =>
    rowRef(marker?.parentElement ?? null),
  );
  const changes = useAtomValue(
    leaseLiveStatus && windowVisible
      ? folderChangesAtom(
          vcsEnvironment.status({
            environmentId: props.environmentId,
            input: { cwd: props.cwd, includeRemote: false },
          }),
        )
      : NO_CHANGES_ATOM,
  );
  // no box of its own: it only finds the header, whose place on screen decides if we read
  const marker = <span ref={markerRef} hidden />;
  if (changes === null) return marker;

  const { files, insertions, deletions } = changes;
  const count = format(files);
  const added = format(insertions);
  const removed = format(deletions);
  const hasLines = insertions > 0 || deletions > 0;
  return (
    <>
      {marker}
      <SharedTooltipTrigger
        // the read covers the whole checkout, even when the project is a folder inside it
        label={gt`${plural({ files }, { one: part`${{ count }} file`, other: part`${{ count }} files` })} changed in this repository, not committed`}
        render={
          <span className="relative inline-flex shrink-0 items-center gap-1.5 font-mono text-2xs font-normal whitespace-nowrap tabular-nums" />
        }
      >
        {hasLines ? (
          <>
            <span
              aria-hidden
              className={insertions > 0 ? "text-diff-addition-foreground" : "text-secondary-label"}
            >
              +{added}
            </span>
            <span
              aria-hidden
              className={deletions > 0 ? "text-diff-deletion-foreground" : "text-secondary-label"}
            >
              -{removed}
            </span>
          </>
        ) : (
          <span aria-hidden className="text-secondary-label">
            {gt`${plural({ files }, { one: part`${{ count }} file`, other: part`${{ count }} files` })}`}
          </span>
        )}
        <span className="sr-only">
          {hasLines
            ? gt`${plural({ insertions }, { one: part`${{ added }} line`, other: part`${{ added }} lines` })} added, ${{ removed }} removed, not committed`
            : gt`${plural({ files }, { one: part`${{ count }} file`, other: part`${{ count }} files` })} changed, not committed`}
        </span>
      </SharedTooltipTrigger>
    </>
  );
}

/**
 * `+42 -11` for a project with one folder on a connected host. Needs to be a direct child of the
 * header, whose place on screen decides whether the folder's status is read.
 */
export function ProjectDiffStat({ project }: { project: SidebarProjectSnapshot }) {
  const hostServes = useAtomValue(
    environmentPresentations.presentationAtom(project.environmentId),
    servesLocalStatus,
  );
  if (
    !hostServes ||
    project.isScratch ||
    project.memberProjects.length !== 1 ||
    (project.trackedFolders?.length ?? 0) > 0
  ) {
    return null;
  }
  return <FolderDiffStat environmentId={project.environmentId} cwd={project.workspaceRoot} />;
}

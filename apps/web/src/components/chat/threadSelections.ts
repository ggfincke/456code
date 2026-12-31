import type { OrchestrationV2ProjectedTurnItem } from "@456code/contracts/orchestrationV2";
import type {
  ThreadStructure,
  ThreadStructureVisibleTurnItem,
} from "@456code/client-runtime/state/shell";
import {
  deriveLatestThreadRun,
  deriveProviderSubagentStatus,
  deriveReportedFastMode,
  deriveReportedModelSelection,
  deriveResumableRunId,
  deriveRunlessWorkStartedAt,
  deriveThreadActivityRun,
  deriveThreadPendingBackgroundTasks,
  deriveThreadStructureRuntime,
  type ProviderDrivers,
} from "@456code/client-runtime/state/thread-execution";
import { derivePendingThreadRequests } from "@456code/client-runtime/state/thread-requests";
import { stopRequestedRunIds } from "@456code/client-runtime/state/thread-workflows";
import { isCompleteTurnItemRow } from "@456code/client-runtime/state/threads";
import { workspacePreparationRetryRunIds } from "@456code/client-runtime/state/turn-item-presentation";
import { findLatestProposedPlan } from "@456code/client-runtime/proposed-plan";
import { hasPendingProviderBackgroundWork, hasThreadStartCheckpoint } from "../ChatView.logic";

// ChatView reads these through useThreadStructureValue and useQuietThreadVisibleTurnItemsValue,
// which hold each result while it is equal. A tool call's start and finish replace rows and
// nodes, so reading the rows themselves would render the whole chat screen for each one.

type Rows = ReadonlyArray<ThreadStructureVisibleTurnItem>;

function deriveRunState(structure: ThreadStructure | null, providers: ProviderDrivers | undefined) {
  if (structure === null) return null;
  const runtime = deriveThreadStructureRuntime(structure);
  const latestRun = deriveLatestThreadRun(structure);
  return {
    latestRun,
    latestPlan: structure.plans.length ? findLatestProposedPlan(structure, latestRun?.runId) : null,
    reportedModelSelection: deriveReportedModelSelection(structure),
    reportedFastMode: deriveReportedFastMode(structure),
    pendingProviderBackgroundWork: hasPendingProviderBackgroundWork(structure),
    activityRun: deriveThreadActivityRun(structure, providers),
    runtime,
    runlessWorkStartedAt: deriveRunlessWorkStartedAt(structure),
    providerSubagentStatus: deriveProviderSubagentStatus(structure),
    resumableRunId: deriveResumableRunId(structure, runtime),
  };
}

type RunStateSelector = (structure: ThreadStructure | null) => ReturnType<typeof deriveRunState>;

const selectRunStateWithoutProviders: RunStateSelector = (structure) =>
  deriveRunState(structure, undefined);
const runStateSelectors = new WeakMap<ProviderDrivers, RunStateSelector>();

/** One selector per provider list, so the list's identity decides when the value is re-read. */
export function runStateSelector(providers: ProviderDrivers | undefined): RunStateSelector {
  if (providers === undefined) return selectRunStateWithoutProviders;
  let select = runStateSelectors.get(providers);
  if (select === undefined) {
    select = (structure) => deriveRunState(structure, providers);
    runStateSelectors.set(providers, select);
  }
  return select;
}

export const selectRowCounts = (structure: ThreadStructure | null) =>
  structure === null
    ? null
    : {
        itemCount: structure.turnItems.length,
        visibleItemCount: structure.visibleTurnItems.length,
      };

export const selectPendingRequests = (structure: ThreadStructure | null) =>
  structure === null ? null : derivePendingThreadRequests(structure);

export const selectStopRequestedRunIds = (structure: ThreadStructure | null) =>
  stopRequestedRunIds(structure);

export const selectPendingBackgroundTasks = (structure: ThreadStructure | null) =>
  deriveThreadPendingBackgroundTasks(structure);

export const selectRetryableWorkspacePreparationRunIds = (structure: ThreadStructure | null) =>
  [...workspacePreparationRetryRunIds(structure?.runs ?? [], structure?.turnItems ?? [])].join(
    "\n",
  );

export const selectThreadStartCheckpointInFullHistory = (structure: ThreadStructure | null) =>
  hasThreadStartCheckpoint(structure, false);
export const selectThreadStartCheckpointInPagedHistory = (structure: ThreadStructure | null) =>
  hasThreadStartCheckpoint(structure, true);

/**
 * What the pending handoff reads: the runs, whether any row is loaded (one kept row stands for
 * that), and user messages of scheduled tasks, which it looks for only under an unstarted fresh run.
 */
export const selectPendingHandoffSource = (structure: ThreadStructure | null) => {
  if (structure === null) return null;
  const latest = structure.runs.findLast((run) => run.status !== "rolled_back");
  const scheduled =
    latest?.freshContext === true && latest.startedAt === null
      ? structure.visibleTurnItems.filter(
          ({ item }) => item.type === "user_message" && item.scheduledTaskId !== undefined,
        )
      : [];
  return {
    runs: structure.runs,
    visibleTurnItems: scheduled.length === 0 ? structure.visibleTurnItems.slice(0, 1) : scheduled,
  };
};

/** User messages and question cards: every row ChatView reads unless it anchors or shows feedback. */
export const selectConversationRows = (rows: Rows) =>
  rows.filter(
    (row): row is OrchestrationV2ProjectedTurnItem =>
      isCompleteTurnItemRow(row) &&
      (row.item.type === "user_message" || row.item.type === "user_input_request"),
  );

export const selectCoralTurnItems = (structure: ThreadStructure | null) =>
  structure?.turnItems ?? [];

export const selectTrailingError = (rows: Rows) => {
  const last = rows.at(-1)?.item;
  return last?.type === "error" ? last : null;
};

export const selectCompactionRows = (rows: Rows) =>
  rows.filter((row) => row.item.type === "compaction");

export const selectHasDeferredTurnWork = (rows: Rows) =>
  rows.some((row) => row.item.deferredWork?.deferredTurn === true);

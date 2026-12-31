// packages/client-runtime/src/state/coralSession.ts
// picks one coral instance's session data out of a thread, and lays out its history
import type { RunId } from "@456code/contracts/baseSchemas";
import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2RunStatus,
  OrchestrationV2TurnItemStatus,
} from "@456code/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { msg, type Msg } from "gt-i18n";

import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
  type ContextWindowSnapshot,
} from "./contextWindow.ts";
import type { ThreadStructure, ThreadStructureVisibleTurnItem } from "./models.ts";

const ACTIVE_RUN_STATUSES: ReadonlySet<OrchestrationV2RunStatus> = new Set([
  "preparing",
  "starting",
  "running",
  "waiting",
]);

export interface CoralHistoryCompactionItem {
  readonly id: string;
  readonly providerTurnId: string | null;
  readonly runId: RunId | null;
  readonly status: OrchestrationV2TurnItemStatus;
  readonly beforeTokenCount?: number | undefined;
  readonly afterTokenCount?: number | undefined;
  readonly summary?: string | undefined;
  readonly updatedAt: string;
}

export interface CoralSession {
  readonly providerThread: ThreadStructure["providerThreads"][number] | null;
  readonly providerSession: ThreadStructure["providerSessions"][number] | null;
  readonly providerTurns: ThreadStructure["providerTurns"];
  readonly contextWindow: ContextWindowSnapshot | null;
  readonly activeRunItems: ThreadStructure["turnItems"];
  readonly compactionHistory: ReadonlyArray<CoralHistoryCompactionItem>;
  /** The thread's active run belongs to another instance, so its live state is not this session's. */
  readonly otherProviderRunning: boolean;
}

function latestActiveRun(runs: ThreadStructure["runs"]): ThreadStructure["runs"][number] | null {
  let latest: ThreadStructure["runs"][number] | null = null;
  for (const run of runs) {
    if (!ACTIVE_RUN_STATUSES.has(run.status)) continue;
    if (latest === null || run.ordinal > latest.ordinal) latest = run;
  }
  return latest;
}

function compactionHistoryFor(
  visibleTurnItems: ReadonlyArray<Pick<ThreadStructureVisibleTurnItem, "item">>,
  providerThread: ThreadStructure["providerThreads"][number],
): ReadonlyArray<CoralHistoryCompactionItem> {
  return visibleTurnItems.flatMap(({ item }) => {
    if (item.type !== "compaction") return [];
    if (item.providerThreadId !== null && item.providerThreadId !== providerThread.id) return [];
    return [
      {
        id: item.id,
        runId: item.runId,
        providerTurnId: item.providerTurnId,
        status: item.status,
        ...(item.beforeTokenCount !== undefined ? { beforeTokenCount: item.beforeTokenCount } : {}),
        ...(item.afterTokenCount !== undefined ? { afterTokenCount: item.afterTokenCount } : {}),
        ...(item.summary !== undefined ? { summary: item.summary } : {}),
        updatedAt: DateTime.formatIso(item.completedAt ?? item.updatedAt),
      },
    ];
  });
}

/** Everything is empty or null unless the active provider thread belongs to the selected instance. */
export function selectCoralSession(input: {
  readonly projection: Pick<
    ThreadStructure,
    | "thread"
    | "providerThreads"
    | "providerSessions"
    | "providerTurns"
    | "runs"
    | "attempts"
    | "turnItems"
    | "contextTransfers"
  > | null;
  readonly visibleTurnItems: ReadonlyArray<Pick<ThreadStructureVisibleTurnItem, "item">>;
  readonly providerInstanceId: ProviderInstanceId | null;
}): CoralSession {
  const { projection, providerInstanceId } = input;
  const activeRun = projection === null ? null : latestActiveRun(projection.runs);
  const otherProviderRunning =
    activeRun !== null && activeRun.providerInstanceId !== providerInstanceId;
  const providerThread = projection?.providerThreads.find(
    (thread) =>
      thread.id === projection.thread.activeProviderThreadId &&
      thread.providerInstanceId === providerInstanceId,
  );
  if (projection === null || providerThread === undefined) {
    return {
      providerThread: null,
      providerSession: null,
      providerTurns: [],
      contextWindow: null,
      activeRunItems: [],
      compactionHistory: [],
      otherProviderRunning,
    };
  }

  const providerTurns = keptProviderTurns(projection).filter(
    (turn) => turn.providerThreadId === providerThread.id,
  );
  return {
    providerThread,
    providerSession:
      (providerThread.providerSessionId === null
        ? projection.providerSessions.findLast(
            (session) => session.providerInstanceId === providerInstanceId,
          )
        : projection.providerSessions.find(
            (session) => session.id === providerThread.providerSessionId,
          )) ?? null,
    providerTurns,
    contextWindow: deriveLatestContextWindowSnapshot(
      input.visibleTurnItems,
      latestProviderTurnTokenUsage(
        providerTurns,
        projection.thread.modelSelection.instanceId === providerInstanceId ? projection : null,
        providerThread,
      ),
      providerThread,
    ),
    activeRunItems:
      activeRun === null || otherProviderRunning
        ? []
        : projection.turnItems.filter((item) => item.runId === activeRun.id),
    compactionHistory: compactionHistoryFor(input.visibleTurnItems, providerThread),
    otherProviderRunning,
  };
}

export type CoralHistoryChange = NonNullable<
  NonNullable<OrchestrationV2ProviderTurn["turnTokenUsage"]>["coralChanges"]
>[number];

export const COMPACTION_STATUS_LABEL: Record<CoralHistoryCompactionItem["status"], string | Msg> = {
  idle: msg("Idle"),
  pending: msg("Pending"),
  running: msg("Running"),
  waiting: msg("Waiting"),
  completed: msg("Completed"),
  failed: msg("Failed"),
  cancelled: msg("Cancelled"),
  interrupted: msg("Interrupted"),
};

export const COMPACTION_KIND_LABEL: Record<CoralHistoryChange["kind"], string | Msg> = {
  summarized: msg("History summarized"),
  trimmed: msg("History trimmed"),
  pruned: msg("Earlier context pruned"),
  cancelled: msg("Compaction cancelled"),
  stale: msg("History changed before compaction finished"),
  failed: msg("Compaction failed"),
  unchanged: msg("Not enough history to compact"),
};

export const COMPACTION_CAUSE_LABEL: Record<CoralHistoryChange["cause"], string | Msg> = {
  manual: msg("Manual"),
  automatic: msg("Automatic"),
  hard_fit: msg("Request exceeded limit"),
  in_turn: msg("During tool use"),
  message_limit: msg("Message limit"),
  summary_failed: msg("Summary unavailable"),
};

/** A turn's own change records replace the compaction item the timeline has for that turn. */
export function mergeCoralHistory(
  providerTurns: ReadonlyArray<Pick<OrchestrationV2ProviderTurn, "id" | "turnTokenUsage">>,
  compactionHistory: ReadonlyArray<CoralHistoryCompactionItem>,
): {
  readonly changes: ReadonlyArray<{ readonly key: string; readonly change: CoralHistoryChange }>;
  readonly compactions: ReadonlyArray<CoralHistoryCompactionItem>;
} {
  const detailedTurnIds = new Set<string>();
  const changes = providerTurns.flatMap((turn) =>
    (turn.turnTokenUsage?.coralChanges ?? []).map((change) => {
      detailedTurnIds.add(turn.id);
      return { key: `${turn.id}-${change.sequence}`, change };
    }),
  );
  return {
    changes,
    compactions: compactionHistory.filter(
      (item) => item.providerTurnId === null || !detailedTurnIds.has(item.providerTurnId),
    ),
  };
}

// apps/mobile/src/features/settings/scheduledTaskDraft.ts
// scheduled task drafts and destination-specific defaults

import type { ProjectId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { RuntimeMode } from "@456code/contracts/providerPolicy";
import {
  scheduledTaskThreadMode,
  type ScheduledTask,
  type ScheduledTaskThreadMode,
  type ScheduledTaskSendMode,
  type ScheduledTaskUpsertSchedule,
} from "@456code/contracts/scheduledTask";
import type { ProviderRuntimeModeLimit, ServerConfig } from "@456code/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@456code/contracts/settings";
import { scheduledTaskPermissions } from "@456code/client-runtime/scheduled-task-permissions";
import { scheduledTaskDefaultModel as resolveScheduledModel } from "@456code/client-runtime/scheduled-task-model";
import { isCoralHostedModel } from "@456code/client-runtime/state/coral-usage";

import { buildModelOptions, findSelectedModel } from "../../lib/modelOptions";

export function scheduledTaskDefaultModel(
  config: ServerConfig | null,
  project: Parameters<typeof resolveScheduledModel>[1],
): ModelSelection | null {
  const selection = resolveScheduledModel(config, project);
  if (!config || !selection || !isCoralHostedModel(selection.model)) return selection;
  const provider = config.providers.find((entry) => entry.instanceId === selection.instanceId);
  const configured = [project?.defaultModelSelection, config.settings.defaultModelSelection].some(
    (entry) => entry?.instanceId === selection.instanceId && entry.model === selection.model,
  );
  if (provider?.driver !== "coral" || configured) return selection;

  // a hosted coral model costs money, so only use one when explicitly configured
  const providers = config.providers.map((entry) =>
    entry.driver === "coral"
      ? { ...entry, models: entry.models.filter((model) => !isCoralHostedModel(model.slug)) }
      : entry,
  );
  return resolveScheduledModel({ ...config, providers }, project);
}

export type ScheduleDraft = {
  readonly mode: "fixed_time" | "once" | "interval";
  readonly timeOfDay: string;
  /** ISO time for a one-time run. Empty until the user picks the "Once" mode. */
  readonly runAt: string;
  readonly weekdays: ReadonlyArray<number>;
  readonly intervalMinutes: string;
};

export const DEFAULT_SCHEDULE: ScheduleDraft = {
  mode: "fixed_time",
  timeOfDay: "09:00",
  runAt: "",
  weekdays: [1, 2, 3, 4, 5],
  intervalMinutes: "15",
};

export function scheduleDraftForTask(task: Pick<ScheduledTask, "schedule">): ScheduleDraft {
  switch (task.schedule.type) {
    case "fixed_time":
      return {
        ...DEFAULT_SCHEDULE,
        timeOfDay: task.schedule.timeOfDay,
        weekdays: task.schedule.weekdays?.length
          ? [...new Set(task.schedule.weekdays)].sort((a, b) => a - b)
          : [0, 1, 2, 3, 4, 5, 6],
      };
    case "once":
      return { ...DEFAULT_SCHEDULE, mode: "once", runAt: task.schedule.runAt };
    case "interval":
      return {
        ...DEFAULT_SCHEDULE,
        mode: "interval",
        intervalMinutes: String(Math.max(1, task.schedule.everyMs / 60_000)),
      };
  }
}

export function parseIntervalMinutes(value: string): number {
  return Number(value.trim().replace(",", "."));
}

export function scheduleFromDraft(draft: ScheduleDraft): ScheduledTaskUpsertSchedule | null {
  if (draft.mode === "once") {
    const runAt = new Date(draft.runAt);
    return Number.isNaN(runAt.getTime()) ? null : { type: "once", runAt: runAt.toISOString() };
  }
  if (draft.mode === "interval") {
    const minutes = parseIntervalMinutes(draft.intervalMinutes);
    const everyMs = Math.round(minutes * 60_000);
    return minutes >= 1 && Number.isSafeInteger(everyMs) ? { type: "interval", everyMs } : null;
  }
  const weekdays = [...new Set(draft.weekdays)].sort((a, b) => a - b);
  if (
    !/^([01]?\d|2[0-3]):[0-5]\d$/.test(draft.timeOfDay) ||
    weekdays.length === 0 ||
    weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
  ) {
    return null;
  }
  return {
    type: "fixed_time",
    timeOfDay: draft.timeOfDay,
    ...(weekdays.length === 7 ? {} : { weekdays }),
  };
}

type Workspace = "worktree" | "root" | "existing_worktree";
export type ScheduledTaskDraft = {
  readonly task: ScheduledTask | null;
  readonly title: string;
  readonly prompt: string;
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId | null;
  readonly modelSelection: ModelSelection | null;
  readonly modelSelectionIsExplicit: boolean;
  readonly schedule: ScheduleDraft;
  readonly threadMode: ScheduledTaskThreadMode;
  readonly workspace: Workspace;
  readonly baseRef: string;
  readonly checkoutPath: string;
  readonly enabled: boolean;
  readonly startFromOrigin: boolean;
  // null follows the destination's new-thread default until a mode is chosen
  readonly runtimeMode: RuntimeMode | null;
  readonly sendMode: ScheduledTaskSendMode;
  readonly gateScript: string;
};

export function draftPermissions(
  draft: ScheduledTaskDraft,
  config: ServerConfig | null,
  limits?: readonly ProviderRuntimeModeLimit[],
) {
  const provider = config?.providers.find(
    (candidate) => candidate.instanceId === draft.modelSelection?.instanceId,
  );
  return scheduledTaskPermissions({
    settings: config?.settings ?? DEFAULT_SERVER_SETTINGS,
    projectId: draft.projectId,
    managedPolicy: config?.managedPolicy,
    supportedRuntimeModes: provider?.supportedRuntimeModes,
    limits,
    choice: draft.runtimeMode,
    savedMode: draft.task?.threadId ? undefined : draft.task?.runtimeMode,
  });
}

export function draftModelForDestination(
  draft: ScheduledTaskDraft,
  config: ServerConfig | null,
  projectId: ProjectId | null,
  defaultModel: ModelSelection | null,
) {
  const selection = draft.modelSelection;
  if (draft.modelSelectionIsExplicit && selection && config) {
    const provider = config.providers.find((entry) => entry.instanceId === selection.instanceId);
    const model = findSelectedModel(provider, selection.model);
    if (
      model &&
      !model.isLegacy &&
      provider?.availability !== "unavailable" &&
      buildModelOptions(config, null, undefined, projectId).some(
        (option) =>
          option.selection.instanceId === selection.instanceId &&
          option.slug === model.slug &&
          !option.isUnavailable,
      )
    ) {
      return { modelSelection: selection, modelSelectionIsExplicit: true };
    }
  }
  return { modelSelection: defaultModel, modelSelectionIsExplicit: false };
}

function draftSignature(draft: ScheduledTaskDraft): string {
  return JSON.stringify([
    draft.title,
    draft.prompt,
    draft.projectId,
    draft.threadId,
    draft.modelSelection?.instanceId,
    draft.modelSelection?.model,
    [...(draft.modelSelection?.options ?? [])]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((option) => [option.id, option.value]),
    draft.schedule.mode,
    draft.schedule.timeOfDay,
    draft.schedule.runAt,
    [...draft.schedule.weekdays].sort((a, b) => a - b),
    draft.schedule.intervalMinutes,
    draft.threadMode,
    draft.workspace,
    draft.baseRef,
    draft.checkoutPath,
    draft.enabled,
    draft.startFromOrigin,
    draft.runtimeMode,
    draft.sendMode,
    draft.gateScript,
  ]);
}

export function hasScheduledTaskDraftChanges(
  initial: ScheduledTaskDraft,
  current: ScheduledTaskDraft,
): boolean {
  return draftSignature(initial) !== draftSignature(current);
}

/** Leaves the thread but keeps the mode. Matches MCP: new threads stay out of the shared checkout. */
export function unbindDraftFromThread(draft: ScheduledTaskDraft): ScheduledTaskDraft {
  if (draft.threadId === null) return draft;
  return {
    ...draft,
    threadId: null,
    ...(draft.workspace === "root"
      ? { workspace: "worktree" as const, startFromOrigin: true }
      : {}),
  };
}

function workspaceDraft(strategy: ScheduledTask["workspaceStrategy"]) {
  return {
    workspace: strategy.type,
    baseRef: strategy.type === "worktree" ? strategy.baseRef : "",
    checkoutPath: strategy.type === "existing_worktree" ? strategy.worktreePath : "",
    startFromOrigin: strategy.type === "worktree" ? (strategy.startFromOrigin ?? false) : true,
  } satisfies Partial<ScheduledTaskDraft>;
}

/** Back in the task's own project, its saved thread and workspace return; a read-only picker can't offer them. */
export function changeDraftProject(
  draft: ScheduledTaskDraft,
  projectId: ProjectId,
): ScheduledTaskDraft {
  if (projectId === draft.projectId) return draft;
  const saved = draft.task;
  if (saved && projectId === saved.projectId) {
    const restored = {
      ...draft,
      ...workspaceDraft(saved.workspaceStrategy),
      projectId,
      threadId: saved.threadId,
    };
    return draft.threadMode === "new_thread" ? unbindDraftFromThread(restored) : restored;
  }
  return { ...unbindDraftFromThread(draft), projectId, baseRef: "", checkoutPath: "" };
}

export function createDraft(
  projectId: ProjectId | null,
  modelSelection: ModelSelection | null,
): ScheduledTaskDraft {
  return {
    task: null,
    title: "",
    prompt: "",
    projectId,
    threadId: null,
    modelSelection,
    modelSelectionIsExplicit: false,
    schedule: DEFAULT_SCHEDULE,
    threadMode: "new_thread",
    workspace: "worktree",
    baseRef: "",
    checkoutPath: "",
    enabled: true,
    startFromOrigin: true,
    runtimeMode: null,
    sendMode: "queue",
    gateScript: "",
  };
}

export function editDraft(task: ScheduledTask): ScheduledTaskDraft {
  return {
    task,
    title: task.title,
    prompt: task.prompt,
    projectId: task.projectId,
    threadId: task.threadId,
    modelSelection: task.modelSelection,
    modelSelectionIsExplicit: true,
    schedule: scheduleDraftForTask(task),
    threadMode: scheduledTaskThreadMode(task),
    ...workspaceDraft(task.workspaceStrategy),
    enabled: task.enabled,
    runtimeMode: task.threadId ? null : task.runtimeMode,
    sendMode: task.sendMode,
    gateScript: task.gateScript ?? "",
  };
}

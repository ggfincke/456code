import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import {
  EnvironmentId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { deriveProviderInstanceEntries } from "../../providerInstances";
import type {
  SidebarProjectGroupMember,
  SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import { resolveSettingsScope, type SettingsScopeSearch } from "./settingsScope";
import {
  changeDraftProject,
  matchesScheduledTaskScope,
  scheduledTaskDefaultModel,
  scheduleFromDraft,
  taskToDraft,
} from "./scheduledTasksSettings.logic";

const laptopId = EnvironmentId.make("laptop");
const serverId = EnvironmentId.make("server");
const environments = [
  { environmentId: laptopId, label: "Laptop" },
  { environmentId: serverId, label: "Server" },
];

function member(id: string, environmentId: EnvironmentId): SidebarProjectGroupMember {
  return {
    id: ProjectId.make(id),
    environmentId,
    title: "T3 Code",
    workspaceRoot: `/repos/${id}`,
    physicalProjectKey: `${environmentId}:/repos/${id}`,
    environmentLabel:
      environments.find((environment) => environment.environmentId === environmentId)?.label ??
      null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:00.000Z",
  };
}

const first = member("first", laptopId);
const second = member("second", laptopId);
const third = member("third", serverId);
const other = member("other", serverId);

function group(
  projectKey: string,
  members: readonly SidebarProjectGroupMember[],
): SidebarProjectSnapshot {
  return {
    ...members[0]!,
    projectKey,
    displayName: projectKey,
    memberProjects: members,
    memberProjectRefs: members.map((project) => ({
      environmentId: project.environmentId,
      projectId: project.id,
    })),
    groupedProjectCount: members.length,
    environmentPresence: "mixed",
    allRemoteMembersAreDesktopLocal: false,
    allRemoteMembersAreWsl: false,
    remoteEnvironmentLabels: [],
    pinned: false,
    archived: false,
  };
}

const sameIdElsewhere = member("first", serverId);
const groups = [group("t3code", [first, second, third]), group("other", [other, sameIdElsewhere])];
const tasks = [first, second, third, other, sameIdElsewhere].map((project, index) => ({
  id: `task-${index}`,
  environmentId: project.environmentId,
  projectId: project.id,
}));

describe("scheduled task settings scope", () => {
  it.each<{ search: SettingsScopeSearch; expected: string[] }>([
    { search: {}, expected: ["task-0", "task-1", "task-2", "task-3", "task-4"] },
    { search: { machine: laptopId }, expected: ["task-0", "task-1"] },
    { search: { project: "t3code" }, expected: ["task-0", "task-1", "task-2"] },
    { search: { project: "missing" }, expected: [] },
  ])("lists only matching tasks for $search", ({ search, expected }) => {
    const scope = resolveSettingsScope(search, groups, environments);
    expect(
      tasks
        .filter((task) => matchesScheduledTaskScope(scope, task.environmentId, task.projectId))
        .map((task) => task.id),
    ).toEqual(expected);
  });
});

const legacyTask: ScheduledTask = {
  id: ScheduledTaskId.make("legacy-task"),
  title: "Review issues",
  prompt: "Review open issues",
  enabled: true,
  schedule: { type: "interval", everyMs: 60_000 },
  projectId: ProjectId.make("project"),
  threadId: null,
  sendMode: "queue",
  workspaceStrategy: { type: "worktree", baseRef: "release" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "web",
  createdAt: "2026-09-17T00:00:00.000Z",
  updatedAt: "2026-09-17T00:00:00.000Z",
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
};

describe("fixed-time scheduled tasks", () => {
  it("restores the saved thread and checkout when the project changes back", () => {
    const task: ScheduledTask = {
      ...legacyTask,
      threadId: ThreadId.make("thread:bound"),
      threadMode: "continue",
      workspaceStrategy: { type: "existing_worktree", worktreePath: "/repos/checkout" },
    };
    const moved = changeDraftProject(taskToDraft(task), "project:other", task);
    expect(moved.threadId).toBe("");
    const restored = changeDraftProject(moved, task.projectId, task);
    expect(restored.threadId).toBe("thread:bound");
    expect(restored.existingWorktreePath).toBe("/repos/checkout");
    expect(
      changeDraftProject({ ...moved, threadMode: "new_thread" }, task.projectId, task),
    ).toMatchObject({ threadId: "", existingWorktreePath: "/repos/checkout" });
  });

  it("keeps a fixed run time and rejects a cleared one", () => {
    const draft = taskToDraft({
      ...legacyTask,
      schedule: { type: "fixed_time", timeOfDay: "14:30" },
    });
    expect(scheduleFromDraft(draft)).toEqual({ type: "fixed_time", timeOfDay: "14:30" });
    // A native time input reports "" when it is cleared or only partly filled.
    expect(scheduleFromDraft({ ...draft, timeOfDay: "" })).toBeNull();
  });
});

describe("one-time scheduled tasks", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("round-trips the run time through the local date-time input", () => {
    const runAt = "2026-11-03T17:00:42.000Z";
    const draft = taskToDraft({ ...legacyTask, schedule: { type: "once", runAt } });
    expect(draft.scheduleMode).toBe("once");
    expect(scheduleFromDraft(draft)).toEqual({ type: "once", runAt });
    const moved = scheduleFromDraft({ ...draft, runAt: "2026-11-04T09:30" });
    expect(moved).toEqual({ type: "once", runAt: new Date("2026-11-04T09:30").toISOString() });
    expect(scheduleFromDraft({ ...draft, runAt: "" })).toBeNull();
  });

  it("rejects a time skipped by daylight saving", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const draft = taskToDraft({
      ...legacyTask,
      schedule: { type: "once", runAt: "2027-03-14T18:00:00.000Z" },
    });
    expect(scheduleFromDraft({ ...draft, runAt: "2027-03-14T02:30" })).toBeNull();
  });

  it("keeps the saved offset when an edit stays in an hour that repeats", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    // 01:30 PST, the second 01:30 on 2026-11-01.
    const draft = taskToDraft({
      ...legacyTask,
      schedule: { type: "once", runAt: "2026-11-01T09:30:00.000Z" },
    });
    expect(scheduleFromDraft({ ...draft, runAt: "2026-11-01T01:35" })).toEqual({
      type: "once",
      runAt: "2026-11-01T09:35:00.000Z",
    });
  });
});

describe("scheduledTaskDefaultModel", () => {
  const providerEntry = (
    instanceId: string,
    driver: string,
    models: ReadonlyArray<
      Pick<ServerProviderModel, "slug" | "name"> &
        Partial<Pick<ServerProviderModel, "isCustom" | "isDefault" | "isLegacy" | "subProvider">>
    >,
  ) => {
    const snapshot: ServerProvider = {
      instanceId: ProviderInstanceId.make(instanceId),
      driver: ProviderDriverKind.make(driver),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: models.map((model) => ({
        isCustom: false,
        capabilities: {},
        ...model,
      })),
      slashCommands: [],
      skills: [],
    };
    return deriveProviderInstanceEntries([snapshot])[0]!;
  };

  it("never auto-selects a hosted Coral model when no local chat model is available", () => {
    const hostedOnlyCoral = providerEntry("coral", "coral", [
      { slug: "openai/gpt-5", name: "gpt-5", subProvider: "OpenAI", isDefault: true },
    ]);
    expect(scheduledTaskDefaultModel(DEFAULT_SERVER_SETTINGS, [hostedOnlyCoral])).toBeNull();

    const codex = providerEntry("codex", "codex", [
      { slug: "gpt-5.4", name: "GPT-5.4", isDefault: true },
    ]);
    expect(scheduledTaskDefaultModel(DEFAULT_SERVER_SETTINGS, [hostedOnlyCoral, codex])).toEqual({
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
    });

    const mixedCoral = providerEntry("coral", "coral", [
      { slug: "openai/gpt-5", name: "gpt-5", subProvider: "OpenAI", isDefault: true },
      { slug: "gemma4:31b-mlx", name: "gemma4:31b-mlx" },
    ]);
    expect(scheduledTaskDefaultModel(DEFAULT_SERVER_SETTINGS, [mixedCoral])).toEqual({
      instanceId: ProviderInstanceId.make("coral"),
      model: "gemma4:31b-mlx",
    });
  });

  it("preserves explicit saved Coral choices including an unavailable local slug", () => {
    const hostedOnlyCoral = providerEntry("coral", "coral", [
      { slug: "openai/gpt-5", name: "gpt-5", subProvider: "OpenAI", isDefault: true },
    ]);
    const savedLocal = { instanceId: ProviderInstanceId.make("coral"), model: "gpt-5" };
    expect(
      scheduledTaskDefaultModel({ ...DEFAULT_SERVER_SETTINGS, defaultModelSelection: savedLocal }, [
        hostedOnlyCoral,
      ]),
    ).toEqual(savedLocal);

    const savedHosted = { instanceId: ProviderInstanceId.make("coral"), model: "openai/gpt-5" };
    expect(
      scheduledTaskDefaultModel(
        { ...DEFAULT_SERVER_SETTINGS, defaultModelSelection: savedHosted },
        [hostedOnlyCoral],
      ),
    ).toEqual(savedHosted);
  });

  it("preserves non-Coral default precedence across entries", () => {
    const firstNonCoral = providerEntry("codex_a", "codex", [{ slug: "a-model", name: "A" }]);
    const secondNonCoral = providerEntry("codex_b", "codex", [
      { slug: "b-first", name: "B1" },
      { slug: "b-default", name: "B2", isDefault: true },
    ]);
    expect(
      scheduledTaskDefaultModel(DEFAULT_SERVER_SETTINGS, [firstNonCoral, secondNonCoral]),
    ).toEqual({
      instanceId: ProviderInstanceId.make("codex_b"),
      model: "b-default",
    });
  });
});

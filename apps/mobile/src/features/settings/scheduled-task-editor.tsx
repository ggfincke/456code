// apps/mobile/src/features/settings/scheduled-task-editor.tsx
// mobile scheduled task editor session and host selection

import { msg, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@456code/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import {
  useEnvironmentServerConfig,
  useProjects,
  useQuietThreadShell,
  useServerConfigs,
} from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { threadFamilies } from "../../state/threads";
import {
  createDraft,
  draftModelForDestination,
  scheduledTaskDefaultModel,
  type ScheduledTaskDraft,
} from "./scheduledTaskDraft";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { settingsTargetsForProject } from "./settings-environment-filter.logic";

import {
  scheduledTaskEditorHasChanges,
  scheduledTaskEditorSessionAtom,
  setScheduledTaskEditorSaving,
  startScheduledTaskEditor,
  updateScheduledTaskEditor,
  readScheduledTaskEditor,
  type ScheduledTaskEditor,
} from "./scheduled-task-editor-state";

export function useScheduledTaskPermissionLimits(
  environmentId: EnvironmentId | null,
  draft: ScheduledTaskDraft | undefined,
  projectRoot: string | null,
) {
  const config = useEnvironmentServerConfig(environmentId);
  const instanceId = draft?.modelSelection?.instanceId;
  const checkout = draft?.workspace === "existing_worktree" ? draft.checkoutPath.trim() : "";
  const [settledCheckout, setSettledCheckout] = useState(checkout);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- avoid a provider probe for each keystroke in a checkout path
  useEffect(() => {
    if (checkout === settledCheckout) return;
    const timer = setTimeout(() => setSettledCheckout(checkout), 250);
    return () => clearTimeout(timer);
  }, [checkout, settledCheckout]);
  const pendingCheckout = checkout !== "" && checkout !== settledCheckout;
  const cwd = draft?.workspace === "root" ? projectRoot : pendingCheckout ? null : checkout || null;
  const query = useEnvironmentQuery(
    environmentId && instanceId && cwd && draft?.threadId === null
      ? serverEnvironment.providerRuntimeModeLimits({ environmentId, input: { instanceId, cwd } })
      : null,
  );
  const limits = query.data?.limits;
  return {
    cwd,
    config,
    limits,
    checking: draft?.threadId === null && (pendingCheckout || (query.isPending && !limits)),
  };
}

export function useScheduledTaskThread(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
) {
  const ref =
    environmentId === null || threadId === null ? null : scopeThreadRef(environmentId, threadId);
  const shell = useQuietThreadShell(ref);
  // The shell can omit older settled threads; their family read still carries the row.
  const family = useEnvironmentQuery(
    ref !== null && shell === null
      ? threadFamilies.familyAtom(ref.environmentId, ref.threadId)
      : null,
  );
  return shell ?? family.data?.threads.find((row) => row.id === threadId) ?? null;
}

export function useScheduledTaskDestinationLabel(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): string {
  const m = useMessages();
  const thread = useScheduledTaskThread(environmentId, threadId);
  if (environmentId === null || threadId === null) return m(msg("Started by the first run"));
  return thread?.title.trim() || m(msg`Thread ${{ id: threadId }}`);
}

/** The form draft lives in an atom, so it survives while its native picker routes are on top. */
export function useScheduledTaskEditor() {
  const { selectedTargets, selectedProjectKey, projectGroups } = useSettingsEnvironmentFilter();
  const selectedGroup = projectGroups.find((group) => group.key === selectedProjectKey);
  const configs = useServerConfigs();
  const projects = useProjects();
  const defaultTarget = settingsTargetsForProject(
    selectedTargets,
    selectedProjectKey === null ? null : selectedGroup,
  )[0];
  const draftForEnvironment = useCallback(
    (environmentId: EnvironmentId, previous?: ScheduledTaskDraft) => {
      const environmentProjects = projects.filter(
        (project) => project.environmentId === environmentId,
      );
      const project =
        environmentProjects.find((project) =>
          selectedGroup?.members.some(
            (member) =>
              member.project.environmentId === environmentId && member.project.id === project.id,
          ),
        ) ??
        environmentProjects.find(
          (project) => project.pinnedAt != null && project.archivedAt == null,
        ) ??
        environmentProjects.find((project) => project.archivedAt == null);
      const config = configs.get(environmentId) ?? null;
      const draft = createDraft(
        project?.id ?? null,
        scheduledTaskDefaultModel(config, project ?? null),
      );
      if (!previous) return draft;
      const capabilities = config?.environment.capabilities;
      return {
        ...draft,
        ...draftModelForDestination(previous, config, draft.projectId, draft.modelSelection),
        title: previous.title,
        prompt: previous.prompt,
        schedule: previous.schedule,
        enabled: previous.enabled,
        runtimeMode: previous.runtimeMode,
        gateScript: previous.gateScript,
        threadMode: capabilities?.scheduledTaskThreadModes ? previous.threadMode : draft.threadMode,
        sendMode: capabilities?.scheduledTaskSendMode ? previous.sendMode : draft.sendMode,
      };
    },
    [configs, projects, selectedGroup],
  );
  // Direct links can open the new-task form before environments have connected.
  const defaultEditor = useMemo(
    () =>
      defaultTarget
        ? {
            environmentId: defaultTarget.environmentId,
            environmentLabel: defaultTarget.label,
            draft: draftForEnvironment(defaultTarget.environmentId),
          }
        : null,
    [defaultTarget, draftForEnvironment],
  );
  const session = useAtomValue(scheduledTaskEditorSessionAtom);
  const sessionKey = `scheduled-task:${session?.id ?? 0}`;
  const editor = session ? session.current : defaultEditor;
  const initial = session ? session.initial : defaultEditor;
  const hasChanges = scheduledTaskEditorHasChanges(initial, editor);
  const saving = session?.saving ?? false;
  const setSaving = (next: boolean) => setScheduledTaskEditorSaving(next, defaultEditor);
  const setEditor: Dispatch<SetStateAction<ScheduledTaskEditor | null>> = (update) => {
    updateScheduledTaskEditor(update, defaultEditor);
  };
  const startEditor = startScheduledTaskEditor;
  const resetEditor = () => startEditor(defaultEditor);
  const readEditor = () => readScheduledTaskEditor(sessionKey, defaultEditor);
  return {
    editor,
    readEditor,
    setEditor,
    startEditor,
    hasChanges,
    saving,
    setSaving,
    resetEditor,
    draftForEnvironment,
  };
}

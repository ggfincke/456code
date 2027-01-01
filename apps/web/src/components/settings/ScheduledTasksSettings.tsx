// apps/web/src/components/settings/ScheduledTasksSettings.tsx
// scheduled task lists and editor for the selected hosts and projects

import { Var } from "gt-react";
import { thrownErrorMessage } from "@456code/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
import { connectionStatusTitle } from "@456code/client-runtime/connection";
import { isServerConfigPending } from "@456code/client-runtime/state/shared-settings";
import { scheduledTaskDestinationRows } from "@456code/client-runtime/scheduled-task-destination";
import { scheduledTaskPermissions } from "@456code/client-runtime/scheduled-task-permissions";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  AlarmClockIcon,
  ArrowRightIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  Clock3Icon,
  FlaskConicalIcon,
  InboxIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PackageIcon,
  PencilIcon,
  PlayIcon,
  GitBranchIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import {
  type EnvironmentId,
  type ProjectId,
  type ScheduledTaskId,
  type ThreadId,
  trimAsciiWhitespace,
} from "@456code/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadLaunchWorkspaceStrategy,
  OrchestrationV2ThreadReference,
} from "@456code/contracts/orchestrationV2";
import { ProviderInstanceId } from "@456code/contracts/providerInstance";
import {
  type ScheduledTask,
  type ScheduledTaskThreadMode,
  type ScheduledTaskSendMode,
  type ScheduledTaskUpsertInput,
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  reportedScheduledRunStatus,
  scheduledTaskThreadMode,
} from "@456code/contracts/scheduledTask";
import { resolveEnvironmentMachineKind } from "@456code/contracts/server";
import {
  nextLocalHour,
  scheduleTimeZoneLabel,
} from "@456code/client-runtime/scheduled-task-time-zone";
import {
  SCHEDULED_TASK_TEMPLATES,
  type ScheduledTaskTemplate,
} from "@456code/client-runtime/scheduled-task-templates";
import { scheduledTaskWorktreeBaseRef } from "@456code/client-runtime/scheduled-task-worktree";
import {
  SCHEDULED_TASK_SEND_MODE_COPY,
  SCHEDULED_TASK_SEND_MODES,
} from "@456code/client-runtime/scheduled-task-send-mode";
import {
  isAtomCommandInterrupted,
  atomCommandFailureMessage,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";
import { resolveProviderInstanceDisplayName } from "@456code/client-runtime/state/provider-instance-display";
import { getMessages, msg, T, useGT, useLocale, useMessages, plural, type Msg } from "gt-react";

import { useClientSettings, useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { requestConfirmDialog } from "../../confirmDialog";
import { Link, useNavigate } from "@tanstack/react-router";
import { ScheduledRelativeLabel } from "./ScheduledRelativeLabel";
import { useEnvironment, type EnvironmentPresentation } from "../../state/environments";
import {
  useDestinationThreadShells,
  useProject,
  useProjects,
  useQuietThreadShell,
} from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import {
  runtimeModeLimitsTarget,
  useProviderRuntimeModeLimits,
} from "../../state/runtimeModeLimits";
import { resolveRuntimeModeOptions, runtimeModeConfig } from "../chat/runtimeModeConfig";
import { confirmScheduledTaskBypass } from "./scheduledTaskRun";
import { linkedThreadRouteParams } from "../../linkedThreadSurface";
import { useLinkedThreadOpen } from "../../state/linkedThreadView";
import { useThreadTitle } from "../../state/threadTitles";
import { threadReferenceRef } from "@456code/client-runtime/thread-origin";
import { scopeProjectRef, scopeThreadRef } from "@456code/client-runtime/environment";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useDebouncedValue, usePaginatedBranches, useThreadSearch } from "../../state/queries";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "../../state/server";
import { threadFamilies } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { WorktreeBaseBranchPicker } from "../WorktreeBaseBranchPicker";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { PageEmptyState, PageEmptyTile, PageEmptyTiles } from "../PageEmptyState";
import { ConnectionStatusDot, connectionPhaseDotClassName } from "../ConnectionStatusDot";
import { resolvePastedPath } from "@456code/shared/path";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { readEnvironmentScope } from "~/state/session";
import { APP_BASE_NAME } from "~/branding";
import { useSettingsScope } from "./SettingsScopeContext";
import { EnvironmentRow, useEnvironmentTransportLabel } from "./EnvironmentRow";
import { SettingsGroup } from "./SettingsGroup";
import { settingsScopeEnvironmentLabel, settingsScopeEnvironmentLabels } from "./settingsScopeAxis";
import {
  changeDraftProject,
  scheduledTaskDefaultModel,
  scheduleDraftErrors,
  toDateTimeLocalValue,
  defaultScheduledTaskProjectId,
  matchesScheduledTaskScope,
  scheduleFromDraft,
  scheduleLabel,
  weekdayShortLabel,
  taskToDraft,
  unbindDraftFromThread,
  type DraftState,
  type ScheduleMode,
  type WorkspaceMode,
} from "./scheduledTasksSettings.logic";
import { Label } from "../ui/label";
import { Menu, MenuTrigger, MenuPopup, MenuItem, MenuSeparator } from "../ui/menu";
import { ToggleGroup, Toggle } from "../ui/toggle-group";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyMedia } from "../ui/empty";
import { Skeleton } from "../ui/skeleton";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { getTriggerDisplayModelName } from "../chat/providerIconUtils";
import { TraitsPicker } from "../chat/TraitsPicker";
import { createModelSelection } from "@456code/shared/model";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { useSearchableSetting } from "./settingsSearch";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
} from "./settingsLayout";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEKDAY_SHORT = [
  msg({ context: "two-letter Sunday" })`Su`,
  msg({ context: "two-letter Monday" })`Mo`,
  msg({ context: "two-letter Tuesday" })`Tu`,
  msg({ context: "two-letter Wednesday" })`We`,
  msg({ context: "two-letter Thursday" })`Th`,
  msg({ context: "two-letter Friday" })`Fr`,
  msg({ context: "two-letter Saturday" })`Sa`,
] as const;

const WORKSPACE_MODE_LABELS: Record<WorkspaceMode, string> = {
  worktree: msg("Create a new worktree"),
  root: msg("Use the project checkout"),
  existing_worktree: msg("Use a specific checkout"),
};

const SCOPE_SUMMARY_TEMPLATES: Record<string, (values: { environments: string }) => string | Msg> =
  {
    "Not connected:": ({ environments }: { environments: string }) =>
      msg`Not connected: ${{ environments }}`,
    "Loading scheduled tasks on": ({ environments }: { environments: string }) =>
      msg`Loading scheduled tasks on ${{ environments }}`,
    "Could not load scheduled tasks:": ({ environments }: { environments: string }) =>
      msg`Could not load scheduled tasks: ${{ environments }}`,
    "No tasks on": ({ environments }: { environments: string }) =>
      msg`No tasks on ${{ environments }}`,
  };

const EMPTY_DRAFT: DraftState = {
  editingId: null,
  title: "",
  prompt: "",
  enabled: true,
  scheduleMode: "fixed",
  intervalMinutes: "15",
  timeOfDay: "09:00",
  runAt: "",
  savedRunAt: "",
  weekdays: new Set([1, 2, 3, 4, 5]),
  projectId: "",
  threadId: "",
  savedThreadId: "",
  threadMode: "new_thread",
  sendMode: "queue",
  workspaceMode: "worktree",
  baseRef: "",
  startFromOrigin: true,
  existingWorktreePath: "",
  modelSelection: null,
  runtimeMode: null,
  interactionMode: "default",
  gateScript: "",
};

const TASK_TEMPLATE_ICONS: Record<ScheduledTaskTemplate["id"], ReactNode> = {
  "dependency-check": <PackageIcon />,
  "triage-issues": <InboxIcon />,
  "flaky-tests": <FlaskConicalIcon />,
};

function templateDraft(template: ScheduledTaskTemplate): Partial<DraftState> {
  return template.schedule.type === "interval"
    ? { scheduleMode: "interval", intervalMinutes: String(template.schedule.everyMs / 60_000) }
    : {
        scheduleMode: "fixed",
        timeOfDay: template.schedule.timeOfDay,
        weekdays: new Set(template.schedule.weekdays ?? []),
      };
}

function Field({
  label,
  hint,
  htmlFor,
  error,
  errorId,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  error?: string | undefined;
  errorId?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="flex items-baseline justify-between" htmlFor={htmlFor}>
        <span>{label}</span>
        {hint ? (
          <span className="font-normal text-2xs text-muted-foreground/80">{hint}</span>
        ) : null}
      </Label>
      {children}
      {error ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const RUN_STATUS_LABELS: Record<ScheduledTask["lastRunStatus"], string | Msg> = {
  never: msg("Never run"),
  running: msg({ context: "scheduled task run status" })`Running`,
  succeeded: msg("Succeeded"),
  failed: msg({ context: "scheduled task run status" })`Failed`,
};

function statusVariant(status: ScheduledTask["lastRunStatus"]) {
  if (status === "failed") return "error";
  if (status === "succeeded") return "success";
  if (status === "running") return "info";
  return "outline";
}

export function ScheduledTasksSettings(target: {
  readonly environmentId?: EnvironmentId | undefined;
  readonly taskId?: ScheduledTaskId | undefined;
}) {
  const setting = useSearchableSetting();
  const section = setting("scheduled-tasks");
  const gt = useGT();
  const { scope, environments, connectedEnvironments, environment } = useSettingsScope();
  const [editor, setEditor] = useState<{
    environmentId: EnvironmentId;
    task: ScheduledTask | null;
    finalFocus?: () => boolean;
    template?: Partial<DraftState>;
  } | null>(null);
  const openForEdit = (environmentId: EnvironmentId, task: ScheduledTask) => {
    setEditor({ environmentId, task });
  };
  const defaultEnvironment = environment ?? connectedEnvironments[0];
  const linkedEnvironmentId = target.environmentId ?? defaultEnvironment?.environmentId;
  const linkedEnvironmentConnected = environments.some(
    (entry) =>
      entry.environmentId === linkedEnvironmentId &&
      entry.connection.phase === "connected" &&
      entry.serverConfig !== null,
  );
  const linkedTasksQuery = useEnvironmentQuery(
    target.taskId !== undefined && linkedEnvironmentId !== undefined && linkedEnvironmentConnected
      ? serverEnvironment.scheduledTasksLive({ environmentId: linkedEnvironmentId, input: {} })
      : null,
  );
  const linkedTask = linkedTasksQuery.data?.tasks.find(
    (task) =>
      task.id === target.taskId &&
      linkedEnvironmentId !== undefined &&
      matchesScheduledTaskScope(scope, linkedEnvironmentId, task.projectId),
  );
  // A `taskId` link opens its editor once, the first time the task loads. The editor then owns
  // the session until close, so a disconnect that disables the query cannot drop unsaved edits.
  // An editor the user already opened wins: a late-loading link must not replace its draft.
  const [openedLinkTaskId, setOpenedLinkTaskId] = useState<ScheduledTaskId | undefined>();
  if (target.taskId === undefined && openedLinkTaskId !== undefined) {
    setOpenedLinkTaskId(undefined);
  }
  if (linkedTask && linkedEnvironmentId !== undefined && openedLinkTaskId !== target.taskId) {
    setOpenedLinkTaskId(target.taskId);
    if (editor === null) {
      const actionsId = taskActionsId(linkedEnvironmentId, linkedTask.id);
      setEditor({
        environmentId: linkedEnvironmentId,
        task: linkedTask,
        finalFocus: () => {
          // Removing taskId remounts Settings, including on Back. Focus the replacement row
          // after React commits so it scrolls into view.
          queueMicrotask(() => {
            const actions = document.getElementById(actionsId);
            if (actions && !actions.matches(":disabled")) actions.focus();
            else document.getElementById(section.id)?.focus();
          });
          return false;
        },
      });
    }
  }
  const navigate = useNavigate({ from: "/settings/scheduled-tasks" });
  const closeEditor = async () => {
    if (target.taskId !== undefined) {
      await navigate({
        to: "/settings/scheduled-tasks",
        search: ({ taskId: _closed, ...rest }) => rest,
        replace: true,
      });
    }
    setEditor(null);
  };
  const createPermissions = useAtomValue(
    scheduledTaskCreatePermissionsAtom(
      environmentIdsKey(connectedEnvironments.map((entry) => entry.environmentId)),
    ),
  );
  const permittedEnvironments = connectedEnvironments.filter(
    (_entry, index) => createPermissions[index],
  );
  const creationEnvironment =
    permittedEnvironments.find(
      (entry) => entry.environmentId === defaultEnvironment?.environmentId,
    ) ?? permittedEnvironments[0];
  const openCreationTemplate = creationEnvironment
    ? (template: Partial<DraftState>) =>
        setEditor({ environmentId: creationEnvironment.environmentId, task: null, template })
    : undefined;
  return (
    <SettingsPageContainer>
      <SettingsSection
        {...section}
        variant="plain"
        headerAction={
          <Button
            size="xs"
            variant="outline"
            disabled={!creationEnvironment}
            onClick={() =>
              creationEnvironment &&
              setEditor({ environmentId: creationEnvironment.environmentId, task: null })
            }
          >
            <PlusIcon className="size-3" />
            <T>New task</T>
          </Button>
        }
      >
        {scope.kind === "unavailable" ? (
          <SettingsSection title={gt`Unavailable selection`}>
            <SettingsRow title={scope.message} />
          </SettingsSection>
        ) : environments.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Clock3Icon />
              </EmptyMedia>
              <EmptyTitle>
                <T>No environments available</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Connect an environment to manage scheduled tasks.</T>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : environments.length > 1 ? (
          <div className="space-y-8">
            <ScheduledTaskEnvironmentList
              environmentId={linkedEnvironmentId}
              taskId={target.taskId}
              onEdit={openForEdit}
              onUseTemplate={openCreationTemplate}
            />
          </div>
        ) : (
          <div className="space-y-8">
            {environments.map((entry) => (
              <ScheduledTaskEnvironmentSection
                key={entry.environmentId}
                environment={entry}
                taskId={linkedEnvironmentId === entry.environmentId ? target.taskId : undefined}
                onEdit={openForEdit}
                onUseTemplate={openCreationTemplate}
              />
            ))}
          </div>
        )}
      </SettingsSection>
      {editor ? (
        <ScheduledTaskEditorDialog
          key={`${editor.environmentId}:${editor.task?.id ?? "new"}`}
          initialEnvironmentId={editor.environmentId}
          finalFocus={editor.finalFocus}
          task={editor.task}
          template={editor.template}
          onClose={closeEditor}
        />
      ) : null}
    </SettingsPageContainer>
  );
}

const scheduledTaskCreatePermissionsAtom = environmentAtomList(
  "web-scheduled-task-create-permissions",
  serverEnvironment.upsertScheduledTask.permissionAtom,
);

const scheduledTasksListAtom = environmentAtomList("web-scheduled-tasks-list", (environmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

function ScheduledTaskEnvironmentList({
  environmentId,
  taskId,
  onEdit,
  onUseTemplate,
}: {
  readonly environmentId: EnvironmentId | undefined;
  readonly taskId: ScheduledTaskId | undefined;
  readonly onEdit: (environmentId: EnvironmentId, task: ScheduledTask) => void;
  readonly onUseTemplate: ((template: Partial<DraftState>) => void) | undefined;
}) {
  const messages = useMessages();
  const gt = useGT();
  const { scope, environments } = useSettingsScope();
  const connectedIds = environments.flatMap((environment) =>
    environment.connection.phase === "connected" && environment.serverConfig !== null
      ? [environment.environmentId]
      : [],
  );
  const queries = useAtomValue(scheduledTasksListAtom(environmentIdsKey(connectedIds)));
  const states = environments.map((environment) => {
    const index = connectedIds.indexOf(environment.environmentId);
    const query = index < 0 ? null : queries[index]!;
    const data = query === null ? null : AsyncResult.getOrElse(query, () => null);
    return {
      environment,
      connected: index >= 0,
      pending: isServerConfigPending(environment),
      timeZone: data?.timeZone,
      hasAnyTask: (data?.tasks.length ?? 0) > 0,
      tasks: data?.tasks.filter((task) =>
        matchesScheduledTaskScope(scope, environment.environmentId, task.projectId),
      ),
      error: query?._tag === "Failure" ? formatEnvironmentQueryError(query.cause, messages) : null,
    };
  });
  const linkedState = states.find((state) => state.environment.environmentId === environmentId);
  const linkedTask = linkedState?.tasks?.find((task) => task.id === taskId);

  const loaded = states.filter((state) => state.connected && state.error === null && state.tasks);
  const populated = loaded.filter((state) => state.tasks && state.tasks.length > 0);
  const loading = states.some(
    (state) => (state.connected || state.pending) && state.error === null && !state.tasks,
  );
  // Until one machine has tasks to show, rows stand in for the list instead of a status line.
  const placeholder = loading && populated.length === 0;
  const summaries: Record<string, string[]> = {
    "Not connected:": [],
    "Loading scheduled tasks on": [],
    "Could not load scheduled tasks:": [],
    "No tasks on": [],
  };
  for (const { environment, connected, pending, tasks, error } of states) {
    const label = settingsScopeEnvironmentLabel(environment, environments);
    if (!connected && !pending) {
      summaries["Not connected:"]!.push(
        `${label} (${connectionStatusTitle(environment.connection, messages)})`,
      );
    } else if (error !== null) {
      summaries["Could not load scheduled tasks:"]!.push(`${label}: ${error}`);
    } else if (!tasks) {
      if (!placeholder) summaries["Loading scheduled tasks on"]!.push(label);
    } else if (tasks.length === 0 && populated.length > 0) {
      summaries["No tasks on"]!.push(label);
    }
  }

  const empty = populated.length === 0 && loaded.length > 0 && !loading;
  const hiddenBySelection = loaded.some((state) => state.hasAnyTask);
  return (
    <>
      <SettingsGroup>
        {populated.map(({ environment, tasks, timeZone }) => {
          const { primary, secondary } = settingsScopeEnvironmentLabels(environment, environments);
          return (
            <div key={environment.environmentId} className="divide-y divide-border/50">
              <EnvironmentRow
                kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                label={primary}
                subtitle={
                  <ScheduledTaskEnvironmentSubtitle
                    environment={environment}
                    secondary={secondary}
                  />
                }
              >
                <ConnectionStatusDot
                  dotClassName={connectionPhaseDotClassName(environment.connection.phase)}
                  tooltipText={connectionStatusTitle(environment.connection, messages)}
                />
                <span className="text-xs text-muted-foreground">
                  {connectionStatusTitle(environment.connection, messages)}
                </span>
              </EnvironmentRow>
              {tasks?.map((task) => (
                <ScheduledTaskRow
                  key={task.id}
                  environmentId={environment.environmentId}
                  task={task}
                  timeZone={timeZone}
                  onEdit={() => onEdit(environment.environmentId, task)}
                />
              ))}
            </div>
          );
        })}
        {taskId && linkedState?.tasks && linkedState.error === null && !linkedTask ? (
          <SettingsRow
            title={gt`Task unavailable`}
            description={gt`This task was deleted or belongs to a different project. Check your project filter.`}
            role="status"
          />
        ) : null}
        {placeholder ? <ScheduledTaskRowsSkeleton /> : null}
        {empty ? (
          <SettingsRow
            title={gt`No scheduled tasks`}
            description={gt`No tasks match this environment and project selection.`}
          />
        ) : null}
        {Object.entries(summaries).map(([label, entries]) => {
          if (entries.length === 0) return null;
          const summary = messages(
            SCOPE_SUMMARY_TEMPLATES[label]?.({ environments: entries.join(", ") }) ?? label,
          );
          return (
            <SharedTooltipTrigger
              key={label}
              render={
                <p
                  className="truncate px-3 py-2.5 text-xs text-muted-foreground sm:px-4"
                  role="status"
                />
              }
              label={summary}
            >
              {summary}
            </SharedTooltipTrigger>
          );
        })}
      </SettingsGroup>
      {empty && !hiddenBySelection && onUseTemplate ? (
        <ScheduledTaskTemplates onUseTemplate={onUseTemplate} />
      ) : null}
      {empty && !hiddenBySelection ? <ScheduledTaskRunTiles /> : null}
    </>
  );
}

function ScheduledTaskEnvironmentSubtitle({
  environment,
  secondary,
}: {
  readonly environment: EnvironmentPresentation;
  readonly secondary: string;
}) {
  const transport = useEnvironmentTransportLabel(environment);
  return (
    <>
      {secondary && secondary !== transport ? (
        <span className="block truncate">{secondary}</span>
      ) : null}
      <span className="block truncate">{transport}</span>
    </>
  );
}

function ScheduledTaskEnvironmentSection({
  environment,
  taskId,
  onEdit,
  onUseTemplate,
}: {
  readonly environment: EnvironmentPresentation;
  readonly taskId?: ScheduledTaskId | undefined;
  readonly onEdit: (environmentId: EnvironmentId, task: ScheduledTask) => void;
  readonly onUseTemplate: ((template: Partial<DraftState>) => void) | undefined;
}) {
  const gt = useGT();
  const { scope } = useSettingsScope();
  const connected =
    environment.connection.phase === "connected" && environment.serverConfig !== null;
  const tasksQuery = useEnvironmentQuery(
    connected
      ? serverEnvironment.scheduledTasksLive({
          environmentId: environment.environmentId,
          input: {},
        })
      : null,
    useMessages(),
  );
  const tasks = tasksQuery.data?.tasks.filter((task) =>
    matchesScheduledTaskScope(scope, environment.environmentId, task.projectId),
  );
  const hasAnyTask = (tasksQuery.data?.tasks.length ?? 0) > 0;
  const linkedTask = tasks?.find((task) => task.id === taskId);
  return (
    <>
      <SettingsSection
        title={environment.label}
        hideTitle
        icon={
          <EnvironmentMachineIcon
            kind={resolveEnvironmentMachineKind(environment.serverConfig)}
            className="size-3.5"
          />
        }
      >
        {isServerConfigPending(environment) ? (
          <ScheduledTaskRowsSkeleton />
        ) : !connected ? (
          <SettingsRow
            title={gt`Environment disconnected`}
            description={gt`Reconnect ${{ label: environment.label }} to view its scheduled tasks.`}
          />
        ) : tasksQuery.error ? (
          <SettingsRow title={gt`Could not load scheduled tasks`} description={tasksQuery.error} />
        ) : !tasks ? (
          <ScheduledTaskRowsSkeleton />
        ) : (
          <>
            {taskId && !linkedTask ? (
              <SettingsRow
                title={gt`Task unavailable`}
                description={gt`This task was deleted or belongs to a different project. Check your project filter.`}
                role="status"
              />
            ) : null}
            {tasks.length === 0 && hasAnyTask ? (
              <SettingsRow
                title={gt`No scheduled tasks`}
                description={gt`No tasks match this environment and project selection.`}
              />
            ) : tasks.length === 0 ? (
              <PageEmptyState
                className="py-8"
                icon={<CalendarClockIcon />}
                title={gt`No scheduled tasks yet`}
                description={gt`A task runs a prompt on a schedule, in a project checkout or a new worktree, and shows up in the sidebar as a thread when it runs.`}
              />
            ) : (
              tasks.map((task) => (
                <ScheduledTaskRow
                  key={task.id}
                  environmentId={environment.environmentId}
                  task={task}
                  timeZone={tasksQuery.data?.timeZone}
                  onEdit={() => onEdit(environment.environmentId, task)}
                />
              ))
            )}
          </>
        )}
      </SettingsSection>
      {connected && !tasksQuery.error && tasks?.length === 0 && !hasAnyTask && onUseTemplate ? (
        <ScheduledTaskTemplates onUseTemplate={onUseTemplate} />
      ) : null}
      {connected && !tasksQuery.error && tasks?.length === 0 && !hasAnyTask ? (
        <ScheduledTaskRunTiles />
      ) : null}
    </>
  );
}

function ScheduledTaskTemplates({
  onUseTemplate,
}: {
  readonly onUseTemplate: (template: Partial<DraftState>) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <PageEmptyTiles title={gt`Start from an example`} wide>
      {SCHEDULED_TASK_TEMPLATES.map((template) => (
        <PageEmptyTile
          key={template.id}
          icon={TASK_TEMPLATE_ICONS[template.id]}
          title={messages(template.title)}
          description={messages(template.description)}
          aside={<Badge variant="secondary">{messages(template.badge)}</Badge>}
        >
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              onUseTemplate({
                ...templateDraft(template),
                title: messages(template.title),
                prompt: template.description,
              })
            }
          >
            <T>Use template</T>
            <ArrowRightIcon />
          </Button>
        </PageEmptyTile>
      ))}
    </PageEmptyTiles>
  );
}

function ScheduledTaskRunTiles() {
  const gt = useGT();
  return (
    <PageEmptyTiles title={gt`How a run works`} wide>
      <PageEmptyTile
        icon={<AlarmClockIcon />}
        title={gt`On schedule`}
        description={gt`The task starts at its time as long as the environment is running.`}
      />
      <PageEmptyTile
        icon={<GitBranchIcon />}
        title={gt`In its workspace`}
        description={gt`A project checkout or a fresh worktree, with the model you chose.`}
      />
      <PageEmptyTile
        icon={<MessageSquareIcon />}
        title={gt`As a thread`}
        description={gt`It lands in the sidebar as a thread, like any other run.`}
      />
    </PageEmptyTiles>
  );
}

const SKELETON_ROWS = [0, 1] as const;

function ScheduledTaskRowsSkeleton() {
  const gt = useGT();
  return (
    <div
      role="status"
      aria-label={gt`Loading scheduled tasks…`}
      className="divide-y divide-border/50"
    >
      {SKELETON_ROWS.map((row) => (
        <div
          key={row}
          aria-hidden
          className="flex items-center justify-between gap-3 px-3 py-3 sm:px-4"
        >
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton shape="pill" className="h-4 w-40" />
            <Skeleton shape="pill" className="h-3 w-full max-w-sm" />
            <Skeleton shape="pill" className="h-3 w-48" />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Skeleton shape="pill" className="h-5 w-9" />
            <Skeleton className="size-7" />
          </div>
        </div>
      ))}
    </div>
  );
}

function taskActionsId(environmentId: EnvironmentId, taskId: ScheduledTaskId) {
  return `scheduled-task-actions-${environmentId}:${taskId}`;
}

function ScheduledTaskRow({
  environmentId,
  task,
  timeZone,
  onEdit,
}: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
  readonly timeZone: string | undefined;
  readonly onEdit: () => void;
}) {
  const messages = useMessages();
  const locale = useLocale();
  const gt = useGT();
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [busy, setBusy] = useState(false);
  const runStatus = reportedScheduledRunStatus(task);
  const project = useProject(scopeProjectRef(environmentId, task.projectId));
  const bound = useScheduledTaskThread(environmentId, task.threadId);
  const selection = task.threadId === null ? task.modelSelection : bound?.modelSelection;
  const provider = useAtomValue(providersIgnoringCheckedAtAtom(environmentId), (providers) =>
    selection
      ? (providers.find((entry) => entry.instanceId === selection.instanceId) ?? null)
      : null,
  );
  const providerLabel = provider
    ? resolveProviderInstanceDisplayName(provider)
    : selection?.instanceId;
  const modelEntry = selection
    ? provider?.models.find((entry) => entry.slug === selection.model)
    : undefined;
  const modelLabel = modelEntry
    ? getTriggerDisplayModelName(modelEntry, provider?.driver)
    : selection?.model;
  const mode = task.threadId === null ? task.runtimeMode : bound?.runtimeMode;
  const blocked = task.blockedByPolicy !== undefined;
  const toggle = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "scheduled task enabled",
  });
  const run = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled task run now",
  });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "scheduled task delete",
  });
  const act = async (action: "toggle" | "run" | "delete") => {
    if (busy || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    if (action === "delete") {
      const message = `${gt`Delete "${{ title: task.title }}"?`}\n${gt`This cannot be undone.`}`;
      const confirmed =
        (await requestConfirmDialog(message, {
          variant: "destructive",
          confirmLabel: gt`Delete`,
        })) ?? window.confirm(message);
      if (!confirmed) return;
    }
    setBusy(true);
    if (action === "run" && task.gateScript !== undefined) {
      const confirmed = await confirmScheduledTaskBypass(task.title, messages);
      if (!confirmed || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
        setBusy(false);
        return;
      }
    }
    const result =
      action === "toggle"
        ? await toggle({ environmentId, input: { id: task.id, enabled: !task.enabled } })
        : action === "run"
          ? await run({ environmentId, input: { id: task.id } })
          : await remove({ environmentId, input: { id: task.id } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not update scheduled task`,
          description: atomCommandFailureMessage(result, await getMessages()),
        }),
      );
    }
  };
  return (
    <SettingsRow
      title={<span dir={textDirection(task.title)}>{task.title}</span>}
      description={
        <span dir="auto" className="line-clamp-2">
          {task.prompt}
        </span>
      }
      status={
        <div className="grid min-w-0 grid-cols-1 gap-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{task.enabled ? gt`Enabled` : gt`Paused`}</span>
            <span>
              {scheduleLabel(
                task.schedule,
                timestampFormat,
                timeZone,
                task.nextRunAt,
                messages,
                locale,
              )}
            </span>
            {task.gateScript && (
              <Badge variant="outline">
                <T>Gated</T>
              </Badge>
            )}
            {blocked ? (
              <span className="text-destructive">{task.blockedByPolicy}</span>
            ) : task.nextRunAt && task.enabled ? (
              <SharedTooltipTrigger
                render={<time dateTime={task.nextRunAt} />}
                label={formatDateTimeTimestamp(task.nextRunAt, timestampFormat)}
              >
                <T>
                  Next run <ScheduledRelativeLabel value={task.nextRunAt} />
                </T>
              </SharedTooltipTrigger>
            ) : (
              gt`Not scheduled`
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <bdi className="max-w-full truncate" dir="auto">
              {project?.title ?? task.projectId}
            </bdi>
            <span>{messages(THREAD_MODE_LABELS[scheduledTaskThreadMode(task)])}</span>
            {task.threadId !== null ? (
              <ScheduledTaskThreadLink
                environmentId={environmentId}
                reference={{ threadId: task.threadId }}
              />
            ) : (
              <bdi className="max-w-full truncate" dir="ltr">
                {task.workspaceStrategy.type === "existing_worktree"
                  ? task.workspaceStrategy.worktreePath
                  : task.workspaceStrategy.type === "worktree"
                    ? gt`New worktree from ${{ branch: task.workspaceStrategy.baseRef }}`
                    : gt`Project checkout`}
              </bdi>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {selection ? (
              <bdi className="max-w-full truncate" dir="auto">
                {providerLabel} · {modelLabel}
              </bdi>
            ) : (
              gt`Thread model`
            )}
            <span>{mode ? messages(runtimeModeConfig[mode].label) : gt`Thread permissions`}</span>
            {task.threadId && (
              <span>
                <T>Inherited from thread</T>
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {task.lastGateSkippedAt && (
              <time dateTime={task.lastGateSkippedAt}>
                {gt`Skipped by gate ${{ time: formatDateTimeTimestamp(task.lastGateSkippedAt, timestampFormat) }}`}
              </time>
            )}
            {task.lastRunAt && (
              <time dateTime={task.lastRunAt}>
                {gt`Last run ${{ time: formatDateTimeTimestamp(task.lastRunAt, timestampFormat) }}`}
              </time>
            )}
            {runStatus === "queued" ? (
              <Badge variant="outline">{gt({
                context: "scheduled task run status",
              })`Queued`}</Badge>
            ) : (
              <Badge variant={statusVariant(runStatus)}>
                {messages(RUN_STATUS_LABELS[runStatus])}
              </Badge>
            )}
            {task.lastRunThreadId && (
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(scopeThreadRef(environmentId, task.lastRunThreadId))}
                className="underline underline-offset-2 hover:text-foreground"
                aria-label={gt`Open result for ${{ title: task.title }}`}
              >
                <T>Open result</T>
              </Link>
            )}
          </div>
          {task.createdFrom && task.createdFrom.threadId !== task.threadId ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <T>
                Scheduled by{" "}
                <Var>
                  <ScheduledTaskThreadLink
                    environmentId={environmentId}
                    reference={task.createdFrom}
                  />
                </Var>
              </T>
            </span>
          ) : null}
          {task.lastRunError ? <span className="text-destructive">{task.lastRunError}</span> : null}
        </div>
      }
      control={
        <div className="flex items-center gap-2">
          <Switch
            checked={task.enabled}
            disabled={busy || !canOperate || (!task.enabled && blocked)}
            aria-label={gt`Enable ${{ title: task.title }}`}
            onCheckedChange={() => void act("toggle")}
          />
          <Menu>
            <MenuTrigger
              id={taskActionsId(environmentId, task.id)}
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={busy || !canOperate}
                  aria-label={gt`Actions for ${{ title: task.title }}`}
                />
              }
            >
              <MoreHorizontalIcon className="size-4" />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={onEdit}>
                <PencilIcon />
                <T>Edit</T>
              </MenuItem>
              <MenuItem
                disabled={blocked || task.lastRunStatus === "running"}
                onClick={() => void act("run")}
              >
                <PlayIcon />
                {task.gateScript ? gt`Run without gate` : gt`Run now`}
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={() => void act("delete")}>
                <Trash2Icon />
                <T context="verb, delete the scheduled task">Delete</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      }
    />
  );
}

function ScheduledTaskThreadLink({
  environmentId,
  reference,
}: {
  readonly environmentId: EnvironmentId;
  readonly reference: OrchestrationV2ThreadReference;
}) {
  const gt = useGT();
  const ref = threadReferenceRef(reference, environmentId);
  const title = useThreadTitle(ref, environmentId) || reference.title?.trim() || gt`Open thread`;
  const open = useLinkedThreadOpen(environmentId, ref.environmentId);
  const linkProps = {
    className: "max-w-64 truncate underline underline-offset-2 hover:text-foreground",
    dir: textDirection(title),
  };
  return open === "direct" ? (
    <Link to="/$environmentId/$threadId" params={buildThreadRouteParams(ref)} {...linkProps}>
      {title}
    </Link>
  ) : (
    <Link
      to="/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId"
      params={linkedThreadRouteParams({ viaEnvironmentId: environmentId, ...ref })}
      {...linkProps}
    >
      {title}
    </Link>
  );
}

function ScheduledTaskEditorDialog({
  finalFocus,
  initialEnvironmentId,
  task,
  template,
  onClose,
}: {
  readonly finalFocus: (() => boolean) | undefined;
  readonly initialEnvironmentId: EnvironmentId;
  readonly task: ScheduledTask | null;
  readonly template?: Partial<DraftState> | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [saving, setSaving] = useState(false);
  const dirtyRef = useRef(false);
  const confirmingRef = useRef(false);
  const popupRef = useRef<HTMLDivElement>(null);

  const requestClose = async () => {
    if (saving || confirmingRef.current) return;
    if (!dirtyRef.current) {
      onClose();
      return;
    }
    const ownerDoc = popupRef.current?.ownerDocument ?? document;
    const previousFocus =
      ownerDoc.activeElement instanceof HTMLElement &&
      popupRef.current?.contains(ownerDoc.activeElement)
        ? ownerDoc.activeElement
        : null;
    confirmingRef.current = true;
    const message = `${gt`Discard changes?`}\n${gt`Your unsaved changes will be lost.`}`;
    const confirmed =
      (await requestConfirmDialog(message, {
        variant: "destructive",
        confirmLabel: gt`Discard changes`,
      })) ?? window.confirm(message);
    confirmingRef.current = false;
    if (confirmed) {
      onClose();
      return;
    }
    // Restore focus inside the editor if closing the confirm dialog did not return it.
    requestAnimationFrame(() => {
      const popup = popupRef.current;
      if (!popup) return;
      const active = popup.ownerDocument.activeElement;
      if (active && popup.contains(active)) return;
      if (previousFocus && previousFocus.isConnected && popup.contains(previousFocus)) {
        previousFocus.focus();
      } else {
        popup.focus();
      }
    });
  };

  return (
    <Dialog
      open
      // A stray click outside is ignored; Escape, Close, and Cancel ask before discarding edits.
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) void requestClose();
      }}
    >
      {/* The form owns the draft so a keystroke re-renders it, not the dialog chrome. */}
      <DialogPopup ref={popupRef} className="max-w-xl" {...(finalFocus && { finalFocus })}>
        <ScheduledTaskEditorForm
          initialEnvironmentId={initialEnvironmentId}
          task={task}
          template={template}
          saving={saving}
          onSavingChange={setSaving}
          onDirty={() => {
            dirtyRef.current = true;
          }}
          onClose={onClose}
        />
      </DialogPopup>
    </Dialog>
  );
}

const THREAD_MODE_LABELS: Record<ScheduledTaskThreadMode, string> = {
  new_thread: msg("New thread each run"),
  continue: msg("One thread, continuing the conversation"),
  fresh_session: msg("One thread, fresh session each run"),
};

function useScheduledTaskThread(environmentId: EnvironmentId, threadId: ThreadId | null) {
  const ref = threadId === null ? null : scopeThreadRef(environmentId, threadId);
  const shell = useQuietThreadShell(ref);
  // The shell can omit older settled threads; their family read still carries the row.
  const family = useEnvironmentQuery(
    ref !== null && shell === null ? threadFamilies.familyAtom(environmentId, ref.threadId) : null,
  );
  return shell ?? family.data?.threads.find((row) => row.id === threadId) ?? null;
}

function ScheduledTaskDestination({
  environmentId,
  projectId,
  threadId,
  threadTitle,
  threadMode,
  disabled,
  onSelect,
  onThreadModeChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: string;
  readonly threadId: ThreadId | null;
  readonly threadTitle: string | undefined;
  readonly threadMode: ScheduledTaskThreadMode;
  readonly disabled: boolean;
  readonly onSelect: (threadId: ThreadId) => void;
  /** Absent on servers that predate thread modes. */
  readonly onThreadModeChange: ((mode: ScheduledTaskThreadMode) => void) | undefined;
}) {
  const messages = useMessages();
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = threadId === null ? null : scopeThreadRef(environmentId, threadId);
  const currentLabel =
    ref !== null
      ? threadTitle || gt`Thread ${{ id: ref.threadId }}`
      : threadMode === "new_thread"
        ? gt`New thread each run`
        : gt`Started by the first run`;
  const shells = useDestinationThreadShells(open);
  // Mounts older settled threads matching the query, which shells may leave out.
  useThreadSearch(open && projectId ? [environmentId] : [], query, {
    titlesOnly: true,
    ...(projectId
      ? { projectIdsByEnvironment: { [environmentId]: [projectId as ProjectId] } }
      : {}),
  });
  const rows = scheduledTaskDestinationRows(shells, {
    environmentId,
    projectId,
    current: threadId === null ? null : { id: threadId, title: currentLabel },
    query,
    untitledTitle: gt`Untitled thread`,
  });
  const items = rows.map((row) => row.id);
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };
  const detail =
    threadMode === "new_thread"
      ? gt`Each run starts a new thread with the workspace and model below.`
      : ref === null
        ? threadMode === "continue"
          ? gt`The first run starts a thread with the workspace and model below. Later runs continue that conversation.`
          : gt`The first run starts a thread with the workspace and model below. Later runs post there, each in a fresh session without earlier runs' context.`
        : threadMode === "continue"
          ? gt`Each run continues this conversation, in its workspace and with its current model.`
          : gt`Each run starts a fresh session in this thread, without earlier runs' context.`;
  return (
    <Field label={gt`Destination`} htmlFor="scheduled-task-destination">
      {onThreadModeChange ? (
        <Select
          value={threadMode}
          onValueChange={(value) => onThreadModeChange(value as ScheduledTaskThreadMode)}
        >
          <SelectTrigger size="sm" id="scheduled-task-destination">
            <SelectValue>{messages(THREAD_MODE_LABELS[threadMode])}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {(Object.keys(THREAD_MODE_LABELS) as ScheduledTaskThreadMode[]).map((mode) => (
              <SelectItem key={mode} value={mode}>
                {messages(THREAD_MODE_LABELS[mode])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}
      {threadMode !== "new_thread" ? (
        <Combobox
          items={items}
          filteredItems={items}
          filter={null}
          autoHighlight
          open={open && !disabled}
          onOpenChange={handleOpenChange}
          value={threadId}
          onValueChange={(value) => {
            if (value !== null && value !== threadId) onSelect(value);
            handleOpenChange(false);
          }}
        >
          <ComboboxTrigger
            id={
              onThreadModeChange
                ? "scheduled-task-destination-thread"
                : "scheduled-task-destination"
            }
            aria-label={onThreadModeChange ? gt`Destination thread` : undefined}
            disabled={disabled}
            render={<Button variant="outline" size="sm" />}
            className="w-full justify-between"
          >
            <MessageSquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-left" dir={textDirection(currentLabel)}>
              {currentLabel}
            </span>
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
          </ComboboxTrigger>
          <ComboboxPopup align="start" side="bottom" className="w-80">
            <ComboboxSearchInput
              aria-label={gt`Search threads`}
              placeholder={gt`Search all threads...`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <ComboboxEmpty>
              <T>No threads found.</T>
            </ComboboxEmpty>
            <ComboboxList scrollAreaClassName="max-h-72">
              {rows.map((row, index) => (
                <ComboboxItem key={row.id} index={index} value={row.id}>
                  <span className="block truncate" dir={textDirection(row.title)}>
                    {row.title}
                  </span>
                </ComboboxItem>
              ))}
            </ComboboxList>
          </ComboboxPopup>
        </Combobox>
      ) : null}
      <div className="space-y-1 text-sm">
        <p className="text-muted-foreground">{detail}</p>
        {threadMode !== "new_thread" ? (
          <p className="text-muted-foreground">
            <T>Deleting the thread also deletes this task.</T>
          </p>
        ) : null}
      </div>
    </Field>
  );
}

function ScheduledTaskEditorForm({
  initialEnvironmentId,
  task,
  template,
  saving,
  onSavingChange: setSaving,
  onDirty,
  onClose,
}: {
  readonly initialEnvironmentId: EnvironmentId;
  readonly task: ScheduledTask | null;
  readonly template?: Partial<DraftState> | undefined;
  readonly saving: boolean;
  readonly onSavingChange: (saving: boolean) => void;
  readonly onDirty: () => void;
  readonly onClose: () => void;
}) {
  const messages = useMessages();
  const locale = useLocale();
  const gt = useGT();
  const { scope, connectedEnvironments } = useSettingsScope();
  const [environmentId, setEnvironmentId] = useState(initialEnvironmentId);
  const environment = useEnvironment(environmentId);
  // Older servers reject one-time schedules, so offer Once only where it can save.
  const offersOnce =
    environment?.serverConfig?.environment.capabilities.oneTimeSchedules === true ||
    task?.schedule.type === "once";
  const offersThreadModes =
    environment?.serverConfig?.environment.capabilities.scheduledTaskThreadModes === true;
  const offersGateScripts =
    environment?.serverConfig?.environment.capabilities.scheduledTaskGateScripts === true;
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const tasksQuery = useEnvironmentQuery(
    connected ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} }) : null,
    messages,
  );
  const allProjects = useProjects();
  const projectsOn = (id: EnvironmentId) =>
    allProjects.filter(
      (project) => project.environmentId === id && matchesScheduledTaskScope(scope, id, project.id),
    );
  const scopedProjects = projectsOn(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const planModeEnabled = useClientSettings((settings) => settings.planModeEnabled);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "scheduled task upsert",
  });
  const [draft, setDraft] = useState<DraftState>(() =>
    task
      ? taskToDraft(task)
      : {
          ...EMPTY_DRAFT,
          ...template,
          projectId: defaultScheduledTaskProjectId(scopedProjects, scope),
        },
  );
  const updateDraft = (updater: (current: DraftState) => DraftState) => {
    onDirty();
    setDraft(updater);
  };
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const promptTextareaRef = useRef<HTMLTextAreaElement>(null);
  const titleError = attemptedSubmit && !draft.title.trim() ? gt`Enter a name.` : undefined;
  const promptError = attemptedSubmit && !draft.prompt.trim() ? gt`Enter a prompt.` : undefined;
  // Pinned first. The chosen project stays listed after it is archived.
  const projects = scopedProjects
    .filter(
      (project) =>
        project.archivedAt == null ||
        project.id === draft.projectId ||
        project.id === task?.projectId,
    )
    .sort((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));
  const submissionPending = useRef(false);
  const editingTaskMissing =
    draft.editingId !== null &&
    tasksQuery.data !== null &&
    !tasksQuery.data.tasks.some((entry) => entry.id === draft.editingId);
  const runAtZone = scheduleTimeZoneLabel(tasksQuery.data?.timeZone);
  const selectedProjectId = draft.projectId || projects[0]?.id || "";
  const selectedProject = projects.find((project) => project.id === selectedProjectId);
  const automaticBaseRef =
    draft.workspaceMode === "worktree" && !trimAsciiWhitespace(draft.baseRef);
  const automaticBaseRefs = usePaginatedBranches({
    environmentId,
    cwd: automaticBaseRef ? (selectedProject?.workspaceRoot ?? null) : null,
    query: "",
  });
  const worktreeBaseRef = scheduledTaskWorktreeBaseRef(draft.baseRef, automaticBaseRefs.refs);
  // Until the project's refs load, the automatic base would save as `main`. A failed lookup falls back to it.
  const automaticBaseRefLoading =
    automaticBaseRef &&
    selectedProject !== undefined &&
    automaticBaseRefs.data === null &&
    automaticBaseRefs.error === null;
  const instanceEntries = providerInstanceEntriesFor(
    providers,
    settings,
    selectedProject?.id ?? null,
  );

  const firstInstance = instanceEntries[0];
  const draftSelection = draft.modelSelection;
  const activeSelection =
    draftSelection &&
    instanceEntries.some((entry) => entry.instanceId === draftSelection.instanceId && entry.enabled)
      ? draftSelection
      : scheduledTaskDefaultModel(settings, instanceEntries);
  const activeInstanceId =
    activeSelection?.instanceId ?? firstInstance?.instanceId ?? ("" as ProviderInstanceId);
  const activeModel = activeSelection?.model ?? "";
  const boundThread = useScheduledTaskThread(
    environmentId,
    draft.threadId ? (draft.threadId as ThreadId) : null,
  );
  // Bound runs use the thread's current model, so the locked picker shows that one.
  const shownSelection = draft.threadId
    ? boundThread?.modelSelection
    : { instanceId: activeInstanceId, model: activeModel };
  const shownInstanceId = shownSelection?.instanceId ?? activeInstanceId;
  const shownModel = shownSelection?.model ?? "";
  const activeEntry = instanceEntries.find((entry) => entry.instanceId === activeInstanceId);
  const managedPolicy = environment?.serverConfig?.managedPolicy;
  const checkout = draft.existingWorktreePath.trim();
  const debouncedCheckout = useDebouncedValue(checkout, 250);
  const gateFolder = draft.threadId
    ? boundThread && (boundThread.worktreePath ?? selectedProject?.workspaceRoot)
    : draft.workspaceMode === "existing_worktree"
      ? checkout
      : selectedProject?.workspaceRoot;
  const limits = useProviderRuntimeModeLimits(
    runtimeModeLimitsTarget(
      environmentId,
      connected && !draft.threadId ? activeEntry?.instanceId : undefined,
      draft.workspaceMode === "existing_worktree"
        ? debouncedCheckout === checkout
          ? checkout
          : null
        : draft.workspaceMode === "root"
          ? (selectedProject?.workspaceRoot ?? null)
          : null,
    ),
  );
  const permissions = scheduledTaskPermissions({
    settings,
    projectId: selectedProject?.id ?? null,
    managedPolicy,
    supportedRuntimeModes: activeEntry?.snapshot.supportedRuntimeModes,
    limits,
    choice: draft.runtimeMode,
    savedMode: task?.threadId ? undefined : task?.runtimeMode,
  });
  const modeOptions = resolveRuntimeModeOptions(permissions.modes, managedPolicy, messages, limits);
  const modeOption = modeOptions.find((option) => option.mode === permissions.mode);
  const invalidMode = !draft.threadId && !permissions.allowed.includes(permissions.mode);
  const unsupportedGate = !offersGateScripts && draft.gateScript.trim() !== "" && !task?.gateScript;
  const saveBlocked = (invalidMode && (draft.enabled || !task)) || unsupportedGate;
  // once the destination has narrowed an explicit choice, don't restore broader access on a later change
  if (!task && !draft.threadId && draft.runtimeMode && draft.runtimeMode !== permissions.mode) {
    setDraft({ ...draft, runtimeMode: permissions.mode });
  }
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    shownInstanceId,
    shownModel,
    { keepHiddenSelection: true },
  );

  const reportFailure = (title: string, error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : String(error),
      }),
    );
  };

  const draftSchedule = draft.enabled ? scheduleFromDraft(draft, messages) : null;
  const validDraftSchedule =
    draftSchedule !== null &&
    (draftSchedule.type !== "interval" ||
      (Number.isSafeInteger(draftSchedule.everyMs) &&
        draftSchedule.everyMs >= MIN_SCHEDULED_TASK_INTERVAL_MS)) &&
    (draftSchedule.type !== "once" || offersOnce)
      ? draftSchedule
      : null;
  const scheduleSummary = validDraftSchedule
    ? scheduleLabel(
        validDraftSchedule,
        timestampFormat,
        tasksQuery.data?.timeZone,
        null,
        messages,
        locale,
      )
    : null;

  const submit = async () => {
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      submissionPending.current ||
      saving ||
      editingTaskMissing ||
      saveBlocked ||
      !connected ||
      tasksQuery.data === null ||
      automaticBaseRefLoading
    )
      return;
    const missingTitle = !draft.title.trim();
    const missingPrompt = !draft.prompt.trim();
    if (missingTitle || missingPrompt) {
      setAttemptedSubmit(true);
      if (missingTitle) titleInputRef.current?.focus();
      else promptTextareaRef.current?.focus();
      return;
    }
    if (!projects.some((project) => project.id === selectedProjectId)) {
      reportFailure(gt`Scheduled task is incomplete`, gt`Choose a project.`);
      return;
    }
    const selection = draft.threadId
      ? (draft.modelSelection ?? boundThread?.modelSelection ?? activeSelection)
      : activeSelection;
    if (selection === null) {
      reportFailure(gt`Scheduled task is incomplete`, gt`Choose a model.`);
      return;
    }
    const schedule = scheduleFromDraft(draft, messages);
    if (schedule === null) {
      for (const error of scheduleDraftErrors(draft, messages))
        reportFailure(error.title, error.description);
      return;
    }
    if (
      schedule.type === "interval" &&
      (!Number.isSafeInteger(schedule.everyMs) || schedule.everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS)
    ) {
      reportFailure(gt`Invalid interval`, gt`Enter an interval of at least one minute.`);
      return;
    }
    if (schedule.type === "once" && !offersOnce) {
      reportFailure(
        gt`Once is not available here`,
        gt`This environment runs an older ${{ app: APP_BASE_NAME }}. Update it to schedule a one-time task, or pick another schedule.`,
      );
      return;
    }
    if (draft.workspaceMode === "existing_worktree" && !draft.existingWorktreePath.trim()) {
      reportFailure(gt`Checkout path is required`, gt`Enter the path of the checkout to run in.`);
      return;
    }
    const workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy =
      draft.workspaceMode === "root"
        ? { type: "root" }
        : draft.workspaceMode === "existing_worktree"
          ? { type: "existing_worktree", worktreePath: draft.existingWorktreePath.trim() }
          : {
              type: "worktree",
              baseRef: worktreeBaseRef,
              startFromOrigin: draft.startFromOrigin,
            };
    const input: ScheduledTaskUpsertInput = {
      ...(draft.editingId ? { id: draft.editingId as ScheduledTaskId, requireExisting: true } : {}),
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      enabled: draft.enabled,
      schedule,
      projectId: selectedProjectId as ProjectId,
      threadId: draft.threadId ? (draft.threadId as ThreadId) : null,
      ...(draft.threadId === "" && draft.savedThreadId !== "" ? { unbindThread: true } : {}),
      ...(offersThreadModes ? { threadMode: draft.threadMode } : {}),
      // Only an edited mode is sent, so a stale form keeps a mode changed elsewhere.
      ...(draft.sendMode === (task?.sendMode ?? "queue") ? {} : { sendMode: draft.sendMode }),
      workspaceStrategy,
      modelSelection: selection,
      runtimeMode: draft.threadId
        ? (task?.runtimeMode ?? boundThread?.runtimeMode ?? permissions.mode)
        : permissions.mode,
      interactionMode: draft.interactionMode,
      ...(offersGateScripts && draft.gateScript.trim() !== (task?.gateScript ?? "")
        ? { gateScript: draft.gateScript.trim() || null }
        : {}),
      creationSource: "web",
    };
    // Lock before React renders, and keep successful creates locked until the form closes.
    submissionPending.current = true;
    setSaving(true);
    const result = await upsertTask({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      submissionPending.current = false;
      if (!isAtomCommandInterrupted(result)) {
        reportFailure(gt`Could not save scheduled task`, squashAtomCommandFailure(result));
      }
      return;
    }
    onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{draft.editingId ? gt`Edit task` : gt`New task`}</DialogTitle>
        <DialogDescription>
          <T>Run a prompt automatically on an interval, at a fixed time, or once at a set date.</T>
        </DialogDescription>
      </DialogHeader>

      <DialogPanel>
        {/* Fieldsets default to min-width: min-content, which lets one wide control widen the form past the dialog. */}
        <fieldset disabled={saving} className="min-w-0 space-y-5">
          {!connected ? (
            <p className="text-sm text-destructive">
              <T>Reconnect this environment before saving.</T>
            </p>
          ) : null}
          <Field label={gt`Runs on`} htmlFor="scheduled-task-environment">
            <Select
              value={environmentId}
              disabled={task !== null || saving}
              onValueChange={(id) => {
                const next = connectedEnvironments.find((entry) => entry.environmentId === id);
                if (!next) return;
                setEnvironmentId(next.environmentId);
                updateDraft((current) => ({
                  ...unbindDraftFromThread(current),
                  projectId: defaultScheduledTaskProjectId(projectsOn(next.environmentId), scope),
                  modelSelection: null,
                  baseRef: "",
                  startFromOrigin: true,
                  existingWorktreePath: "",
                }));
              }}
            >
              <SelectTrigger id="scheduled-task-environment" size="sm">
                <SelectValue>
                  <span className="flex items-center gap-2">
                    <EnvironmentMachineIcon
                      kind={resolveEnvironmentMachineKind(environment?.serverConfig ?? null)}
                      className="size-4"
                    />
                    <span dir={environment ? textDirection(environment.label) : undefined}>
                      {environment?.label ?? gt`Unavailable environment`}
                    </span>
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {connectedEnvironments.map((entry) => {
                  const { secondary } = settingsScopeEnvironmentLabels(
                    entry,
                    connectedEnvironments,
                  );
                  return (
                    <SelectItem
                      key={entry.environmentId}
                      value={entry.environmentId}
                      label={entry.label}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <EnvironmentMachineIcon
                          kind={resolveEnvironmentMachineKind(entry.serverConfig)}
                          className="size-4"
                        />
                        <span className="min-w-0">
                          <span className="block truncate" dir={textDirection(entry.label)}>
                            {entry.label}
                          </span>
                          {secondary ? (
                            <span className="block max-w-72 truncate text-xs text-muted-foreground">
                              {secondary}
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectPopup>
            </Select>
          </Field>
          {tasksQuery.error ? (
            <p className="text-sm text-destructive" role="status">
              {tasksQuery.error}
            </p>
          ) : null}
          {editingTaskMissing ? (
            <p className="text-xs text-destructive" role="status">
              <T>This scheduled task no longer exists.</T>
            </p>
          ) : null}
          <Field
            label={gt`Name`}
            htmlFor="scheduled-task-title"
            error={titleError}
            errorId="scheduled-task-title-error"
          >
            <Input
              ref={titleInputRef}
              id="scheduled-task-title"
              aria-invalid={titleError ? true : undefined}
              aria-describedby={titleError ? "scheduled-task-title-error" : undefined}
              dir={textDirection(draft.title)}
              placeholder={gt`e.g. Check for Sentry issues`}
              value={draft.title}
              onChange={(event) =>
                updateDraft((current) => ({ ...current, title: event.target.value }))
              }
            />
          </Field>

          <ScheduledTaskDestination
            environmentId={environmentId}
            projectId={selectedProjectId}
            threadId={draft.threadId ? (draft.threadId as ThreadId) : null}
            threadTitle={boundThread?.title.trim()}
            threadMode={draft.threadMode}
            // Without thread modes there is no way back to a new thread each run, so stay read-only.
            disabled={saving || !connected || !offersThreadModes}
            onSelect={(threadId) => updateDraft((current) => ({ ...current, threadId }))}
            onThreadModeChange={
              offersThreadModes
                ? (threadMode) =>
                    updateDraft((current) => ({
                      ...(threadMode === "new_thread" ? unbindDraftFromThread(current) : current),
                      threadMode,
                    }))
                : undefined
            }
          />

          {draft.threadMode === "continue" &&
          environment?.serverConfig?.environment.capabilities.scheduledTaskSendMode === true ? (
            <Field
              label={gt({ context: "how a scheduled task sends its prompt" })`Delivery`}
              htmlFor="scheduled-task-send-mode"
            >
              <Select
                value={draft.sendMode}
                onValueChange={(value) =>
                  updateDraft((current) => ({
                    ...current,
                    sendMode: value as ScheduledTaskSendMode,
                  }))
                }
              >
                <SelectTrigger size="sm" id="scheduled-task-send-mode">
                  <SelectValue>
                    {messages(SCHEDULED_TASK_SEND_MODE_COPY[draft.sendMode].label)}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {SCHEDULED_TASK_SEND_MODES.map((mode) => (
                    <SelectItem
                      key={mode}
                      value={mode}
                      label={messages(SCHEDULED_TASK_SEND_MODE_COPY[mode].label)}
                    >
                      {messages(SCHEDULED_TASK_SEND_MODE_COPY[mode].label)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <p className="text-xs text-muted-foreground">
                {messages(SCHEDULED_TASK_SEND_MODE_COPY[draft.sendMode].description)}
              </p>
            </Field>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={gt`Project`} htmlFor="scheduled-task-project">
              <Select
                value={selectedProjectId}
                onValueChange={(projectId) =>
                  updateDraft((current) => changeDraftProject(current, projectId ?? "", task))
                }
              >
                <SelectTrigger size="sm" id="scheduled-task-project">
                  <SelectValue
                    placeholder={gt`Select a project`}
                    dir={selectedProject ? textDirection(selectedProject.title) : undefined}
                  >
                    {selectedProject?.title}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id} label={project.title}>
                      <span className="block truncate" dir={textDirection(project.title)}>
                        {project.title}
                      </span>
                      {allProjects.some(
                        (other) =>
                          other.title === project.title &&
                          (other.environmentId !== project.environmentId ||
                            other.id !== project.id),
                      ) ? (
                        <span
                          dir="ltr"
                          className="block max-w-72 truncate text-xs text-muted-foreground"
                        >
                          {project.workspaceRoot}
                        </span>
                      ) : null}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>

            <Field label={gt`Workspace`} htmlFor="scheduled-task-workspace">
              <Select
                value={draft.workspaceMode}
                onValueChange={(value) =>
                  updateDraft((current) => ({ ...current, workspaceMode: value as WorkspaceMode }))
                }
              >
                <SelectTrigger size="sm" id="scheduled-task-workspace">
                  <SelectValue>{messages(WORKSPACE_MODE_LABELS[draft.workspaceMode])}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="worktree">
                    <T>Create a new worktree</T>
                  </SelectItem>
                  <SelectItem value="root">
                    <T>Use the project checkout</T>
                  </SelectItem>
                  <SelectItem value="existing_worktree">
                    <T>Use a specific checkout</T>
                  </SelectItem>
                </SelectPopup>
              </Select>
            </Field>
          </div>

          {draft.workspaceMode === "worktree" ? (
            <Field label={gt`Base branch`} htmlFor="scheduled-task-base-ref">
              <WorktreeBaseBranchPicker
                key={`${environmentId}:${selectedProjectId}`}
                id="scheduled-task-base-ref"
                environmentId={environmentId}
                cwd={selectedProject?.workspaceRoot ?? null}
                value={automaticBaseRefLoading ? "" : worktreeBaseRef}
                onValueChange={(baseRef) => updateDraft((current) => ({ ...current, baseRef }))}
                startFromOrigin={draft.startFromOrigin}
                onStartFromOriginChange={(startFromOrigin) =>
                  updateDraft((current) => ({ ...current, startFromOrigin }))
                }
                disabled={saving || !connected}
              />
            </Field>
          ) : null}
          {draft.workspaceMode === "existing_worktree" ? (
            <Field label={gt`Checkout path`} htmlFor="scheduled-task-checkout">
              <Input
                id="scheduled-task-checkout"
                dir="ltr"
                value={draft.existingWorktreePath}
                placeholder="/path/to/checkout"
                onChange={(event) =>
                  updateDraft((current) => ({
                    ...current,
                    existingWorktreePath: resolvePastedPath(
                      current.existingWorktreePath,
                      event.target.value,
                    ),
                  }))
                }
              />
            </Field>
          ) : null}

          <Field
            label={gt`Prompt`}
            htmlFor="scheduled-task-prompt"
            error={promptError}
            errorId="scheduled-task-prompt-error"
          >
            <Textarea
              ref={promptTextareaRef}
              id="scheduled-task-prompt"
              aria-invalid={promptError ? true : undefined}
              aria-describedby={promptError ? "scheduled-task-prompt-error" : undefined}
              className="max-h-64 overflow-y-auto"
              placeholder={gt`What should the agent do each time this runs?`}
              dir={markdownProseDirection(draft.prompt)}
              value={draft.prompt}
              onChange={(event) =>
                updateDraft((current) => ({ ...current, prompt: event.target.value }))
              }
            />
          </Field>

          <Field label={gt`Model`}>
            <div className="flex flex-wrap items-center gap-1.5">
              <ProviderModelPicker
                environmentId={environmentId}
                // The saved selection only seeds new threads; bound runs ignore it.
                disabled={saving || !connected || draft.threadId !== ""}
                activeInstanceId={shownInstanceId}
                model={shownModel}
                lockedProvider={null}
                instanceEntries={instanceEntries}
                modelOptionsByInstance={modelOptionsByInstance}
                isComposerOwned={false}
                triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                onInstanceModelChange={(instanceId, model) => {
                  if (instanceId === activeSelection?.instanceId && model === activeSelection.model)
                    return;
                  updateDraft((current) => ({
                    ...current,
                    modelSelection: createModelSelection(instanceId, model),
                  }));
                }}
              />
              {!draft.threadId && activeSelection && activeEntry ? (
                <TraitsPicker
                  provider={activeEntry.driverKind}
                  models={activeEntry.models}
                  model={activeModel}
                  modelOptions={activeSelection.options ?? []}
                  allowPromptInjectedEffort={false}
                  planModeEnabled={planModeEnabled || selectsPlanAgent(activeSelection.options)}
                  disabled={saving || !connected}
                  triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                  onModelOptionsChange={(options) =>
                    updateDraft((current) => ({
                      ...current,
                      modelSelection: createModelSelection(activeInstanceId, activeModel, options),
                    }))
                  }
                />
              ) : null}
            </div>
          </Field>

          <Field
            label={gt`Permissions`}
            {...(!draft.threadId && { htmlFor: "scheduled-task-permissions" })}
          >
            {draft.threadId ? (
              <p className="text-sm text-muted-foreground">
                {boundThread?.runtimeMode
                  ? gt`Inherited from thread · ${{ mode: messages(runtimeModeConfig[boundThread.runtimeMode].label) }}`
                  : gt`Runs with the destination thread’s current permissions.`}
              </p>
            ) : (
              <>
                <Select
                  value={permissions.mode}
                  disabled={saving || !connected}
                  onValueChange={(runtimeMode) => {
                    if (runtimeMode && permissions.allowed.includes(runtimeMode)) {
                      updateDraft((current) => ({ ...current, runtimeMode }));
                    }
                  }}
                >
                  <SelectTrigger size="sm" id="scheduled-task-permissions">
                    <SelectValue>{messages(runtimeModeConfig[permissions.mode].label)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {modeOptions.map((option) => (
                      <SelectItem
                        key={option.mode}
                        value={option.mode}
                        disabled={!!option.disabledReason}
                      >
                        <div className="grid gap-0.5">
                          <span className="font-medium">{option.label}</span>
                          <span className="text-xs text-muted-foreground">
                            {option.disabledReason ?? option.description}
                          </span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                {invalidMode && (
                  <p role="status" className="text-xs text-destructive">
                    {modeOption?.disabledReason ??
                      gt`Choose a permission mode supported by this provider.`}
                  </p>
                )}
              </>
            )}
          </Field>

          <div className="space-y-3">
            {task?.schedule.type === "interval" &&
            task.schedule.everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS ? (
              <p className="text-sm text-muted-foreground" role="status">
                <T>
                  This task uses a legacy interval below one minute. Saving updates it to at least
                  one minute.
                </T>
              </p>
            ) : null}
            {/* Wraps the toggle below the label when both don't fit, as on phones. */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>
                <T>Schedule</T>
              </Label>
              <ToggleGroup
                aria-label={gt`Schedule type`}
                value={[draft.scheduleMode]}
                onValueChange={(values) => {
                  const mode = values[0] as ScheduleMode | undefined;
                  if (mode === "fixed" || mode === "once" || mode === "interval")
                    updateDraft((current) => {
                      const suggested =
                        mode === "once" && !current.runAt ? nextLocalHour(Date.now()) : null;
                      return {
                        ...current,
                        scheduleMode: mode,
                        // Keep the instant too, so an hour that repeats when clocks go back stays exact.
                        ...(suggested === null
                          ? {}
                          : {
                              runAt: toDateTimeLocalValue(suggested),
                              savedRunAt: suggested.toISOString(),
                            }),
                      };
                    });
                }}
              >
                <Toggle value="fixed">
                  <T>At a time</T>
                </Toggle>
                {offersOnce || draft.scheduleMode === "once" ? (
                  <Toggle value="once">
                    <T>Once</T>
                  </Toggle>
                ) : null}
                <Toggle value="interval">
                  <T>Every interval</T>
                </Toggle>
              </ToggleGroup>
            </div>

            {draft.scheduleMode === "once" ? (
              <div className="flex items-center gap-2">
                <Label htmlFor="scheduled-task-run-at">
                  <T context="a date and time">Run on</T>
                </Label>
                <Input
                  type="datetime-local"
                  id="scheduled-task-run-at"
                  nativeInput
                  className="w-56"
                  value={draft.runAt}
                  onChange={(event) =>
                    updateDraft((current) => ({ ...current, runAt: event.target.value }))
                  }
                />
              </div>
            ) : draft.scheduleMode === "fixed" ? (
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Label htmlFor="scheduled-task-time">
                    <T>Run at</T>
                  </Label>
                  <Input
                    type="time"
                    id="scheduled-task-time"
                    aria-describedby={
                      runAtZone === undefined ? undefined : "scheduled-task-time-zone"
                    }
                    nativeInput
                    className="w-32"
                    value={draft.timeOfDay}
                    onChange={(event) =>
                      updateDraft((current) => ({ ...current, timeOfDay: event.target.value }))
                    }
                  />
                  {runAtZone === undefined ? null : (
                    <span id="scheduled-task-time-zone" className="text-xs text-muted-foreground">
                      {runAtZone}
                    </span>
                  )}
                  <span className="text-xs text-muted-foreground">
                    <T context="between the run time and the weekday buttons, as in Run at 9:00 on Mon Wed">
                      on
                    </T>
                  </span>
                </div>
                <ToggleGroup
                  multiple
                  variant="outline"
                  size="sm"
                  aria-label={gt`Days to run`}
                  value={[...draft.weekdays].map(String)}
                  onValueChange={(values) => {
                    if (values.length === 0) return;
                    updateDraft((current) => ({
                      ...current,
                      weekdays: new Set(values.map(Number)),
                    }));
                  }}
                >
                  {WEEKDAY_ORDER.map((day) => (
                    <Toggle
                      key={day}
                      value={String(day)}
                      aria-label={weekdayShortLabel(day, locale)}
                    >
                      {messages(WEEKDAY_SHORT[day])}
                    </Toggle>
                  ))}
                </ToggleGroup>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Label htmlFor="scheduled-task-interval">
                  <T>Run every</T>
                </Label>
                <Input
                  type="number"
                  id="scheduled-task-interval"
                  nativeInput
                  min={1}
                  step="any"
                  className="w-24"
                  value={draft.intervalMinutes}
                  onChange={(event) =>
                    updateDraft((current) => ({ ...current, intervalMinutes: event.target.value }))
                  }
                />
                <span className="text-xs text-muted-foreground">
                  {gt`${plural(
                    { count: Number(draft.intervalMinutes) },
                    {
                      one: "minute",
                      other: "minutes",
                    },
                  )}`}
                </span>
              </div>
            )}
          </div>

          {offersGateScripts || unsupportedGate ? (
            <div className="space-y-2">
              <Field label={gt`Gate script`} hint={gt`optional`} htmlFor="scheduled-task-gate">
                <Textarea
                  rows={1}
                  dir="ltr"
                  id="scheduled-task-gate"
                  aria-describedby="scheduled-task-gate-context"
                  // oxlint-disable-next-line t3code/no-untranslated-copy -- example shell command
                  placeholder='test -n "$(git status --porcelain)"'
                  value={draft.gateScript}
                  onChange={(event) =>
                    updateDraft((current) => ({ ...current, gateScript: event.target.value }))
                  }
                />
              </Field>
              <p id="scheduled-task-gate-context" className="text-xs text-muted-foreground">
                <T>
                  The host runs this command before scheduled runs. Only exit code 0 starts the
                  agent.
                </T>{" "}
                {draft.threadId
                  ? gt`It runs in the thread’s checkout, falling back to the project folder if the checkout is gone.`
                  : draft.workspaceMode === "existing_worktree"
                    ? gt`It runs in the selected checkout.`
                    : gt`It runs in the project folder before any new worktree is created.`}
                {gateFolder && (
                  <code dir="ltr" className="block wrap-anywhere">
                    {gateFolder}
                  </code>
                )}
              </p>
              {unsupportedGate && (
                <p role="status" className="text-xs text-destructive">
                  <T>
                    This host does not support gate scripts. Choose another host or clear the script
                    to save.
                  </T>
                </p>
              )}
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="scheduled-task-enabled">
                <T>Enabled</T>
              </Label>
              <p id="scheduled-task-enabled-description" className="text-sm text-muted-foreground">
                <T>Paused tasks stay saved but do not run.</T>
              </p>
            </div>
            <Switch
              id="scheduled-task-enabled"
              aria-describedby="scheduled-task-enabled-description"
              checked={draft.enabled}
              onCheckedChange={(enabled) => updateDraft((current) => ({ ...current, enabled }))}
            />
          </div>
        </fieldset>
      </DialogPanel>

      <DialogFooter className="sm:items-center">
        {scheduleSummary ? (
          <span className="order-last text-xs text-muted-foreground sm:order-first sm:me-auto">
            {scheduleSummary}
          </span>
        ) : null}
        <DialogClose render={<Button variant="outline" size="sm" disabled={saving} />}>
          <T>Cancel</T>
        </DialogClose>
        <Button
          size="sm"
          disabled={
            !canOperate ||
            saveBlocked ||
            saving ||
            editingTaskMissing ||
            !connected ||
            !tasksQuery.data ||
            automaticBaseRefLoading
          }
          onClick={() => void submit()}
        >
          {draft.editingId ? gt`Save task` : gt`Create task`}
        </Button>
      </DialogFooter>
    </>
  );
}

// apps/web/src/fincke/useScheduledSidebar.ts
// share the scheduled tasks stream with settings on each readable host
import { AuthOrchestrationReadScope } from "@456code/contracts/auth";
import { useAtomValue } from "@effect/atom-react";
import { useMessages } from "gt-react";

import { settingsScopeEnvironmentLabel } from "../components/settings/settingsScopeAxis";
import { useNowAfterDeadlines } from "../hooks/useDeadline";
import { useNowMinute } from "../hooks/useNowMinute";
import { useClientSettings } from "../hooks/useSettings";
import { environmentAtomList, environmentIdsKey } from "../state/environmentAtomList";
import { useEnvironments } from "../state/environments";
import { formatEnvironmentQueryError } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useEnvironmentsWithScope } from "../state/session";
import { scheduledSidebarModel, type ScheduledHost } from "./scheduled-sidebar.logic";

const taskLists = environmentAtomList("web-sidebar-scheduled-tasks", (environmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

export function useScheduledSidebar(expanded: boolean) {
  const { environments } = useEnvironments();
  const readable = useEnvironmentsWithScope(environments, AuthOrchestrationReadScope);
  const connected = environments.filter(
    (host) =>
      host.connection.phase === "connected" &&
      host.serverConfig !== null &&
      readable.has(host.environmentId),
  );
  const queries = useAtomValue(
    taskLists(environmentIdsKey(connected.map((host) => host.environmentId))),
  );
  const messages = useMessages();
  const format = useClientSettings((settings) => settings.timestampFormat);
  const hosts: ScheduledHost[] = [];
  const deadlines: number[] = [];
  for (const [index, host] of connected.entries()) {
    const query = queries[index];
    if (!query || query._tag === "Initial") continue;
    if (query._tag === "Success") {
      for (const task of query.value.tasks) {
        if (task.nextRunAt !== null) deadlines.push(Date.parse(task.nextRunAt));
        if (!task.enabled && task.schedule.type === "once")
          deadlines.push(Date.parse(task.schedule.runAt));
      }
    }
    hosts.push({
      environmentId: host.environmentId,
      label: settingsScopeEnvironmentLabel(host, environments),
      ...(query._tag === "Failure"
        ? { tasks: null, error: formatEnvironmentQueryError(query.cause, messages) }
        : { tasks: query.value.tasks }),
    });
  }
  for (const host of environments) {
    const { phase } = host.connection;
    if (phase !== "offline" && phase !== "reconnecting" && phase !== "error") continue;
    if (phase === "reconnecting" && host.serverConfig?.environment.alwaysOn === false) continue;
    hosts.push({
      environmentId: host.environmentId,
      label: settingsScopeEnvironmentLabel(host, environments),
      tasks: null,
    });
  }
  // the minute tick handles midnight, but a one-time run can expire mid-minute
  const minute = Date.parse(`${useNowMinute()}:00Z`);
  const now = Math.max(minute, useNowAfterDeadlines(deadlines));
  return scheduledSidebarModel(hosts, now, format, expanded);
}

// apps/mobile/src/features/diagnostics/HostDiagnostics.tsx
// reads one environment's failures & processes, named so they aren't taken for this phone's
import { useAtomValue } from "@effect/atom-react";
import { formatRelativeTimeLabel } from "@456code/client-runtime/relative-time";
import { resolveUsageAccess } from "@456code/client-runtime/state/usage-access";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type {
  ServerProcessDiagnosticsEntry,
  ServerProcessDiagnosticsResult,
  ServerTraceDiagnosticsResult,
} from "@456code/contracts/server";
import { formatBytes } from "@456code/shared/formatBytes";
import { formatDuration } from "@456code/shared/orchestrationTimingCopy";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { useNowMinuteMs } from "../../lib/clock";
import { useEnvironments, type EnvironmentPresentation } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import { settingsEnvironmentLabel } from "../settings/components/settings-scope";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSelectRow } from "../settings/components/SettingsSelectRow";
import { useSettingsEnvironmentFilter } from "../settings/settings-environment-filter";

const LISTED_FAILURES = 5;
const LISTED_PROCESSES = 8;

/** Diagnostics for one environment at a time, starting from the one Settings is scoped to. */
export function HostDiagnostics() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const [chosenId, setChosenId] = useState<EnvironmentId | null>(null);
  const environment =
    environments.find(({ environmentId }) => environmentId === chosenId) ??
    environments.find(({ environmentId }) => environmentId === selectedTargets[0]?.environmentId) ??
    environments[0];
  if (environment === undefined) {
    return (
      <Text className="px-2 text-base text-foreground-muted">
        {gt`Add an environment to see its diagnostics.`}
      </Text>
    );
  }
  const label = settingsEnvironmentLabel(environment, environments);
  return (
    <>
      <SettingsSection footer={environment.displayUrl ?? undefined}>
        <SettingsSelectRow
          label={gt`Environment`}
          value={label}
          actions={
            environments.length < 2
              ? []
              : environments.map((entry) => ({
                  id: entry.environmentId,
                  title: settingsEnvironmentLabel(entry, environments),
                  state: entry === environment ? "on" : "off",
                }))
          }
          onSelect={(id) =>
            setChosenId(
              environments.find(({ environmentId }) => environmentId === id)?.environmentId ?? null,
            )
          }
        />
      </SettingsSection>
      <HostDiagnosticsAccess
        key={environment.environmentId}
        environment={environment}
        label={label}
      />
    </>
  );
}

function HostDiagnosticsAccess(props: {
  readonly environment: EnvironmentPresentation;
  readonly label: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, connection } = props.environment;
  const session = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const access = resolveUsageAccess(
    {
      connectionPhase: connection.phase,
      session: AsyncResult.getOrElse(session, () => null),
      hasSessionError: session._tag === "Failure",
    },
    m,
  );
  if (connection.phase === "connected" && access.canReadDiagnostics) {
    return <HostDiagnosticsBody environmentId={environmentId} label={props.label} />;
  }
  return (
    <Text className="px-2 text-base text-foreground-muted">
      {access.isPending
        ? gt`Checking access to ${{ environment: props.label }}…`
        : (access.error ?? gt`This environment is not connected.`)}
    </Text>
  );
}

function HostDiagnosticsBody(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = useNowMinuteMs();
  const target = { environmentId: props.environmentId, input: {} };
  const trace = useEnvironmentQuery(serverEnvironment.traceDiagnostics(target));
  const processes = useEnvironmentQuery(serverEnvironment.processDiagnostics(target));
  const pending = trace.isPending || processes.isPending;
  const traceError = trace.error ?? diagnosticsError(trace.data);
  const processError = processes.error ?? diagnosticsError(processes.data);
  const readAt = trace.data?.readAt ?? processes.data?.readAt;
  const failures = trace.data?.failureCount ?? 0;
  const health =
    traceError !== null
      ? gt`Could not read the server's logs`
      : trace.data === null
        ? gt`Reading the server's logs…`
        : failures === 0
          ? gt`No failures in the current logs`
          : gt`${plural(
              { count: failures },
              {
                one: part`${{ count: failures }} failure in the current logs`,
                other: part`${{ count: failures }} failures in the current logs`,
              },
            )}`;
  return (
    <>
      <SettingsSection title={gt`Health of ${{ environment: props.label }}`}>
        <DiagnosticsLine
          title={health}
          lines={[
            traceError,
            trace.data !== null && Option.getOrElse(trace.data.partialFailure, () => false)
              ? gt`Some log files could not be read, so this may be incomplete.`
              : null,
          ]}
          danger={traceError !== null || failures > 0}
        />
        <ListActionRow
          icon="arrow.clockwise"
          label={gt`Refresh`}
          {...(readAt === undefined
            ? {}
            : {
                description: gt`Read ${{ when: formatRelativeTimeLabel(DateTime.formatIso(readAt), m, nowMs) }}`,
              })}
          loading={pending}
          onPress={() => {
            trace.refresh();
            processes.refresh();
          }}
        />
      </SettingsSection>
      {trace.data === null ? null : <LatestFailures trace={trace.data} nowMs={nowMs} />}
      <ProcessSummary data={processes.data} error={processError} />
      {trace.data === null ? null : <TraceDetail trace={trace.data} />}
    </>
  );
}

const diagnosticsError = (
  result: ServerTraceDiagnosticsResult | ServerProcessDiagnosticsResult | null,
): string | null =>
  result === null || Option.isNone(result.error) ? null : result.error.value.message;

function LatestFailures(props: {
  readonly trace: ServerTraceDiagnosticsResult;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const failures = props.trace.latestFailures.slice(0, LISTED_FAILURES);
  if (failures.length === 0) return null;
  return (
    <SettingsSection title={gt`Latest failures`}>
      {failures.map((failure, index) => (
        <DiagnosticsLine
          key={`${failure.traceId}:${failure.spanId}`}
          separated={index > 0}
          title={failure.name}
          lines={[
            failure.cause,
            `${formatRelativeTimeLabel(DateTime.formatIso(failure.endedAt), m, props.nowMs)} · ${formatDuration(failure.durationMs, m)}`,
          ]}
        />
      ))}
    </SettingsSection>
  );
}

// An older server sends the whole command line, and arguments can hold secrets.
const processName = ({ name, command }: ServerProcessDiagnosticsEntry): string =>
  name ?? command.split(/\s/u)[0]?.split("/").at(-1) ?? command;

function ProcessSummary(props: {
  readonly data: ServerProcessDiagnosticsResult | null;
  readonly error: string | null;
}) {
  const gt = useGT();
  const { data, error } = props;
  if (data === null || error !== null) {
    return (
      <SettingsSection title={gt`Processes`}>
        <DiagnosticsLine
          title={
            error === null ? gt`Reading the server's processes…` : gt`Could not read processes`
          }
          lines={[error]}
          danger={error !== null}
        />
      </SettingsSection>
    );
  }
  const busiest = [...data.processes]
    .sort((left, right) => right.cpuPercent - left.cpuPercent || right.rssBytes - left.rssBytes)
    .slice(0, LISTED_PROCESSES);
  const usage = (cpuPercent: number, rssBytes: number) =>
    gt`${{ cpu: cpuPercent.toFixed(1) }}% CPU · ${{ memory: formatBytes(rssBytes) }}`;
  return (
    <SettingsSection
      title={gt`Processes`}
      footer={
        data.processes.length > busiest.length
          ? gt`Shows the ${{ count: busiest.length }} busiest.`
          : undefined
      }
    >
      <DiagnosticsLine
        title={gt`${plural(
          { count: data.processCount },
          {
            one: part`${{ count: data.processCount }} process`,
            other: part`${{ count: data.processCount }} processes`,
          },
        )}`}
        lines={[usage(data.totalCpuPercent, data.totalRssBytes)]}
      />
      {busiest.map((entry) => (
        <DiagnosticsLine
          key={`${entry.pid}:${entry.startTimeMs}`}
          separated
          title={processName(entry)}
          lines={[
            usage(entry.cpuPercent, entry.rssBytes),
            gt`Process ${{ pid: String(entry.pid) }} · running ${{ elapsed: entry.elapsed }}`,
          ]}
        />
      ))}
    </SettingsSection>
  );
}

function TraceDetail({ trace }: { readonly trace: ServerTraceDiagnosticsResult }) {
  const gt = useGT();
  const m = useMessages();
  const logs = trace.latestWarningAndErrorLogs.slice(0, LISTED_FAILURES);
  return (
    <SettingsSection title={gt`Log details`} footer={trace.traceFilePath}>
      <DiagnosticsLine
        title={gt`${{ count: trace.recordCount }} recorded operations`}
        lines={[
          gt`${{ count: trace.slowSpanCount }} took longer than ${{ duration: formatDuration(trace.slowSpanThresholdMs, m) }}`,
          trace.parseErrorCount > 0
            ? gt`${{ count: trace.parseErrorCount }} log lines could not be read`
            : null,
        ]}
      />
      {logs.map((log) => (
        <DiagnosticsLine
          key={`${log.traceId}:${log.spanId}:${DateTime.formatIso(log.seenAt)}:${log.message}`}
          separated
          title={log.message}
          lines={[`${log.level} · ${log.spanName}`]}
        />
      ))}
    </SettingsSection>
  );
}

function DiagnosticsLine(props: {
  readonly title: string;
  readonly lines: readonly (string | null)[];
  readonly separated?: boolean;
  readonly danger?: boolean;
}) {
  return (
    <View
      className={
        props.separated ? "gap-1 border-t border-border-subtle px-4 py-3" : "gap-1 px-4 py-3"
      }
    >
      <Text
        selectable
        textRole="body"
        className={props.danger ? "text-danger-foreground" : "text-foreground"}
      >
        {props.title}
      </Text>
      {props.lines
        .filter((line) => line !== null)
        .map((line) => (
          <Text key={line} selectable textRole="footnote" className="text-foreground-muted">
            {line}
          </Text>
        ))}
    </View>
  );
}

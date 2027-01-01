import { AuthProvidersManageScope, AuthDiagnosticsReadScope } from "@456code/contracts/auth";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import {
  USAGE_CONTRACT_VERSION,
  type UsageAccessRequest,
  type UsageProviderKind,
  type UsageSummary,
  type UsageSummaryInput,
} from "@456code/contracts/usage";
import {
  refreshUsage,
  usageSummaryInput,
  withoutUsageProviders,
} from "@456code/client-runtime/state/usage";
import {
  resolveUsageAccess,
  unansweredUsageAccessRequests,
} from "@456code/client-runtime/state/usage-access";
import { mergeUsage, type EnvironmentUsage, type MergedUsage } from "@456code/shared/usageMerge";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { mSource, msg, useMessages } from "gt-react-native";
import { use, useCallback, useMemo, useState } from "react";

import { useAtomValueWhileVisible } from "../features/home/home-route-visibility";
import { NativeWorkspaceTabActivityContext } from "../native/v5-workspace-context";
import { appAtomRegistry } from "./atom-registry";
import { environmentPresentations } from "./presentation";
import { serverEnvironment } from "./server";
import { environmentSession, readEnvironmentScope, sessionHasScope } from "./session";

export interface EnvironmentUsageStatus {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly isPending: boolean;
  readonly isConnected: boolean;
  readonly canReadDiagnostics: boolean;
  /** Agents still waiting for a usage access answer that this session may save. */
  readonly accessRequests: readonly UsageAccessRequest[];
  readonly error: string | null;
  readonly summary: UsageSummary | null;
}

const usageByWindowAtom = Atom.family((windowKey: string) =>
  Atom.make((get): readonly EnvironmentUsageStatus[] => {
    const input = JSON.parse(windowKey) as UsageSummaryInput;
    const presentations = get(environmentPresentations.presentationsAtom);

    const statuses: EnvironmentUsageStatus[] = [];
    for (const [environmentId, presentation] of presentations) {
      const { phase } = presentation.connection;
      const sessionResult = get(environmentSession.sessionStateAtom(environmentId));
      const access = resolveUsageAccess(
        {
          connectionPhase: phase,
          session: AsyncResult.getOrElse(sessionResult, () => null),
          hasSessionError: sessionResult._tag === "Failure",
        },
        // English: the screen resolves it, and this atom outlives a language switch.
        mSource,
      );
      if (!access.canReadDiagnostics) {
        statuses.push({
          environmentId,
          label: presentation.entry.target.label,
          isConnected: phase === "connected",
          ...access,
          accessRequests: [],
          summary: null,
        });
        continue;
      }
      const result = get(
        serverEnvironment.usageSummary({
          environmentId,
          input: usageSummaryInput(
            input,
            get(serverEnvironment.usageModelFilterAtom(environmentId)),
          ),
        }),
      );
      const summary = AsyncResult.getOrElse(result, () => null);
      statuses.push({
        environmentId,
        label: presentation.entry.target.label,
        isPending: result.waiting,
        isConnected: phase === "connected",
        canReadDiagnostics: true,
        accessRequests:
          (summary?.accessRequests?.length ?? 0) === 0
            ? []
            : unansweredUsageAccessRequests({
                canAnswer: sessionHasScope(sessionResult, AuthProvidersManageScope),
                summary,
                config: get(serverEnvironment.configValueAtom(environmentId)),
              }),
        error:
          result._tag === "Failure"
            ? msg("This environment could not report usage.")
            : // a dropped connection never answers, so without an earlier answer it is not loading
              summary === null &&
                phase !== "connected" &&
                phase !== "connecting" &&
                phase !== "reconnecting"
              ? msg("This environment is not connected.")
              : null,
        summary,
      });
    }
    return statuses;
  }).pipe(Atom.withLabel(`mobile-usage:window:${windowKey}`)),
);

/** Every environment usage can come from, without asking any of them for usage. */
const usageEnvironmentsAtom = Atom.make((get): readonly EnvironmentUsageStatus[] =>
  [...get(environmentPresentations.presentationsAtom)].map(([environmentId, presentation]) => ({
    environmentId,
    label: presentation.entry.target.label,
    isPending: true,
    isConnected: presentation.connection.phase === "connected",
    canReadDiagnostics: false,
    accessRequests: [],
    error: null,
    summary: null,
  })),
).pipe(Atom.withLabel("mobile-usage:environments"));

function mergeAnswered(environments: readonly EnvironmentUsageStatus[]): MergedUsage {
  const answered: EnvironmentUsage[] = environments.flatMap(({ environmentId, label, summary }) =>
    summary === null ? [] : [{ environmentId, label, summary }],
  );
  return mergeUsage(answered, USAGE_CONTRACT_VERSION);
}

/** Whether these environments reported any usage at all, with no filter applied. */
export function hasReportedUsage(environments: readonly EnvironmentUsageStatus[]): boolean {
  return mergeAnswered(environments).records > 0;
}

function selectUsage(
  environments: readonly EnvironmentUsageStatus[],
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null,
  hiddenProviders: ReadonlySet<UsageProviderKind>,
) {
  const selected = withoutUsageProviders(
    selectedEnvironmentIds === null
      ? environments
      : environments.filter(({ environmentId }) => selectedEnvironmentIds.has(environmentId)),
    hiddenProviders,
  );
  return { environments: selected, merged: mergeAnswered(selected) };
}

const isAnswered = ({ summary }: EnvironmentUsageStatus) => summary !== null;

export interface UsageView {
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  /** What to draw: this window, or the last answered one while this one loads. Null before any. */
  readonly shown: {
    readonly window: UsageSummaryInput;
    readonly merged: MergedUsage;
    readonly isKept: boolean;
  } | null;
  readonly isPartial: boolean;
  /** No selected environment has usage to add up and none is still reading it. */
  readonly isUnavailable: boolean;
  readonly refresh: (input?: UsageSummaryInput) => Promise<void>;
}

export function useUsage(
  input: UsageSummaryInput,
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null,
  hiddenProviders: ReadonlySet<UsageProviderKind>,
  /** Off, it lists the environments without loading their usage. */
  load = true,
): UsageView {
  const windowKey = useMemo(
    () =>
      JSON.stringify({
        sinceDay: input.sinceDay,
        untilDay: input.untilDay,
        timeZone: input.timeZone,
        resolution: input.resolution,
        sinceTime: input.sinceTime,
        untilTime: input.untilTime,
      }),
    [
      input.sinceDay,
      input.untilDay,
      input.timeZone,
      input.resolution,
      input.sinceTime,
      input.untilTime,
    ],
  );
  const messages = useMessages();
  // Reads each environment's config, which every provider check rewrites; a retained, hidden
  // Usage tab holds its last value until shown.
  const markedEnvironments = useAtomValueWhileVisible(
    load ? usageByWindowAtom(windowKey) : usageEnvironmentsAtom,
    use(NativeWorkspaceTabActivityContext)?.active ?? true,
  );
  const environments = useMemo(
    () =>
      markedEnvironments.map((environment) =>
        environment.error === null
          ? environment
          : { ...environment, error: messages(environment.error) },
      ),
    [markedEnvironments, messages],
  );
  const current = useMemo(
    () => selectUsage(environments, selectedEnvironmentIds, hiddenProviders),
    [environments, selectedEnvironmentIds, hiddenProviders],
  );
  const selectedEnvironments = current.environments;

  const refresh = useCallback(
    (nextInput?: UsageSummaryInput) =>
      refreshUsage({
        registry: appAtomRegistry,
        server: serverEnvironment,
        presentations: environmentPresentations,

        environmentIds: selectedEnvironments
          .filter(
            (environment) =>
              environment.canReadDiagnostics &&
              readEnvironmentScope(environment.environmentId, AuthDiagnosticsReadScope),
          )
          .map(({ environmentId }) => environmentId),
        input: nextInput ?? (JSON.parse(windowKey) as UsageSummaryInput),
      }),
    [selectedEnvironments, windowKey],
  );

  const answeredCount = selectedEnvironments.filter(isAnswered).length;
  const stillReporting = selectedEnvironments.filter(
    (environment) => environment.summary === null && environment.error === null,
  ).length;
  const isPending = answeredCount === 0 && stillReporting > 0;

  // Kept unfiltered, so a filter changed while the next window loads still applies to it.
  const [kept, setKept] = useState<{
    readonly window: UsageSummaryInput;
    readonly environments: readonly EnvironmentUsageStatus[];
  } | null>(null);
  if (answeredCount > 0 && (kept?.environments !== markedEnvironments || kept.window !== input)) {
    setKept({ window: input, environments: markedEnvironments });
  }
  const keptUsage = useMemo(() => {
    if (!isPending || kept === null) return null;
    const selected = selectUsage(kept.environments, selectedEnvironmentIds, hiddenProviders);
    return selected.environments.some(isAnswered)
      ? { window: kept.window, merged: selected.merged, isKept: true }
      : null;
  }, [isPending, kept, selectedEnvironmentIds, hiddenProviders]);

  return {
    environments,
    selectedEnvironments,
    shown: isPending ? keptUsage : { window: input, merged: current.merged, isKept: false },
    isPartial: answeredCount > 0 && stillReporting > 0,
    // an answer from an incompatible version adds nothing, like no answer at all
    isUnavailable:
      selectedEnvironments.length > 0 &&
      stillReporting === 0 &&
      answeredCount === current.merged.contractMismatches.length,
    refresh,
  };
}

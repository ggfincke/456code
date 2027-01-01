// apps/web/src/fincke/FanOutLineupFields.tsx
// the lineup's rows, shared by the composer popover & Settings
import {
  canUncheckFanOutWorker,
  crossCheckLabel,
  fanOutAggressionHint,
  fanOutAggressionLabel,
  fanOutChecksOwnWork,
  fanOutRoleLabel,
  fanOutRoleReadiness,
  withFanOutWorker,
  withRankedModels,
} from "@456code/client-runtime/fan-out";
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import {
  FAN_OUT_AGGRESSION_LEVELS,
  FAN_OUT_RANKED_LIMIT,
  type FanOutCrossCheckMode,
  type FanOutLineup,
  type FanOutRole,
} from "@456code/contracts/fanOut";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { ProviderInstanceId } from "@456code/contracts/providerInstance";
import {
  mostlyFanOutModel,
  sameFanOutModel,
  withFanOutSplit,
  workingFanOutModels,
} from "@456code/shared/fanOut";
import { msg, T, useGT, useMessages } from "gt-react";
import type { ComponentType, ReactNode } from "react";

import { Switch } from "../components/ui/switch";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { cn } from "../lib/utils";
import { ComposerPanelRow } from "./ComposerPanel";
import {
  fanOutRankedModels,
  useFanOutLineupCatalog,
  useFanOutReadinessSource,
} from "./fanOutLineupCatalog";
import {
  FanOutPrimaryModel,
  FanOutProblemText,
  FanOutRankedModels,
} from "./FanOutLineupModelControls";
import { FanOutSplitControl } from "./FanOutSplitControl";

export interface FanOutLineupRowProps {
  /** The part of the lineup this row edits. */
  field: keyof FanOutLineup;
  title: string;
  description?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
}

/** Settings supplies its own row and picker look, so the composer never loads the settings layout. */
export interface FanOutLineupRankedStyle {
  Row: ComponentType<FanOutLineupRowProps>;
  triggerClassName: string;
}

const ROLES = ["workers", "crossCheck", "finalReview"] as const;

const CROSS_CHECK_CHOICES = ["off", "risky", "batched", "each"] as const;
const CROSS_CHECK_HINTS: Record<FanOutCrossCheckMode, string> = {
  risky: msg("Only units marked risky"),
  batched: msg("Finished units, a few at a time"),
  each: msg("Every unit on its own"),
};

export function FanOutLineupFields({
  lineup,
  onChange,
  environmentId,
  projectId = null,
  sharing,
  canWeight,
  crossCheckModes,
  showReviewSplit = true,
  ranked,
  canRemoveWorker,
  getModelDisabledReason,
}: {
  lineup: FanOutLineup;
  onChange: (lineup: FanOutLineup) => void;
  environmentId: EnvironmentId;
  projectId?: ProjectId | null;
  /** Workers can share the units. Without it only the first runs, and the rest are backups. */
  sharing: boolean;
  /** Each worker can have its own share, not only the even and mostly presets. */
  canWeight: boolean;
  /** The server picks which units to cross-check. Without it the check is only on or off. */
  crossCheckModes: boolean;
  showReviewSplit?: boolean;
  /** Edits each role's full ranked list instead of only its first model. */
  ranked?: FanOutLineupRankedStyle;
  canRemoveWorker?: (selection: ModelSelection) => boolean;
  /** Why a model cannot be added to a ranked list. */
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const catalog = useFanOutLineupCatalog(environmentId, projectId);
  const readinessSource = useFanOutReadinessSource(lineup, catalog.source);
  const Row = ranked?.Row ?? ComposerPanelRow;

  const fallbacks = (role: FanOutRole) => {
    const [next, ...rest] = fanOutRankedModels(lineup, role)
      .slice(1)
      .map((selection) => catalog.describe(selection).name);
    if (next === undefined) return null;
    const models = rest.reduce((list, model) => gt`${{ list }}, then ${{ model }}`, next);
    return gt`If out of usage: ${{ models }}`;
  };

  const withModels = (role: FanOutRole, models: ReadonlyArray<ModelSelection>) =>
    role === "workers" && !sharing
      ? { ...lineup, workers: models.slice(0, FAN_OUT_RANKED_LIMIT) }
      : withRankedModels(lineup, role, models);

  const working = workingFanOutModels(lineup);
  const roleRow = (role: FanOutRole) => {
    const roleLabel = fanOutRoleLabel(role, m);
    const stage = role === "workers" ? null : lineup[role];
    const shown = stage === null || stage.enabled;
    const checklist = role === "workers" && sharing;
    const shared = {
      catalog,
      environmentId,
      roleLabel,
      models: fanOutRankedModels(lineup, role),
    };
    const readiness = fanOutRoleReadiness(
      {
        ...readinessSource,
        lineup,
        sharing,
        nameOf: (selection) => catalog.describe(selection).shortName,
      },
      role,
      m,
    );
    const order = ranked || checklist ? readiness.rule : shown ? fallbacks(role) : null;
    const ownWork = role === "crossCheck" && fanOutChecksOwnWork(lineup);
    const picksMode = role === "crossCheck" && crossCheckModes;
    const mode = lineup.crossCheck.enabled ? (lineup.crossCheck.mode ?? "batched") : "off";
    const hint = picksMode && mode !== "off" ? m(CROSS_CHECK_HINTS[mode]) : null;
    const primaryModel =
      !ranked && shown && !checklist ? (
        <FanOutPrimaryModel
          {...shared}
          onChange={(selection) =>
            onChange(
              withModels(role, [
                selection,
                ...shared.models.filter((other) => !sameFanOutModel(other, selection)),
              ]),
            )
          }
        />
      ) : null;
    return (
      <Row
        key={role}
        field={role}
        title={roleLabel}
        description={
          hint || order || ownWork ? (
            <>
              {hint ? <span className="block">{hint}</span> : null}
              {order ? <span className="block">{order}</span> : null}
              {ownWork ? (
                <span className="block">
                  <T>Same model as a worker. A fresh agent checks it.</T>
                </span>
              ) : null}
            </>
          ) : null
        }
        control={
          <>
            {picksMode ? null : primaryModel}
            {picksMode ? (
              <ToggleGroup
                aria-label={roleLabel}
                className="max-w-full flex-wrap"
                value={[mode]}
                onValueChange={(values) => {
                  const next = CROSS_CHECK_CHOICES.find((choice) => choice === values[0]);
                  if (!next) return;
                  const { models } = lineup.crossCheck;
                  onChange({
                    ...lineup,
                    crossCheck:
                      next === "off"
                        ? { enabled: false, models }
                        : { enabled: true, models, mode: next },
                  });
                }}
              >
                {CROSS_CHECK_CHOICES.map((choice) => (
                  <Toggle key={choice} value={choice}>
                    {crossCheckLabel(choice, m)}
                  </Toggle>
                ))}
              </ToggleGroup>
            ) : stage ? (
              <Switch
                aria-label={roleLabel}
                checked={stage.enabled}
                onCheckedChange={(enabled) =>
                  onChange({ ...lineup, [role]: { ...stage, enabled } })
                }
              />
            ) : null}
          </>
        }
      >
        {picksMode && primaryModel ? <div className="flex justify-end">{primaryModel}</div> : null}
        {readiness.notice ? (
          <p
            role="status"
            className={cn(
              "text-xs wrap-anywhere",
              readiness.notice.tone === "warning"
                ? "text-warning-foreground"
                : "text-muted-foreground",
            )}
          >
            {readiness.notice.text}
          </p>
        ) : null}
        {primaryModel && readiness.models[0]?.problem ? (
          <FanOutProblemText
            environmentId={environmentId}
            problem={readiness.models[0].problem}
            urgent={readiness.models[0].urgent}
          />
        ) : null}
        {ranked || checklist ? (
          <FanOutRankedModels
            {...shared}
            readiness={readiness.models}
            {...(checklist
              ? {
                  checks: {
                    working: working.length,
                    canUncheck: canUncheckFanOutWorker(lineup),
                    onCheck: (selection: ModelSelection, works: boolean) =>
                      onChange(withFanOutWorker(lineup, selection, works)),
                  },
                  canRemove: canRemoveWorker,
                }
              : {})}
            settled={ranked && ((models) => fanOutRankedModels(withModels(role, models), role))}
            composerOwned={ranked === undefined}
            triggerClassName={ranked?.triggerClassName}
            getModelDisabledReason={getModelDisabledReason}
            onChange={(models) => onChange(withModels(role, models))}
          />
        ) : null}
        {checklist && working.length > 1 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-border/50 py-2 text-sm">
            <T context="how models share the units">Split</T>
            <FanOutSplitControl
              models={working}
              canWeight={canWeight}
              weights={lineup.sharing?.weights}
              blocked={
                readiness.staffing === "unknown"
                  ? []
                  : readiness.models
                      .filter(({ state }) => state === "blocked")
                      .map(({ selection }) => selection)
              }
              nameOf={(selection) => catalog.describe(selection).shortName}
              mostly={mostlyFanOutModel(lineup)}
              onChange={(mostly, weights) => onChange(withFanOutSplit(lineup, mostly, weights))}
            />
          </div>
        ) : null}
      </Row>
    );
  };

  const aggressionLabel = gt`Aggression`;
  const reviewSplitLabel = gt`Review split before launch`;
  return (
    <>
      <Row
        field="aggression"
        title={aggressionLabel}
        description={fanOutAggressionHint(lineup.aggression, m)}
        control={
          <ToggleGroup
            aria-label={aggressionLabel}
            className="max-w-full flex-wrap"
            value={[lineup.aggression]}
            onValueChange={(values) => {
              // pressing the current level again reports no value, which keeps it selected
              const aggression = FAN_OUT_AGGRESSION_LEVELS.find((level) => level === values[0]);
              if (aggression) onChange({ ...lineup, aggression });
            }}
          >
            {FAN_OUT_AGGRESSION_LEVELS.map((level) => (
              <Toggle key={level} value={level}>
                {fanOutAggressionLabel(level, m)}
              </Toggle>
            ))}
          </ToggleGroup>
        }
      />
      {ROLES.map(roleRow)}
      {showReviewSplit ? (
        <Row
          field="reviewSplit"
          title={reviewSplitLabel}
          control={
            <Switch
              aria-label={reviewSplitLabel}
              checked={lineup.reviewSplit}
              onCheckedChange={(reviewSplit) => onChange({ ...lineup, reviewSplit })}
            />
          }
        />
      ) : null}
    </>
  );
}

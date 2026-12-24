// apps/web/src/fincke/FanOutLineupFields.tsx
// the lineup's rows, shared by the composer popover & Settings
import {
  fanOutAggressionHint,
  fanOutAggressionLabel,
  fanOutChecksOwnWork,
  fanOutRoleLabel,
  withPrimaryModel,
  withRankedModels,
} from "@t3tools/client-runtime/fan-out";
import {
  FAN_OUT_AGGRESSION_LEVELS,
  type EnvironmentId,
  type FanOutLineup,
  type FanOutRole,
  type ProjectId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import type { ComponentType, ReactNode } from "react";

import { Switch } from "../components/ui/switch";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { fanOutRankedModels, useFanOutLineupCatalog } from "./fanOutLineupCatalog";
import { FanOutPrimaryModel, FanOutRankedModels } from "./FanOutLineupModelControls";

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

export function FanOutLineupFields({
  lineup,
  onChange,
  environmentId,
  projectId = null,
  showReviewSplit = true,
  ranked,
  getModelDisabledReason,
}: {
  lineup: FanOutLineup;
  onChange: (lineup: FanOutLineup) => void;
  environmentId: EnvironmentId;
  projectId?: ProjectId | null;
  showReviewSplit?: boolean;
  /** Edits each role's full ranked list instead of only its first model. */
  ranked?: FanOutLineupRankedStyle;
  /** Why a model cannot be added to a ranked list. */
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const catalog = useFanOutLineupCatalog(environmentId, projectId);
  const Row = ranked?.Row ?? PopoverRow;

  const fallbacks = (role: FanOutRole) => {
    const [next, ...rest] = fanOutRankedModels(lineup, role)
      .slice(1)
      .map((selection) => catalog.describe(selection).name);
    if (next === undefined) return null;
    const models = rest.reduce((list, model) => gt`${{ list }}, then ${{ model }}`, next);
    return gt`If out of usage: ${{ models }}`;
  };

  const roleRow = (role: FanOutRole) => {
    const roleLabel = fanOutRoleLabel(role, m);
    const stage = role === "workers" ? null : lineup[role];
    const shown = stage === null || stage.enabled;
    const shared = {
      catalog,
      environmentId,
      roleLabel,
      models: fanOutRankedModels(lineup, role),
    };
    const order = ranked
      ? role === "workers"
        ? gt`The first model runs. The others take over in order when it is out of usage.`
        : null
      : shown
        ? fallbacks(role)
        : null;
    const ownWork = role === "crossCheck" && fanOutChecksOwnWork(lineup);
    return (
      <Row
        key={role}
        field={role}
        title={roleLabel}
        description={
          order || ownWork ? (
            <>
              {order ? <span className="block">{order}</span> : null}
              {ownWork ? (
                <span className="block">
                  <T>Same model as the workers. A fresh agent checks it.</T>
                </span>
              ) : null}
            </>
          ) : null
        }
        control={
          <>
            {!ranked && shown ? (
              <FanOutPrimaryModel
                {...shared}
                onChange={(selection) => onChange(withPrimaryModel(lineup, role, selection))}
              />
            ) : null}
            {stage ? (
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
        {ranked ? (
          <FanOutRankedModels
            {...shared}
            triggerClassName={ranked.triggerClassName}
            getModelDisabledReason={getModelDisabledReason}
            onChange={(models) => onChange(withRankedModels(lineup, role, models))}
          />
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

function PopoverRow({ title, description, control }: FanOutLineupRowProps) {
  return (
    <div className="space-y-1 px-3 py-2.5">
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm">{title}</span>
        <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          {control}
        </div>
      </div>
      {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
    </div>
  );
}

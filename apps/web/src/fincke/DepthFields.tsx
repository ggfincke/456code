// apps/web/src/fincke/DepthFields.tsx
// the depth rows, shared by the composer card & Settings
import { depthHint, depthLabel, testingLabel, timingLabel } from "@456code/client-runtime/fan-out";
import { DepthPolicy } from "@456code/contracts/fanOut";
import { useGT, useMessages } from "gt-react";
import type { ComponentType, ReactNode } from "react";

import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { ComposerPanelRow } from "./ComposerPanel";

export interface DepthRowProps {
  field: keyof DepthPolicy;
  title: string;
  description: string;
  control: ReactNode;
}

export function DepthFields({
  policy,
  onChange,
  Row = ComposerPanelRow,
}: {
  policy: DepthPolicy;
  onChange: (policy: DepthPolicy) => void;
  Row?: ComponentType<DepthRowProps>;
}) {
  const gt = useGT();
  const m = useMessages();
  const investigationTitle = gt`Investigation`;
  const testingTitle = gt`Testing`;
  const timingTitle = gt({ context: "when an agent runs its tests" })`When`;
  return (
    <>
      <Row
        field="investigation"
        title={investigationTitle}
        description={depthHint(policy, "investigation", m)}
        control={
          <LevelToggle
            title={investigationTitle}
            levels={DepthPolicy.fields.investigation.literals}
            value={policy.investigation}
            label={(level) => depthLabel(level, m)}
            onPick={(investigation) => onChange({ ...policy, investigation })}
          />
        }
      />
      <Row
        field="testing"
        title={testingTitle}
        description={depthHint(policy, "testing", m)}
        control={
          <LevelToggle
            title={testingTitle}
            levels={DepthPolicy.fields.testing.literals}
            value={policy.testing}
            label={(level) => testingLabel(level, m)}
            onPick={(testing) => onChange({ ...policy, testing })}
          />
        }
      />
      {policy.testing === "none" ? null : (
        <Row
          field="timing"
          title={timingTitle}
          description={depthHint(policy, "timing", m)}
          control={
            <LevelToggle
              title={timingTitle}
              levels={DepthPolicy.fields.timing.literals}
              value={policy.timing}
              label={(level) => timingLabel(level, m)}
              onPick={(timing) => onChange({ ...policy, timing })}
            />
          }
        />
      )}
    </>
  );
}

function LevelToggle<Level extends string>({
  title,
  levels,
  value,
  label,
  onPick,
}: {
  title: string;
  levels: ReadonlyArray<Level>;
  value: Level;
  label: (level: Level) => string;
  onPick: (level: Level) => void;
}) {
  return (
    <ToggleGroup
      aria-label={title}
      className="max-w-full flex-wrap"
      value={[value]}
      onValueChange={(values) => {
        // pressing the current level again reports no value, which keeps it selected
        const next = levels.find((level) => level === values[0]);
        if (next) onPick(next);
      }}
    >
      {levels.map((level) => (
        <Toggle key={level} value={level}>
          {label(level)}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

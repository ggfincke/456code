// apps/web/src/fincke/FanOutMessageChip.tsx
// the `$fan-out` chip on a sent message, naming the level & models it asked for
import { useAtomValue } from "@effect/atom-react";
import { fanOutAggressionLabel, fanOutRoleLabel } from "@t3tools/client-runtime/fan-out";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { FanOutContextRecord } from "@t3tools/contracts/composerContext";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { backupFanOutModels, mostlyFanOutModel, workingFanOutModels } from "@t3tools/shared/fanOut";
import { useGT, useMessages } from "gt-react";

import { ContextChip, ContextChipLabel } from "../components/ContextChip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { deriveProviderInstanceEntries } from "../providerInstances";
import { providersIgnoringCheckedAtAtom } from "../state/server";
import { describeFanOutModel } from "./fanOutModel";

export function FanOutMessageChip(props: {
  record: Pick<FanOutContextRecord, "label" | "lineup">;
  environmentId: EnvironmentId;
  copyMarkdown?: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { label, lineup } = props.record;
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(props.environmentId));
  const entries = deriveProviderInstanceEntries(providers);
  const level = fanOutAggressionLabel(lineup.aggression, m);
  const names = (models: ReadonlyArray<ModelSelection>) =>
    models
      .map((selection) => {
        const { name, effort } = describeFanOutModel(selection, entries);
        return effort ? `${name} ${effort}` : name;
      })
      .join(", ");
  const stage = (role: "workers" | "crossCheck" | "finalReview", models: string) =>
    `${fanOutRoleLabel(role, m)}: ${models || gt({ context: "a review stage that is off" })`off`}`;
  const review = (role: "crossCheck" | "finalReview") =>
    stage(role, lineup[role].enabled ? names(lineup[role].models) : "");
  const working = workingFanOutModels(lineup);
  const mostly = mostlyFanOutModel(lineup);
  const backups = names(backupFanOutModels(lineup));
  const lines = [
    stage("workers", names(working)),
    working.length < 2
      ? null
      : mostly === null
        ? gt`Split: even`
        : gt`Split: mostly ${{ model: describeFanOutModel(mostly, entries).name }}`,
    backups ? gt`Backups: ${{ models: backups }}` : null,
    review("crossCheck"),
    review("finalReview"),
  ].filter((line) => line !== null);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ContextChip
            kind="fanout"
            tabIndex={0}
            aria-label={[label, level, ...lines].join(". ")}
            data-markdown-copy={props.copyMarkdown}
          >
            <ContextChipLabel>{`${label} · ${level}`}</ContextChipLabel>
          </ContextChip>
        }
      />
      <TooltipPopup side="top">
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </TooltipPopup>
    </Tooltip>
  );
}

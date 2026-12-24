// apps/web/src/fincke/FanOutMessageChip.tsx
// the `$fan-out` chip on a sent message, naming the level & models it asked for
import { useAtomValue } from "@effect/atom-react";
import { fanOutAggressionLabel, fanOutRoleLabel } from "@t3tools/client-runtime/fan-out";
import type { EnvironmentId, FanOutContextRecord, FanOutRole } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";

import { ContextChip, ContextChipLabel } from "../components/ContextChip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { deriveProviderInstanceEntries } from "../providerInstances";
import { providersIgnoringCheckedAtAtom } from "../state/server";
import { describeFanOutModel } from "./fanOutModel";

const ROLES: ReadonlyArray<FanOutRole> = ["workers", "crossCheck", "finalReview"];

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
  const stages = ROLES.map((role) => {
    const stage = role === "workers" ? { enabled: true, models: lineup.workers } : lineup[role];
    const models = stage.models
      .map((selection) => {
        const { name, effort } = describeFanOutModel(selection, entries);
        return effort ? `${name} ${effort}` : name;
      })
      .join(", ");
    return {
      role,
      text: `${fanOutRoleLabel(role, m)}: ${
        stage.enabled && models ? models : gt({ context: "a review stage that is off" })`off`
      }`,
    };
  });
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ContextChip
            kind="fanout"
            tabIndex={0}
            aria-label={[label, level, ...stages.map((stage) => stage.text)].join(". ")}
            data-markdown-copy={props.copyMarkdown}
          >
            <ContextChipLabel>{`${label} · ${level}`}</ContextChipLabel>
          </ContextChip>
        }
      />
      <TooltipPopup side="top">
        {stages.map((stage) => (
          <p key={stage.role}>{stage.text}</p>
        ))}
      </TooltipPopup>
    </Tooltip>
  );
}

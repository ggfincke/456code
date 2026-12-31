// apps/web/src/fincke/ConsultationChip.tsx
// the `/consult` or `/debate` chip on a consultation's message, naming the models it asked
import type { ConsultationContextRecord } from "@456code/contracts/composerContext";
import { useGT } from "gt-react";

import { ContextChip, ContextChipLabel } from "../components/ContextChip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";

export function ConsultationChip(props: {
  record: Pick<ConsultationContextRecord, "label" | "mode" | "participants">;
  copyMarkdown?: string;
}) {
  const gt = useGT();
  const models = props.record.participants.map((participant) => participant.model).join(", ");
  const description =
    props.record.mode === "continue"
      ? gt`Continues the debate in this thread`
      : props.record.mode === "debate"
        ? gt`Debate with ${{ models }}`
        : gt`Consulted ${{ models }}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ContextChip
            kind="consultation"
            tabIndex={0}
            aria-label={`${props.record.label}. ${description}`}
            data-markdown-copy={props.copyMarkdown}
          >
            <ContextChipLabel>{props.record.label}</ContextChipLabel>
          </ContextChip>
        }
      />
      <TooltipPopup side="top">{description}</TooltipPopup>
    </Tooltip>
  );
}

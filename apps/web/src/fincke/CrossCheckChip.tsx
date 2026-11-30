// apps/web/src/fincke/CrossCheckChip.tsx
// the `/crosscheck` chip on a cross-check's first message, naming what is being checked
import type { CrossCheckContextRecord } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { ContextChip, ContextChipLabel } from "../components/ContextChip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";

export function CrossCheckChip(props: {
  record: Pick<CrossCheckContextRecord, "label" | "title" | "model">;
  copyMarkdown?: string;
}) {
  const gt = useGT();
  const description = gt("Cross-checks {title}, done by {model}", {
    title: props.record.title,
    model: props.record.model,
  });
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ContextChip
            kind="crosscheck"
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

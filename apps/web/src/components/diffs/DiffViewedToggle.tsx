// apps/web/src/components/diffs/DiffViewedToggle.tsx
// shared viewed checkbox rendered in diff file headers

import { T, useGT } from "gt-react";

import { Checkbox } from "~/components/ui/checkbox";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

interface DiffViewedToggleProps {
  readonly fileKey: string;
  readonly viewed: boolean;
  readonly stale?: boolean;
  readonly onViewedChange: (fileKey: string, viewed: boolean, extendRange: boolean) => void;
}

export function DiffViewedToggle({
  fileKey,
  viewed,
  stale = false,
  onViewedChange,
}: DiffViewedToggleProps) {
  const gt = useGT();
  return (
    <label
      data-viewed-toggle=""
      className="flex h-8 w-18 shrink-0 cursor-pointer select-none items-center gap-1.5 text-2xs text-muted-foreground"
      onClick={(event) => event.stopPropagation()}
    >
      <Checkbox
        aria-label={
          stale
            ? gt({ context: "file changed since viewed" })`Changed`
            : gt({ context: "file marked as viewed" })`Viewed`
        }
        checked={viewed}
        onCheckedChange={(next, details) =>
          onViewedChange(
            fileKey,
            next === true,
            "shiftKey" in details.event && details.event.shiftKey === true,
          )
        }
      />
      {stale ? (
        <SharedTooltipTrigger
          render={<span className="text-warning-foreground" />}
          label={
            <>
              <T>This file has been pushed to since you marked it viewed.</T>
            </>
          }
          side="bottom"
        >
          <T context="file changed since viewed">Changed</T>
        </SharedTooltipTrigger>
      ) : (
        <span className="@max-xs:hidden">
          <T context="file marked as viewed">Viewed</T>
        </span>
      )}
    </label>
  );
}

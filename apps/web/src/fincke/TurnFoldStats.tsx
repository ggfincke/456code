// apps/web/src/fincke/TurnFoldStats.tsx
// what a finished turn changed, ran and failed, beside how long it worked

import type { TurnStats } from "@456code/client-runtime/work-log/turn-stats";
import { part, plural, useGT } from "gt-react";

import { useDiffTotalFormat } from "~/components/chat/DiffStatLabel";

export function TurnFoldStats({ stats }: { readonly stats: TurnStats }) {
  const gt = useGT();
  const format = useDiffTotalFormat();
  const { count: fileCount = 0, additions = 0, deletions = 0 } = stats.changes ?? {};
  const toolCount = stats.toolCount ?? 0;
  const failedCount = stats.failedCount ?? 0;
  if (fileCount + additions + deletions + toolCount + failedCount === 0) return null;
  return (
    <span
      className="flex min-w-0 flex-wrap items-center gap-x-3 px-1 text-sm leading-relaxed text-muted-foreground tabular-nums"
      data-turn-stats
    >
      {additions + deletions > 0 ? (
        <span
          role="group"
          aria-label={gt`${{ additions }} additions, ${{ deletions }} deletions`}
          className="inline-flex gap-1.5 font-mono"
        >
          {additions > 0 ? (
            <span aria-hidden className="text-diff-addition-foreground">
              +{format(additions)}
            </span>
          ) : null}
          {deletions > 0 ? (
            <span aria-hidden className="text-diff-deletion-foreground">
              -{format(deletions)}
            </span>
          ) : null}
        </span>
      ) : null}
      {fileCount > 0 ? (
        <span>{gt`${plural({ count: fileCount }, { one: part`${{ count: fileCount }} file`, other: part`${{ count: fileCount }} files` })}`}</span>
      ) : null}
      {toolCount > 0 ? (
        <span>{gt`${plural({ count: toolCount }, { one: part`${{ count: toolCount }} tool`, other: part`${{ count: toolCount }} tools` })}`}</span>
      ) : null}
      {failedCount > 0 ? (
        <span className="text-destructive-foreground">{gt`${{ count: failedCount }} failed`}</span>
      ) : null}
    </span>
  );
}

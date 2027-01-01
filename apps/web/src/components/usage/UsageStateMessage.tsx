// apps/web/src/components/usage/UsageStateMessage.tsx
// says why a usage section has nothing to show, with a way back when filters are the reason
import { T } from "gt-react";
import type { ReactNode } from "react";

import { Button } from "../ui/button";

export function UsageStateMessage({
  title,
  children,
  onClearFilters,
}: {
  readonly title: string;
  readonly children?: ReactNode;
  /** Given only when clearing the filters would bring something back. */
  readonly onClearFilters?: (() => void) | undefined;
}) {
  return (
    <div role="status" className="flex flex-col items-start gap-2 py-2 text-sm">
      <p className="font-medium text-foreground">{title}</p>
      {children ? (
        <div className="flex max-w-prose flex-col gap-1 text-muted-foreground">{children}</div>
      ) : null}
      {onClearFilters ? (
        <Button size="sm" variant="outline" onClick={onClearFilters}>
          <T>Clear filters</T>
        </Button>
      ) : null}
    </div>
  );
}

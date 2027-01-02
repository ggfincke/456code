import { T } from "gt-react";
import { ClipboardListIcon } from "lucide-react";
import { memo } from "react";
import { STATUS_COLOR } from "../Sidebar.logic";
import { ComposerBanner } from "./ComposerBanner";

export const ComposerPlanFollowUpBanner = memo(function ComposerPlanFollowUpBanner({
  planTitle,
}: {
  planTitle: string | null;
}) {
  return (
    <ComposerBanner.Row>
      <ComposerBanner.Icon className={STATUS_COLOR.plan}>
        <ClipboardListIcon />
      </ComposerBanner.Icon>
      <ComposerBanner.Content>
        <span className="shrink-0 font-medium text-muted-foreground">
          <T>Plan ready</T>
        </span>
        {planTitle ? (
          <span className="min-w-0 flex-1 truncate text-foreground/85">{planTitle}</span>
        ) : null}
      </ComposerBanner.Content>
    </ComposerBanner.Row>
  );
});

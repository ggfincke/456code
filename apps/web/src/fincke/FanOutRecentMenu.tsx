// apps/web/src/fincke/FanOutRecentMenu.tsx
// the clock in the lineup popover, listing the model sets recent fan-outs were sent with
import { fanOutRecentRows } from "@t3tools/client-runtime/fan-out";
import type { FanOutModelSet } from "@t3tools/contracts/fanOut";
import { workingFanOutModels } from "@t3tools/shared/fanOut";
import { T, useGT, useMessages } from "gt-react";
import { ClockIcon } from "lucide-react";

import { composerFloatingLayerProps } from "../components/chat/composerEventScope";
import { Button } from "../components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from "../components/ui/menu";
import type { FanOutLineupCatalog } from "./fanOutLineupCatalog";
import { FanOutModelIcon } from "./FanOutLineupModelControls";

export function FanOutRecentMenu({
  recent,
  catalog,
  onPick,
}: {
  recent: ReadonlyArray<FanOutModelSet>;
  catalog: FanOutLineupCatalog;
  onPick: (set: FanOutModelSet) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const rows = fanOutRecentRows(
    recent,
    (selection) => catalog.describe(selection).nameWithEffort,
    m,
  );
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="icon-xs" variant="ghost-muted" aria-label={gt`Recent lineups`} />}
      >
        <ClockIcon />
      </MenuTrigger>
      <MenuPopup {...composerFloatingLayerProps} align="end" width="content" className="max-w-90">
        <MenuGroup>
          <MenuGroupLabel>
            <T context="fan-out lineups sent lately">Recent</T>
          </MenuGroupLabel>
          {rows.map(({ set, label, detail }) => (
            <MenuItem key={JSON.stringify(set)} onClick={() => onPick(set)}>
              <span className="flex shrink-0 items-center gap-1">
                {workingFanOutModels(set)
                  .map(catalog.describe)
                  .map(({ entry, slug }) => (
                    <FanOutModelIcon key={`${entry?.instanceId}:${slug}`} entry={entry} />
                  ))}
              </span>
              <span className="min-w-0 whitespace-normal wrap-break-word">
                {label}
                {detail ? (
                  <span className="block text-xs text-muted-foreground">{detail}</span>
                ) : null}
              </span>
            </MenuItem>
          ))}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

// apps/web/src/fincke/SidebarViewToggle.tsx
// search-row button that flips the sidebar between the projects & activity views
import "./sidebarTokens.css";
import { useAtomValue } from "@effect/atom-react";
import { BellIcon } from "lucide-react";
import { useEffect } from "react";

import { SidebarHeaderIconButton } from "../components/sidebar/SidebarThreadHeader";
import { useLegacySidebarEnabled } from "../hooks/useSettings";
import { shortcutLabelForCommand } from "../keybindings";
import { primaryServerKeybindingsAtom } from "../state/server";
import { toggleSidebarView } from "./sidebarView";

// a bell that stays pressed while activity shows. it sits in the same slot of both views'
// search rows, so it stays under the pointer after a flip
export function SidebarViewToggle() {
  const projectsView = useLegacySidebarEnabled();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcutLabel = shortcutLabelForCommand(keybindings, "sidebar.toggleView") ?? null;
  const action = projectsView ? "Switch to Activity view" : "Switch to Projects view";

  // a focused desktop preview page forwards the chord as a menu action
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the desktop bridge's menu actions for the button's lifetime
  useEffect(
    () =>
      window.desktopBridge?.onMenuAction((action) => {
        if (action === "sidebar.toggleView") void toggleSidebarView();
      }),
    [],
  );

  return (
    <SidebarHeaderIconButton
      label="Activity view"
      tooltip={shortcutLabel ? `${action} (${shortcutLabel})` : action}
      aria-pressed={!projectsView}
      data-active={!projectsView}
      onClick={() => void toggleSidebarView()}
    >
      {/* important, because the button's own icon colors are more specific */}
      <BellIcon
        aria-hidden
        className={projectsView ? undefined : "not-forced-colors:text-(--fincke-sidebar-accent)!"}
      />
    </SidebarHeaderIconButton>
  );
}

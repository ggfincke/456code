// apps/mobile/src/features/threads/ThreadInspectorHandover.tsx
// keeps the thread's inspector reachable where the window has no column for it
import { useNavigation } from "@react-navigation/native";
import { useEffect, useEffectEvent, useRef } from "react";

import { useHardwareKeyboardCommand } from "../keyboard/hardwareKeyboardCommands";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";

/**
 * Where the window has no column for the inspector: opens Files in the sheet from the keyboard and
 * the command palette, and moves an open column into the sheet when the Duo folds.
 */
export function ThreadInspectorHandover(props: {
  readonly mode: ThreadInspectorMode | null;
  readonly onOpenFiles: (() => void) | null;
}) {
  const navigation = useNavigation();
  const { layout, showInspector } = useAdaptiveWorkspaceLayout();
  const { fileInspector, panes } = useWorkspacePaneState();
  useHardwareKeyboardCommand("files", () => {
    if (fileInspector.supported || props.onOpenFiles === null || !navigation.isFocused()) {
      return false;
    }
    props.onOpenFiles();
    return true;
  });
  const columnWasOpen = useRef(false);
  const moveToSheet = useEffectEvent(() => {
    if (props.mode !== null && navigation.isFocused()) showInspector();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the Duo's hinge, which takes the inspector's column away
  useEffect(() => {
    if (fileInspector.supported) {
      // a fold may report the closed hinge first, & the column still has to follow it
      if (layout.isOpenDuo) columnWasOpen.current = panes.auxiliaryPaneVisible;
    } else if (columnWasOpen.current) {
      columnWasOpen.current = false;
      moveToSheet();
    }
  }, [fileInspector.supported, layout.isOpenDuo, panes.auxiliaryPaneVisible]);
  return null;
}

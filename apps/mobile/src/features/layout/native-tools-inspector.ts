// apps/mobile/src/features/layout/native-tools-inspector.ts
// where an inspector tool is shown & how it leaves for its full screen
import { use } from "react";

import { useWorkspacePaneState } from "./adaptive-workspace-context";
import { InspectorSheetContext } from "./workspace-inspector-sheet";

export interface NativeToolsInspector {
  /** "column" keeps the chat in view beside the tool; "sheet" covers it. */
  readonly placement: "column" | "sheet";
  /** False while the column is hidden, which keeps its panes mounted. */
  readonly open: boolean;
  /** Runs `go` once nothing of the inspector can race the route it opens. */
  readonly leave: (go: () => void) => void;
}

/** For a pane inside the inspector. The same pane moves between both placements on a fold. */
export function useNativeToolsInspector(): NativeToolsInspector {
  const closeSheet = use(InspectorSheetContext);
  const { panes } = useWorkspacePaneState();
  return {
    placement: closeSheet === null ? "column" : "sheet",
    open: closeSheet !== null || panes.auxiliaryPaneVisible,
    leave: (go) => {
      if (closeSheet === null) go();
      else closeSheet(go);
    },
  };
}

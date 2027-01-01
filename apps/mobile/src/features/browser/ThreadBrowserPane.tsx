// apps/mobile/src/features/browser/ThreadBrowserPane.tsx
// the thread's browser tabs as one tool of the inspector
import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { use, type ReactNode } from "react";

import { AppBar } from "../../components/ui/AppBar";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetPane } from "../../components/ui/SheetPane";
import { useWorkspacePaneState } from "../layout/AdaptiveWorkspaceLayout";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import { BrowserPreviewBody } from "./BrowserPreviewBody";

export function ThreadBrowserPane(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** False while another tab of the inspector is in front; the pane stays mounted. */
  readonly active: boolean;
}): ReactNode {
  const { environmentId, threadId } = props;
  const gt = useGT();
  const focused = useIsFocused();
  const { panes } = useWorkspacePaneState();
  const closeInspectorSheet = use(InspectorSheetContext);
  // a closed inspector column keeps its panes mounted; the sheet unmounts them
  const open = panes.auxiliaryPaneVisible || closeInspectorSheet !== null;
  return (
    <SheetPane surface="screen">
      <AppBar title={gt({ context: "screen title" })`Browser`} />
      <ScreenContent>
        <BrowserPreviewBody
          key={`${environmentId}:${threadId}`}
          environmentId={environmentId}
          threadId={threadId}
          initialTabId={null}
          visible={props.active && open && focused}
        />
      </ScreenContent>
    </SheetPane>
  );
}

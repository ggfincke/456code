// apps/mobile/src/features/terminal/ThreadTerminalPane.tsx
// the thread's terminals as a tab of the inspector
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import { AuthTerminalOperateScope, AuthTerminalReadScope } from "@456code/contracts/auth";
import { useGT } from "gt-react-native";
import { use, useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetPane } from "../../components/ui/SheetPane";
import { useContentBottomInset, useContentTopInset } from "../../components/ui/useBarInset";
import { uuidv4 } from "../../lib/uuid";
import { readEnvironmentScope } from "../../state/session";
import { useKnownTerminalSessions } from "../../state/use-terminal-session";
import { useSelectedThreadWorktreePath } from "../../state/use-thread-detail";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useWorkspacePaneState } from "../layout/AdaptiveWorkspaceLayout";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import {
  buildTerminalMenuSessions,
  nextOpenTerminalId,
  resolveTerminalPaneSelection,
  type TerminalPaneSelection,
} from "./terminalMenu";
import {
  TerminalSessionsNotice,
  ThreadTerminal,
  useTerminalAccess,
  useTerminalAccessNotice,
} from "./ThreadTerminalRouteScreen";

const NOTHING_CHOSEN: TerminalPaneSelection = { terminalId: null, started: false, endedId: null };

interface ThreadTerminalPaneProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** False while another tab of the inspector is in front; the pane stays mounted. */
  readonly active: boolean;
}

export function ThreadTerminalPane(props: ThreadTerminalPaneProps): ReactNode {
  return <ThreadTerminals key={`${props.environmentId}:${props.threadId}`} {...props} />;
}

function ThreadTerminals(props: ThreadTerminalPaneProps) {
  const { environmentId, threadId } = props;
  const gt = useGT();
  const { panes } = useWorkspacePaneState();
  const closeInspectorSheet = use(InspectorSheetContext);
  // the column keeps its panes mounted while it is hidden
  const active = props.active && (panes.auxiliaryPaneVisible || closeInspectorSheet !== null);
  const { selectedThread, selectedThreadProject, selectedEnvironmentConnection } =
    useThreadSelection();
  const threadDetailWorktreePath = useSelectedThreadWorktreePath();
  const environmentLabel = selectedEnvironmentConnection?.environmentLabel ?? null;
  const access = useTerminalAccess(environmentId);
  const { isEnvironmentReady, notice } = useTerminalAccessNotice({
    environmentId,
    environmentLabel,
    access,
  });
  const knownSessions = useKnownTerminalSessions({ environmentId, threadId });
  const [chosen, setChosen] = useState(NOTHING_CHOSEN);
  const { selection, shownId } = resolveTerminalPaneSelection(chosen, {
    sessions: knownSessions.sessions,
    canOperate: access.canOperate,
    attached: active && isEnvironmentReady,
  });
  if (selection !== chosen) setChosen(selection);

  const startTerminal = (terminalId: string) =>
    setChosen({ terminalId, started: true, endedId: null });
  const handleStart = () => {
    if (!readEnvironmentScope(environmentId, AuthTerminalOperateScope)) return;
    const listed = buildTerminalMenuSessions({
      knownSessions: knownSessions.sessions ?? [],
      workspaceRoot: null,
    });
    startTerminal(
      nextOpenTerminalId({
        listedTerminalIds: listed.map((session) => session.terminalId),
        ...(knownSessions.sessions === null ||
        !readEnvironmentScope(environmentId, AuthTerminalReadScope)
          ? { uniqueSuffix: uuidv4() }
          : {}),
      }),
    );
  };

  if (selectedThread && selectedThreadProject?.workspaceRoot && shownId !== null) {
    return (
      <SheetPane surface="screen">
        <ThreadTerminal
          key={`${shownId}:${selection.started ? "started" : "existing"}`}
          presentation="inspector"
          besideChat={closeInspectorSheet === null}
          active={active}
          opensShell={selection.started}
          thread={selectedThread}
          project={selectedThreadProject}
          threadDetailWorktreePath={threadDetailWorktreePath}
          environmentLabel={environmentLabel}
          terminalId={shownId}
          hasExplicitTerminalId
          access={access}
          knownSessions={knownSessions}
          pendingLaunch={null}
          onExit={() => setChosen({ terminalId: shownId, started: false, endedId: shownId })}
          onSelectTerminal={(terminalId) =>
            setChosen((current) => ({ ...current, terminalId, started: false }))
          }
          onOpenNewTerminal={startTerminal}
          // the draft is behind the sheet; a column leaves it in view
          onOutputAttached={() => closeInspectorSheet?.()}
        />
      </SheetPane>
    );
  }
  return (
    <SheetPane surface="screen">
      <AppBar title={gt({ context: "screen title" })`Terminal`} />
      <ScreenContent>
        <NoTerminalBody>
          {!selectedThread || !selectedThreadProject?.workspaceRoot ? (
            <EmptyState
              variant="plain"
              title={gt`Terminal unavailable`}
              detail={gt`This thread does not have a workspace root yet, so there is nowhere to open a shell.`}
            />
          ) : notice !== null ? (
            notice
          ) : access.canRead && knownSessions.sessions === null ? (
            <TerminalSessionsNotice error={knownSessions.error} />
          ) : access.canOperate ? (
            <EmptyState
              variant="plain"
              title={gt`No terminal sessions`}
              detail={gt`Open one to run commands in this thread’s folder.`}
              actionLabel={gt`Open new terminal`}
              onAction={handleStart}
            />
          ) : (
            <EmptyState
              variant="plain"
              title={gt`No terminal sessions`}
              detail={gt`Existing terminals will appear here when another client opens one.`}
            />
          )}
        </NoTerminalBody>
      </ScreenContent>
    </SheetPane>
  );
}

function NoTerminalBody(props: { readonly children: ReactNode }) {
  const paddingTop = useContentTopInset();
  const paddingBottom = useContentBottomInset();
  return (
    <View className="flex-1 justify-center" style={{ paddingTop, paddingBottom }}>
      {props.children}
    </View>
  );
}

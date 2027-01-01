import { uuidv4 } from "../../lib/uuid";
import * as Dialog from "../../components/ui/Dialog";
import { useNavigation } from "@react-navigation/native";
import { atomCommandFailureMessage } from "@456code/client-runtime/state/runtime";
import { vcsActionLabelText } from "@456code/client-runtime/state/vcs";
import { useGT, useMessages } from "gt-react-native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AuthFilesystemReadScope, AuthSourceControlWriteScope } from "@456code/contracts/auth";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@456code/client-runtime/state/shell";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsActionManager, vcsEnvironment } from "../../state/vcs";
import { useVcsActionState } from "../../state/use-vcs-action-state";
import { ThreadHeader } from "./ThreadHeader";

export function DraftThreadHeader(props: {
  readonly thread: EnvironmentThreadShell;
  readonly project: EnvironmentProject;
  readonly cwd: string | null;
  readonly awaitsNewWorktree?: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const environmentId = props.thread.environmentId;
  const canReadFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const canWriteGit = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const gitCwd = props.awaitsNewWorktree ? null : props.cwd;
  const status = useEnvironmentQuery(
    gitCwd ? vcsEnvironment.status({ environmentId, input: { cwd: gitCwd } }) : null,
  );
  const target = { environmentId, cwd: gitCwd };
  const progress = useVcsActionState(target);
  const runAction = useAtomCommand(vcsActionManager.runStackedAction(target), {
    reportFailure: false,
  });
  const pull = useAtomCommand(vcsEnvironment.pull, { reportFailure: false });
  const openFiles = () => {
    if (!props.cwd || !canReadFiles) return;
    navigation.navigate("NewTaskFiles", {
      environmentId,
      cwd: props.cwd,
      projectName: props.project.title,
    });
  };
  const requiresThread = () =>
    Dialog.alert(gt`Available after the first message`, gt`This action needs a saved thread.`);
  return (
    <ThreadHeader
      draft
      title={gt`New thread`}
      subtitle=""
      hasThreadCwd={props.cwd !== null}
      cwd={props.cwd}
      inspectorMode={null}
      onOpenFilesInspector={openFiles}
      gitControls={{
        environmentId,
        threadId: props.thread.id,
        hasThread: false,
        draftCwd: gitCwd,
        gitActionsBlockedReason: props.awaitsNewWorktree
          ? gt`Available after the new worktree is created.`
          : null,
        tracksRepositories: (props.project.trackedFolders?.length ?? 0) > 0,
        currentBranch: props.thread.branch,
        gitStatus: gitCwd ? status.data : null,
        gitOperationLabel: vcsActionLabelText(progress, messages),
        canOpenTerminal: false,
        canOperateTerminal: false,
        canOpenFiles: canReadFiles && props.cwd !== null,
        projectScripts: [],
        terminalSessions: [],
        onOpenFilesInspector: openFiles,
        onOpenGitInspector: requiresThread,
        onOpenTerminal: requiresThread,
        onOpenNewTerminal: requiresThread,
        onRunProjectScript: async () => {
          requiresThread();
        },
        onPull: async () => {
          if (!canWriteGit || !gitCwd) return;
          const result = await pull({ environmentId, input: { cwd: gitCwd } });
          if (AsyncResult.isFailure(result))
            Dialog.alert(gt`Could not pull`, atomCommandFailureMessage(result, messages));
        },
        onRunAction: async (input) => {
          if (!canWriteGit || !gitCwd) return null;
          const result = await runAction({
            ...input,
            projectId: props.project.id,
            actionId: uuidv4(),
          });
          if (AsyncResult.isFailure(result)) {
            Dialog.alert(gt`Git action failed`, atomCommandFailureMessage(result, messages));
            return null;
          }
          return result.value;
        },
      }}
    />
  );
}

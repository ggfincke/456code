// apps/mobile/src/features/pull-requests/PullRequestLinkedAgents.tsx
// open an issue or pull request's linked threads without modifying their drafts
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { PullRequestLinkedThreadsResult } from "@456code/contracts/pullRequest";
import { T, useGT } from "gt-react-native";
import { View } from "react-native";

import { useProject, useQuietThreadShell } from "../../state/entities";
import { useOpenThread } from "../threads/thread-inspector-navigation";
import { PullRequestCardGroup, PullRequestCardRow } from "./PullRequestControls";
import { PullRequestSectionHeading } from "./PullRequestSectionHeading";

type Threads = PullRequestLinkedThreadsResult["threads"];

function LinkedAgent(props: {
  readonly environmentId: EnvironmentId;
  readonly thread: Threads[number];
  readonly last: boolean;
}) {
  const { environmentId, thread } = props;
  const gt = useGT();
  const open = useOpenThread();
  const ref = { environmentId, threadId: thread.id };
  const shell = useQuietThreadShell(ref);
  const project = useProject({ environmentId, projectId: shell?.projectId ?? thread.projectId });
  const title = shell?.title || thread.title || gt`Untitled thread`;
  const status =
    thread.archivedAt || shell?.archivedAt
      ? gt`Archived`
      : shell?.hasPendingApprovals || shell?.hasPendingUserInput
        ? gt`Needs you`
        : shell?.latestRun?.status === "running"
          ? gt`Running`
          : thread.settled
            ? gt`Settled`
            : undefined;
  const checkout = shell ? (shell.worktreePath ?? project?.workspaceRoot) : undefined;
  const detail = [shell?.branch, checkout ?? project?.title].filter(Boolean).join(" · ");
  return (
    <PullRequestCardRow
      title={title}
      icon="bubble.left"
      detail={detail}
      value={status}
      last={props.last}
      accessibilityLabel={[title, status, detail].filter(Boolean).join(", ")}
      onPress={() => open(ref)}
    />
  );
}

export function PullRequestLinkedAgents(props: {
  readonly environmentId: EnvironmentId;
  readonly threads: Threads;
}) {
  if (!props.threads.length) return null;
  return (
    <View className="gap-2">
      <PullRequestSectionHeading>
        <T>Linked agents</T>
      </PullRequestSectionHeading>
      <PullRequestCardGroup>
        {props.threads.map((thread, index) => (
          <LinkedAgent
            key={thread.id}
            environmentId={props.environmentId}
            thread={thread}
            last={index === props.threads.length - 1}
          />
        ))}
      </PullRequestCardGroup>
    </View>
  );
}

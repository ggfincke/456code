// apps/mobile/src/features/issues/IssueReference.tsx
// resolve a pasted issue link separately on each machine in the current list
import { isStandaloneIssueLink, resolveIssueLinkTarget } from "@456code/client-runtime/issue-links";
import type { EnvironmentProject } from "@456code/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { Keyboard, View } from "react-native";

import { Button } from "../../components/ui/Button";
import { issueTrackerEnvironment } from "../../state/issueTrackers";
import { useEnvironmentQuery } from "../../state/query";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

export function IssueReference(props: {
  readonly url: string;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly preferredProjectId: ProjectId | undefined;
}) {
  const { url, environmentId } = props;
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const trackers = useEnvironmentQuery(
    isStandaloneIssueLink(url)
      ? issueTrackerEnvironment.connections({ environmentId, input: {} })
      : null,
  );
  const target = resolveIssueLinkTarget({
    url,
    projects: props.projects.filter((project) => project.environmentId === environmentId),
    preferredProjectId: props.preferredProjectId,
    trackers: trackers.data ?? undefined,
  });
  if (!target) return null;
  const { ref } = target;
  return (
    <View className="px-4 py-1">
      <Button
        label={gt`Open ${{ scope: ref.scope }} · ${{ key: ref.key }} on ${{ host: props.environmentLabel }}`}
        icon="git.issue"
        onPress={() => {
          Keyboard.dismiss();
          selectDetail({
            name: "Issue",
            params: {
              environmentId,
              projectId: ref.projectId,
              tracker: ref.tracker,
              ...(ref.host ? { host: ref.host } : {}),
              scope: ref.scope,
              issueKey: ref.key,
              url,
            },
          });
        }}
      />
    </View>
  );
}

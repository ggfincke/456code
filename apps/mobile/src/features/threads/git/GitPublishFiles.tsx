// apps/mobile/src/features/threads/git/GitPublishFiles.tsx
// distinguish the exact commit paths from the branch comparison supplied by the host
import {
  branchChangesStatusRevision,
  revisionedQuery,
} from "@456code/client-runtime/state/revisionedQuery";
import { AuthFilesystemReadScope } from "@456code/contracts/auth";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { VcsStatusResult } from "@456code/contracts/git";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { useEnvironmentQuery } from "../../../state/query";
import { reviewEnvironment } from "../../../state/review";
import { useEnvironmentScope } from "../../../state/session";
import { buildReviewParsedDiff } from "../../review/reviewModel";

export function GitPublishFiles(props: {
  readonly title: string;
  readonly files: ReadonlyArray<{ readonly path: string }>;
}) {
  return (
    <View className="gap-1 rounded-xl bg-subtle p-3">
      <Text accessibilityRole="header" className="text-sm font-t3-medium text-foreground">
        {props.title} · {props.files.length}
      </Text>
      <Text selectable className="font-mono text-xs text-foreground-muted">
        {props.files.map(({ path }) => path).join("\n")}
      </Text>
    </View>
  );
}

export function useGitBranchFiles(props: {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
  readonly status: VcsStatusResult | null;
}) {
  const { environmentId, cwd, status } = props;
  const gt = useGT();
  const messages = useMessages();
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const detail = branchChangesStatusRevision(status);
  const query = useEnvironmentQuery(
    canRead && environmentId && cwd && detail
      ? revisionedQuery(
          reviewEnvironment.diffPreview({
            environmentId,
            input: { cwd, sourceKind: "branch-range" },
          }),
          null,
          { detail },
        )
      : null,
  );
  const source = query.data?.sources.find((entry) => entry.kind === "branch-range");
  const parsed =
    source && !source.files && !source.truncated
      ? buildReviewParsedDiff(source.diff, source.diffHash, messages)
      : null;
  const files = source?.files ?? (parsed?.kind === "files" ? parsed.files : null);
  return {
    pending: query.isPending || query.data?.incomplete === true,
    error: query.error ?? (!files ? gt`Branch comparison unavailable.` : null),
    title: source?.baseRef
      ? gt`Branch changes since ${{ base: source.baseRef }}`
      : gt`Branch changes`,
    files,
  };
}

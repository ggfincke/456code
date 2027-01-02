// apps/mobile/src/features/threads/ThreadDetailsChanges.tsx
// the working folder's changed files, w/ commit & pull request under them
import { formatDiffCount } from "@456code/client-runtime/diff-count";
import type { EnvironmentId, ProjectId, ThreadId } from "@456code/contracts/baseSchemas";
import { StackActions, useNavigation } from "@react-navigation/native";
import { T, useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListSection } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import { useThreadSelection } from "../../state/use-thread-selection";
import { vcsEnvironment } from "../../state/vcs";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { ThreadRepositoryRows } from "./git/ThreadRepositoryRows";
import { useGitActionMenu } from "./git/useGitActionMenu";

const COLLAPSED_LIMIT = 6;
const EXPANDED_LIMIT = 200;

/** The same two readings Commit uses: the full list of files, checked against the live branch. */
function useWorkingFolder(environmentId: EnvironmentId, cwd: string) {
  const slim = useEnvironmentQuery(vcsEnvironment.status({ environmentId, input: { cwd } }));
  const full = useEnvironmentQuery(
    vcsEnvironment.status({ environmentId, input: { cwd, omitWorkingTreeFiles: false } }),
  );
  const staleBranch =
    full.data !== null && slim.data !== null && full.data.refName !== slim.data.refName;
  const status = staleBranch ? slim.data : (full.data ?? slim.data);
  const files =
    status !== null && status.workingTree.filesOmitted !== true ? status.workingTree.files : null;
  const error = full.error ?? (files === null ? slim.error : null);
  return {
    slimStatus: slim.data,
    files: error === null ? files : null,
    // a retry keeps the old error until it settles
    error: full.isPending ? null : error,
    retry: () => {
      full.refresh();
      if (slim.error !== null) slim.refresh();
    },
  };
}

export function ThreadDetailsChanges(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly cwd: string;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly onOpenFile: (path: string) => void;
}) {
  const { environmentId, threadId, cwd, expanded } = props;
  const gt = useGT();
  const { slimStatus, files, error, retry } = useWorkingFolder(environmentId, cwd);
  const { menu, presentRoute, onPressMenuItem } = useGitActionMenu({
    environmentId,
    threadId,
    gitStatus: slimStatus,
    presentation: "inspector",
  });
  const actions = menu.filter(({ item }) => item.id === "commit" || item.id === "pr");
  const isRepo = slimStatus?.isRepo ?? true;
  const { selectedThreadProject } = useThreadSelection();
  const { selectedThreadWorktreePath } = useSelectedThreadWorktree();
  const tracksRepositories = (selectedThreadProject?.trackedFolders?.length ?? 0) > 0;
  const visible = files?.slice(0, expanded ? EXPANDED_LIMIT : COLLAPSED_LIMIT) ?? [];
  const insertions = files?.reduce((sum, file) => sum + file.insertions, 0) ?? 0;
  const deletions = files?.reduce((sum, file) => sum + file.deletions, 0) ?? 0;
  const hasReasons = actions.some(({ disabledReason }) => Boolean(disabledReason));

  return (
    <View className="gap-2">
      <View className="gap-1 px-2">
        <Text textRole="footnote" className="font-t3-medium text-foreground">
          {[
            selectedThreadProject?.repositoryIdentity?.displayName ?? selectedThreadProject?.title,
            selectedThreadWorktreePath ? gt`Worktree` : gt`Project folder`,
            slimStatus?.isRepo ? (slimStatus.refName ?? gt`Detached HEAD`) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <Text selectable className="font-mono text-xs text-foreground-muted">
          {cwd}
        </Text>
      </View>
      <ChangesHeader insertions={insertions} deletions={deletions} />
      {!isRepo && selectedThreadProject !== null && tracksRepositories ? (
        <TrackedRepositoryChanges
          environmentId={environmentId}
          threadId={threadId}
          cwd={cwd}
          projectId={selectedThreadProject.id}
          presentRoute={presentRoute}
        />
      ) : !isRepo ? (
        <ChangesNote>
          <T>This folder isn’t a Git repository.</T>
        </ChangesNote>
      ) : error !== null ? (
        <View className="gap-2 px-2">
          <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
            {error}
          </Text>
          <Button label={gt`Try again`} tone="secondary" onPress={retry} />
        </View>
      ) : files === null ? (
        <View className="items-center py-4">
          <AppActivityIndicator />
        </View>
      ) : files.length === 0 ? (
        <ChangesNote>
          <T>No uncommitted changes</T>
        </ChangesNote>
      ) : (
        <ListSection>
          {visible.map((file) => (
            <ChangedFileRow
              key={file.path}
              file={file}
              onPress={() => props.onOpenFile(file.path)}
            />
          ))}
        </ListSection>
      )}
      {files !== null && files.length > COLLAPSED_LIMIT ? (
        <Button
          label={
            expanded
              ? gt`Show less`
              : files.length > EXPANDED_LIMIT
                ? gt`Show first ${{ count: EXPANDED_LIMIT }}`
                : gt`Show all ${{ count: files.length }}`
          }
          tone="text"
          fullWidth
          onPress={() => props.onExpandedChange(!expanded)}
        />
      ) : null}
      {actions.length > 0 ? (
        <View className={hasReasons ? "gap-2" : "flex-row flex-wrap gap-2"}>
          {actions.map(({ item, disabledReason }) => (
            <View
              key={item.id}
              className={hasReasons ? "gap-1" : item.id === "commit" ? "grow-[3]" : "grow"}
            >
              <Button
                label={item.id === "commit" ? gt`Commit locally` : item.label}
                {...(disabledReason ? { accessibilityHint: disabledReason } : {})}
                icon={item.id === "commit" ? "git.commit" : PullRequestGlyph.pullRequest}
                tone="secondary"
                fullWidth
                disabled={item.disabled}
                onPress={() => void onPressMenuItem(item)}
              />
              {disabledReason ? <ChangesNote>{disabledReason}</ChangesNote> : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** A folder that only holds tracked repositories: each one's changes, opening its own Git sheet. */
function TrackedRepositoryChanges(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly cwd: string;
  readonly projectId: ProjectId;
  readonly presentRoute: (present: () => void) => void;
}) {
  const { environmentId, threadId } = props;
  const navigation = useNavigation();
  const { selectedThreadWorktreePath } = useSelectedThreadWorktree();
  // a worktree thread reaches tracked repositories only through its own task folder
  const taskFolderQuery = useEnvironmentQuery(
    selectedThreadWorktreePath === null
      ? null
      : filesystemEnvironment.taskFolder({
          environmentId,
          input: { worktreePath: selectedThreadWorktreePath },
        }),
  );
  const taskFolder = taskFolderQuery.data?.taskFolder ?? null;
  return (
    <ThreadRepositoryRows
      threadRef={{ environmentId, threadId }}
      projectId={props.projectId}
      threadCwd={props.cwd}
      taskFolder={taskFolder}
      reachesTracked={selectedThreadWorktreePath === null || taskFolder !== null}
      onTaskFolderChange={taskFolderQuery.refresh}
      explainsEmpty
      onOpen={(repository) =>
        props.presentRoute(() =>
          navigation.dispatch(
            StackActions.push("GitOverview", {
              environmentId: String(environmentId),
              threadId: String(threadId),
              repositoryCwd: repository.cwd,
              repositoryName: repository.name,
            }),
          ),
        )
      }
    />
  );
}

export function ChangesHeader(props: { readonly insertions: number; readonly deletions: number }) {
  const { insertions, deletions } = props;
  const gt = useGT();
  const hasCounts = insertions > 0 || deletions > 0;
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={
        hasCounts
          ? gt`Changes, ${{ insertions }} additions, ${{ deletions }} deletions`
          : gt`Changes`
      }
      className="flex-row flex-wrap items-center justify-between gap-x-3 px-2"
    >
      <Text textRole="footnote" className="shrink font-t3-medium text-foreground-muted">
        <T>Changes</T>
      </Text>
      {hasCounts ? <DiffCounts insertions={insertions} deletions={deletions} /> : null}
    </View>
  );
}

export function ChangesNote(props: { readonly children: ReactNode }) {
  return (
    <Text textRole="footnote" className="px-2 text-foreground-muted">
      {props.children}
    </Text>
  );
}

function DiffCounts(props: { readonly insertions: number; readonly deletions: number }) {
  return (
    <View className="shrink-0 flex-row gap-2">
      <Text textRole="footnote" className="tabular-nums text-adaptive-emerald-700-300">
        +{formatDiffCount(props.insertions)}
      </Text>
      <Text textRole="footnote" className="tabular-nums text-adaptive-rose-700-300">
        −{formatDiffCount(props.deletions)}
      </Text>
    </View>
  );
}

function ChangedFileRow(props: {
  readonly file: {
    readonly path: string;
    readonly insertions: number;
    readonly deletions: number;
  };
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { path, insertions, deletions } = props.file;
  const slash = path.lastIndexOf("/");
  // binary files have no line counts
  const hasCounts = insertions > 0 || deletions > 0;
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={
        hasCounts ? gt`${{ path }}, ${{ insertions }} additions, ${{ deletions }} deletions` : path
      }
      accessibilityHint={gt`Opens this file in Changes`}
      onPress={props.onPress}
      className="min-h-[44px] bg-grouped-card active:opacity-60"
    >
      <View className="flex-row items-center gap-3 px-4 py-2">
        <PierreEntryIcon path={path} kind="file" size={18} />
        <View className="min-w-0 flex-1">
          <Text className="text-base text-foreground">{path.slice(slash + 1)}</Text>
          {slash > 0 ? (
            <Text numberOfLines={1} ellipsizeMode="head" className="text-xs text-foreground-muted">
              {path.slice(0, slash)}
            </Text>
          ) : null}
        </View>
        {hasCounts ? <DiffCounts insertions={insertions} deletions={deletions} /> : null}
      </View>
    </RowPressable>
  );
}

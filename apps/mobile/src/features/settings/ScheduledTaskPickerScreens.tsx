// apps/mobile/src/features/settings/ScheduledTaskPickerScreens.tsx
// native model, branch and thread pickers for scheduled tasks

import { msg, T, useGT, useMessages } from "gt-react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { LegendList } from "@legendapp/list/react-native";
import { useNavigation } from "@react-navigation/native";
import { scheduledTaskDestinationRows } from "@456code/client-runtime/scheduled-task-destination";
import {
  scheduledTaskBaseBranches,
  scheduledTaskWorktreeBaseRef,
} from "@456code/client-runtime/scheduled-task-worktree";
import { trimAsciiWhitespace } from "@456code/contracts/baseSchemas";
import { sanitizeNewRefName } from "@456code/shared/git";
import * as Haptics from "expo-haptics";
import { useMemo, useState } from "react";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { useSearchToolbarInset } from "../../components/ui/useBarInset";
import { buildModelOptions, groupByProvider } from "../../lib/modelOptions";
import { useDestinationThreadShells, useProjects } from "../../state/entities";
import { useDebouncedValue, usePaginatedBranches, useThreadSearch } from "../../state/queries";
import { BranchPickerScreen } from "../threads/NewTaskContextPickerScreens";
import { ThreadSettingsPickerScreen } from "../threads/ThreadSettingsSheet";
import { SettingsScreen } from "./components/SettingsScreen";
import {
  useScheduledTaskDestinationLabel,
  useScheduledTaskEditor,
  useScheduledTaskPermissionLimits,
} from "./scheduled-task-editor";
import { draftPermissions, unbindDraftFromThread } from "./scheduledTaskDraft";

function MissingTaskDraft() {
  const gt = useGT();
  return (
    <SettingsScreen title={gt`Scheduled task`}>
      <Text className="p-5 text-base text-foreground-muted">
        <T>Open a scheduled task form first.</T>
      </Text>
    </SettingsScreen>
  );
}

export function ScheduledTaskModelPickerRouteScreen() {
  const navigation = useNavigation();
  const { editor, setEditor } = useScheduledTaskEditor();
  const project = useProjects().find(
    (entry) => entry.environmentId === editor?.environmentId && entry.id === editor.draft.projectId,
  );
  const { config, cwd, limits } = useScheduledTaskPermissionLimits(
    editor?.environmentId ?? null,
    editor?.draft,
    project?.workspaceRoot ?? null,
  );
  const selectedModel = editor?.draft.modelSelection ?? null;
  const projectId = editor?.draft.projectId ?? null;
  const models = useMemo(
    () => buildModelOptions(config, selectedModel, undefined, projectId),
    [config, selectedModel, projectId],
  );
  const providerGroups = useMemo(() => groupByProvider(models), [models]);

  if (!editor || editor.draft.threadId !== null) return <MissingTaskDraft />;

  const permissions = draftPermissions(editor.draft, config, limits);
  return (
    <ThreadSettingsPickerScreen
      environmentId={editor.environmentId}
      projectId={projectId}
      cwd={cwd}
      providerGroups={providerGroups}
      selectedModel={selectedModel}
      prompt={editor.draft.prompt}
      onPromptChange={(prompt) =>
        setEditor((current) =>
          current ? { ...current, draft: { ...current.draft, prompt } } : current,
        )
      }
      onSelectModel={(option) =>
        setEditor((current) =>
          current
            ? {
                ...current,
                draft: {
                  ...current.draft,
                  modelSelection: option.selection,
                  modelSelectionIsExplicit: true,
                },
              }
            : current,
        )
      }
      onUpdateOptionSelections={(options) =>
        setEditor((current) =>
          current?.draft.modelSelection
            ? {
                ...current,
                draft: {
                  ...current.draft,
                  modelSelection: { ...current.draft.modelSelection, options },
                  modelSelectionIsExplicit: true,
                },
              }
            : current,
        )
      }
      runtimeMode={permissions.mode}
      onUpdateRuntimeMode={(runtimeMode) => {
        if (!permissions.allowed.includes(runtimeMode)) return;
        // a model tap also emits a compatibility fallback, which isn't a permission choice
        setEditor((current) =>
          current && current.draft.modelSelection === selectedModel
            ? { ...current, draft: { ...current.draft, runtimeMode } }
            : current,
        );
      }}
      onClose={() => navigation.goBack()}
    />
  );
}

export function ScheduledTaskBranchPickerRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const { editor, setEditor } = useScheduledTaskEditor();
  const projects = useProjects();
  const project =
    projects.find(
      (entry) =>
        entry.environmentId === editor?.environmentId && entry.id === editor.draft.projectId,
    ) ?? null;
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 150);
  const branches = usePaginatedBranches({
    environmentId: editor?.environmentId ?? null,
    cwd: project?.workspaceRoot ?? null,
    query: sanitizeNewRefName(debouncedQuery),
  });
  const visibleBranches = scheduledTaskBaseBranches(branches.refs, query);

  if (!editor) return <MissingTaskDraft />;

  return (
    <BranchPickerScreen
      title={gt`Base branch`}
      project={project}
      branches={visibleBranches}
      selectedBranchName={
        trimAsciiWhitespace(editor.draft.baseRef) || debouncedQuery.trim() || branches.data === null
          ? editor.draft.baseRef
          : scheduledTaskWorktreeBaseRef("", branches.refs)
      }
      query={query}
      onQueryChange={setQuery}
      loading={
        query.trim() !== debouncedQuery.trim() || (branches.isPending && branches.data === null)
      }
      error={project ? branches.error : gt`This project is no longer available.`}
      refreshing={branches.isFetchingNextPage}
      hasMore={branches.data?.nextCursor != null}
      onRefresh={branches.refresh}
      onLoadMore={branches.loadNext}
      onSelect={(branch) => {
        void Haptics.selectionAsync();
        setEditor((current) =>
          current ? { ...current, draft: { ...current.draft, baseRef: branch.name } } : current,
        );
        navigation.goBack();
      }}
      worktree={{
        startFromOrigin: editor.draft.startFromOrigin,
        onChangeStartFromOrigin: (startFromOrigin) =>
          setEditor((current) =>
            current
              ? {
                  ...current,
                  draft: { ...current.draft, startFromOrigin },
                }
              : current,
          ),
      }}
    />
  );
}

const THREAD_SEARCH_PLACEHOLDER = msg("Search threads, including older ones");

export function ScheduledTaskThreadPickerRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { editor, setEditor } = useScheduledTaskEditor();
  const environmentId = editor?.environmentId ?? null;
  const projectId = editor?.draft.projectId ?? null;
  const threadId = editor?.draft.threadId ?? null;
  const currentLabel = useScheduledTaskDestinationLabel(environmentId, threadId);
  const shells = useDestinationThreadShells();
  const [query, setQuery] = useState("");
  const search = {
    value: query,
    onChangeText: setQuery,
    placeholder: m(THREAD_SEARCH_PLACEHOLDER),
    accessibilityLabel: gt`Search threads`,
    clearAccessibilityLabel: gt`Clear thread search`,
    mode: "inline" as const,
    compactToolbar: true,
  };
  const searchToolbarInset = useSearchToolbarInset(search);
  // Mounts older settled threads matching the query, which shells may leave out.
  useThreadSearch(
    environmentId !== null && projectId !== null ? [environmentId] : [],
    query,
    environmentId === null || projectId === null
      ? { titlesOnly: true }
      : { titlesOnly: true, projectIdsByEnvironment: { [environmentId]: [projectId] } },
  );

  if (!editor) return <MissingTaskDraft />;

  const rows = scheduledTaskDestinationRows(shells, {
    environmentId,
    projectId,
    current: threadId === null ? null : { id: threadId, title: currentLabel },
    query,
    untitledTitle: gt`Untitled thread`,
  });

  return (
    <SettingsScreen title={gt`Destination`} search={search}>
      <LegendList
        renderScrollComponent={NativeScrollView}
        data={rows}
        keyExtractor={(row) => row.id}
        extraData={threadId}
        estimatedItemSize={56}
        recycleItems
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 16,
          paddingBottom: searchToolbarInset
            ? searchToolbarInset + 16
            : Math.max(insets.bottom, 16) + 16,
        }}
        ListHeaderComponent={
          !query.trim() ? (
            <SelectionRow
              title={gt`Started by the first run`}
              selected={threadId === null}
              isFirst
              isLast={rows.length === 0}
              onPress={() => {
                void Haptics.selectionAsync();
                setEditor((current) =>
                  current ? { ...current, draft: unbindDraftFromThread(current.draft) } : current,
                );
                navigation.goBack();
              }}
            />
          ) : null
        }
        ListEmptyComponent={
          query.trim() ? (
            <Text className="p-5 text-center text-sm text-foreground-muted">
              <T>No matching threads</T>
            </Text>
          ) : null
        }
        renderItem={({ item, index }) => (
          <SelectionRow
            title={item.title}
            selected={item.id === threadId}
            isFirst={index === 0 && Boolean(query.trim())}
            isLast={index === rows.length - 1}
            onPress={() => {
              void Haptics.selectionAsync();
              if (item.id !== threadId) {
                setEditor((current) =>
                  current
                    ? { ...current, draft: { ...current.draft, threadId: item.id } }
                    : current,
                );
              }
              navigation.goBack();
            }}
          />
        )}
      />
    </SettingsScreen>
  );
}

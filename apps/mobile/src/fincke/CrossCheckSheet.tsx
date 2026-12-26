// apps/mobile/src/fincke/CrossCheckSheet.tsx
// the model sheet a cross-check opens, confirmed by forking & sending instead of saving
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";

import { parseCrossCheckCommand } from "@t3tools/shared/composerTrigger";
import type { StaticScreenProps } from "@react-navigation/native";
import { useNavigation } from "@react-navigation/native";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { settlePromise } from "@t3tools/client-runtime/state/runtime";

import * as Dialog from "../components/ui/Dialog";
import { ThreadSettingsPickerScreen } from "../features/threads/ThreadSettingsSheet";
import { prepareTurnAttachments } from "../lib/attachmentUpload";
import { uploadedComposerContext } from "../lib/composerContext";
import {
  buildModelOptions,
  groupByProvider,
  serverConfigForCwd,
  withoutCoralOptions,
} from "../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../lib/providerOptions";
import { scopedThreadKey } from "../lib/scopedEntities";
import { coralSendRefusal } from "../state/coral-send";
import { mobilePreferencesAtom, saveMobilePreferences } from "../state/preferences";
import { uploadComposerAttachmentShared } from "../state/composer-attachment-uploads";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  useComposerDraftSettings,
} from "../state/use-composer-drafts";
import { useAtomCommand } from "../state/use-atom-command";
import { withRememberedModelOptions } from "../state/use-model-option-memory";
import { useSelectedThreadWorktree } from "../state/use-selected-thread-worktree";
import { useThreadSelection } from "../state/use-thread-selection";
import { useStartCrossCheck } from "./useCrossCheck";

export type CrossCheckSheetParams = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Set by the response button; `/crosscheck` checks up to the last finished turn. */
  readonly run?: { readonly sourceThreadId: ThreadId; readonly runId: RunId };
};

export function CrossCheckSheet({ route }: StaticScreenProps<CrossCheckSheetParams>) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, threadId, run } = route.params;
  const threadKey = scopedThreadKey(environmentId, threadId);
  const draftSettings = useComposerDraftSettings(threadKey);
  const { selectedThread, selectedEnvironmentRuntime } = useThreadSelection();
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const startCrossCheck = useStartCrossCheck();
  const startingRef = useRef(false);
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  const [pickedMode, setPickedMode] = useState<RuntimeMode | null>(null);

  if (!selectedThread) return <View className="flex-1 bg-sheet" />;

  const serverConfig = serverConfigForCwd(
    selectedEnvironmentRuntime?.serverConfig ?? null,
    selectedThreadCwd,
  );
  const lastChecker = AsyncResult.isSuccess(preferences)
    ? preferences.value.crossCheckModel && withoutCoralOptions(preferences.value.crossCheckModel)
    : undefined;
  const offered = buildModelOptions(
    serverConfig,
    selectedThread.modelSelection,
    undefined,
    selectedThread.projectId,
  );
  const optionFor = (selection: ModelSelection) =>
    offered.find(
      (option) =>
        option.selection.instanceId === selection.instanceId &&
        option.selection.model === selection.model,
    ) ?? null;
  const modelSelection =
    picked ??
    (lastChecker && optionFor(lastChecker)?.isUnavailable !== true && optionFor(lastChecker)
      ? lastChecker
      : selectedThread.modelSelection);
  const runtimeMode = pickedMode ?? draftSettings.runtimeMode ?? selectedThread.runtimeMode;

  const start = async (selection: ModelSelection, mode: RuntimeMode) => {
    if (startingRef.current) return;
    const draft = getComposerDraftSnapshot(threadKey);
    const command = run ? null : parseCrossCheckCommand(draft.text);
    const attachments = command ? draft.attachments : [];
    if (attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      Dialog.alert(
        gt`Too many attachments`,
        gt`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
      );
      return;
    }
    const refusal = coralSendRefusal(
      {
        config: serverConfig,
        selection,
        runtimeMode: mode,
        attachmentCount: attachments.length,
        text: command?.note ?? "",
      },
      m,
    );
    if (refusal !== null) {
      Dialog.alert(gt`Cross-check not started`, refusal);
      return;
    }
    startingRef.current = true;
    const started = await settlePromise(async () => {
      const prepared = await Effect.runPromise(
        prepareTurnAttachments({
          environmentId,
          attachments,
          supportsImageUploads: true,
          uploadAttachment: (attachment) =>
            uploadComposerAttachmentShared(environmentId, attachment),
        }),
      );
      if (prepared.status !== "ready") return false;
      void savePreferences({ crossCheckModel: withoutCoralOptions(selection) });
      return startCrossCheck(
        {
          environmentId,
          threadId,
          title: selectedThread.title,
          model:
            optionFor(selectedThread.modelSelection)?.label ?? selectedThread.modelSelection.model,
        },
        { run: run ?? null, modelSelection: selection, runtimeMode: mode },
        {
          text: command?.note ?? "",
          attachments: prepared.attachments,
          ...(command
            ? { context: uploadedComposerContext(draft.context, attachments, prepared.attachments) }
            : {}),
        },
      );
    });
    startingRef.current = false;
    if (started._tag === "Failure") {
      Dialog.alert(gt`Cross-check not started`, gt`Could not upload the attachments.`);
    } else if (
      // the draft stays until the fork has it, so a failed start loses nothing
      started.value &&
      command &&
      getComposerDraftSnapshot(threadKey).text === draft.text
    ) {
      clearComposerDraftContent(threadKey);
    }
  };

  return (
    <ThreadSettingsPickerScreen
      environmentId={environmentId}
      projectId={selectedThread.projectId}
      cwd={selectedThreadCwd}
      providerInstanceId={modelSelection.instanceId}
      providerGroups={groupByProvider(offered)}
      selectedModel={modelSelection}
      prompt=""
      onPromptChange={() => undefined}
      onSelectModel={(option) => setPicked(option.selection)}
      restoreSelection={withRememberedModelOptions}
      optionDescriptors={resolveProviderOptionDescriptors({
        capabilities: optionFor(modelSelection)?.capabilities,
        selections: modelSelection.options,
      })}
      onUpdateOptionSelections={(options) => setPicked({ ...modelSelection, options })}
      runtimeMode={runtimeMode}
      onUpdateRuntimeMode={setPickedMode}
      confirm={{
        title: gt`Cross-check with`,
        label: gt({ context: "verb, button" })`Cross-check`,
        // coral gets no app tools, so it cannot read what the fork's history left out
        notice: (selection) =>
          optionFor(selection)?.providerDriver === "coral"
            ? gt`Coral sees only part of this thread's history.`
            : null,
        onConfirm: (selection, mode) => void start(selection, mode),
      }}
      onClose={() => navigation.goBack()}
    />
  );
}

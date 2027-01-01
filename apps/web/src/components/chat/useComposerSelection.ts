import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@456code/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { ProviderInstanceId } from "@456code/contracts/providerInstance";
import { ProviderInteractionMode, RuntimeMode } from "@456code/contracts/providerPolicy";
import type { ServerProvider } from "@456code/contracts/server";
import type { UnifiedSettings } from "@456code/contracts/settings";
import {
  canonicalizeCoralModelSelection,
  canonicalizeCoralOptionSelections,
  lookupThreadModelSettings,
} from "@456code/shared/coralModelSettings";
import { createModelSelection, normalizeSelectionOptions } from "@456code/shared/model";
import { getLocale, useMessages } from "gt-react";
import { type Dispatch, type SetStateAction, useContext } from "react";
import type { ComposerThreadTarget, DraftSessionState } from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useApplyThreadModelPick } from "./useApplyThreadModelPick";

import type { deriveThreadStructureRuntime } from "@456code/client-runtime/state/thread-execution";
import { useNavigate } from "@tanstack/react-router";
import { environmentProjects } from "../../state/projects";
import { environmentThreadDetails } from "../../state/threads";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  formatCoralModelFitWarning,
  getCoralModelFitMismatch,
} from "@456code/client-runtime/state/coral-model-fit";
import { resolveAppModelSelectionForInstance } from "../../modelSelection";
import {
  draftModelSelectionApplies,
  resolveNewDraftStartFromOrigin,
  threadHasStarted,
} from "../../lib/chatThreadActions";
import {
  composerTargetKey,
  type DraftThreadEnvMode,
  isSameModel,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { cancelHeldComposerSend } from "./preparingComposerImages";
import {
  getStartedThreadModelChangeBlockReason,
  deriveLockedProvider,
  makeModelDisabledReason,
} from "../ChatView.logic";
interface ComposerSelectionInput {
  readonly environmentId: EnvironmentId;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly draftThread: DraftSessionState | null;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly activeRuntime: ReturnType<typeof deriveThreadStructureRuntime>;
  readonly activeProjectSettings: {
    readonly settings: { readonly newWorktreesStartFromOrigin: boolean };
  };
  readonly settings: UnifiedSettings;
  readonly providerStatuses: ReadonlyArray<ServerProvider>;
  readonly lockedProvider: ReturnType<typeof deriveLockedProvider>;
  readonly supportsProviderSwitchingViaHandoff: boolean;
  readonly multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly interactionModeEnabled: boolean;
  readonly isLocalDraftThread: boolean;
  readonly canOverrideServerThreadEnvMode: boolean;
  readonly setPendingServerThreadEnvModeEntry: Dispatch<
    SetStateAction<{ readonly threadId: ThreadId; readonly mode: DraftThreadEnvMode } | null>
  >;
  readonly setPendingServerThreadStartFromOriginByThreadId: Dispatch<
    SetStateAction<Record<string, boolean>>
  >;
  readonly scheduleComposerFocus: () => void;
}

export function rememberedModelOptions(instanceId: ProviderInstanceId, model: string) {
  return useComposerDraftStore.getState().stickyOptionsByModelByProvider[instanceId]?.[model];
}

/**
 * The composer's choices for the next turn: provider and model, runtime and interaction mode,
 * and where a new thread runs (local or a new worktree, from the remote's tip or not).
 */
export function useComposerSelection(input: ComposerSelectionInput) {
  const {
    environmentId,
    composerDraftTarget,
    draftThread,
    activeThread,
    activeRuntime,
    activeProjectSettings,
    settings,
    providerStatuses,
    lockedProvider,
    supportsProviderSwitchingViaHandoff,
    multipleModelSelections,
    runtimeMode,
    interactionMode,
    interactionModeEnabled,
    isLocalDraftThread,
    canOverrideServerThreadEnvMode,
    setPendingServerThreadEnvModeEntry,
    setPendingServerThreadStartFromOriginByThreadId,
    scheduleComposerFocus,
  } = input;
  const messages = useMessages();
  const navigate = useNavigate();
  const registry = useContext(RegistryContext);
  const setStickyComposerModelSelection = useComposerDraftStore(
    (store) => store.setStickyModelSelection,
  );
  const setComposerDraftModelSelection = useComposerDraftStore((store) => store.setModelSelection);
  const setComposerDraftRuntimeMode = useComposerDraftStore((store) => store.setRuntimeMode);
  const setComposerDraftInteractionMode = useComposerDraftStore(
    (store) => store.setInteractionMode,
  );
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);
  const applyThreadModelPick = useApplyThreadModelPick();

  const handleRuntimeModeChange = (mode: RuntimeMode) => {
    if (mode === runtimeMode) return;
    cancelHeldComposerSend(composerTargetKey(composerDraftTarget));
    setComposerDraftRuntimeMode(composerDraftTarget, mode);
    if (isLocalDraftThread) {
      setDraftThreadContext(composerDraftTarget, { runtimeMode: mode });
    }
    scheduleComposerFocus();
  };
  const handleRuntimeModeChangeStable = useStableCallback(handleRuntimeModeChange);

  const handleInteractionModeChange = (mode: ProviderInteractionMode) => {
    if (mode === "plan" && !interactionModeEnabled) return;
    if (mode === interactionMode) return;
    setComposerDraftInteractionMode(composerDraftTarget, mode);
    if (isLocalDraftThread) {
      setDraftThreadContext(composerDraftTarget, { interactionMode: mode });
    }
    scheduleComposerFocus();
  };
  const handleInteractionModeChangeStable = useStableCallback(handleInteractionModeChange);
  const toggleInteractionMode = () => {
    if (!interactionModeEnabled) return;
    handleInteractionModeChange(interactionMode === "plan" ? "default" : "plan");
  };
  const toggleInteractionModeStable = useStableCallback(toggleInteractionMode);
  const openProviderSetup = (instanceId: ProviderInstanceId) => {
    void navigate({
      to: "/settings/providers",
      search: { environmentId, instanceId },
    });
  };
  const openProviderSetupStable = useStableCallback(openProviderSetup);

  // Keyed on the fields it reads: the thread and runtime objects change with
  // every streamed event, and a new function re-renders the whole model picker.
  const hasStartedSession = activeRuntime !== null;
  const runtimeProviderInstanceId = activeRuntime?.providerInstanceId ?? null;
  const currentModelSelection = activeThread?.modelSelection ?? null;
  const getModelDisabledReason = makeModelDisabledReason(
    currentModelSelection
      ? {
          hasStartedSession,
          supportsProviderSwitchingViaHandoff,
          currentModelSelection,
          currentProviderInstanceId: runtimeProviderInstanceId,
        }
      : null,
    messages,
  );

  const onProviderModelSelect = (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { focusComposer?: boolean; modelOptions?: ModelSelection["options"] },
  ) => {
    if (!activeThread) return;
    cancelHeldComposerSend(composerTargetKey(composerDraftTarget));
    const entry = providerStatuses.find((snapshot) => snapshot.instanceId === instanceId);
    const resolvedDriverKind = entry?.driver ?? null;
    if (
      !supportsProviderSwitchingViaHandoff &&
      lockedProvider !== null &&
      resolvedDriverKind !== null &&
      resolvedDriverKind !== lockedProvider
    ) {
      if (options?.focusComposer !== false) scheduleComposerFocus();
      return;
    }
    if (
      !supportsProviderSwitchingViaHandoff &&
      lockedProvider !== null &&
      activeRuntime?.providerInstanceId
    ) {
      const currentEntry = providerStatuses.find(
        (snapshot) => snapshot.instanceId === activeRuntime.providerInstanceId,
      );
      if (
        currentEntry?.continuation?.groupKey &&
        entry?.continuation?.groupKey &&
        currentEntry.continuation.groupKey !== entry.continuation.groupKey
      ) {
        if (options?.focusComposer !== false) scheduleComposerFocus();
        return;
      }
    }
    // The picker lists an unavailable or hidden model only as the active selection, so re-picking keeps it.
    const resolvedModel = resolveAppModelSelectionForInstance(
      instanceId,
      settings,
      providerStatuses,
      model,
      {
        preserveUnavailableSelection: true,
        preserveHiddenSelection:
          threadHasStarted(activeThread) &&
          activeThread.modelSelection.instanceId === instanceId &&
          activeThread.modelSelection.model === model,
      },
    );
    const storedDraft = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
    const draft = draftModelSelectionApplies(storedDraft, threadHasStarted(activeThread))
      ? storedDraft
      : null;
    const shownInstanceId =
      draft?.activeProvider ??
      activeRuntime?.providerInstanceId ??
      activeThread.modelSelection.instanceId;
    const shownSelection =
      draft?.modelSelectionByProvider[shownInstanceId] ?? activeThread.modelSelection;
    const hasExplicitOptions = options !== undefined && "modelOptions" in options;
    if (
      !resolvedModel ||
      (!hasExplicitOptions &&
        instanceId === shownInstanceId &&
        shownSelection.instanceId === instanceId &&
        shownSelection.model === resolvedModel)
    ) {
      // Re-picking the shown model keeps its options and saves it again if that save failed.
      if (resolvedModel && !isLocalDraftThread) applyThreadModelPick(composerDraftTarget);
      if (options?.focusComposer !== false) scheduleComposerFocus();
      return;
    }
    const threadSelection = activeThread.modelSelection;
    let pickOptions: ModelSelection["options"];
    let explicitEmptyCoralReset = false;
    if (hasExplicitOptions) {
      pickOptions =
        resolvedDriverKind === "coral"
          ? canonicalizeCoralOptionSelections(options.modelOptions)
          : options.modelOptions;
      explicitEmptyCoralReset = resolvedDriverKind === "coral" && pickOptions === undefined;
    } else if (resolvedDriverKind === "coral") {
      // Coral options are strictly scoped to thread + providerInstanceId + exact model.
      const draftOptionsByProvider = storedDraft?.modelOptionsByModelByProvider;
      const draftByModel =
        draftOptionsByProvider !== undefined && Object.hasOwn(draftOptionsByProvider, instanceId)
          ? draftOptionsByProvider[instanceId]
          : undefined;
      if (draftByModel !== undefined && Object.hasOwn(draftByModel, resolvedModel)) {
        pickOptions = canonicalizeCoralOptionSelections(draftByModel[resolvedModel]);
        explicitEmptyCoralReset = pickOptions === undefined;
      } else {
        const serverModelSettings =
          !isLocalDraftThread && typeof composerDraftTarget !== "string"
            ? registry.get(environmentThreadDetails.threadAtom(composerDraftTarget))?.projection
                .thread.modelSettings
            : undefined;
        const savedServerOptions = lookupThreadModelSettings(
          serverModelSettings,
          instanceId,
          resolvedModel,
        );
        pickOptions =
          savedServerOptions !== undefined
            ? savedServerOptions
            : threadSelection.instanceId === instanceId && threadSelection.model === resolvedModel
              ? canonicalizeCoralOptionSelections(threadSelection.options)
              : undefined;
      }
    } else {
      const rememberedOptions = rememberedModelOptions(instanceId, resolvedModel);
      // This pick replaces the stored options, so the thread's own model carries them over.
      pickOptions =
        rememberedOptions !== undefined && rememberedOptions.length > 0
          ? rememberedOptions
          : threadSelection.instanceId === instanceId &&
              entry !== undefined &&
              isSameModel(
                { providers: providerStatuses, selectedProvider: entry.driver, settings },
                threadSelection,
                { instanceId, model: resolvedModel },
              )
            ? threadSelection.options
            : undefined;
    }
    const nextModelSelection: ModelSelection =
      resolvedDriverKind === "coral"
        ? explicitEmptyCoralReset
          ? { instanceId, model: resolvedModel, options: [] }
          : canonicalizeCoralModelSelection(
              createModelSelection(instanceId, resolvedModel, pickOptions),
            )
        : normalizeSelectionOptions(
            createModelSelection(instanceId, resolvedModel, pickOptions),
            entry?.driver,
            entry?.models.find((candidate) => candidate.slug === resolvedModel)?.capabilities,
          );
    const modelChangeBlockReason = getStartedThreadModelChangeBlockReason(
      {
        hasStartedSession: activeRuntime !== null,
        supportsProviderSwitchingViaHandoff,
        currentModelSelection: activeThread.modelSelection,
        currentProviderInstanceId: activeRuntime?.providerInstanceId ?? null,
        nextModelSelection,
      },
      messages,
    );
    if (modelChangeBlockReason) {
      toastManager.add({
        type: "warning",
        title: modelChangeBlockReason.title,
        description: modelChangeBlockReason.description,
      });
      if (options?.focusComposer !== false) scheduleComposerFocus();
      return;
    }
    if (
      resolvedDriverKind === "coral" &&
      !isLocalDraftThread &&
      typeof composerDraftTarget !== "string"
    ) {
      const projection = registry.get(
        environmentThreadDetails.threadAtom(composerDraftTarget),
      )?.projection;
      const cwd =
        activeThread.worktreePath ??
        registry
          .get(environmentProjects.projectsAtom)
          .find(
            (project) =>
              project.environmentId === activeThread.environmentId &&
              project.id === activeThread.projectId,
          )?.workspaceRoot ??
        null;
      const coralModelFitMismatch = getCoralModelFitMismatch({
        provider: entry,
        cwd,
        projection,
        currentSelection: shownSelection,
        targetSelection: nextModelSelection,
        isIdle: activeRuntime?.activeRunId == null,
      });
      if (coralModelFitMismatch !== null) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            ...formatCoralModelFitWarning(coralModelFitMismatch, messages, getLocale()),
          }),
        );
        if (options?.focusComposer !== false) scheduleComposerFocus();
        return;
      }
    }
    setComposerDraftModelSelection(composerDraftTarget, nextModelSelection, {
      explicit: true,
      replaceOptions: true,
    });
    setStickyComposerModelSelection(nextModelSelection);
    if (!isLocalDraftThread) applyThreadModelPick(composerDraftTarget);
    if (options?.focusComposer !== false) scheduleComposerFocus();
  };
  const onProviderModelSelectStable = useStableCallback(onProviderModelSelect);
  const onEnvModeChange = (mode: DraftThreadEnvMode) => {
    if (multipleModelSelections !== null) return;
    cancelHeldComposerSend(composerTargetKey(composerDraftTarget));
    if (canOverrideServerThreadEnvMode) {
      if (activeThread) setPendingServerThreadEnvModeEntry({ threadId: activeThread.id, mode });
      scheduleComposerFocus();
      return;
    }
    if (isLocalDraftThread) {
      setDraftThreadContext(composerDraftTarget, {
        envMode: mode,
        workspaceExplicit: true,
        startFromOrigin: resolveNewDraftStartFromOrigin({
          envMode: mode,
          newWorktreesStartFromOrigin: activeProjectSettings.settings.newWorktreesStartFromOrigin,
        }),
        ...(mode === "worktree" && draftThread?.worktreePath ? { worktreePath: null } : {}),
      });
    }
    scheduleComposerFocus();
  };
  const onEnvModeChangeStable = useStableCallback(onEnvModeChange);

  // Reads only the id: the shell changes on every streamed event, and a new handler
  // re-renders the branch toolbar and thread details panel with it.
  const activeThreadId = activeThread?.id;
  const onStartFromOriginChange = (nextStartFromOrigin: boolean) => {
    cancelHeldComposerSend(composerTargetKey(composerDraftTarget));
    if (canOverrideServerThreadEnvMode && activeThreadId !== undefined) {
      setPendingServerThreadStartFromOriginByThreadId((current) =>
        current[activeThreadId] === nextStartFromOrigin
          ? current
          : { ...current, [activeThreadId]: nextStartFromOrigin },
      );
      return;
    }
    if (isLocalDraftThread) {
      setDraftThreadContext(composerDraftTarget, {
        startFromOrigin: nextStartFromOrigin,
        workspaceExplicit: true,
      });
    }
  };
  return {
    getModelDisabledReason,
    handleInteractionModeChange,
    handleInteractionModeChangeStable,
    handleRuntimeModeChangeStable,
    onEnvModeChangeStable,
    onProviderModelSelectStable,
    onStartFromOriginChange,
    openProviderSetupStable,
    toggleInteractionModeStable,
  };
}

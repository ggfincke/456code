import { COMPACT_COMMAND_PATTERN } from "@456code/client-runtime/state/context-window";
import {
  formatCoralModelFitWarning,
  getCoralModelFitMismatch,
} from "@456code/client-runtime/state/coral-model-fit";
import {
  formatCoralSendRefusal,
  prepareComposerTargets,
} from "@456code/client-runtime/state/coral-send-policy";
import type { ThreadStructure } from "@456code/client-runtime/state/models";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import type { OrchestrationV2ThreadModelSettings } from "@456code/contracts/orchestrationV2";
import { ProviderDriverKind } from "@456code/contracts/providerInstance";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type RuntimeMode,
} from "@456code/contracts/providerPolicy";
import type { ServerConfig } from "@456code/contracts/server";
import { canonicalizeCoralModelSelection } from "@456code/shared/coralModelSettings";
import { modelSelectionsEqual } from "@456code/shared/model";
import * as Atom from "effect/reactivity/Atom";
import { type M, getLocale } from "gt-react-native";

import { serverConfigForCwd, withSavedCoralThreadOptions } from "../lib/modelOptions";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "./atom-registry";
import type { QueuedThreadMessage } from "./thread-outbox-model";
import {
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  releaseComposerDraftModelSelection,
  waitForComposerDraftsLoaded,
} from "./use-composer-drafts";

const CORAL = ProviderDriverKind.make("coral");

export function isCoralSelection(
  config: ServerConfig | null | undefined,
  { instanceId }: ModelSelection,
): boolean {
  const driver =
    config?.providers.find((provider) => provider.instanceId === instanceId)?.driver ??
    config?.settings?.providerInstances[instanceId]?.driver;
  return driver === CORAL;
}

/**
 * A pick with the options this thread saved for that model, since the server clears them for a sent
 * pick that has none. An empty list is the user's own reset and stays.
 */
export function withCoralPickOptions(
  pick: ModelSelection,
  thread: {
    readonly modelSelection: ModelSelection;
    readonly modelSettings: OrchestrationV2ThreadModelSettings | undefined;
  },
): ModelSelection {
  return pick.options === undefined
    ? withSavedCoralThreadOptions({
        pick,
        draftSelection: undefined,
        threadSelection: thread.modelSelection,
        modelSettings: thread.modelSettings,
      })
    : pick;
}

/** A queued message's own pick. The server keeps no options for Auto, which must not read as unset. */
export function queuedCoralPick(
  config: ServerConfig | null | undefined,
  selection: ModelSelection,
): ModelSelection {
  return selection.options === undefined && isCoralSelection(config, selection)
    ? { ...selection, options: [] }
    : selection;
}

/** A Coral send without a pick leaves its model out, so a change made on another device stands. */
export function queuedModelFields(input: {
  readonly config: ServerConfig | null | undefined;
  readonly pick: ModelSelection | undefined;
  readonly selection: ModelSelection;
  readonly threadSelection: ModelSelection;
}): Pick<QueuedThreadMessage, "modelSelection" | "usesThreadModel"> {
  // an unstarted thread whose agent cannot run falls back to another model, which has to be sent
  if (input.pick !== undefined || !modelSelectionsEqual(input.selection, input.threadSelection)) {
    return { modelSelection: input.selection };
  }
  return isCoralSelection(input.config, input.selection)
    ? { usesThreadModel: true }
    : { modelSelection: input.selection, usesThreadModel: true };
}

/** The user picked no model and the thread runs Coral by now, so its own selection stands. */
export function leavesModelToThread(
  message: QueuedThreadMessage,
  config: ServerConfig | null,
  thread: { readonly modelSelection: ModelSelection } | null | undefined,
): boolean {
  if (message.usesThreadModel === true && message.modelSelection === undefined) return true;
  return (
    (message.usesThreadModel === true || message.modelSelection === undefined) &&
    thread != null &&
    isCoralSelection(config, thread.modelSelection)
  );
}

/** Why Coral cannot take this message, or null when it can or another provider gets it. */
export function coralSendRefusal(
  input: {
    readonly config: ServerConfig | null | undefined;
    readonly selection: ModelSelection;
    readonly runtimeMode: RuntimeMode;
    readonly attachmentCount: number;
    readonly text: string;
  },
  m: M,
): string | null {
  if (!isCoralSelection(input.config, input.selection)) return null;
  const { refusal } = prepareComposerTargets(
    [
      {
        provider: CORAL,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        model: input.selection.model,
      },
    ],
    input.runtimeMode,
    input.attachmentCount,
    input.text,
  );
  return refusal === null ? null : formatCoralSendRefusal(refusal, m);
}

/** The warning when an idle conversation cannot fit the selection; null whenever that is unsure. */
export function coralFitWarning(
  input: {
    readonly config: ServerConfig | null | undefined;
    readonly cwd: string | null;
    readonly projection:
      | Pick<ThreadStructure, "thread" | "providerThreads" | "runs">
      | null
      | undefined;
    readonly selection: ModelSelection;
  },
  m: M,
): { readonly title: string; readonly description: string } | null {
  if (!isCoralSelection(input.config, input.selection)) return null;
  const mismatch = getCoralModelFitMismatch({
    provider: serverConfigForCwd(input.config, input.cwd)?.providers.find(
      (provider) => provider.instanceId === input.selection.instanceId,
    ),
    cwd: input.cwd,
    projection: input.projection,
    targetSelection: input.selection,
  });
  return mismatch === null ? null : formatCoralModelFitWarning(mismatch, m, getLocale());
}

/** Messages this device delivered to Coral whose turn the server can still refuse. */
export const openCoralSendsAtom = Atom.make<ReadonlyArray<QueuedThreadMessage>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:open-coral-sends"),
);

export function trackCoralSend(message: QueuedThreadMessage): void {
  if (message.restoreToDraft === false || COMPACT_COMMAND_PATTERN.test(message.text.trim())) return;
  appAtomRegistry.set(openCoralSendsAtom, [
    ...appAtomRegistry
      .get(openCoralSendsAtom)
      .filter(({ messageId }) => messageId !== message.messageId),
    message,
  ]);
}

/** Forgets each send whose turn ended, first giving a refused one back to an empty composer. */
export function settleCoralSends(
  threadKey: string,
  projection: Pick<ThreadStructure, "runs" | "turnItems">,
): void {
  for (const sent of appAtomRegistry.get(openCoralSendsAtom)) {
    if (scopedThreadKey(sent.environmentId, sent.threadId) !== threadKey) continue;
    const run = projection.runs.find(({ userMessageId }) => userMessageId === sent.messageId);
    if (run === undefined) continue;
    const error = projection.turnItems.find(
      (item) => item.type === "error" && item.runId === run.id,
    );
    // a failed run can arrive before the error that says why
    const ended =
      run.status === "completed" ||
      run.status === "interrupted" ||
      run.status === "cancelled" ||
      run.status === "rolled_back";
    if (error === undefined && !ended) continue;
    appAtomRegistry.set(
      openCoralSendsAtom,
      appAtomRegistry
        .get(openCoralSendsAtom)
        .filter(({ messageId }) => messageId !== sent.messageId),
    );
    if (error?.type === "error" && error.failure.code === "coral_selection_rejected") {
      void restoreRefusedSend(threadKey, sent);
    }
  }
}

async function restoreRefusedSend(threadKey: string, sent: QueuedThreadMessage): Promise<void> {
  await waitForComposerDraftsLoaded();
  const draft = getComposerDraftSnapshot(threadKey);
  // the server went back to the selection it had, so the refused pick must not be sent again
  if (
    sent.modelSelection !== undefined &&
    draft.modelSelection !== undefined &&
    modelSelectionsEqual(
      canonicalizeCoralModelSelection(draft.modelSelection),
      canonicalizeCoralModelSelection(sent.modelSelection),
    )
  ) {
    releaseComposerDraftModelSelection(threadKey, draft.modelSelection);
  }
  if (
    draft.text.trim().length > 0 ||
    draft.attachments.length > 0 ||
    (draft.context?.records.length ?? 0) > 0
  ) {
    return;
  }
  await mergeComposerDraftContent(threadKey, {
    text: sent.text,
    context: sent.context,
    attachments: [],
  }).catch((error: unknown) => {
    // the composer already shows the text; only saving it to disk failed
    console.warn("[coral-send] could not save a refused message to the draft", error);
  });
}

// apps/mobile/src/fincke/implement-plan.tsx
// the plan card's pill for the latest proposed plan: implement it, or set up a fan-out that does
import { StackActions, useNavigation } from "@react-navigation/native";
import { fanOutAggressionLabel, fanOutWorkingNow } from "@456code/client-runtime/fan-out";
import {
  buildPlanImplementationPrompt,
  readyProposedPlan,
} from "@456code/client-runtime/proposed-plan";
import type { EnvironmentThreadShell } from "@456code/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@456code/contracts/auth";
import { CommandId, MessageId, type PlanId, type ProjectId } from "@456code/contracts/baseSchemas";
import type { ScopedThreadRef } from "@456code/contracts/environment";
import type { ProviderInteractionMode } from "@456code/contracts/providerPolicy";
import type { ServerConfig } from "@456code/contracts/server";
import { msg, useGT, useMessages } from "gt-react-native";
import { createContext, use, useRef, useState, type ReactNode } from "react";
import { Keyboard, Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import type { MessageResolver } from "../i18n/messages";
import { cn } from "../lib/cn";
import { makeQueuedMessageMetadata } from "../lib/commandMetadata";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
} from "../lib/modelOptions";
import { scopedThreadKey } from "../lib/scopedEntities";
import { readEnvironmentScope } from "../state/session";
import { clearThreadComposerError, setThreadComposerError } from "../state/thread-composer-error";
import { enqueueThreadOutboxMessage } from "../state/thread-outbox";
import {
  getComposerDraftSnapshot,
  replaceComposerDraftAttachments,
  setComposerDraftText,
  updateComposerDraftSettings,
} from "../state/use-composer-drafts";
import { useQuietThreadStructure } from "../state/use-thread-detail";
import { canLeadFanOut } from "./consultation";
import { withDraftDepth } from "./depth";
import { draftFanOutNote } from "./fanOut";
import { fanOutModelView } from "./fanOutModels";
import { draftFanOutLineup } from "./fanOutSend";
import type { FanOutSheetParams } from "./FanOutSheet";
import { useFanOutModels } from "./fanOutState";

const ThemedSvg = withUniwind(Svg);

// what the thread screen knows about sending; the plan card derives the plan itself so only
// plan cards subscribe to the thread structure, not the whole screen during a run
interface ImplementPlanInput {
  // the shell w/ the composer's draft model, runtime & interaction mode applied
  readonly thread: EnvironmentThreadShell;
  readonly detailRef: ScopedThreadRef | null;
  readonly serverConfig: ServerConfig | null;
  readonly connected: boolean;
  readonly canOperate: boolean;
  readonly busy: boolean;
  readonly awaitingUserInput: boolean;
  readonly onUpdateInteractionMode: ((mode: ProviderInteractionMode) => void) | undefined;
  readonly onSent: () => void;
}

const ImplementPlanContext = createContext<ImplementPlanInput | null>(null);

// wraps a screen's returned tree as a call so the hook doesn't re-indent upstream's JSX
export function withImplementPlan(input: ImplementPlanInput, children: ReactNode) {
  return <ImplementPlanContext value={input}>{children}</ImplementPlanContext>;
}

/** Implements the plan as it is, or sets up a fan-out for it where this thread can lead one. */
export function ImplementPlanButtons(props: { readonly planId: PlanId }) {
  const gt = useGT();
  const m = useMessages();
  const input = use(ImplementPlanContext);
  const structure = useQuietThreadStructure(input?.detailRef ?? null);
  const { last } = useFanOutModels(input?.thread.environmentId ?? null);
  const navigation = useNavigation();
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  if (input === null) return null;
  const { thread, serverConfig } = input;
  const plan = readyProposedPlan({
    projection: structure?.projection,
    latestRunId: thread.latestRun?.runId,
    interactionMode: thread.interactionMode,
  });
  if (plan === null || plan.id !== props.planId || !input.canOperate || input.awaitingUserInput) {
    return null;
  }
  const lineup = canLeadFanOut(serverConfig, thread.modelSelection, {
    lineage: thread.lineage,
    projection: structure?.projection,
  })
    ? { config: serverConfig, edited: undefined, last }
    : null;
  const threadKey = scopedThreadKey(thread.environmentId, thread.id);
  // sending the draft is what implements the plan, so its lineup can still change
  const fanOut = () =>
    draftPlanFanOut(threadKey, m, () => {
      Keyboard.dismiss();
      navigation.dispatch(
        StackActions.push("FanOut", {
          environmentId: thread.environmentId,
          projectId: thread.projectId,
          threadId: thread.id,
          draftKey: threadKey,
        } satisfies FanOutSheetParams),
      );
    });
  const implement = async () => {
    if (
      inFlight.current ||
      !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)
    )
      return;
    if (
      input.connected &&
      isModelSelectionUnavailable(serverConfig, thread.modelSelection, thread.projectId)
    ) {
      const { title, detail } = describeUnavailableModelSelection(
        serverConfig,
        thread.modelSelection,
        thread.projectId,
      );
      Dialog.alert(title, detail);
      return;
    }
    const text = buildPlanImplementationPrompt(plan.planMarkdown);
    const metadata = makeQueuedMessageMetadata();
    inFlight.current = true;
    setSending(true);
    clearThreadComposerError(threadKey);
    const failure = await queueImplementation(thread, plan.id, text, metadata);
    if (failure === null) {
      // leaving plan mode clears the composer's Plan chip, as web does after Implement
      input.onUpdateInteractionMode?.("default");
      input.onSent();
    } else {
      setThreadComposerError(threadKey, failure);
    }
    inFlight.current = false;
    setSending(false);
  };
  const disabled = input.busy || sending;

  return (
    <View className={cn("flex-row overflow-hidden rounded-full", disabled && "opacity-50")}>
      <PillHalf
        label={gt({ context: "verb, builds the plan" })`Implement`}
        disabled={disabled}
        busy={sending}
        onPress={() => void implement()}
      >
        <SymbolView
          name="arrow.up"
          size={18}
          weight="semibold"
          tintColorClassName="accent-primary-foreground"
        />
      </PillHalf>
      {lineup === null ? null : (
        <>
          <View className="w-px bg-primary">
            <View className="flex-1 bg-primary-foreground/25" />
          </View>
          <PillHalf
            label={gt`Implement with fan-out`}
            hint={fanOutSummary(lineup, thread.projectId, m)}
            disabled={disabled}
            onPress={fanOut}
          >
            <SplitGlyph />
          </PillHalf>
        </>
      )}
    </View>
  );
}

function PillHalf(props: {
  readonly label: string;
  readonly hint?: string;
  readonly disabled: boolean;
  readonly busy?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityHint={props.hint}
      accessibilityState={{ disabled: props.disabled, busy: props.busy }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="h-[44px] w-[52px] items-center justify-center bg-primary active:opacity-70"
    >
      {props.busy ? (
        <AppActivityIndicator colorClassName="accent-primary-foreground" />
      ) : (
        props.children
      )}
    </Pressable>
  );
}

/** Lucide's `split`, which web shows for a fan-out; no system symbol looks like it. */
function SplitGlyph() {
  return (
    <ThemedSvg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      colorClassName="accent-primary-foreground"
    >
      <Path
        d="M16 3h5v5M8 3H3v5M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3M15 9l6-6"
        stroke="currentColor"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </ThemedSvg>
  );
}

function fanOutSummary(
  input: Parameters<typeof draftFanOutLineup>[0],
  projectId: ProjectId,
  resolve: MessageResolver,
): string {
  const lineup = draftFanOutLineup(input);
  const { config } = input;
  const workers = fanOutWorkingNow(lineup, {
    providers: config.providers,
    settings: config.settings,
    projectId,
    now: 0,
  });
  return [
    fanOutAggressionLabel(lineup.aggression, resolve),
    ...workers.map((worker) => fanOutModelView(config, worker, projectId).name),
  ].join(", ");
}

/** Makes the draft only `$fan-out`, since more text would send a new request, not the plan. */
function draftPlanFanOut(draftKey: string, resolve: MessageResolver, onReady: () => void) {
  const draft = getComposerDraftSnapshot(draftKey);
  const textOnly = draft.attachments.length === 0;
  if (textOnly && draftFanOutNote(draft.text) === "") {
    onReady();
    return;
  }
  const replace = () => {
    replaceComposerDraftAttachments(draftKey, []);
    setComposerDraftText(draftKey, "$fan-out ");
    onReady();
  };
  if (textOnly && draft.text.trim() === "") {
    replace();
    return;
  }
  Dialog.alert(
    resolve(msg("Replace draft?")),
    resolve(msg("The fan-out is set up in the composer, which already has a draft.")),
    [
      { text: resolve(msg("Keep mine")), style: "cancel" },
      {
        text: resolve(msg({ context: "verb, replaces the draft" })`Replace`),
        style: "destructive",
        onPress: replace,
      },
    ],
  );
}

// the try/catch lives outside the component: the React Compiler can't lower conditionals or
// finally clauses inside one. resolves to an error message, or null once the message is queued
async function queueImplementation(
  thread: EnvironmentThreadShell,
  planId: PlanId,
  text: string,
  metadata: ReturnType<typeof makeQueuedMessageMetadata>,
): Promise<string | null> {
  try {
    const draftKey = scopedThreadKey(thread.environmentId, thread.id);
    const draft = getComposerDraftSnapshot(draftKey);
    // The composer shows this depth for whatever the thread is sent next, and that is the plan.
    const context = withDraftDepth(undefined, {
      environmentId: thread.environmentId,
      threadId: thread.id,
      edited: draft.depth,
    });
    await enqueueThreadOutboxMessage({
      environmentId: thread.environmentId,
      threadId: thread.id,
      messageId: MessageId.make(metadata.messageId),
      commandId: CommandId.make(metadata.commandId),
      text,
      ...(context ? { context } : {}),
      attachments: [],
      modelSelection: thread.modelSelection,
      runtimeMode: thread.runtimeMode,
      interactionMode: "default",
      sourceProposedPlan: { threadId: thread.id, planId },
      createdAt: metadata.createdAt,
    });
    // A message the user has started keeps its pick.
    if (draft.text.trim() === "" && draft.attachments.length === 0) {
      updateComposerDraftSettings(draftKey, { depth: undefined });
    }
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Failed to save the queued message.";
  }
}

// packages/client-runtime/src/crossCheck.ts
// starts a cross-check: forks a thread, then sends the cross-check message on another model
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  CrossCheckContextRecord,
  OrchestrationMessageContext,
} from "@t3tools/contracts/composerContext";
import type { ModelCapabilities, ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import {
  formatComposerContextReference,
  sanitizeComposerContextLabel,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import {
  buildProviderOptionSelectionsFromDescriptors,
  getProviderOptionDescriptors,
} from "@t3tools/shared/model";

import {
  getDescriptorStringValue,
  isReasoningSelect,
  replaceDescriptorCurrentValue,
  selectableProviderOptionChoices,
} from "./modelTraits.ts";
import type { AtomCommandResult } from "./state/runtime.ts";

const CROSS_CHECK_TITLE_PREFIX = "Cross-check: ";

/** What the user picked: where to fork, and who checks it. */
export interface CrossCheckPick {
  /** Null forks the source thread's last finished turn. */
  readonly run: { readonly sourceThreadId: ThreadId; readonly runId: RunId } | null;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
}

export function crossCheckTitle(sourceTitle: string): string {
  const title = sourceTitle.trim();
  return title.startsWith(CROSS_CHECK_TITLE_PREFIX) ? title : `${CROSS_CHECK_TITLE_PREFIX}${title}`;
}

/** The server forks only completed, checkpointed turns when no turn is named. */
export function hasCrossCheckableRun(
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "status" | "checkpointId">>,
): boolean {
  return runs.some((run) => run.status === "completed" && run.checkpointId !== null);
}

/** The fork's first message: the `/crosscheck` chip, then whatever the user typed after it. */
export function crossCheckMessage(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly model: string;
  readonly note: string;
  readonly context?: OrchestrationMessageContext | undefined;
}): { readonly text: string; readonly context: OrchestrationMessageContext } {
  const record: CrossCheckContextRecord = {
    version: 1,
    kind: "crosscheck",
    contextId: toKindScopedComposerContextId("crosscheck", input.threadId),
    label: "/crosscheck",
    environmentId: input.environmentId,
    threadId: input.threadId,
    title: sanitizeComposerContextLabel(input.title, "thread"),
    model: sanitizeComposerContextLabel(input.model, "model"),
  };
  return {
    text: `${formatComposerContextReference(record)} ${input.note}`.trim(),
    context: { version: 1, ...input.context, records: [record, ...(input.context?.records ?? [])] },
  };
}

interface CrossCheckModel {
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly capabilities: ModelCapabilities;
}

/** Keeps the effort shown in the picker when the picked model has that level too. */
export function carryCrossCheckEffort(
  from: CrossCheckModel & { readonly options?: ReadonlyArray<ProviderOptionSelection> | undefined },
  to: CrossCheckModel,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  const shown = getProviderOptionDescriptors({
    caps: from.capabilities,
    selections: from.options,
  }).find(isReasoningSelect);
  const level = shown ? getDescriptorStringValue(shown) : null;
  const descriptors = getProviderOptionDescriptors({ caps: to.capabilities });
  const target = descriptors.find(isReasoningSelect);
  if (
    level === null ||
    target === undefined ||
    !selectableProviderOptionChoices(target).some((choice) => choice.id === level)
  ) {
    return undefined;
  }
  return buildProviderOptionSelectionsFromDescriptors(
    replaceDescriptorCurrentValue(descriptors, target.id, level),
  );
}

type StepResult = AtomCommandResult<unknown, unknown>;
type StepFailure = Extract<StepResult, { readonly _tag: "Failure" }>;

/** The client's own commands, in the order a cross-check runs them. */
export interface CrossCheckForkSteps {
  readonly fork: () => Promise<StepResult>;
  /** The new thread's permission mode once it reaches this client, or null when it never does. */
  readonly awaitFork: () => Promise<RuntimeMode | null>;
  readonly setRuntimeMode: () => Promise<StepResult>;
  readonly send: () => Promise<StepResult>;
  /** Deletes the fork if nothing was sent to it. */
  readonly discard: () => void;
}

export type CrossCheckForkOutcome =
  | { readonly status: "started" }
  | {
      readonly status: "failed";
      readonly step: "fork" | "reach" | "permissions" | "send";
      readonly failure: StepFailure | null;
    };

export async function runCrossCheckFork(
  runtimeMode: RuntimeMode,
  steps: CrossCheckForkSteps,
): Promise<CrossCheckForkOutcome> {
  const fork = await steps.fork();
  if (fork._tag === "Failure") return { status: "failed", step: "fork", failure: fork };
  const failed = (
    step: "reach" | "permissions" | "send",
    failure: StepFailure | null,
  ): CrossCheckForkOutcome => {
    steps.discard();
    return { status: "failed", step, failure };
  };
  const forkMode = await steps.awaitFork();
  if (forkMode === null) return failed("reach", null);
  if (forkMode !== runtimeMode) {
    const mode = await steps.setRuntimeMode();
    if (mode._tag === "Failure") return failed("permissions", mode);
  }
  const sent = await steps.send();
  return sent._tag === "Failure" ? failed("send", sent) : { status: "started" };
}

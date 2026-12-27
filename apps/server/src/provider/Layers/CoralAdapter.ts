// apps/server/src/provider/Layers/CoralAdapter.ts
// adapts coral sessions and their permission modes to upstream v2 orchestration
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ProviderCapabilities } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { CoralSessionInsights } from "@t3tools/contracts/providerRuntime";
import type { CoralSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as EffectAcpErrors from "effect-acp/errors";

import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import {
  AcpProviderCapabilities,
  makeAcpAdapter,
  type AcpAdapterOptions,
} from "@t3tools/provider-acp/server/adapter";
import {
  applyCoralAcpModelSelection,
  applyCoralAcpRuntimeMode,
  CORAL_MODEL_OPTIONS,
  coralModelsFromSessionSetup,
  currentCoralModelFromSessionSetup,
  isCoralRuntimeMode,
  makeCoralAcpRuntime,
  type CoralRuntimeMode,
} from "../acp/CoralAcpSupport.ts";

const DRIVER = ProviderDriverKind.make("coral");
const readCompaction = Schema.decodeUnknownOption(
  Schema.Struct({
    status: Schema.Literals(["saved", "unchanged", "cancelled", "stale"]),
  }),
);
const readInsights = Schema.decodeUnknownOption(CoralSessionInsights);
const isAcpRequestError = Schema.is(EffectAcpErrors.AcpRequestError);
const CAPABILITIES = {
  ...AcpProviderCapabilities,
  sessions: {
    ...AcpProviderCapabilities.sessions,
    supportsModelSwitchInSession: true,
    // applyRuntimePolicy pushes the mode before each prompt, so a switch keeps the session
    supportsRuntimeModeSwitchInSession: true,
  },
  threads: {
    ...AcpProviderCapabilities.threads,
    canRollbackThread: false,
  },
  turns: {
    ...AcpProviderCapabilities.turns,
    supportsActiveSteering: false,
    supportsSteeringByInterruptRestart: false,
    supportsQueuedMessages: true,
  },
  planning: {
    ...AcpProviderCapabilities.planning,
    supportsStructuredQuestions: false,
  },
} satisfies OrchestrationV2ProviderCapabilities;

export interface CoralAdapterLiveOptions extends Omit<AcpAdapterOptions, "flavor"> {
  readonly environment: NodeJS.ProcessEnv;
  readonly onSessionSetup?: (
    sessionSetupResult: Parameters<typeof coralModelsFromSessionSetup>[0],
  ) => Effect.Effect<void>;
}

// runtime policy resolves a saved auto selection to auto-accept edits before session setup
const validatePolicy = (policy: ProviderAdapter.ProviderAdapterRuntimePolicy) =>
  isCoralRuntimeMode(policy.runtimeMode) &&
  (policy.interactionMode === "default" || policy.interactionMode === "plan")
    ? Effect.void
    : Effect.fail(
        new ProviderAdapter.ProviderAdapterProtocolError({
          driver: DRIVER,
          detail:
            "Coral supports Supervised, Auto-accept edits and Full access in Default or Plan mode.",
        }),
      );

// plan routes edits and commands through ACP permissions; supervised is also the type-level fallback
const coralRuntimeMode = (policy: ProviderAdapter.ProviderAdapterRuntimePolicy): CoralRuntimeMode =>
  policy.interactionMode === "plan"
    ? "approval-required"
    : isCoralRuntimeMode(policy.runtimeMode)
      ? policy.runtimeMode
      : "approval-required";

// only the runtime policy owns permission mode
const nativeCoralModelSelection = ({
  instanceId,
  model,
  options,
}: ModelSelection): ModelSelection => {
  const selection = options?.filter((option) => CORAL_MODEL_OPTIONS.includes(option.id));
  return { instanceId, model, ...(selection?.length ? { options: selection } : {}) };
};

// coral words its request errors for the user; other causes may be raw defects
const coralPromptFailure = (cause: unknown) =>
  makeProviderFailure({
    cause,
    class: "provider_error",
    ...(isAcpRequestError(cause) ? { message: cause.errorMessage, code: String(cause.code) } : {}),
  });

// pass deferred-proxy only to tool-enabled coral terminals without enabling ACP deferred policy
const coralProcessEnvironment = (
  base: NodeJS.ProcessEnv,
  mcpEnv: NodeJS.ProcessEnv | undefined,
): NodeJS.ProcessEnv => {
  const { T3_ACP_MCP_TOOL_EXPOSURE: _ambientExposure, ...rest } = base;
  return {
    ...rest,
    ...mcpEnv,
    ...(mcpEnv?.T3_ACP_MCP_ENDPOINT !== undefined && mcpEnv.T3_ACP_MCP_AUTHORIZATION !== undefined
      ? { T3_ACP_MCP_TOOL_EXPOSURE: "deferred-proxy" }
      : {}),
  };
};

export const makeCoralAdapter = Effect.fn("makeCoralAdapter")(function* (
  coralSettings: CoralSettings,
  options: CoralAdapterLiveOptions,
) {
  const crypto = yield* SecureRandom.SecureRandom;
  const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const adapter = yield* makeAcpAdapter({
    ...options,
    flavor: {
      driver: DRIVER,
      runtimeHarness: "Coral",
      // only explicit hosted refs leave Ollama, including when local tags contain slashes
      compactInstructions: (model) => !/^(?:openai|anthropic|google)\/.+/.test(model.trim()),
      reportsPerTurnPromptUsage: true,
      readSessionInsights: (meta) =>
        Option.getOrUndefined(readInsights(meta?.["coral.dev/session"])),
      // coral rejects a second session/new with session_busy
      oneSessionPerProcess: true,
      compactSession: {
        supported: (init) => init.agentCapabilities?._meta?.["coral.dev/compact"] === 1,
        compact: Effect.fn("Coral.compact")(function* (runtime, sessionId) {
          const response = yield* runtime.request("_coral/compact", { sessionId });
          const outcome = Option.getOrUndefined(readCompaction(response));
          if (!outcome)
            return yield* EffectAcpErrors.AcpRequestError.invalidParams(
              "Coral did not confirm compaction.",
            );
          return outcome.status;
        }),
      },
      capabilities: CAPABILITIES,
      sessionModeForPolicy: () => "default",
      promptFailure: coralPromptFailure,
      promptMeta: ({ initializeResult, userGoalSpan }) =>
        userGoalSpan !== undefined &&
        initializeResult.agentCapabilities?._meta?.["coral.dev/userGoal"] === 1
          ? { "coral.dev/userGoal": userGoalSpan }
          : undefined,
      makeRuntime: (input) =>
        makeCoralAcpRuntime({
          ...input,
          coralSettings,
          childProcessSpawner,
          environment: coralProcessEnvironment(options.environment, input.processEnvironment),
        }).pipe(
          Effect.provideService(SecureRandom.SecureRandom, crypto),
          Effect.map((runtime) => ({
            ...runtime,
            start: () =>
              runtime.start().pipe(
                Effect.tap(() =>
                  applyCoralAcpRuntimeMode({
                    runtime,
                    runtimeMode: coralRuntimeMode(input.runtimePolicy),
                    mapError: (cause) => cause,
                  }),
                ),
                Effect.tap(
                  (started) => options.onSessionSetup?.(started.sessionSetupResult) ?? Effect.void,
                ),
              ),
          })),
        ),
      applyRuntimePolicy: ({ runtime, runtimePolicy }) =>
        applyCoralAcpRuntimeMode({
          runtime,
          runtimeMode: coralRuntimeMode(runtimePolicy),
          mapError: (cause) => cause,
        }),
      ownedModelOptionIds: CORAL_MODEL_OPTIONS,
      applyModelSelection: ({ runtime, startResult, modelSelection }) =>
        applyCoralAcpModelSelection({
          runtime,
          currentModel: currentCoralModelFromSessionSetup(startResult.sessionSetupResult),
          initialEffort: startResult.sessionSetupResult.configOptions?.find(
            ({ id }) => id === "coral.effort",
          )?.currentValue,
          modelSelection,
          negotiated:
            startResult.initializeResult.agentCapabilities?._meta?.["coral.dev/settings"] === 1,
          mapError: (cause) => cause,
        }),
      onSessionConfigurationUpdate: (configOptions) =>
        options.onSessionSetup?.({ configOptions }) ?? Effect.void,
    },
  });
  return ProviderAdapter.ProviderAdapter.of({
    ...adapter,
    openSession: Effect.fn("CoralAdapter.openSession")((input) =>
      validatePolicy(input.runtimePolicy).pipe(
        Effect.andThen(
          adapter.openSession({
            ...input,
            modelSelection: nativeCoralModelSelection(input.modelSelection),
          }),
        ),
        Effect.map((session) => ({
          ...session,
          ensureThread: (thread) =>
            session.ensureThread({
              ...thread,
              modelSelection: nativeCoralModelSelection(thread.modelSelection),
            }),
          resumeThread: (thread) =>
            session.resumeThread({
              ...thread,
              ...(thread.modelSelection === undefined
                ? {}
                : { modelSelection: nativeCoralModelSelection(thread.modelSelection) }),
            }),
          startTurn: (turn) =>
            validatePolicy(turn.runtimePolicy).pipe(
              Effect.andThen(
                /^\/compact\s+\S/i.test(turn.message.text.trim())
                  ? Effect.fail(
                      new ProviderAdapter.ProviderAdapterProtocolError({
                        driver: DRIVER,
                        detail: "Coral only supports /compact without arguments.",
                      }),
                    )
                  : turn.message.attachments.length > 0
                    ? Effect.fail(
                        new ProviderAdapter.ProviderAdapterProtocolError({
                          driver: DRIVER,
                          detail: "Coral does not support attachments yet.",
                        }),
                      )
                    : session.startTurn({
                        ...turn,
                        modelSelection: nativeCoralModelSelection(turn.modelSelection),
                      }),
              ),
            ),
          respondToRuntimeRequest: (request) =>
            request.answers !== undefined
              ? Effect.fail(
                  new ProviderAdapter.ProviderAdapterProtocolError({
                    driver: DRIVER,
                    detail: "Coral does not support structured user input yet.",
                  }),
                )
              : session.respondToRuntimeRequest(request),
          rollbackThread: () =>
            Effect.fail(
              new ProviderAdapter.ProviderAdapterProtocolError({
                driver: DRIVER,
                detail: "Coral does not support conversation rollback.",
              }),
            ),
        })),
      ),
    ),
  });
});

// apps/server/src/provider/acp/CoralAcpSupport.ts
// configures coral native sessions, runtime modes and model selection
import type { CoralSettings, RuntimeMode } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as EffectAcpErrors from "effect-acp/errors";
import type * as EffectAcpSchema from "effect-acp/compat";

import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import { collectSessionConfigOptionValues } from "@t3tools/provider-acp/server/runtimeModel";

const DEFAULT_CORAL_OLLAMA_HOST = "http://localhost:11434";
export const DEFAULT_CORAL_MODEL = "qwen3.8:27b-mlx";
const CORAL_RUNTIME_MODE_CONFIG_ID = "coral.runtime-mode";
// coral advertises this option only while the session's model is hosted
export const CORAL_EFFORT_CONFIG_ID = "coral.effort";

// coral enforces these modes itself and has no auto mode
export const CORAL_SUPPORTED_RUNTIME_MODES = [
  "approval-required",
  "auto-accept-edits",
  "full-access",
] as const satisfies ReadonlyArray<RuntimeMode>;

export type CoralRuntimeMode = (typeof CORAL_SUPPORTED_RUNTIME_MODES)[number];

export function isCoralRuntimeMode(mode: RuntimeMode): mode is CoralRuntimeMode {
  return (CORAL_SUPPORTED_RUNTIME_MODES as ReadonlyArray<RuntimeMode>).includes(mode);
}

type CoralAcpRuntimeSettings = Pick<CoralSettings, "binaryPath" | "homePath" | "ollamaHost">;

export interface CoralAcpRuntimeInput extends Omit<
  AcpSessionRuntime.AcpSessionRuntimeOptions,
  "authMethodId" | "clientCapabilities" | "resumeMethod" | "spawn"
> {
  readonly childProcessSpawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  readonly coralSettings: CoralAcpRuntimeSettings | null | undefined;
  readonly environment?: NodeJS.ProcessEnv;
  readonly model?: string | null | undefined;
}

export interface CoralAcpModel {
  readonly slug: string;
  readonly name: string;
  readonly isCurrent: boolean;
}

export function normalizeCoralOllamaHost(value: string | null | undefined): string {
  const candidate = value?.trim() || DEFAULT_CORAL_OLLAMA_HOST;
  const url = new URL(candidate);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError("Coral Ollama host must use http or https.");
  }
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.toString().replace(/\/$/, "");
}

export function buildCoralAcpEnvironment(
  coralSettings: Pick<CoralSettings, "homePath"> | null | undefined,
  environment: NodeJS.ProcessEnv,
  homeDirectory: string,
): NodeJS.ProcessEnv {
  const homePath = coralSettings?.homePath.trim();
  return {
    ...environment,
    ...(homePath ? { CORAL_HOME: expandHomePath(homePath, homeDirectory) } : {}),
  };
}

function buildCoralAcpSpawnInput(
  coralSettings: Pick<CoralSettings, "binaryPath" | "ollamaHost"> | null | undefined,
  cwd: string,
  environment?: NodeJS.ProcessEnv,
  model?: string | null,
): AcpSessionRuntime.AcpSpawnInput {
  const selectedModel = model?.trim();
  return {
    command: coralSettings?.binaryPath || "coral",
    args: [
      "acp",
      "--host",
      normalizeCoralOllamaHost(coralSettings?.ollamaHost),
      ...(selectedModel ? ["--model", selectedModel] : []),
    ],
    cwd,
    ...(environment ? { env: environment } : {}),
  };
}

// the runtime skips the request when coral already reports this mode
export function applyCoralAcpRuntimeMode<E>(input: {
  readonly runtime: Pick<
    AcpSessionRuntime.AcpSessionRuntime["Service"],
    "getConfigOptions" | "setConfigOption"
  >;
  readonly runtimeMode: CoralRuntimeMode;
  readonly mapError: (cause: EffectAcpErrors.AcpError) => E;
}): Effect.Effect<void, E> {
  return input.runtime.getConfigOptions.pipe(
    Effect.flatMap((configOptions) => {
      const option = configOptions.find(({ id }) => id === CORAL_RUNTIME_MODE_CONFIG_ID);
      // older coral builds advertise only approval-required
      if (
        option !== undefined &&
        !collectSessionConfigOptionValues(option).includes(input.runtimeMode)
      ) {
        return Effect.fail(
          EffectAcpErrors.AcpRequestError.invalidParams(
            "This Coral build only supports Supervised permissions. Update Coral or switch this thread to Supervised.",
          ),
        );
      }
      return input.runtime.setConfigOption(CORAL_RUNTIME_MODE_CONFIG_ID, input.runtimeMode);
    }),
    Effect.mapError(input.mapError),
    Effect.asVoid,
  );
}

export const makeCoralAcpRuntime = Effect.fn("CoralAcpSupport.makeRuntime")(function* (
  input: CoralAcpRuntimeInput,
): Effect.fn.Return<
  AcpSessionRuntime.AcpSessionRuntime["Service"],
  EffectAcpErrors.AcpError,
  SecureRandom.SecureRandom | Scope.Scope
> {
  const acpContext = yield* Layer.build(
    AcpSessionRuntime.layer({
      ...input,
      // coral rejects any client-supplied mcp servers with invalid params
      mcpServers: [],
      acpMcpServers: [],
      authenticateOnAuthRequired: false,
      clientCapabilities: {},
      resumeMethod: "resume",
      cancelBehavior: "wait-for-prompt",
      spawn: buildCoralAcpSpawnInput(
        input.coralSettings,
        input.cwd,
        input.environment,
        input.model,
      ),
    }).pipe(
      Layer.provide(
        Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, input.childProcessSpawner),
      ),
    ),
  );
  const runtime = yield* Effect.service(AcpSessionRuntime.AcpSessionRuntime).pipe(
    Effect.provide(acpContext),
  );
  return {
    ...runtime,
    handleElicitation: () => runtime.handleElicitation(() => Effect.succeed({ action: "decline" })),
    loadSession: (sessionId) => runtime.loadSession(sessionId),
    resumeSession: (sessionId) => runtime.resumeSession(sessionId),
    forkSession: (sessionId) => runtime.forkSession(sessionId),
    start: () =>
      runtime.initialize().pipe(
        Effect.flatMap((initialized) => {
          if (
            (initialized.protocolVersion !== 1 && initialized.protocolVersion !== 2) ||
            !initialized.agentCapabilities?.sessionCapabilities?.resume
          ) {
            return Effect.fail(
              new EffectAcpErrors.AcpTransportError({
                detail: "Coral requires ACP with native session resume.",
                cause: undefined,
              }),
            );
          }
          if ((initialized.authMethods?.length ?? 0) > 0) {
            return Effect.fail(
              EffectAcpErrors.AcpRequestError.authRequired(
                "This Coral agent requires authentication, which the Coral integration does not support.",
              ),
            );
          }
          return runtime.start();
        }),
      ),
  };
});

function flattenSelectOptions(
  option: EffectAcpSchema.SessionConfigOption,
): ReadonlyArray<{ readonly value: string; readonly name: string }> {
  if (option.type !== "select") return [];
  return option.options.flatMap((entry) =>
    "value" in entry
      ? [{ value: entry.value.trim(), name: entry.name.trim() }]
      : entry.options.map((nested) => ({
          value: nested.value.trim(),
          name: nested.name.trim(),
        })),
  );
}

export function coralModelsFromSessionSetup(sessionSetupResult: {
  readonly configOptions?: ReadonlyArray<EffectAcpSchema.SessionConfigOption> | null;
}): ReadonlyArray<CoralAcpModel> {
  const modelOption = sessionSetupResult.configOptions?.find(
    (option) => option.id.trim() === "model" && option.type === "select",
  );
  if (!modelOption || modelOption.type !== "select") return [];
  const currentModel = modelOption.currentValue?.trim();
  const seen = new Set<string>();
  return flattenSelectOptions(modelOption).flatMap((model) => {
    if (!model.value || seen.has(model.value)) return [];
    seen.add(model.value);
    return [
      {
        slug: model.value,
        name: model.name || model.value,
        isCurrent: model.value === currentModel,
      },
    ];
  });
}

export function currentCoralModelFromSessionSetup(sessionSetupResult: {
  readonly configOptions?: ReadonlyArray<EffectAcpSchema.SessionConfigOption> | null;
}): string | undefined {
  return coralModelsFromSessionSetup(sessionSetupResult).find((model) => model.isCurrent)?.slug;
}

export function applyCoralAcpModelSelection<E>(input: {
  readonly runtime: Pick<AcpSessionRuntime.AcpSessionRuntime["Service"], "setModel">;
  readonly currentModel: string | undefined;
  readonly requestedModel: string | null | undefined;
  readonly mapError: (cause: EffectAcpErrors.AcpError) => E;
}): Effect.Effect<string | undefined, E> {
  const requestedModel = input.requestedModel?.trim();
  if (!requestedModel) return Effect.succeed(input.currentModel);
  // currentModel is the model at session start, so the runtime decides from the
  // live option whether the request already matches
  return input.runtime
    .setModel(requestedModel)
    .pipe(Effect.mapError(input.mapError), Effect.as(requestedModel));
}

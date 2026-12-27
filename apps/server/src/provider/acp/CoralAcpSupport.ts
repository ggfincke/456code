// apps/server/src/provider/acp/CoralAcpSupport.ts
// configures coral native sessions, runtime modes and model selection
import { CORAL_THINKING_CONFIG_ID } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { CoralSettings } from "@t3tools/contracts/settings";
import { coralThinkingUnavailable } from "@t3tools/shared/coralModelSettings";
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
      clientCapabilities: {
        _meta: {
          "coral.dev/session": 1,
          "coral.dev/settings": 1,
          "coral.dev/compact": 1,
          "coral.dev/userGoal": 1,
        },
      },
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

export const CORAL_MODEL_OPTIONS: readonly string[] = [
  CORAL_EFFORT_CONFIG_ID,
  CORAL_THINKING_CONFIG_ID,
  "coral.contextProfile",
];

export function applyCoralAcpModelSelection<E>(input: {
  readonly runtime: Pick<
    AcpSessionRuntime.AcpSessionRuntime["Service"],
    "setModel" | "setConfigOption" | "getConfigOptions"
  >;
  readonly currentModel: string | undefined;
  readonly modelSelection: ModelSelection;
  readonly negotiated: boolean;
  readonly initialEffort?: string | boolean | undefined;
  readonly mapError: (cause: EffectAcpErrors.AcpError) => E;
}): Effect.Effect<string | undefined, E> {
  const { runtime, modelSelection, negotiated } = input;
  const requested = modelSelection.model.trim();
  if (!requested) return Effect.succeed(input.currentModel);
  const value = (id: string) => modelSelection.options?.find((option) => option.id === id)?.value;
  const refused = (message: string) => EffectAcpErrors.AcpRequestError.invalidParams(message);
  return Effect.gen(function* () {
    const settings = {
      thinking: value(CORAL_THINKING_CONFIG_ID) ?? "auto",
      contextProfile: value("coral.contextProfile") ?? "auto",
      effort: value(CORAL_EFFORT_CONFIG_ID) ?? "auto",
    };
    if (negotiated) {
      // A resume can replay the last accepted selection without going through a picker.
      if (settings.thinking !== "auto") {
        const current = yield* runtime.getConfigOptions;
        const model = current.find((option) => option.id === "model");
        const thinking = current.find((option) => option.id === CORAL_THINKING_CONFIG_ID);
        if (
          model?.currentValue === requested &&
          thinking &&
          coralThinkingUnavailable(settings.thinking, collectSessionConfigOptionValues(thinking))
        ) {
          settings.thinking = "auto";
        }
      }
      // A different model's choices may only be known after its atomic fit check.
      const apply = () =>
        runtime.setConfigOption("model", requested, {
          resendCurrentValue: true,
          meta: { "coral.dev/settings": { ...settings } },
        });
      const result = yield* Effect.result(apply());
      if (result._tag === "Failure") {
        const error = result.failure;
        if (
          settings.thinking === "auto" ||
          /^(?:openai|anthropic|google)\//.test(requested) ||
          error._tag !== "AcpRequestError" ||
          error.code !== -32602 ||
          error.errorMessage !== "Invalid params: Unsupported thinking value for this model"
        )
          return yield* error;
        settings.thinking = "auto";
        yield* apply();
      }
    } else {
      if (settings.thinking !== "auto" || settings.contextProfile !== "auto")
        return yield* refused("Update Coral to use these model settings.");
      yield* runtime.setModel(requested);
      const effort =
        settings.effort !== "auto"
          ? settings.effort
          : input.currentModel === requested
            ? input.initialEffort
            : undefined;
      if (effort !== undefined) yield* runtime.setConfigOption(CORAL_EFFORT_CONFIG_ID, effort);
    }
    const actual = yield* runtime.getConfigOptions;
    const read = (id: string) => actual.find((entry) => entry.id === id)?.currentValue;
    if (read("model") !== requested)
      return yield* refused("Coral did not confirm the requested model.");
    for (const id of CORAL_MODEL_OPTIONS) {
      const desired = id === CORAL_THINKING_CONFIG_ID ? settings.thinking : (value(id) ?? "auto");
      if (!negotiated && id === CORAL_EFFORT_CONFIG_ID && desired === "auto") {
        if (
          input.currentModel === requested &&
          input.initialEffort !== undefined &&
          read(id) !== input.initialEffort
        )
          return yield* refused("Coral did not restore its original effort.");
        continue;
      }
      if ((read(id) ?? "auto") !== desired)
        return yield* refused(`Coral did not confirm ${id}. The message was not sent.`);
    }
    return requested;
  }).pipe(Effect.mapError(input.mapError));
}

// apps/server/src/provider/Layers/CoralProvider.ts
// probes coral readiness and discovers installed models
import type {
  CoralSettings,
  ModelCapabilities,
  ServerProvider,
  ServerProviderModel,
  ServerProviderSubProvider,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ProviderLatestVersions from "@t3tools/provider-core/server/ProviderLatestVersions";
import { causeErrorTag } from "@t3tools/shared/observability";
import { createModelCapabilities } from "@t3tools/shared/model";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import { collectUint8StreamText } from "@t3tools/provider-core/server/collectStreamText";
import * as Schema from "effect/Schema";
import * as ByteSize from "effect/ByteSize";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  buildCoralAcpEnvironment,
  CORAL_EFFORT_CONFIG_ID,
  coralModelsFromSessionSetup,
  CORAL_SUPPORTED_RUNTIME_MODES,
  DEFAULT_CORAL_MODEL,
  makeCoralAcpRuntime,
  normalizeCoralOllamaHost,
} from "../acp/CoralAcpSupport.ts";
import {
  buildServerProvider,
  isCommandMissingCause,
  type ServerProviderDraft,
} from "@t3tools/provider-core/server/snapshotProbe";
import { enrichProviderSnapshotWithVersionAdvisory } from "@t3tools/provider-core/server/maintenanceResolver";
import type { ProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenance";
import { HttpClient, HttpClientResponse, HttpIncomingMessage } from "effect/http";

const CORAL_PRESENTATION = {
  displayName: "Coral",
  supportsConversationRollback: false,
  badgeLabel: "Early Access",
  showInteractionModeToggle: false,
  supportedRuntimeModes: CORAL_SUPPORTED_RUNTIME_MODES,
} as const;

const EMPTY_CAPABILITIES: ModelCapabilities = createModelCapabilities({
  optionDescriptors: [],
});

const CORAL_EFFORT_LABELS: Readonly<Record<string, string>> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

interface CoralModelEffort {
  readonly default: string;
  readonly levels: ReadonlyArray<string>;
}

// coral reports effort for hosted models only, so local models keep no reasoning control
function coralModelCapabilities(effort: CoralModelEffort | undefined): ModelCapabilities {
  if (effort === undefined || effort.levels.length === 0) return EMPTY_CAPABILITIES;
  return createModelCapabilities({
    optionDescriptors: [
      {
        id: CORAL_EFFORT_CONFIG_ID,
        label: "Reasoning",
        type: "select",
        role: "reasoning",
        options: effort.levels.map((level) => ({
          id: level,
          label: CORAL_EFFORT_LABELS[level] ?? level,
          ...(level === effort.default ? { isDefault: true } : {}),
        })),
      },
    ],
  });
}

const CORAL_PROBE_TIMEOUT_MS = 4_000;

const CORAL_FALLBACK_MODELS: ReadonlyArray<ServerProviderModel> = [
  {
    slug: DEFAULT_CORAL_MODEL,
    name: DEFAULT_CORAL_MODEL,
    isCustom: false,
    capabilities: EMPTY_CAPABILITIES,
  },
];

// only these exact prefixes are hosted vendors, matching coral's parseModelRef
const CORAL_VENDORS = [
  { prefix: "anthropic/", name: "Anthropic" },
  { prefix: "openai/", name: "OpenAI" },
] as const;

// the vendor heading replaces the prefix in the name; the slug keeps it for coral
function coralModel(
  slug: string,
  name: string,
  capabilities: ServerProviderModel["capabilities"],
): ServerProviderModel {
  const vendor = CORAL_VENDORS.find((candidate) => slug.startsWith(candidate.prefix));
  return {
    slug,
    name: vendor && name.startsWith(vendor.prefix) ? name.slice(vendor.prefix.length) : name,
    ...(vendor ? { subProvider: vendor.name } : {}),
    isCustom: false,
    capabilities,
  };
}

const coralSubProviders = (
  models: ReadonlyArray<ServerProviderModel>,
): ReadonlyArray<ServerProviderSubProvider> =>
  CORAL_VENDORS.filter((vendor) => models.some((model) => model.subProvider === vendor.name)).map(
    (vendor) => ({ name: vendor.name }),
  );

// a session lists model names only, so each keeps the capabilities the last probe found
export function coralProviderModelsFromSessionSetup(
  sessionSetupResult: Parameters<typeof coralModelsFromSessionSetup>[0],
  knownModels: ReadonlyArray<ServerProviderModel> = [],
): ReadonlyArray<ServerProviderModel> {
  const knownCapabilities = new Map(knownModels.map((model) => [model.slug, model.capabilities]));
  return coralModelsFromSessionSetup(sessionSetupResult).map((model) =>
    coralModel(model.slug, model.name, knownCapabilities.get(model.slug) ?? EMPTY_CAPABILITIES),
  );
}

// empty keeps the pre-session fallback so a resume without inventory does not wipe the picker
export function overlayCoralSessionModels<
  Snapshot extends { readonly models: ReadonlyArray<ServerProviderModel> },
>(snapshot: Snapshot, sessionModels: ReadonlyArray<ServerProviderModel>): Snapshot {
  if (sessionModels.length === 0) return snapshot;
  return { ...snapshot, models: sessionModels, subProviders: coralSubProviders(sessionModels) };
}

export const buildInitialCoralProviderSnapshot = Effect.fn("CoralProvider.buildInitialSnapshot")(
  function* (coralSettings: CoralSettings): Effect.fn.Return<ServerProviderDraft> {
    const checkedAt = yield* Effect.map(DateTime.now, DateTime.formatIso);
    if (!coralSettings.enabled) {
      return buildServerProvider({
        presentation: CORAL_PRESENTATION,
        enabled: false,
        checkedAt,
        models: CORAL_FALLBACK_MODELS,
        probe: {
          installed: false,
          version: null,
          status: "warning",
          auth: { status: "unknown", label: "No authentication required" },
          message: "Coral is disabled in 456code settings.",
        },
      });
    }

    return buildServerProvider({
      presentation: CORAL_PRESENTATION,
      enabled: true,
      checkedAt,
      models: CORAL_FALLBACK_MODELS,
      probe: {
        installed: true,
        version: null,
        status: "warning",
        auth: { status: "unknown", label: "No authentication required" },
        message: "Checking Coral CLI availability...",
      },
    });
  },
);

const EffortLevel = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
const OllamaModels = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
      // only `coral models --json` sets this, and only on hosted models
      effort: Schema.optional(
        Schema.Struct({
          default: EffortLevel,
          levels: Schema.Array(EffortLevel).check(Schema.isMaxLength(16)),
        }),
      ),
    }),
  ).check(Schema.isMaxLength(512)),
});
const decodeCoralModelInventory = Schema.decodeEffect(Schema.fromJsonString(OllamaModels));

export const checkCoralProviderStatus = Effect.fn("checkCoralProviderStatus")(function* (
  coralSettings: CoralSettings,
  environment: NodeJS.ProcessEnv = process.env,
  lastKnownModels: ReadonlyArray<ServerProviderModel> = [],
): Effect.fn.Return<
  ServerProviderDraft,
  never,
  ChildProcessSpawner.ChildProcessSpawner | SecureRandom.SecureRandom | HttpClient.HttpClient
> {
  if (!coralSettings.enabled) return yield* buildInitialCoralProviderSnapshot(coralSettings);
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const runtimeEnvironment = buildCoralAcpEnvironment(
    coralSettings,
    environment,
    yield* HostProcess.HomeDirectory,
  );
  const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const initialized = yield* Effect.gen(function* () {
    const runtime = yield* makeCoralAcpRuntime({
      coralSettings,
      environment: runtimeEnvironment,
      childProcessSpawner,
      cwd: process.cwd(),
      clientInfo: { name: "t3-code-provider-probe", version: "0.0.0" },
    });
    return yield* runtime.initialize();
  }).pipe(Effect.scoped, Effect.timeoutOption(CORAL_PROBE_TIMEOUT_MS), Effect.result);
  const snapshot = (input: {
    installed?: boolean;
    version?: string | null;
    message?: string;
    models?: ReadonlyArray<ServerProviderModel>;
  }) => {
    const models = input.models ?? lastKnownModels;
    return {
      ...buildServerProvider({
        presentation: CORAL_PRESENTATION,
        enabled: true,
        checkedAt,
        models,
        probe: {
          installed: input.installed ?? true,
          version: input.version ?? null,
          status: input.message ? "error" : "ready",
          auth: { status: "unknown", label: "No authentication required" },
          ...(input.message ? { message: input.message } : {}),
        },
      }),
      subProviders: coralSubProviders(models),
    };
  };
  if (Result.isFailure(initialized))
    return snapshot({
      installed: !isCommandMissingCause(initialized.failure),
      message:
        "Cannot initialize Coral ACP. Configure a Coral build supporting `coral acp` and check its executable path.",
    });
  if (Option.isNone(initialized.success))
    return snapshot({
      message: "Coral ACP initialization timed out. Check the executable path and launcher.",
    });
  const init = initialized.success.value;
  const version = init.agentInfo?.version ?? null;
  if (
    (init.protocolVersion !== 1 && init.protocolVersion !== 2) ||
    !init.agentCapabilities?.sessionCapabilities?.resume
  )
    return snapshot({
      version,
      message:
        "This Coral build does not support the required ACP protocol and native session resume.",
    });
  if ((init.authMethods?.length ?? 0) > 0)
    return snapshot({
      version,
      message:
        "This Coral agent requires authentication, which the Coral integration does not support.",
    });
  const configuredInventory = yield* Effect.gen(function* () {
    const command = yield* resolveSpawnCommand(
      coralSettings.binaryPath || "coral",
      ["models", "--json", "--host", normalizeCoralOllamaHost(coralSettings.ollamaHost)],
      { env: runtimeEnvironment, extendEnv: false },
    );
    const child = yield* childProcessSpawner.spawn(
      ChildProcess.make(command.command, command.args, {
        env: runtimeEnvironment,
        extendEnv: false,
        shell: command.shell,
        stdin: "ignore",
        stderr: "ignore",
      }),
    );
    const [output, exitCode] = yield* Effect.all(
      [collectUint8StreamText({ stream: child.stdout, maxBytes: 1_048_576 }), child.exitCode],
      { concurrency: "unbounded" },
    );
    if (exitCode !== 0 || output.truncated || output.invalidUtf8)
      return yield* Effect.fail({ _tag: "CoralModelInventoryUnavailable" as const });
    return yield* decodeCoralModelInventory(output.text);
  }).pipe(
    Effect.scoped,
    Effect.timeoutOption(10_000),
    Effect.orElseSucceed(() => Option.none()),
  );
  // Older Coral binaries have no inventory command; retain their Ollama discovery.
  const inventory = Option.isSome(configuredInventory)
    ? configuredInventory
    : yield* Effect.gen(function* () {
        const host = yield* Effect.try({
          try: () => normalizeCoralOllamaHost(coralSettings.ollamaHost),
          catch: () => ({ _tag: "CoralModelInventoryUnavailable" as const }),
        });
        const client = yield* HttpClient.HttpClient;
        const response = yield* client
          .get(`${host}/api/tags`)
          .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
        return yield* HttpClientResponse.schemaBodyJson(OllamaModels)(response);
      }).pipe(
        Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(1_048_576)),
        Effect.timeoutOption(CORAL_PROBE_TIMEOUT_MS),
        Effect.orElseSucceed(() => Option.none()),
      );
  if (Option.isNone(inventory))
    return snapshot({
      version,
      message:
        "Cannot read Coral's local or configured hosted models. Check provider credentials or Ollama and refresh; the last known model list is retained.",
    });
  const models = [...new Map(inventory.value.models.map((model) => [model.name, model])).values()];
  if (models.length === 0)
    return snapshot({
      version,
      models: [],
      message: "No local or configured hosted models are available through Coral.",
    });
  return snapshot({
    version,
    models: models.map((model) =>
      coralModel(model.name, model.name, coralModelCapabilities(model.effort)),
    ),
  });
});

export const enrichCoralSnapshot = (input: {
  readonly snapshot: ServerProvider;
  readonly maintenanceCapabilities: ProviderMaintenanceCapabilities;
  readonly enableProviderUpdateChecks?: boolean;
  readonly publishSnapshot: (snapshot: ServerProvider) => Effect.Effect<void>;
  readonly httpClient: HttpClient.HttpClient;
}): Effect.Effect<void, never, ProviderLatestVersions.ProviderLatestVersions> =>
  enrichProviderSnapshotWithVersionAdvisory(input.snapshot, input.maintenanceCapabilities, {
    enableProviderUpdateChecks: input.enableProviderUpdateChecks,
  }).pipe(
    Effect.provideService(HttpClient.HttpClient, input.httpClient),
    Effect.flatMap(input.publishSnapshot),
    Effect.catchCause((cause) =>
      Effect.logWarning("Coral version advisory enrichment failed.", {
        errorTag: causeErrorTag(cause),
      }),
    ),
    Effect.asVoid,
  );

// packages/client-runtime/src/state/coralModelFit.test.ts
// verifies pre-pick and pre-send Coral context window fit checks without false blocks
import { ProviderThreadId, RunId, ThreadId } from "@456code/contracts/baseSchemas";
import { CORAL_CONTEXT_PROFILE_CONFIG_ID, CORAL_OPTION_AUTO_VALUE } from "@456code/contracts/model";
import type { ModelSelection } from "@456code/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@456code/contracts/providerInstance";
import type {
  ServerProvider,
  ServerProviderModel,
  ServerProviderModelCoral,
} from "@456code/contracts/server";
import { createModelSelection } from "@456code/shared/model";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  formatCoralModelFitWarning,
  getCoralModelFitMismatch,
  type CoralModelFitCheckInput,
} from "./coralModelFit.ts";

const CORAL_DRIVER = ProviderDriverKind.make("coral");
const CORAL_INSTANCE = ProviderInstanceId.make("coral");
const OTHER_CORAL_INSTANCE = ProviderInstanceId.make("coral-remote");
const THREAD_ID = ThreadId.make("thread-coral-fit");
const PROVIDER_THREAD_ID = ProviderThreadId.make("provider-thread-coral-fit");

function makeCoralModel(
  slug: string,
  coral?: ServerProviderModelCoral,
  extras?: Partial<ServerProviderModel>,
): ServerProviderModel {
  return {
    slug,
    name: slug,
    isCustom: false,
    capabilities: { optionDescriptors: [] },
    ...(coral ? { coral } : {}),
    ...extras,
  };
}

function makeCoralProvider(
  models: ReadonlyArray<ServerProviderModel>,
  overrides?: Partial<ServerProvider>,
): ServerProvider {
  return {
    instanceId: CORAL_INSTANCE,
    driver: CORAL_DRIVER,
    enabled: true,
    installed: true,
    version: "0.2.0",
    status: "ready",
    auth: { status: "unknown" },
    checkedAt: "2026-12-23T12:00:00.000Z",
    models: [...models],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

function makeProjection(options?: {
  readonly activeProviderThreadId?: ProviderThreadId | null;
  readonly providerInstanceId?: ProviderInstanceId;
  readonly driver?: ProviderDriverKind;
  readonly providerThreadStatus?:
    | "not_loaded"
    | "idle"
    | "active"
    | "archived"
    | "closed"
    | "error";
  readonly model?: string;
  readonly promptTokens?: number;
  readonly contextWindow?: number;
  readonly promptLimit?: number;
  readonly profile?: string;
  readonly threadModelSelection?: ModelSelection;
  readonly runStatuses?: ReadonlyArray<
    | "preparing"
    | "queued"
    | "starting"
    | "running"
    | "waiting"
    | "completed"
    | "interrupted"
    | "failed"
    | "cancelled"
    | "rolled_back"
  >;
  readonly omitBudget?: boolean;
}): NonNullable<CoralModelFitCheckInput["projection"]> {
  const model = options?.model ?? "qwen3.6:35b";
  const contextWindow = options?.contextWindow ?? 32_768;
  const promptTokens = options?.promptTokens ?? 8_444;
  const promptLimit = options?.promptLimit ?? 24_576;
  const providerThreadId =
    options && "activeProviderThreadId" in options
      ? options.activeProviderThreadId
      : PROVIDER_THREAD_ID;
  const threadModelSelection =
    options?.threadModelSelection ?? createModelSelection(CORAL_INSTANCE, model);

  return {
    thread: {
      id: THREAD_ID,
      activeProviderThreadId: providerThreadId ?? null,
      modelSelection: threadModelSelection,
    },
    providerThreads: [
      {
        id: PROVIDER_THREAD_ID,
        driver: options?.driver ?? CORAL_DRIVER,
        providerInstanceId: options?.providerInstanceId ?? CORAL_INSTANCE,
        status: options?.providerThreadStatus ?? "idle",
        contextUsage: options?.omitBudget
          ? null
          : {
              usedTokens: promptTokens,
              maxTokens: contextWindow,
              coral: {
                version: 1,
                generation: "gen-1",
                revision: 2,
                model,
                ...(options?.profile ? { profile: options.profile } : {}),
                budget: {
                  contextWindow,
                  promptLimit,
                  promptTokens,
                  responseReserve: 4_096,
                  history: 6_000,
                  instructions: 2_000,
                  other: 444,
                },
              },
            },
      },
    ],
    runs: (options?.runStatuses ?? ["completed"]).map((status, index) => ({
      id: RunId.make(`run-${index}`),
      status,
    })),
  } as unknown as NonNullable<CoralModelFitCheckInput["projection"]>;
}

describe("getCoralModelFitMismatch", () => {
  it("declines when idle promptTokens demonstrably exceeds a smaller fresh catalog model window", () => {
    const provider = makeCoralProvider([
      makeCoralModel("qwen3.6:35b", { window: 32_768, provenance: "measured" }),
      makeCoralModel("gemma4:latest", { window: 8_192, provenance: "estimated" }),
    ]);

    const mismatch = getCoralModelFitMismatch({
      provider,
      projection: makeProjection({
        model: "qwen3.6:35b",
        contextWindow: 32_768,
        promptTokens: 8_444,
      }),
      targetSelection: createModelSelection(CORAL_INSTANCE, "gemma4:latest"),
    });

    expect(mismatch).toEqual({
      promptTokens: 8_444,
      targetWindow: 8_192,
      currentWindow: 32_768,
      currentModel: "qwen3.6:35b",
      targetModel: "gemma4:latest",
      targetProfile: null,
    });

    const warning = formatCoralModelFitWarning(mismatch!, mSource, "en-US");
    expect(warning.title).toBe("Model context window is too small");
    expect(warning.description).toContain("8,444");
    expect(warning.description).toContain("8,192");
    expect(warning.description).toContain("/compact");
    expect(warning.description).toContain("qwen3.6:35b");
    expect(warning.description).toContain("retry");
  });

  it("handles exact matching structured profileWindows without parsing display text", () => {
    const provider = makeCoralProvider([
      makeCoralModel(
        "qwen3.6:35b",
        {
          window: 32_768,
          provenance: "measured",
          profiles: ["safe", "default", "aggressive"],
          profileWindows: { safe: 8_192, default: 32_768, aggressive: 65_536 },
        },
        {
          capabilities: {
            optionDescriptors: [
              {
                id: CORAL_CONTEXT_PROFILE_CONFIG_ID,
                label: "Context profile",
                type: "select",
                options: [
                  { id: CORAL_OPTION_AUTO_VALUE, label: "Auto", isDefault: true },
                  { id: "safe", label: "Safe (8.2k)" },
                  { id: "default", label: "Default (33k)" },
                  { id: "aggressive", label: "Aggressive (66k)" },
                ],
              },
            ],
          },
        },
      ),
    ]);

    const safeMismatch = getCoralModelFitMismatch({
      provider,
      projection: makeProjection({
        model: "qwen3.6:35b",
        contextWindow: 32_768,
        promptTokens: 8_444,
        profile: "default",
      }),
      targetSelection: createModelSelection(CORAL_INSTANCE, "qwen3.6:35b", [
        { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "safe" },
      ]),
    });

    expect(safeMismatch).toEqual({
      promptTokens: 8_444,
      targetWindow: 8_192,
      currentWindow: 32_768,
      currentModel: "qwen3.6:35b",
      targetModel: "qwen3.6:35b",
      targetProfile: "safe",
    });
    expect(formatCoralModelFitWarning(safeMismatch!, mSource, "en-US").title).toBe(
      "Context profile is too small for this conversation",
    );

    const aggressiveMismatch = getCoralModelFitMismatch({
      provider,
      projection: makeProjection({
        model: "qwen3.6:35b",
        contextWindow: 32_768,
        promptTokens: 8_444,
        profile: "default",
      }),
      targetSelection: createModelSelection(CORAL_INSTANCE, "qwen3.6:35b", [
        { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "aggressive" },
      ]),
    });
    expect(aggressiveMismatch).toBeNull();
  });

  it("does not parse display text or guess coral.window when an explicit profile lacks structured profileWindows", () => {
    const provider = makeCoralProvider([
      makeCoralModel(
        "gemma4:latest",
        {
          window: 8_192,
          provenance: "measured",
          profiles: ["safe", "default", "aggressive"],
        },
        {
          capabilities: {
            optionDescriptors: [
              {
                id: CORAL_CONTEXT_PROFILE_CONFIG_ID,
                label: "Context profile",
                type: "select",
                options: [
                  { id: CORAL_OPTION_AUTO_VALUE, label: "Auto", isDefault: true },
                  { id: "safe", label: "Safe (8.2k)" },
                  { id: "aggressive", label: "Aggressive (32k)" },
                ],
              },
            ],
          },
        },
      ),
    ]);

    expect(
      getCoralModelFitMismatch({
        provider,
        projection: makeProjection({
          model: "qwen3.6:35b",
          contextWindow: 32_768,
          promptTokens: 8_444,
        }),
        targetSelection: createModelSelection(CORAL_INSTANCE, "gemma4:latest", [
          { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "safe" },
        ]),
      }),
    ).toBeNull();

    expect(
      getCoralModelFitMismatch({
        provider,
        projection: makeProjection({
          model: "qwen3.6:35b",
          contextWindow: 32_768,
          promptTokens: 8_444,
        }),
        targetSelection: createModelSelection(CORAL_INSTANCE, "gemma4:latest", [
          { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "aggressive" },
        ]),
      }),
    ).toBeNull();
  });

  it("declines resetting an explicit larger profile back to auto when auto window is demonstrably too small", () => {
    const provider = makeCoralProvider([
      makeCoralModel("qwen3.6:35b", {
        window: 8_192,
        provenance: "measured",
        profiles: ["default", "aggressive"],
        profileWindows: { default: 8_192, aggressive: 32_768 },
      }),
    ]);

    const currentSelection = createModelSelection(CORAL_INSTANCE, "qwen3.6:35b", [
      { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "aggressive" },
    ]);
    const mismatch = getCoralModelFitMismatch({
      provider,
      projection: makeProjection({
        model: "qwen3.6:35b",
        contextWindow: 32_768,
        promptTokens: 8_444,
        profile: "aggressive",
        threadModelSelection: currentSelection,
      }),
      currentSelection,
      targetSelection: createModelSelection(CORAL_INSTANCE, "qwen3.6:35b"),
    });

    expect(mismatch?.targetWindow).toBe(8_192);
    expect(mismatch?.targetProfile).toBeNull();
  });

  it("never falsely blocks equal, larger, exact-boundary, or merely uncertain fits", () => {
    const provider = makeCoralProvider([
      makeCoralModel("same-window", { window: 32_768, provenance: "measured" }),
      makeCoralModel("larger-window", { window: 65_536, provenance: "measured" }),
      makeCoralModel("equal-small", { window: 8_192, provenance: "measured" }),
      makeCoralModel("small-window", { window: 8_192, provenance: "estimated" }),
    ]);

    // Equal window to current session, even when already over budget
    expect(
      getCoralModelFitMismatch({
        provider,
        projection: makeProjection({
          model: "qwen3.6:35b",
          contextWindow: 8_192,
          promptTokens: 8_444,
        }),
        targetSelection: createModelSelection(CORAL_INSTANCE, "equal-small"),
      }),
    ).toBeNull();

    // Larger window than current session, even when promptTokens > targetWindow is false or true
    expect(
      getCoralModelFitMismatch({
        provider,
        projection: makeProjection({
          model: "qwen3.6:35b",
          contextWindow: 8_192,
          promptTokens: 40_000,
        }),
        targetSelection: createModelSelection(CORAL_INSTANCE, "same-window"),
      }),
    ).toBeNull();

    // Exact equality promptTokens === targetWindow (uncertain response reserve -> server checks)
    expect(
      getCoralModelFitMismatch({
        provider,
        projection: makeProjection({
          model: "qwen3.6:35b",
          contextWindow: 32_768,
          promptTokens: 8_192,
        }),
        targetSelection: createModelSelection(CORAL_INSTANCE, "small-window"),
      }),
    ).toBeNull();

    // Below window even though promptLimit may be smaller (uncertain -> server checks)
    expect(
      getCoralModelFitMismatch({
        provider,
        projection: makeProjection({
          model: "qwen3.6:35b",
          contextWindow: 32_768,
          promptTokens: 7_500,
        }),
        targetSelection: createModelSelection(CORAL_INSTANCE, "small-window"),
      }),
    ).toBeNull();

    // Same model & auto profile unchanged (live session keeps pinned window even if catalog shrank)
    expect(
      getCoralModelFitMismatch({
        provider: makeCoralProvider([
          makeCoralModel("qwen3.6:35b", { window: 8_192, provenance: "estimated" }),
        ]),
        projection: makeProjection({
          model: "qwen3.6:35b",
          contextWindow: 32_768,
          promptTokens: 8_444,
        }),
        targetSelection: createModelSelection(CORAL_INSTANCE, "qwen3.6:35b"),
      }),
    ).toBeNull();
  });

  it("never falsely blocks stale, pending, or incomplete catalogs", () => {
    const baseProjection = makeProjection({
      model: "qwen3.6:35b",
      contextWindow: 32_768,
      promptTokens: 8_444,
    });
    const target = createModelSelection(CORAL_INSTANCE, "gemma4:latest");

    // Model-level stale flag
    expect(
      getCoralModelFitMismatch({
        provider: makeCoralProvider([
          makeCoralModel("gemma4:latest", { window: 8_192, provenance: "measured", stale: true }),
        ]),
        projection: baseProjection,
        targetSelection: target,
      }),
    ).toBeNull();

    // Stale or unavailable provenance
    expect(
      getCoralModelFitMismatch({
        provider: makeCoralProvider([
          makeCoralModel("gemma4:latest", { window: 8_192, provenance: "stale" }),
        ]),
        projection: baseProjection,
        targetSelection: target,
      }),
    ).toBeNull();
    expect(
      getCoralModelFitMismatch({
        provider: makeCoralProvider([
          makeCoralModel("gemma4:latest", { window: 8_192, provenance: "unavailable" }),
        ]),
        projection: baseProjection,
        targetSelection: target,
      }),
    ).toBeNull();

    // Provider-level stale/retained/non-ready catalog
    expect(
      getCoralModelFitMismatch({
        provider: makeCoralProvider(
          [makeCoralModel("gemma4:latest", { window: 8_192, provenance: "measured" })],
          { modelsRetained: true },
        ),
        projection: baseProjection,
        targetSelection: target,
      }),
    ).toBeNull();
    expect(
      getCoralModelFitMismatch({
        provider: makeCoralProvider(
          [makeCoralModel("gemma4:latest", { window: 8_192, provenance: "measured" })],
          { status: "warning" },
        ),
        projection: baseProjection,
        targetSelection: target,
      }),
    ).toBeNull();

    // Stale hosted sub-provider
    expect(
      getCoralModelFitMismatch({
        provider: makeCoralProvider(
          [makeCoralModel("openai/small", { window: 8_192 }, { subProvider: "OpenAI" })],
          { subProviders: [{ name: "OpenAI", stale: true }] },
        ),
        projection: baseProjection,
        targetSelection: createModelSelection(CORAL_INSTANCE, "openai/small"),
      }),
    ).toBeNull();

    // Pending workspace snapshot models for matching cwd
    const snapshotModels = [
      makeCoralModel("gemma4:latest", { window: 8_192, provenance: "measured" }),
    ];
    expect(
      getCoralModelFitMismatch({
        provider: makeCoralProvider(snapshotModels, {
          workspaceSnapshots: [
            {
              cwd: "/repo",
              checkedAt: "2026-12-23T12:00:00.000Z",
              slashCommands: [],
              skills: [],
              models: snapshotModels,
              modelsPending: true,
            },
          ],
        }),
        cwd: "/repo",
        projection: baseProjection,
        targetSelection: target,
      }),
    ).toBeNull();
  });

  it("never falsely blocks busy, queued, non-idle, or cross-instance threads", () => {
    const provider = makeCoralProvider([
      makeCoralModel("gemma4:latest", { window: 8_192, provenance: "estimated" }),
    ]);
    const target = createModelSelection(CORAL_INSTANCE, "gemma4:latest");

    for (const runStatus of ["preparing", "queued", "starting", "running", "waiting"] as const) {
      expect(
        getCoralModelFitMismatch({
          provider,
          projection: makeProjection({ runStatuses: ["completed", runStatus] }),
          targetSelection: target,
        }),
      ).toBeNull();
    }

    for (const providerThreadStatus of [
      "active",
      "not_loaded",
      "archived",
      "closed",
      "error",
    ] as const) {
      expect(
        getCoralModelFitMismatch({
          provider,
          projection: makeProjection({ providerThreadStatus }),
          targetSelection: target,
        }),
      ).toBeNull();
    }

    // Switching across Coral provider instances is a handoff, not an in-session switch
    expect(
      getCoralModelFitMismatch({
        provider,
        projection: makeProjection({ providerInstanceId: OTHER_CORAL_INSTANCE }),
        targetSelection: target,
      }),
    ).toBeNull();

    // Caller marks thread not idle
    expect(
      getCoralModelFitMismatch({
        provider,
        projection: makeProjection(),
        targetSelection: target,
        isIdle: false,
      }),
    ).toBeNull();
  });
});

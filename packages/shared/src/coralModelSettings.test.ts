import { describe, expect, it } from "vite-plus/test";
import {
  CORAL_CONTEXT_PROFILE_CONFIG_ID,
  CORAL_OPTION_AUTO_VALUE,
  CORAL_THINKING_CONFIG_ID,
  type ProviderOptionSelection,
} from "@t3tools/contracts/model";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";

import {
  applyAppThreadModelSelection,
  canonicalizeCoralModelSelection,
  canonicalizeCoralOptionSelections,
  initialThreadModelSettings,
  lookupThreadModelSettings,
  reduceAppThreadModelSelection,
  stripCoralModelOptions,
} from "./coralModelSettings.ts";
import { createModelSelection } from "./model.ts";

const CORAL_LOCAL = ProviderInstanceId.make("coral_local");
const CORAL_REMOTE = ProviderInstanceId.make("coral_remote");
const CODEX = ProviderInstanceId.make("codex");
const NOW = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");

function coralThread(
  instanceId: ProviderInstanceId,
  model: string,
  options?: ReadonlyArray<ProviderOptionSelection>,
  modelSettings?: OrchestrationV2AppThread["modelSettings"],
): Pick<OrchestrationV2AppThread, "providerInstanceId" | "modelSelection" | "modelSettings"> {
  const modelSelection = createModelSelection(instanceId, model, options);
  const resolvedSettings =
    modelSettings !== undefined ? modelSettings : initialThreadModelSettings(modelSelection, true);
  return {
    providerInstanceId: instanceId,
    modelSelection,
    ...(resolvedSettings === undefined ? {} : { modelSettings: resolvedSettings }),
  };
}

describe("coralModelSettings", () => {
  it("preserves explicit Coral overrides including unavailable choices while stripping auto", () => {
    expect(
      canonicalizeCoralOptionSelections([
        { id: CORAL_THINKING_CONFIG_ID, value: "high" },
        { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: CORAL_OPTION_AUTO_VALUE },
        { id: "coral.effort", value: "max" },
      ]),
    ).toEqual([
      { id: CORAL_THINKING_CONFIG_ID, value: "high" },
      { id: "coral.effort", value: "max" },
    ]);

    expect(
      canonicalizeCoralModelSelection(
        createModelSelection(CORAL_LOCAL, "qwen3:32b", [
          { id: CORAL_THINKING_CONFIG_ID, value: CORAL_OPTION_AUTO_VALUE },
          { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: CORAL_OPTION_AUTO_VALUE },
        ]),
      ),
    ).toEqual(createModelSelection(CORAL_LOCAL, "qwen3:32b"));
  });

  it("restores saved per-model settings across A -> B -> A switches", () => {
    const modelA = "qwen3:32b";
    const modelB = "gemma4:31b";
    const optionsA: ReadonlyArray<ProviderOptionSelection> = [
      { id: CORAL_THINKING_CONFIG_ID, value: "high" },
      { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "aggressive" },
    ];
    const optionsB: ReadonlyArray<ProviderOptionSelection> = [
      { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "safe" },
    ];

    let thread = coralThread(CORAL_LOCAL, modelA, optionsA);

    const toB = reduceAppThreadModelSelection({
      thread,
      nextModelSelection: createModelSelection(CORAL_LOCAL, modelB, optionsB),
      isCoral: true,
      restoreRememberedOnSwitch: true,
    });
    expect(toB.modelSelection).toEqual(createModelSelection(CORAL_LOCAL, modelB, optionsB));
    expect(lookupThreadModelSettings(toB.modelSettings, CORAL_LOCAL, modelA)).toEqual(optionsA);
    expect(lookupThreadModelSettings(toB.modelSettings, CORAL_LOCAL, modelB)).toEqual(optionsB);

    thread = {
      providerInstanceId: toB.modelSelection.instanceId,
      modelSelection: toB.modelSelection,
      ...(toB.modelSettings === undefined ? {} : { modelSettings: toB.modelSettings }),
    };

    const backToA = reduceAppThreadModelSelection({
      thread,
      nextModelSelection: createModelSelection(CORAL_LOCAL, modelA),
      isCoral: true,
      restoreRememberedOnSwitch: true,
    });
    expect(backToA.modelSelection).toEqual(createModelSelection(CORAL_LOCAL, modelA, optionsA));
    expect(lookupThreadModelSettings(backToA.modelSettings, CORAL_LOCAL, modelB)).toEqual(optionsB);
  });

  it("clears remembered settings on explicit auto or empty reset without reinstating them", () => {
    const modelA = "qwen3:32b";
    const modelB = "gemma4:31b";
    const savedA: ReadonlyArray<ProviderOptionSelection> = [
      { id: CORAL_THINKING_CONFIG_ID, value: "true" },
    ];

    // Same-target reset via auto removes stored settings so A -> B -> A stays reset.
    const resetAuto = reduceAppThreadModelSelection({
      thread: coralThread(CORAL_LOCAL, modelA, savedA),
      nextModelSelection: createModelSelection(CORAL_LOCAL, modelA, [
        { id: CORAL_THINKING_CONFIG_ID, value: CORAL_OPTION_AUTO_VALUE },
      ]),
      isCoral: true,
      restoreRememberedOnSwitch: true,
    });
    expect(resetAuto.modelSelection).toEqual(createModelSelection(CORAL_LOCAL, modelA));
    expect(resetAuto.modelSettings).toBeUndefined();

    // Switching away and back after an auto reset does not reinstate prior overrides.
    const afterResetToB = reduceAppThreadModelSelection({
      thread: {
        providerInstanceId: resetAuto.modelSelection.instanceId,
        modelSelection: resetAuto.modelSelection,
      },
      nextModelSelection: createModelSelection(CORAL_LOCAL, modelB),
      isCoral: true,
      restoreRememberedOnSwitch: true,
    });
    const afterResetBackToA = reduceAppThreadModelSelection({
      thread: {
        providerInstanceId: afterResetToB.modelSelection.instanceId,
        modelSelection: afterResetToB.modelSelection,
        ...(afterResetToB.modelSettings === undefined
          ? {}
          : { modelSettings: afterResetToB.modelSettings }),
      },
      nextModelSelection: createModelSelection(CORAL_LOCAL, modelA),
      isCoral: true,
      restoreRememberedOnSwitch: true,
    });
    expect(afterResetBackToA.modelSelection).toEqual(createModelSelection(CORAL_LOCAL, modelA));

    // Resetting one option to auto keeps other explicit overrides on the same model.
    const partialReset = reduceAppThreadModelSelection({
      thread: coralThread(CORAL_LOCAL, modelA, [
        { id: CORAL_THINKING_CONFIG_ID, value: "high" },
        { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "safe" },
      ]),
      nextModelSelection: createModelSelection(CORAL_LOCAL, modelA, [
        { id: CORAL_THINKING_CONFIG_ID, value: CORAL_OPTION_AUTO_VALUE },
        { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "safe" },
      ]),
      isCoral: true,
      restoreRememberedOnSwitch: true,
    });
    expect(partialReset.modelSelection).toEqual(
      createModelSelection(CORAL_LOCAL, modelA, [
        { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "safe" },
      ]),
    );
    expect(lookupThreadModelSettings(partialReset.modelSettings, CORAL_LOCAL, modelA)).toEqual([
      { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "safe" },
    ]);

    // Cross-model explicit empty reset (`options: []`) clears A instead of restoring remembered values.
    const onBWithSavedA = coralThread(CORAL_LOCAL, modelB, undefined, {
      [CORAL_LOCAL]: { [modelA]: savedA },
    });
    const resetEmptyCrossModel = reduceAppThreadModelSelection({
      thread: onBWithSavedA,
      nextModelSelection: { instanceId: CORAL_LOCAL, model: modelA, options: [] },
      isCoral: true,
      restoreRememberedOnSwitch: true,
    });
    expect(resetEmptyCrossModel.modelSelection).toEqual(createModelSelection(CORAL_LOCAL, modelA));
    expect(resetEmptyCrossModel.modelSettings).toBeUndefined();

    // Direct turn dispatch without overrides clears stale remembered settings for target model only.
    const dispatchedAuto = reduceAppThreadModelSelection({
      thread: coralThread(
        CORAL_LOCAL,
        modelB,
        [{ id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "safe" }],
        {
          [CORAL_LOCAL]: {
            [modelA]: savedA,
            [modelB]: [{ id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "safe" }],
          },
        },
      ),
      nextModelSelection: createModelSelection(CORAL_LOCAL, modelA),
      isCoral: true,
      restoreRememberedOnSwitch: false,
    });
    expect(dispatchedAuto.modelSelection).toEqual(createModelSelection(CORAL_LOCAL, modelA));
    expect(
      lookupThreadModelSettings(dispatchedAuto.modelSettings, CORAL_LOCAL, modelA),
    ).toBeUndefined();
    expect(lookupThreadModelSettings(dispatchedAuto.modelSettings, CORAL_LOCAL, modelB)).toEqual([
      { id: CORAL_CONTEXT_PROFILE_CONFIG_ID, value: "safe" },
    ]);
  });

  it("isolates settings by providerInstanceId, exact model tag, and non-Coral selections", () => {
    const savedLocal: ReadonlyArray<ProviderOptionSelection> = [
      { id: CORAL_THINKING_CONFIG_ID, value: "true" },
    ];
    const thread = coralThread(CORAL_LOCAL, "qwen3:32b", savedLocal);

    // Different exact model tag on the same Coral instance does not inherit settings.
    const differentTag = reduceAppThreadModelSelection({
      thread,
      nextModelSelection: createModelSelection(CORAL_LOCAL, "qwen3:32b-q8"),
      isCoral: true,
      restoreRememberedOnSwitch: true,
    });
    expect(differentTag.modelSelection).toEqual(createModelSelection(CORAL_LOCAL, "qwen3:32b-q8"));
    expect(lookupThreadModelSettings(differentTag.modelSettings, CORAL_LOCAL, "qwen3:32b")).toEqual(
      savedLocal,
    );

    // Same model slug on another Coral instance does not inherit settings.
    const otherInstance = reduceAppThreadModelSelection({
      thread,
      nextModelSelection: createModelSelection(CORAL_REMOTE, "qwen3:32b"),
      isCoral: true,
      restoreRememberedOnSwitch: true,
    });
    expect(otherInstance.modelSelection).toEqual(createModelSelection(CORAL_REMOTE, "qwen3:32b"));
    expect(
      lookupThreadModelSettings(otherInstance.modelSettings, CORAL_REMOTE, "qwen3:32b"),
    ).toBeUndefined();
    expect(
      lookupThreadModelSettings(otherInstance.modelSettings, CORAL_LOCAL, "qwen3:32b"),
    ).toEqual(savedLocal);

    // Legacy Coral thread switching to non-Coral preserves Coral settings without polluting non-Coral.
    const legacyCoralThread = {
      providerInstanceId: CORAL_LOCAL,
      modelSelection: createModelSelection(CORAL_LOCAL, "qwen3:32b", savedLocal),
    };
    const toCodex = reduceAppThreadModelSelection({
      thread: legacyCoralThread,
      nextModelSelection: createModelSelection(CODEX, "gpt-6.3-astra", [
        { id: "reasoningEffort", value: "high" },
      ]),
      isCoral: false,
      restoreRememberedOnSwitch: true,
    });
    expect(toCodex.modelSelection).toEqual(
      createModelSelection(CODEX, "gpt-6.3-astra", [{ id: "reasoningEffort", value: "high" }]),
    );
    expect(lookupThreadModelSettings(toCodex.modelSettings, CORAL_LOCAL, "qwen3:32b")).toEqual(
      savedLocal,
    );

    // Separate threads on the same instance and model maintain independent modelSettings.
    const otherThread = coralThread(CORAL_LOCAL, "qwen3:32b");
    const otherThreadBack = reduceAppThreadModelSelection({
      thread: otherThread,
      nextModelSelection: createModelSelection(CORAL_LOCAL, "gemma4:31b"),
      isCoral: true,
      restoreRememberedOnSwitch: true,
    });
    expect(
      lookupThreadModelSettings(otherThreadBack.modelSettings, CORAL_LOCAL, "qwen3:32b"),
    ).toBeUndefined();
    expect(lookupThreadModelSettings(thread.modelSettings, CORAL_LOCAL, "qwen3:32b")).toEqual(
      savedLocal,
    );

    // Non-Coral to non-Coral leaves modelSettings undefined and options untouched.
    const nonCoralThread = {
      providerInstanceId: CODEX,
      modelSelection: createModelSelection(CODEX, "gpt-6.3-astra", [
        { id: "reasoningEffort", value: "medium" },
      ]),
    };
    const codexUpdate = reduceAppThreadModelSelection({
      thread: nonCoralThread,
      nextModelSelection: createModelSelection(CODEX, "gpt-6.3-astra", [
        { id: "reasoningEffort", value: "xhigh" },
      ]),
      isCoral: false,
      restoreRememberedOnSwitch: true,
    });
    expect(codexUpdate).toEqual({
      modelSelection: createModelSelection(CODEX, "gpt-6.3-astra", [
        { id: "reasoningEffort", value: "xhigh" },
      ]),
      modelSettings: undefined,
    });

    expect(
      stripCoralModelOptions([
        { id: CORAL_THINKING_CONFIG_ID, value: "true" },
        { id: "reasoningEffort", value: "high" },
      ]),
    ).toEqual([{ id: "reasoningEffort", value: "high" }]);
  });

  it("drops modelSettings from the thread payload when cleared via applyAppThreadModelSelection", () => {
    const baseThread = {
      providerInstanceId: CORAL_LOCAL,
      modelSelection: createModelSelection(CORAL_LOCAL, "qwen3:32b", [
        { id: CORAL_THINKING_CONFIG_ID, value: "true" },
      ]),
      modelSettings: {
        [CORAL_LOCAL]: { "qwen3:32b": [{ id: CORAL_THINKING_CONFIG_ID, value: "true" }] },
      },
      updatedAt: NOW,
    } as unknown as OrchestrationV2AppThread;

    const updated = applyAppThreadModelSelection(
      baseThread,
      { modelSelection: createModelSelection(CORAL_LOCAL, "qwen3:32b"), modelSettings: undefined },
      NOW,
    );
    expect("modelSettings" in updated).toBe(false);
    expect(updated.modelSelection).toEqual(createModelSelection(CORAL_LOCAL, "qwen3:32b"));
  });
});

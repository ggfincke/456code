// packages/client-runtime/src/state/coralSendPolicy.ts
// refuses sends coral cannot take before a client uploads, clears or dispatches anything
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { msg, type M } from "gt-i18n";

export type CoralSendRefusal = "model_required" | "attachments_unsupported" | "compact_arguments";

// matches the server adapter, which rejects the turn after the draft has already gone
const COMPACT_WITH_ARGUMENTS_PATTERN = /^\/compact\s+\S/i;

// preflight the whole batch before uploads or thread creation can start
export function prepareComposerTargets<
  T extends {
    provider: ProviderDriverKind;
    interactionMode: ProviderInteractionMode;
    model?: string | null | undefined;
    selection?: { readonly model: string } | undefined;
  },
>(targets: readonly T[], runtimeMode: RuntimeMode, attachmentCount: number, text: string) {
  const coralTargets = targets.filter((target) => target.provider === "coral");
  if (
    coralTargets.some((target) => {
      const model = target.model !== undefined ? target.model : target.selection?.model;
      return model !== undefined && (model === null || model.trim().length === 0);
    })
  ) {
    return { refusal: "model_required", targets: null } as const;
  }
  if (coralTargets.length > 0 && attachmentCount > 0) {
    return { refusal: "attachments_unsupported", targets: null } as const;
  }
  if (coralTargets.length > 0 && COMPACT_WITH_ARGUMENTS_PATTERN.test(text.trim())) {
    return { refusal: "compact_arguments", targets: null } as const;
  }
  return {
    refusal: null,
    targets: targets.map((target) => ({
      ...target,
      runtimeMode,
      interactionMode: target.provider === "coral" ? ("default" as const) : target.interactionMode,
    })),
  } as const;
}

export function formatCoralSendRefusal(refusal: CoralSendRefusal, resolve: M): string {
  switch (refusal) {
    case "model_required":
      return resolve(msg("Choose a Coral model before sending."));
    case "attachments_unsupported":
      return resolve(
        msg("Coral supports text only. Remove attachments or deselect Coral before sending."),
      );
    case "compact_arguments":
      return resolve(msg("Coral can't compact with instructions. Send /compact on its own."));
  }
}

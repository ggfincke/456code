// apps/mobile/src/fincke/fanOut.ts
// reads `$fan-out` from a draft & turns a sent one back into what was typed
import { parseConsultationCommand } from "@456code/client-runtime/consultation";
import { takeFanOutCommand } from "@456code/client-runtime/fan-out";
import type { OrchestrationMessageContext } from "@456code/contracts/composerContext";
import type { FanOutLineup } from "@456code/contracts/fanOut";
import { collectComposerContextReferences } from "@456code/shared/composerContextReferences";
import { parseCrossCheckCommand, parseSideChatCommand } from "@456code/shared/composerTrigger";
import { isFanOutContextRecord } from "@456code/shared/fanOut";

/** The skill chip's accent, since `$fan-out` is one. */
export const FAN_OUT_ACCENT = "#b261be";

/** `/side`, `/crosscheck` and `/consult` own the whole draft, so a `$fan-out` inside them stays text. */
export const canArmFanOut = (text: string) =>
  !parseSideChatCommand(text) && !parseCrossCheckCommand(text) && !parseConsultationCommand(text);

/** The draft without its `$fan-out`, or null when it does not start one. */
export function draftFanOutNote(text: string): string | null {
  const note = takeFanOutCommand(text);
  return note !== null && canArmFanOut(text) ? note : null;
}

/** A sent fan-out as typed, with its lineup; null unless the text leads with its chip. */
export function recallFanOut(
  text: string,
  context: OrchestrationMessageContext | undefined,
): {
  readonly text: string;
  readonly context: OrchestrationMessageContext | undefined;
  readonly lineup: FanOutLineup;
} | null {
  const [lead] = collectComposerContextReferences(text);
  if (lead?.start !== 0) return null;
  const record = context?.records.find((candidate) => candidate.contextId === lead.contextId);
  if (!isFanOutContextRecord(record)) return null;
  const records = context?.records.filter((candidate) => candidate !== record) ?? [];
  return {
    text: `$fan-out${text.slice(lead.end)}`,
    context: records.length > 0 ? { version: 1, records } : undefined,
    lineup: record.lineup,
  };
}

// apps/mobile/src/fincke/fanOut.ts
// reads `$fan-out` from a draft & turns a sent one back into what was typed
import { parseConsultationCommand } from "@t3tools/client-runtime/consultation";
import { takeFanOutCommand } from "@t3tools/client-runtime/fan-out";
import type { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import type { FanOutLineup } from "@t3tools/contracts/fanOut";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { parseCrossCheckCommand, parseSideChatCommand } from "@t3tools/shared/composerTrigger";
import { isFanOutContextRecord } from "@t3tools/shared/fanOut";

/** The skill chip's accent, since `$fan-out` is one. */
export const FAN_OUT_ACCENT = "#b261be";

/**
 * The draft without its `$fan-out`, or null when it does not start one. `/side`, `/crosscheck` and
 * `/consult` own the whole draft, so a `$fan-out` inside them stays text.
 */
export function draftFanOutNote(text: string): string | null {
  const note = takeFanOutCommand(text);
  return note === null ||
    parseSideChatCommand(text) ||
    parseCrossCheckCommand(text) ||
    parseConsultationCommand(text)
    ? null
    : note;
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

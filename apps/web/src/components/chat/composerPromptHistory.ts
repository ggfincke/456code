import "../../composer-markdown-math";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import { formatComposerModelMention } from "@t3tools/client-runtime/composer-model-mentions";
import {
  ConsultationContextRecord,
  EnvironmentContextRecord,
  FanOutContextRecord,
  type FanOutLineup,
  type OrchestrationMessageContext,
  ThreadContextRecord,
} from "@t3tools/contracts";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  collectComposerContextReferences,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import { legacyReviewCommentSpans } from "@t3tools/shared/composerContextLegacy";
import { restoreTrailingTokenSpace } from "@t3tools/shared/composerInlineTokens";
import { trimMessageText } from "@t3tools/shared/model";
import { PLAN_IMPLEMENTATION_PROMPT_PREFIX } from "@t3tools/shared/planImplementation";
import { Schema } from "effect";
import { collectComposerPromptInlineTokens } from "@t3tools/client-runtime/composer-editor/mentions";

const CLAUDE_ULTRATHINK_PREFIX = "Ultrathink:\n";
const LEGACY_CONTEXT_TAGS = ["terminal_context", "element_context", "preview_annotation"] as const;

const isThreadContextRecord = Schema.is(ThreadContextRecord);
const isEnvironmentContextRecord = Schema.is(EnvironmentContextRecord);
const isConsultationContextRecord = Schema.is(ConsultationContextRecord);
const isFanOutContextRecord = Schema.is(FanOutContextRecord);
const CONSULTATION_LABELS: ReadonlySet<string> = new Set([
  "/consult",
  "/debate",
  "/debate continue",
]);

/** A consultation as it was typed, naming its models so sending it again asks the same ones. */
function consultationCommandText(record: ConsultationContextRecord): string {
  if (record.mode === "continue") return "/debate continue";
  return [
    `/${record.mode}`,
    ...record.participants.map((pick) => formatComposerModelMention(pick.instanceId, pick.model)),
  ].join(" ");
}

/** A sent fan-out as typed, with its lineup; null unless the text leads with its chip. */
export function recallFanOut(
  text: string,
  records: OrchestrationMessageContext["records"],
): { readonly text: string; readonly lineup: FanOutLineup } | null {
  const [lead] = collectComposerContextReferences(text);
  if (lead?.start !== 0) return null;
  const record = records
    .filter(isFanOutContextRecord)
    .find((candidate) => candidate.contextId === lead.contextId);
  return record ? { text: `$fan-out${text.slice(lead.end)}`, lineup: record.lineup } : null;
}

type ComposerPromptHistoryMessage = Parameters<typeof resolveUserMessagePresentation>[0] & {
  readonly id: string;
  readonly context?: OrchestrationMessageContext | undefined;
};

/** Thread and machine mentions; the draft holds these records, so recall can restore their chips. */
export interface ComposerPromptHistoryMentions {
  readonly threadContexts: ReadonlyArray<ThreadContextRecord>;
  readonly environmentContexts: ReadonlyArray<EnvironmentContextRecord>;
}

const NO_MENTIONS: ComposerPromptHistoryMentions = { threadContexts: [], environmentContexts: [] };

interface ComposerPromptHistoryEntry {
  readonly id: string;
  readonly prompt: string;
  readonly mentions: ComposerPromptHistoryMentions;
  /** The lineup a recalled `$fan-out` was sent with. */
  readonly fanOutLineup?: FanOutLineup;
}

export interface ComposerPromptHistory {
  readonly entries: ReadonlyArray<ComposerPromptHistoryEntry>;
  readonly earlier: {
    readonly cursor: string;
    readonly load: () => Promise<void>;
  } | null;
}

export interface ComposerPromptHistoryPosition {
  readonly entryId: string;
  readonly recalled: string;
  readonly fanOutLineup?: FanOutLineup;
}

function findActive(
  entries: ReadonlyArray<ComposerPromptHistoryEntry>,
  position: ComposerPromptHistoryPosition,
): number {
  const byId = entries.findIndex((entry) => entry.id === position.entryId);
  if (byId >= 0) return byId;
  return entries.findLastIndex((entry) => entry.prompt === position.recalled);
}

interface ComposerPromptHistoryStep {
  readonly position: ComposerPromptHistoryPosition | null;
  readonly prompt: string;
  readonly mentions: ComposerPromptHistoryMentions;
}

function trimmedEnd(text: string, end: number): number {
  let trimmed = end;
  while (trimmed > 0 && /\s/.test(text[trimmed - 1]!)) trimmed -= 1;
  return trimmed;
}

/**
 * The appended context block that ends `text.slice(0, end)`. It opens on the first opening line
 * after any earlier closing line of the same tag, so a block the user wrote before it stays.
 */
function trailingLegacyContext(text: string, end: number) {
  for (const tag of LEGACY_CONTEXT_TAGS) {
    const close = `\n</${tag}>`;
    if (!text.endsWith(close, end)) continue;
    const open = `<${tag}>\n`;
    const closeAt = end - close.length;
    const previousClose = closeAt > 0 ? text.lastIndexOf(close, closeAt - 1) : -1;
    let start = 0;
    if (previousClose >= 0 || !text.startsWith(open)) {
      const lineBreak = text.indexOf(`\n${open}`, Math.max(previousClose, 0));
      if (lineBreak < 0) return null;
      start = lineBreak + 1;
    }
    if (start + open.length > closeAt) return null;
    return { tag, start, body: text.slice(start + open.length, closeAt) };
  }
  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripInlineTerminalLabels(prompt: string, headers: ReadonlyArray<string>): string {
  let result = prompt;
  for (const header of headers) {
    const match = /^(.+?) lines? (\d+(?:-\d+)?)$/.exec(header);
    if (!match) continue;
    const label = `@${match[1]!.trim().toLowerCase().replace(/\s+/g, "-")}:${match[2]}`;
    const labelPattern = new RegExp(`(?<![\\w@.-])${escapeRegExp(label)}(?![\\d-])`);
    const index = result.search(labelPattern);
    if (index < 0) continue;
    let end = index + label.length;
    let start = index;
    if (result[end] === " ") end += 1;
    else if (result[start - 1] === " ") start -= 1;
    result = result.slice(0, start) + result.slice(end);
  }
  return result;
}

export function recallableComposerPrompt(
  messageText: string,
  keptContextIds: ReadonlySet<string> = new Set(),
  /** Typed commands for consultation chips, by context id; others fall back to the chip's label. */
  consultationCommands: ReadonlyMap<string, string> = new Map(),
): string {
  let prompt = trimMessageText(messageText);
  if (prompt.startsWith(CLAUDE_ULTRATHINK_PREFIX)) {
    prompt = prompt.slice(CLAUDE_ULTRATHINK_PREFIX.length);
  }

  // Parsed once and peeled by offset: reparsing after every block is quadratic in a long message.
  const reviewComments = legacyReviewCommentSpans(prompt);
  const terminalHeaders: string[] = [];
  let end = prompt.length;
  for (;;) {
    const review = reviewComments.at(-1);
    if (review && review.end >= end) {
      reviewComments.pop();
      if (review.end === end) end = trimmedEnd(prompt, review.start);
      continue;
    }
    const legacy = trailingLegacyContext(prompt, end);
    if (!legacy) break;
    if (
      legacy.tag === "preview_annotation" &&
      /^<preview_annotation>\s*$/m.test(legacy.body) &&
      !/^(?:Id|Page|Comment|Targets): /m.test(legacy.body)
    )
      break;
    const headers = Array.from(legacy.body.matchAll(/^- (.+):$/gm), (match) => match[1]!);
    if (legacy.tag !== "preview_annotation" && headers.length === 0) break;
    if (legacy.tag === "terminal_context") terminalHeaders.push(...headers);
    end = trimmedEnd(prompt, legacy.start);
  }
  prompt = stripInlineTerminalLabels(prompt.slice(0, end), terminalHeaders);

  // Chips without a record the draft can hold would render as unavailable.
  for (const reference of collectComposerContextReferences(prompt).toReversed()) {
    if (keptContextIds.has(reference.contextId)) continue;
    let { start, end } = reference;
    if (reference.kind === "crosscheck") {
      // as it was typed, so sending it again starts another check
      prompt = `${prompt.slice(0, start)}/crosscheck${prompt.slice(end)}`;
      continue;
    }
    if (reference.kind === "consultation") {
      const command =
        consultationCommands.get(reference.contextId) ??
        (CONSULTATION_LABELS.has(reference.label) ? reference.label : "/consult");
      prompt = `${prompt.slice(0, start)}${command}${prompt.slice(end)}`;
      continue;
    }
    // Only a leading chip started a fan-out; a quoted one must not start another when resent.
    if (reference.kind === "fanout" && start === 0) {
      // The plan it implements is on its card, so there is nothing typed to bring back.
      if (prompt.slice(end).trimStart().startsWith(PLAN_IMPLEMENTATION_PROMPT_PREFIX)) return "";
      prompt = `$fan-out${prompt.slice(end)}`;
      continue;
    }
    if (prompt[end] === " ") end += 1;
    else if (prompt[start - 1] === " ") start -= 1;
    prompt = prompt.slice(0, start) + prompt.slice(end);
  }

  const trimmed = trimMessageText(prompt);
  if (
    trimmed === ATTACHMENT_ONLY_BOOTSTRAP_PROMPT ||
    trimmed.startsWith(PLAN_IMPLEMENTATION_PROMPT_PREFIX)
  ) {
    return "";
  }
  return trimmed;
}

/**
 * A sent message's text as the composer can hold it, with the mention records its chips need.
 * `attachmentChips` maps the context ids of attachments put back in the draft to their new chips.
 */
export function recallComposerMessage(
  message: Pick<ComposerPromptHistoryMessage, "text" | "context">,
  attachmentChips: ReadonlyMap<string, string> = new Map(),
): Pick<ComposerPromptHistoryEntry, "prompt" | "mentions" | "fanOutLineup"> {
  const records = message.context?.records ?? [];
  const threadRecords = records.filter(isThreadContextRecord);
  const environmentRecords = records.filter(isEnvironmentContextRecord);
  const consultationCommands = new Map(
    records
      .filter(isConsultationContextRecord)
      .map((record) => [record.contextId as string, consultationCommandText(record)] as const),
  );
  const prompt = restoreTrailingTokenSpace(
    replaceComposerContextReferences(
      recallableComposerPrompt(
        message.text,
        new Set([
          ...[...threadRecords, ...environmentRecords].map((record) => record.contextId),
          ...attachmentChips.keys(),
        ]),
        consultationCommands,
      ),
      (occurrence) => attachmentChips.get(occurrence.contextId) ?? occurrence.source,
    ),
    collectComposerPromptInlineTokens,
  );
  // A record whose chip is gone from the text would put the chip back when written to the draft.
  const referenced = new Set<string>(
    collectComposerContextReferences(prompt).map((reference) => reference.contextId),
  );
  const fanOut = recallFanOut(message.text, records);
  return {
    prompt,
    ...(fanOut ? { fanOutLineup: fanOut.lineup } : {}),
    mentions: {
      threadContexts: threadRecords.filter((record) => referenced.has(record.contextId)),
      environmentContexts: environmentRecords.filter((record) => referenced.has(record.contextId)),
    },
  };
}

export function buildComposerPromptHistoryEntries(
  messages: ReadonlyArray<ComposerPromptHistoryMessage>,
): ComposerPromptHistoryEntry[] {
  const entries: ComposerPromptHistoryEntry[] = [];
  for (const message of messages) {
    if (message.role !== "user") continue;
    // Automations and other agents send user-role messages; recall only what the user typed.
    if (resolveUserMessagePresentation(message).attribution !== null) continue;
    const recalled = recallComposerMessage(message);
    const { prompt } = recalled;
    if (prompt.length === 0) continue;
    const entry = { id: message.id, ...recalled };
    const previous = entries[entries.length - 1];
    if (previous && previous.prompt === prompt) {
      entries[entries.length - 1] = entry;
      continue;
    }
    entries.push(entry);
  }
  return entries;
}

function recall(entry: ComposerPromptHistoryEntry): ComposerPromptHistoryStep {
  return {
    position: {
      entryId: entry.id,
      recalled: entry.prompt,
      ...(entry.fanOutLineup ? { fanOutLineup: entry.fanOutLineup } : {}),
    },
    prompt: entry.prompt,
    mentions: entry.mentions,
  };
}

export function stepComposerPromptHistory(input: {
  readonly direction: "backward" | "forward";
  readonly entries: ReadonlyArray<ComposerPromptHistoryEntry>;
  readonly position: ComposerPromptHistoryPosition | null;
  readonly currentPrompt: string;
}): ComposerPromptHistoryStep | null {
  const { entries, position, currentPrompt } = input;
  const activeIndex =
    position && position.recalled === currentPrompt ? findActive(entries, position) : -1;

  if (input.direction === "backward") {
    if (activeIndex < 0 && currentPrompt.length > 0) return null;
    const entry = entries[activeIndex < 0 ? entries.length - 1 : activeIndex - 1];
    if (!entry) return null;
    return recall(entry);
  }

  if (activeIndex < 0) return null;
  const entry = entries[activeIndex + 1];
  if (!entry) return { position: null, prompt: "", mentions: NO_MENTIONS };
  return recall(entry);
}

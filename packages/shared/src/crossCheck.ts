// packages/shared/src/crossCheck.ts
// the prompt a cross-check fork's checker gets, shared by every provider
import type { CrossCheckContextRecord } from "@456code/contracts/composerContext";

type CrossCheckSource = Pick<
  CrossCheckContextRecord,
  "environmentId" | "threadId" | "title" | "model"
>;

export function crossCheckPrompt(source: CrossCheckSource): string {
  const read = `t3_thread_read(${JSON.stringify({ threadId: source.threadId, environmentId: source.environmentId })})`;
  return [
    `Cross-check this session. ${source.model} did the work above, so treat it as someone else's even where it reads as your own.`,
    `This is a fork of the thread ${JSON.stringify(source.title)} and may hold only part of its history. If you have the t3_thread_read tool, read the original with ${read} for anything missing here, including work that finished after the fork. Only read it. Do not message or change it.`,
    "Work out what I was really after and where it ended up, then check what matters most against the actual code, files, or sources, not the session's account of them.",
    "Tell me what holds up, what's wrong or overstated, what got missed, and whether you'd have gone another way. Match the depth to what's at stake. Don't change anything until I say go.",
  ].join("\n\n");
}

export function crossCheckRequest(source: CrossCheckSource, note: string): string {
  const focus = note.trim();
  return focus === "" ? crossCheckPrompt(source) : `${crossCheckPrompt(source)}\n\nFocus: ${focus}`;
}

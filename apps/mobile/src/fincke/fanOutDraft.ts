// apps/mobile/src/fincke/fanOutDraft.ts
// turns a draft's `$fan-out` on & off without touching the rest of its text
import { takeFanOutCommand } from "@456code/client-runtime/fan-out";

import {
  captureComposerDraftInsertion,
  getComposerDraftSnapshot,
  insertComposerDraftText,
  rememberComposerDraftSelection,
  setComposerDraftText,
} from "../state/use-composer-drafts";
import { canArmFanOut, draftFanOutNote } from "./fanOut";

const COMMAND = "$fan-out ";

export function setDraftFanOut(draftKey: string, on: boolean): void {
  const { text } = getComposerDraftSnapshot(draftKey);
  const armed = draftFanOutNote(text) !== null;
  if (on === armed || (on && !canArmFanOut(text))) return;
  if (on) {
    insertComposerDraftText(draftKey, COMMAND, { text, start: 0, end: 0 });
    return;
  }
  const prompt = text.slice(COMMAND.length);
  // what the switch added comes off whole, so the prompt keeps its spacing & caret
  if (text.startsWith(COMMAND) && takeFanOutCommand(prompt) === null) {
    const { start, end } = captureComposerDraftInsertion(draftKey);
    setComposerDraftText(draftKey, prompt);
    rememberComposerDraftSelection(draftKey, prompt, {
      start: Math.max(0, start - COMMAND.length),
      end: Math.max(0, end - COMMAND.length),
    });
    return;
  }
  const note = takeFanOutCommand(text) ?? text;
  const rest = note.length > 0 && /\s$/u.test(text) ? `${note} ` : note;
  setComposerDraftText(draftKey, rest);
  rememberComposerDraftSelection(draftKey, rest, { start: rest.length, end: rest.length });
}

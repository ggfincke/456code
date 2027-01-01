// apps/mobile/src/fincke/fanOutDraft.ts
// turns a draft's `$fan-out` on & off without touching the rest of its text
import { takeFanOutCommand } from "@456code/client-runtime/fan-out";

import {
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
  const note = takeFanOutCommand(text) ?? text;
  const rest = note.length > 0 && /\s$/u.test(text) ? `${note} ` : note;
  setComposerDraftText(draftKey, rest);
  rememberComposerDraftSelection(draftKey, rest, { start: rest.length, end: rest.length });
}

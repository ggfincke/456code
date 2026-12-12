// apps/web/src/fincke/escapeStop.ts
// lets esc stop a running turn only after open menus, dialogs & text fields had their say

interface EscapeEventState {
  readonly key: string;
  readonly defaultPrevented: boolean;
  readonly isComposing: boolean;
  readonly repeat: boolean;
}

// useChatShortcuts defers esc to the bubble phase & drops it while a layer is open; this adds
// the fork's rule: esc stops even w/ text in the composer, but other text fields (rename,
// search) own it as cancel even when they don't mark it handled
export function escapeShouldStopTurn(
  event: EscapeEventState,
  focus: { readonly editableOutsideComposer: boolean },
): boolean {
  return (
    event.key === "Escape" &&
    !event.defaultPrevented &&
    !event.isComposing &&
    !event.repeat &&
    !focus.editableOutsideComposer
  );
}

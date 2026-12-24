// apps/web/src/fincke/fanOutCardFocus.ts
// keeps keyboard focus in a fan-out card when one of its controls goes away

function handOffFocus(control: HTMLElement, holdsFocus: (active: Element) => boolean) {
  const { activeElement, body } = control.ownerDocument;
  if (activeElement === null || !holdsFocus(activeElement)) return;
  // React removes the control after this runs, so its surroundings are read now.
  const card = control.closest<HTMLElement>("[data-fan-out-run]");
  const controls = control.closest<HTMLElement>("[data-fan-out-controls]");
  queueMicrotask(() => {
    const active = control.ownerDocument.activeElement;
    const moved = active !== null && active !== body && active !== activeElement;
    if (control.isConnected || moved) return;
    const replacement = controls?.isConnected ? controls.querySelector("button") : null;
    (replacement ?? card)?.focus({ preventScroll: true });
  });
}

/** Ref for a control, or a wrapper around one, that can go away while it has focus. */
export const keepFocus = (control: HTMLElement | null) =>
  control
    ? () =>
        handOffFocus(
          control,
          (active) =>
            control.contains(active) || control.querySelector('[aria-expanded="true"]') !== null,
        )
    : undefined;

/** The same for a button that asks first: its closing dialog still has the focus it would return. */
export const keepFocusAfterDialog = (control: HTMLElement | null) =>
  control
    ? () =>
        handOffFocus(
          control,
          (active) =>
            control.contains(active) ||
            active.closest('[role="alertdialog"][data-closed]') !== null,
        )
    : undefined;

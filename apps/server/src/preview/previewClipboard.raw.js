(() => {
  let keying = false;
  let clickedAt = -Infinity;
  let holdUntil = 0;
  const openedAt = Date.now();
  // One entry per copy or cut key, oldest first, so a later key cannot overwrite an unread copy.
  // Nothing reads the ones a person makes at the desktop's own window, so old entries drop out.
  const keyCopies = [];
  let clickCopy = null;
  let pending = null;
  // The same Ctrl or Cmd + C or X that editingCommand sends as copy or cut.
  addEventListener(
    "keydown",
    (event) => {
      if (!event.isTrusted || event.altKey || event.ctrlKey === event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key !== "c" && key !== "x") return;
      keying = true;
      if (keyCopies.length === 16) keyCopies.shift();
      const copy = { at: Date.now(), text: "", keydown: event, cut: key === "x", held: false };
      keyCopies.push(copy);
      // Added during the key, so the page's own listeners have already had it.
      if (Date.now() < holdUntil)
        addEventListener(
          "keydown",
          (current) => {
            if (current !== event || event.defaultPrevented) return;
            event.preventDefault();
            copy.held = true;
          },
          { once: true },
        );
      setTimeout(() => {
        keying = false;
      });
    },
    true,
  );
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    addEventListener(
      type,
      (event) => {
        if (event.isTrusted && event.button === 0) clickedAt = performance.now();
      },
      true,
    );
  }
  const canClickCopy = () =>
    performance.now() - clickedAt < __clickCopyMs__ || navigator.userActivation?.isActive === true;
  const textField = () => {
    let field = document.activeElement;
    while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
    return (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
      field.selectionStart !== null
      ? field
      : null;
  };
  const selection = () => {
    const field = textField();
    if (field)
      return field.value.slice(field.selectionStart, field.selectionEnd ?? field.selectionStart);
    return String(document.getSelection() ?? "");
  };
  const record = (copy, text) => {
    if (copy) copy.text = String(text ?? "").slice(0, 1024 * 1024);
  };
  const settle = () => {
    if (!pending) return;
    if (pending.event.defaultPrevented) record(pending.copy, pending.data ?? "");
    pending = null;
  };
  // Capturing at window runs before page handlers can stop the event, and
  // before cut removes the selection.
  const snapshot = (event) => {
    if (!event.isTrusted) return;
    settle();
    if (!keying && !canClickCopy()) return;
    const copy = keying ? keyCopies.at(-1) : (clickCopy = { at: Date.now(), text: "" });
    if (copy) copy.keydown = null;
    pending = { event, copy, data: undefined };
    record(copy, selection());
    setTimeout(settle);
  };
  for (const type of ["copy", "cut"]) {
    addEventListener(type, snapshot, true);
  }
  addEventListener(
    "t3-preview-clipboard-data",
    (event) => {
      if (pending && pending.event.eventPhase !== 0 && typeof event.detail === "string")
        pending.data = event.detail;
    },
    true,
  );
  addEventListener(
    "t3-preview-clipboard-write",
    (event) => {
      if (!keying && canClickCopy() && typeof event.detail === "string") {
        clickCopy = { at: Date.now(), text: "" };
        record(clickCopy, event.detail);
      }
    },
    true,
  );
  // Copies or cuts as the browser would, except that the text never reaches the host's clipboard.
  const copyByHand = (cut) => {
    const anchor = document.getSelection()?.anchorNode;
    const target =
      textField() ?? (anchor instanceof Element ? anchor : anchor?.parentElement) ?? document;
    const clipboardData = new DataTransfer();
    const event = new ClipboardEvent(cut ? "cut" : "copy", {
      bubbles: true,
      cancelable: true,
      composed: true,
      clipboardData,
    });
    if (!target.dispatchEvent(event)) return clipboardData.getData("text/plain");
    const text = textField()?.type === "password" ? "" : selection();
    if (text && cut) document.execCommand("delete");
    return text;
  };
  // Chromium runs Ctrl+C and Ctrl+X itself off macOS, into the host's clipboard. This leaves the
  // next one to copyByHand, briefly, so a key that never comes cannot cost the host's user a copy.
  globalThis.holdCopy = () => {
    holdUntil = Date.now() + 1_000;
  };
  // Copies made before since are stale. A key's copy was made between its dispatch and
  // acknowledgement (until). A click's read takes only what was copied before it started, and
  // nothing from a page that opened after the press.
  globalThis.takeCopy = (click, since, until, byHand) => {
    settle();
    holdUntil = 0;
    let copy = null;
    if (click) {
      if (openedAt > since) return null;
      if (clickCopy && clickCopy.at < until) [copy, clickCopy] = [clickCopy, null];
    } else {
      while (keyCopies.length > 0 && keyCopies[0].at < since) keyCopies.shift();
      if (keyCopies[0] && keyCopies[0].at <= until) copy = keyCopies.shift();
      if (byHand && copy?.keydown && (copy.held || !copy.keydown.defaultPrevented))
        record(copy, copyByHand(copy.cut));
    }
    const text = copy && copy.at >= since ? copy.text : "";
    return { text, host: URL.canParse(globalThis.origin) ? new URL(globalThis.origin).host : "" };
  };
})();

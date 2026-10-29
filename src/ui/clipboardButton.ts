/** Preserve terminal focus while handling touch/pointer activation exactly once. */
export function bindClipboardButton(button: HTMLButtonElement, activate: () => void): void {
  let pointer: number | null = null;
  button.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary || button.disabled) return;
    pointer = event.pointerId;
    button.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  button.addEventListener("pointercancel", () => { pointer = null; });
  button.addEventListener("pointerup", event => {
    const accepted = pointer === event.pointerId;
    pointer = null;
    const box = button.getBoundingClientRect();
    if (accepted && !button.disabled && event.clientX >= box.left && event.clientX <= box.right &&
      event.clientY >= box.top && event.clientY <= box.bottom) activate();
  });
  button.addEventListener("click", event => {
    // WebKit touch may suppress click after pointerdown.preventDefault. The
    // pointerup path owns pointer actions; keep keyboard/accessibility clicks.
    if (event instanceof PointerEvent && event.pointerType !== "") return;
    if (event.detail === 0 && !button.disabled) activate();
  });
}

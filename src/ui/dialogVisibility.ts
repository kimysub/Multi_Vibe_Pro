/** Pre-mounted hidden dialogs must not block terminal clipboard actions. */
export function hasVisibleDialog(): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"], [aria-modal="true"]'))
    .some(element => element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility !== "hidden" &&
      !element.closest('[hidden], [inert], [aria-hidden="true"]'));
}

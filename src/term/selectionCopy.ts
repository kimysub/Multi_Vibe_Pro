// Copy-on-select for a terminal pane (PuTTY / X11 primary-selection style):
// releasing a drag that left a non-empty selection copies it to the clipboard.
// Unlike the right-click path (contextMenu.ts) this does NOT clear the selection
// — the highlight stays so the user sees what was copied. PURE (the terminal
// surface and clipboard are injected) so the decision is unit-tested without a
// browser; `pane.ts` wires the real `Terminal` + `ipc.ts` clipboard from a
// `mouseup` listener.

import type { ClipboardIO } from "./contextMenu";

/** The slice of xterm's Terminal this needs (read-only selection access). */
export interface SelectionSource {
  hasSelection(): boolean;
  getSelection(): string;
}

export type SelectionCopyResult = "copied" | "noop";

/**
 * Copy the current selection to the clipboard, if any:
 *  - non-empty selection → write it to the clipboard → "copied" (selection is
 *    left intact so the highlight persists);
 *  - no selection (or an empty one) → "noop" (nothing written).
 */
export async function handleSelectionCopy(
  term: SelectionSource,
  clip: Pick<ClipboardIO, "write">,
): Promise<SelectionCopyResult> {
  if (!term.hasSelection()) return "noop";
  const sel = term.getSelection();
  if (!sel) return "noop";
  await clip.write(sel);
  return "copied";
}

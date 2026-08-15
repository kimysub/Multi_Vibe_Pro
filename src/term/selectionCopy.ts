// Copy-on-select for a terminal pane (PuTTY / X11 primary-selection style):
// releasing a DRAG that left a non-empty selection copies it to the clipboard.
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

/**
 * Pointer travel between mousedown and mouseup, in CSS pixels, below which the
 * gesture is a CLICK and must not touch the clipboard.
 *
 * Why it exists: without a threshold, any click that xterm interpreted as a
 * 1-2px drag silently OVERWROTE the OS clipboard with a stray character. The
 * user's next right-click then pasted that garbage — the reported "an area I
 * never selected gets pasted". tmux's `set -g mouse on` makes this far more
 * likely, because the terminal is tracking the mouse the whole time.
 *
 * 4px is deliberately smaller than one terminal cell, so a genuine
 * single-character drag-copy still passes.
 */
export const SELECTION_DRAG_MIN_PX = 4;

/** The mouse gesture that produced this mouseup. */
export interface SelectionGesture {
  /** Distance travelled since the button-0 mousedown, in CSS pixels. */
  movedPx: number;
}

export type SelectionCopyResult = "copied" | "noop";

/**
 * Copy the current selection to the clipboard, if the gesture warrants it:
 *  - travelled >= SELECTION_DRAG_MIN_PX AND a non-empty selection → write it to
 *    the clipboard → "copied" (the selection is left intact so the highlight
 *    persists);
 *  - anything else (a click, or no/empty selection) → "noop", nothing written.
 */
export async function handleSelectionCopy(
  term: SelectionSource,
  clip: Pick<ClipboardIO, "write">,
  gesture: SelectionGesture,
): Promise<SelectionCopyResult> {
  // Distance is checked FIRST: a click must not reach the clipboard at all, not
  // even to compare against what is already there.
  if (!(gesture.movedPx >= SELECTION_DRAG_MIN_PX)) return "noop"; // NaN-safe
  if (!term.hasSelection()) return "noop";
  const sel = term.getSelection();
  if (!sel) return "noop";
  await clip.write(sel);
  return "copied";
}

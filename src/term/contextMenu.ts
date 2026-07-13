// Right-click copy/paste decision for a terminal pane (PuTTY-style): a
// right-click with a selection COPIES it (and clears the selection); with no
// selection it PASTES the clipboard at the cursor. PURE (no DOM, no xterm, no
// Tauri) — the terminal surface and clipboard are injected — so the decision is
// unit-tested without a browser. `pane.ts` wires the real `Terminal` + the
// `ipc.ts` clipboard helpers into it from a `contextmenu` listener.

/** The slice of xterm's Terminal this needs (selection + paste). */
export interface TerminalSurface {
  hasSelection(): boolean;
  getSelection(): string;
  clearSelection(): void;
  /** xterm's paste — wraps in bracketed-paste markers when the app enabled it. */
  paste(text: string): void;
}

/** The clipboard side (ipc.ts `clipboardWriteText` / `clipboardReadText`). */
export interface ClipboardIO {
  write(text: string): Promise<boolean>;
  read(): Promise<string | null>;
}

export type RightClickResult = "copied" | "pasted" | "noop";

/**
 * Resolve a right-click on the terminal to copy / paste / nothing:
 *  - selection present → copy it to the clipboard, then clear the selection
 *    (so a second right-click pastes) → "copied" (or "noop" if the selection
 *    was empty — still cleared);
 *  - no selection → paste the clipboard text at the cursor via `term.paste`
 *    (bracketed-paste aware) → "pasted" (or "noop" if the clipboard was empty).
 */
export async function handleRightClick(
  term: TerminalSurface,
  clip: ClipboardIO,
): Promise<RightClickResult> {
  if (term.hasSelection()) {
    const sel = term.getSelection();
    if (sel) await clip.write(sel);
    term.clearSelection();
    return sel ? "copied" : "noop";
  }
  const text = await clip.read();
  if (text) {
    term.paste(text);
    return "pasted";
  }
  return "noop";
}

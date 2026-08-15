// Right-click copy/paste decision for a terminal pane (PuTTY-style): a
// right-click made WITH a selection COPIES it (and clears the selection); one
// made with no selection PASTES the clipboard at the cursor. PURE (no DOM, no
// xterm, no Tauri) — the terminal surface and clipboard are injected — so the
// decision is unit-tested without a browser. `pane.ts` wires the real `Terminal`
// + the `ipc.ts` clipboard helpers into it from a `contextmenu` listener.

// The `.ts` extension is explicit (allowImportingTsExtensions, and vite resolves
// it) because this module is loaded DIRECTLY by `node --test`, whose ESM
// resolver does not do extensionless lookups. Every other import in `src/` is a
// type-only import or lives in a browser-only module, so this is the first place
// it matters.
import { normalizePaste } from "./paste.ts";

/** The slice of xterm's Terminal this needs (selection read + clear + paste).
 *
 *  `hasSelection` is deliberately ABSENT: the copy-vs-paste decision must come
 *  from the caller's mousedown SNAPSHOT (see `RightClickGesture`), never from a
 *  live read, and omitting the method makes that a compile-time guarantee. */
export interface TerminalSurface {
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

/**
 * State captured at the instant the right button went DOWN.
 *
 * Why a snapshot: tmux runs with `set -g mouse on`, so the right-button press
 * itself can create or alter a selection inside xterm before `contextmenu`
 * fires. Reading `hasSelection()` at contextmenu time therefore flipped an
 * intended PASTE into a COPY — the user's "right-click pastes the wrong thing /
 * drags instead". `pane.ts` additionally swallows the right button in the
 * capture phase so xterm's SelectionService never sees it; this snapshot is the
 * second layer, and the one that survives any path we failed to intercept.
 */
export interface RightClickGesture {
  hadSelectionAtPress: boolean;
}

export type RightClickResult = "copied" | "pasted" | "noop";

/**
 * Resolve a right-click on the terminal to copy / paste / nothing:
 *  - `hadSelectionAtPress` → copy the selection to the clipboard, then clear it
 *    (so a second right-click pastes) → "copied" (or "noop" if the selection
 *    turned out to be empty — still cleared);
 *  - otherwise → paste the clipboard text at the cursor via `term.paste`
 *    (bracketed-paste aware, CRLF-normalized — see paste.ts) → "pasted" (or
 *    "noop" if the clipboard was empty, or held nothing but NULs).
 *
 * The branch is decided BEFORE the first `await`, so a selection appearing
 * while the async clipboard read is in flight can no longer change the outcome.
 */
export async function handleRightClick(
  term: TerminalSurface,
  clip: ClipboardIO,
  gesture: RightClickGesture,
): Promise<RightClickResult> {
  if (gesture.hadSelectionAtPress) {
    const sel = term.getSelection();
    if (sel) await clip.write(sel);
    term.clearSelection();
    return sel ? "copied" : "noop";
  }
  const raw = await clip.read();
  // Normalize before the emptiness test: a clipboard holding only CR/NUL noise
  // normalizes to "" and must be a no-op rather than a phantom Enter.
  const text = raw ? normalizePaste(raw) : "";
  if (text) {
    term.paste(text);
    return "pasted";
  }
  return "noop";
}

// Base xterm.js options for a pane terminal. PURE (no DOM, no xterm instance) so
// the option set — notably the tmux-selection override — is unit-testable
// without a browser. `pane.ts` passes the result straight to `new Terminal(...)`
// from `buildTerminal()`, so the options are re-applied on every terminal
// resurrection, not just the first build.

import type { ITerminalOptions } from "@xterm/xterm";

/** Terminal palette (kept here so the options object and any future consumer
 *  share one source of truth). */
export const TERMINAL_BACKGROUND = "#1e1e1e";
export const TERMINAL_FOREGROUND = "#e6e6e6";

/**
 * Build the xterm options for a pane.
 *
 * `macOptionClickForcesSelection: true` is the crux of the ssh+tmux drag-copy
 * fix. xterm v6's rule is:
 *
 *   shouldForceSelection(e) = isMac ? (e.altKey && macOptionClickForcesSelection)
 *                                   : e.shiftKey
 *
 * When tmux (or vim) enables mouse tracking, a bare drag is reported to the app
 * and the nascent local selection is cleared. Holding a modifier forces xterm's
 * own selection instead. On macOS that path is gated behind THIS flag — with it
 * off (the default), no modifier can force a selection over tmux mouse mode, so
 * drag-to-copy is impossible. Turning it on enables ⌥(Option)+drag on macOS;
 * Windows/Linux use Shift+drag, which works regardless of this flag.
 *
 * Trade-off (macOS only): xterm disables Alt-driven rectangular/column selection
 * when this flag is on (`shouldColumnSelect = altKey && !(isMac && flag)`), so
 * ⌥+drag yields a normal linewise selection rather than a block. That is the
 * intended behavior here — normal selection over tmux is worth far more than the
 * rarely-used column-select gesture, and there is no modifier that preserves both.
 */
export function buildTerminalOptions(
  fontFamily: string,
  fontSize: number,
): ITerminalOptions {
  return {
    fontFamily,
    fontSize,
    cursorBlink: true,
    allowProposedApi: true,
    macOptionClickForcesSelection: true,
    theme: { background: TERMINAL_BACKGROUND, foreground: TERMINAL_FOREGROUND },
  };
}

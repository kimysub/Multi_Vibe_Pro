// Workaround for a PRODUCTION-ONLY xterm 6.0.0 crash.
//
// xterm's DECRQM (Request Mode) handler uses a `const enum` whose emitted
// self-init (`V || (V = {})`) the app's minify pass miscompiles to
// `void 0 || (t = {})` with the `var t` DECLARATION dropped. In strict-mode ESM
// that bare assignment throws `ReferenceError: t is not defined` — and because
// it throws synchronously inside xterm's WriteBuffer._innerWrite, it PERMANENTLY
// wedges the write queue (see pane.ts). nvim/vim emit DECRQM (`CSI ? Ps $ p`)
// at startup to probe mode support, so every SSH vim launch hit it. Confirmed
// the ONLY function in the production bundle broken by this minify bug; dev
// (unminified) builds run xterm's correct handler and are unaffected.
//
// Fix: register our own DECRQM handlers that RETURN TRUE (so xterm's broken
// built-in never runs) and answer DECRPM "not recognized" — a spec-valid,
// always-safe reply. The decision/reply logic here is pure and unit-tested; the
// pane wires it to the terminal + the PTY send.

/** CSI matchers for `IParser.registerCsiHandler` (DECRQM = `CSI [?] Ps $ p`). */
export const DECRQM_ANSI = { intermediates: "$", final: "p" };
export const DECRQM_DEC = { prefix: "?", intermediates: "$", final: "p" };

/** The queried mode number from a CSI params array (`params[0]`, sub-param
 *  tolerant). 0 when absent. */
export function decrqmMode(params: (number | number[])[]): number {
  const raw = params[0];
  if (typeof raw === "number") return raw;
  if (Array.isArray(raw) && typeof raw[0] === "number") return raw[0];
  return 0;
}

/**
 * A DECRPM reply for a DECRQM query: `CSI [?] mode ; 0 $ y`. The `0` is
 * "mode not recognized" — always valid, and the safe choice since the app can't
 * read xterm's internal mode state to report the exact value. The app degrades
 * gracefully (e.g. it just won't assume synchronized-output support).
 */
export function decrqmReply(mode: number, ansi: boolean): string {
  return `\x1b[${ansi ? "" : "?"}${mode};0$y`;
}

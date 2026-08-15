// Clipboard-text normalization for pasting into a terminal. PURE (no DOM, no
// xterm, no Tauri) so the rules are unit-tested with `node --test`; `pane.ts`
// feeds the result to `term.paste()` (which adds bracketed-paste markers when
// the remote app asked for them).
//
// Why it exists: the Windows clipboard stores line breaks as CRLF. A shell PTY
// treats BOTH bytes as line terminators, so pasting a 3-line snippet copied on
// Windows executes SIX prompts — five of them empty. Classic CR-only text (old
// Mac / some terminal captures) has the mirror problem: the shell sees a bare
// carriage return, the cursor jumps to column 0, and the paste appears to
// overwrite itself. NUL bytes come from UTF-16 clipboard payloads that were
// decoded as bytes somewhere upstream; a shell will silently drop or mangle
// them, so they are removed rather than sent.

/** Normalize clipboard text for a PTY: CRLF → LF, lone CR → LF, NUL stripped. */
export function normalizePaste(text: string): string {
  // One pass, CRLF first (the alternation is ordered) so "\r\n" never becomes
  // two newlines.
  return text.replace(/\r\n|\r/g, "\n").replace(/\0/g, "");
}

/**
 * How many lines `text` would enter at the prompt — the caller's basis for
 * reasoning about a multi-line paste (e.g. reporting "pasted 12 lines").
 *
 * A single trailing newline is NOT counted as an extra empty line: "a\nb\n" is
 * two lines that both get submitted, which is what the user perceives. Empty
 * text is 0 so a caller can use the return value as "did anything paste?".
 */
export function countPasteLines(text: string): number {
  const norm = normalizePaste(text);
  if (norm === "") return 0;
  const body = norm.endsWith("\n") ? norm.slice(0, -1) : norm;
  return body.split("\n").length;
}

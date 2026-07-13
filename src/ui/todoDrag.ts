// Pure text-normalization for a ToDo dropped onto a terminal pane. PURE (no
// DOM) so the "type-only, never a newline" guarantee is unit-tested without a
// browser. (The drag itself is pointer-based in sidebar.ts → workstation
// dropTodoAt — the HTML5-DnD payload helpers that used to live here were
// removed 2026-07-13 when the webview's native DnD proved unreliable in the
// packaged app.)

/**
 * Normalize a ToDo's text for insertion at the prompt: collapse any newlines to a
 * space and trim trailing whitespace. This GUARANTEES the result contains no `\n`,
 * so a dropped ToDo is only ever *typed* — never submitted/executed (the chosen
 * type-only behavior). A ToDo is normally a single line; this just hardens the edge.
 */
export function insertTextForTodo(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/\s+$/, "");
}

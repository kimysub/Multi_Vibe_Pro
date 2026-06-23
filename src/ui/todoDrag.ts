// Drag-and-drop payload for dragging a ToDo from the sidebar onto a terminal
// pane. PURE (no DOM) so the encode/decode + the "type-only, never a newline"
// guarantee are unit-tested without a browser. The sidebar sets this on
// `dragstart`; the pane's `drop` handler reads it back.

/** Custom MIME the drag carries (alongside a `text/plain` fallback). */
export const TODO_DND_MIME = "application/x-mvp-todo";

export interface TodoDragData {
  id: string;
  text: string;
}

/** Serialize a ToDo for `dataTransfer.setData(TODO_DND_MIME, …)`. */
export function encodeTodoDrag(data: TodoDragData): string {
  return JSON.stringify({ id: data.id, text: data.text });
}

/**
 * Read a ToDo back from a `DataTransfer.getData`-shaped getter. Prefers the
 * custom MIME (full `{id,text}`); on a missing/malformed payload it falls back to
 * `text/plain` (as `{id:"", text}`). Returns `null` when nothing usable is present.
 * Never throws.
 */
export function parseTodoDrag(get: (mime: string) => string): TodoDragData | null {
  const raw = get(TODO_DND_MIME);
  if (raw) {
    try {
      const o: unknown = JSON.parse(raw);
      if (
        o !== null &&
        typeof o === "object" &&
        typeof (o as TodoDragData).id === "string" &&
        typeof (o as TodoDragData).text === "string"
      ) {
        return { id: (o as TodoDragData).id, text: (o as TodoDragData).text };
      }
    } catch {
      // malformed JSON → fall through to the plain-text fallback
    }
  }
  const plain = get("text/plain");
  if (plain) return { id: "", text: plain };
  return null;
}

/**
 * Normalize a ToDo's text for insertion at the prompt: collapse any newlines to a
 * space and trim trailing whitespace. This GUARANTEES the result contains no `\n`,
 * so a dropped ToDo is only ever *typed* — never submitted/executed (the chosen
 * type-only behavior). A ToDo is normally a single line; this just hardens the edge.
 */
export function insertTextForTodo(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/\s+$/, "");
}

// Map a file path to a CodeMirror 6 language grammar for syntax highlighting
// (W9-4 file viewer). PURE classification (`languageIdForPath`, unit-tested) plus
// an async loader that DYNAMICALLY imports the matching `@codemirror/lang-*`
// grammar. The dynamic import keeps the heavy Lezer parsers OUT of the main
// bundle — Vite code-splits each grammar into its own chunk loaded only when a
// file of that type is first opened (the read-only viewer renders instantly as
// plain text, then upgrades to highlighting when the grammar resolves). An
// unknown extension stays plain text (no grammar, no crash).

import type { Extension } from "@codemirror/state";

/** A coarse language id used to pick a grammar (or "plain" for no highlight). */
export type LanguageId = "javascript" | "typescript" | "python" | "rust" | "json" | "plain";

/** Lowercased extension → language id. Kept tiny + explicit (no guessing). */
const EXT_TO_LANG: Readonly<Record<string, LanguageId>> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  py: "python",
  pyi: "python",
  rs: "rust",
  json: "json",
};

/**
 * Classify a path by its file extension. Returns "plain" for an unknown or
 * extension-less path. PURE — the extension lookup is case-insensitive and uses
 * only the basename so a directory with a dot doesn't mislead it.
 */
export function languageIdForPath(path: string): LanguageId {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const base = slash === -1 ? path : path.slice(slash + 1);
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "plain"; // no ext, or a dotfile like ".gitignore"
  const ext = base.slice(dot + 1).toLowerCase();
  return EXT_TO_LANG[ext] ?? "plain";
}

/**
 * Lazily load the CodeMirror language extension for a path. Returns null for
 * plain text (no grammar). Each grammar is a dynamic import so it lands in its
 * own Vite chunk; TypeScript/JSX reuse the JavaScript grammar with flags.
 */
export async function loadLanguageExtension(path: string): Promise<Extension | null> {
  switch (languageIdForPath(path)) {
    case "javascript": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({ jsx: true });
    }
    case "typescript": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({ jsx: true, typescript: true });
    }
    case "python": {
      const { python } = await import("@codemirror/lang-python");
      return python();
    }
    case "rust": {
      const { rust } = await import("@codemirror/lang-rust");
      return rust();
    }
    case "json": {
      const { json } = await import("@codemirror/lang-json");
      return json();
    }
    case "plain":
      return null;
  }
}

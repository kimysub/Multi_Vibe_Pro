// CodeMirror 6 read-only editors for the file panel (W9-4). Two factories:
//   • createReadOnlyEditor — a syntax-highlighted, read-only viewer of a file's
//     text (the File tab), grammar picked from the path extension.
//   • createDiffEditor — a read-only viewer of a UNIFIED DIFF string (the Diff
//     tab) with per-line decorations coloring +added / −removed / @@hunk lines.
//
// EDITOR CHOICE — CodeMirror 6 over Monaco: CM6 is a set of small ES modules that
// Vite bundles cleanly with NO web-worker setup, so `npm run build` (tsc strict +
// vite) stays green. Monaco ships its language services as separate workers that
// need a bespoke Vite worker/`MonacoEnvironment` config which routinely breaks
// production bundling; we don't need its editing power for a read-only viewer.
// Read-only is the v1 contract (the panel views remote files; it never writes).
//
// We render the git diff as plain text + line decorations (NOT @codemirror/merge's
// unifiedMergeView) because the backend hands us the already-computed unified diff
// string, not the two file revisions unifiedMergeView would need to recompute.

import { EditorState, type Extension, RangeSetBuilder, Compartment, StateEffect } from "@codemirror/state";
import {
  EditorView,
  lineNumbers,
  Decoration,
  type DecorationSet,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { loadLanguageExtension } from "./language";

/** A mounted editor; call `destroy()` when replacing/clearing it. */
export interface EditorHandle {
  destroy(): void;
}

/** Dark theme tuned to match the app chrome (#1e1e1e panes / #181818 panel). */
const baseTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      fontSize: "12px",
      backgroundColor: "#181818",
      color: "#e6e6e6",
    },
    ".cm-scroller": {
      fontFamily: "'D2Coding', 'Menlo', 'Consolas', monospace",
      overflow: "auto",
    },
    ".cm-gutters": {
      backgroundColor: "#181818",
      color: "#6b6b6b",
      border: "none",
    },
    "&.cm-focused": { outline: "none" },
    // Unified-diff line tints (applied by the diff line decorations below).
    ".cm-diff-add": { backgroundColor: "rgba(46, 160, 67, 0.18)" },
    ".cm-diff-del": { backgroundColor: "rgba(248, 81, 73, 0.18)" },
    ".cm-diff-hunk": { backgroundColor: "rgba(56, 139, 253, 0.18)", color: "#79c0ff" },
    ".cm-diff-meta": { color: "#8a8a8a" },
    // The line a terminal file link pointed at (`path:line`).
    ".cm-target-line": { backgroundColor: "rgba(210, 153, 34, 0.22)" },
  },
  { dark: true },
);

/** The common read-only extension set shared by both editors. */
function readOnlyBase(): Extension {
  return [
    lineNumbers(),
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    baseTheme,
    EditorView.lineWrapping,
  ];
}

/**
 * Mount a read-only, syntax-highlighted viewer of `content` into `parent`. The
 * grammar is chosen from `path`'s extension (plain text when unknown).
 */
export function createReadOnlyEditor(
  parent: HTMLElement,
  content: string,
  path: string,
  line?: number,
): EditorHandle {
  // A compartment lets us slot the grammar in once its dynamic chunk resolves
  // (the editor renders as plain text immediately, then upgrades to highlighting).
  const language = new Compartment();
  let destroyed = false;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: content,
      extensions: [readOnlyBase(), language.of([])],
    }),
  });
  if (line !== undefined && line >= 1) {
    // Highlight and centre the target line (clamped to the document).
    const target = view.state.doc.line(Math.min(line, view.state.doc.lines));
    const builder = new RangeSetBuilder<Decoration>();
    builder.add(target.from, target.from, Decoration.line({ class: "cm-target-line" }));
    const marks = builder.finish();
    view.dispatch({
      effects: [
        StateEffect.appendConfig.of(EditorView.decorations.of(marks)),
        EditorView.scrollIntoView(target.from, { y: "center" }),
      ],
    });
  }
  void loadLanguageExtension(path).then((ext) => {
    if (destroyed || ext === null) return;
    view.dispatch({ effects: language.reconfigure(ext) });
  });
  return {
    destroy: () => {
      destroyed = true;
      view.destroy();
    },
  };
}

/** Classify a unified-diff line by its first character for line decoration. */
function diffLineClass(text: string): string | null {
  if (text.startsWith("@@")) return "cm-diff-hunk";
  if (text.startsWith("+++") || text.startsWith("---")) return "cm-diff-meta";
  if (text.startsWith("diff ") || text.startsWith("index ")) return "cm-diff-meta";
  if (text.startsWith("+")) return "cm-diff-add";
  if (text.startsWith("-")) return "cm-diff-del";
  return null;
}

/** Build line decorations coloring add/del/hunk lines across the whole doc. */
function buildDiffDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const cls = diffLineClass(line.text);
    if (cls) {
      builder.add(line.from, line.from, Decoration.line({ class: cls }));
    }
  }
  return builder.finish();
}

/** A view plugin that (re)applies the diff line decorations on doc change. */
const diffDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildDiffDecorations(view);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged) {
        this.decorations = buildDiffDecorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

/**
 * Mount a read-only viewer of a UNIFIED DIFF string into `parent`, coloring
 * added / removed / hunk-header lines.
 */
export function createDiffEditor(parent: HTMLElement, unifiedDiff: string): EditorHandle {
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: unifiedDiff,
      extensions: [readOnlyBase(), diffDecorations],
    }),
  });
  return { destroy: () => view.destroy() };
}

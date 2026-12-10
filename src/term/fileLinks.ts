// File paths printed in a terminal → links that open the file in the Files panel.
//
// Agents and compilers print `src/term/pane.ts:123`, `./a/b.rs:4:2`,
// `C:\work\x.py(12,5)`. This module finds such tokens in one terminal row,
// maps them to cell columns (wide CJK cells make string index ≠ column), and
// resolves them against the pane's working directory.
//
// Idea from doriterm's file-links (reimplemented). Pure: no DOM, no xterm.

export interface PathMatch {
  /** The path as printed (no line/col suffix). */
  readonly path: string;
  readonly line?: number;
  readonly col?: number;
  /** UTF-16 index range in the row text, end exclusive. */
  readonly start: number;
  readonly end: number;
}

const SEG = String.raw`[\p{L}\p{N}_.@+\-]`;
const LAST = String.raw`[\p{L}\p{N}_@+\-]*(?:\.[\p{L}\p{N}_@+\-]+)*\.\p{L}[\p{L}\p{N}]{0,9}`;
const PREFIX = String.raw`(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/)`;
/**
 * A path token: an optional root/relative prefix, folder segments, and either a
 * last segment with a letter-led extension (`main.ts`) or — only when a
 * separator was seen — any last segment (`src/Makefile`). Then an optional
 * `:line[:col]` or `(line[,col])`.
 */
const PATH_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}_.@+\-\\/:~])` +
    // Separator form first, so a dotted folder (`node_modules/.bin/tsc`) is
    // not cut short by the extension form matching `node_modules/.bin`.
    String.raw`(${PREFIX}?(?:${SEG}+[\\/])+${SEG}*[\p{L}\p{N}_]|${PREFIX}?(?:${SEG}+[\\/])*${LAST})` +
    String.raw`(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s*(\d+))?\))?`,
  "gu",
);
const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;

/** Every path-looking token in `text` (one terminal row), URLs excluded. */
export function findPathLinks(text: string): PathMatch[] {
  const urls: Array<[number, number]> = [];
  for (const m of text.matchAll(URL_RE)) urls.push([m.index, m.index + m[0].length]);
  const inUrl = (start: number, end: number): boolean => urls.some(([a, b]) => start < b && end > a);

  const out: PathMatch[] = [];
  for (const m of text.matchAll(PATH_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    const path = m[1];
    if (inUrl(start, end)) continue;
    if (/^\d+(\.\d+)+$/.test(path)) continue; // a version number, not a file
    if (!/[\\/]/.test(path) && (path.includes("@") || /^[^.]?\./.test(path))) continue; // e-mail, "e.g"
    const line = m[2] ?? m[4];
    const col = m[3] ?? m[5];
    out.push({
      path,
      start,
      end,
      ...(line ? { line: Number(line) } : {}),
      ...(col ? { col: Number(col) } : {}),
    });
  }
  return out;
}

/** One rendered terminal cell, as xterm's IBufferCell reports it. */
export interface CellInfo {
  readonly chars: string;
  /** 1 normal, 2 the first half of a wide glyph, 0 its second half. */
  readonly width: number;
}

/**
 * Row text plus, for each UTF-16 index, the 0-based column of the cell it came
 * from and that cell's width. Second halves of wide glyphs are skipped; an
 * empty cell reads as a space so columns stay aligned.
 */
export function rowText(cells: readonly CellInfo[]): { text: string; colOf: number[]; widthOf: number[] } {
  let text = "";
  const colOf: number[] = [];
  const widthOf: number[] = [];
  cells.forEach((cell, col) => {
    if (cell.width === 0) return;
    const chars = cell.chars || " ";
    for (let i = 0; i < chars.length; i++) {
      colOf.push(col);
      widthOf.push(cell.width);
    }
    text += chars;
  });
  return { text, colOf, widthOf };
}

/** A match's 1-based inclusive cell columns (xterm's ILink range x values). */
export function cellRange(match: PathMatch, colOf: readonly number[], widthOf: readonly number[]): { startX: number; endX: number } {
  const last = match.end - 1;
  return { startX: colOf[match.start] + 1, endX: colOf[last] + widthOf[last] };
}

function normalize(parts: string[]): string[] {
  const out: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out;
}

/**
 * The absolute path a printed path stands for, from the pane's working folder.
 * Null when it cannot be known (relative with no cwd, or `~`, whose expansion
 * belongs to the remote shell).
 */
export function resolveLinkPath(path: string, cwd: string, posix: boolean): string | null {
  if (path.startsWith("~")) return null;
  if (posix) {
    const p = path.replace(/\\/g, "/");
    if (p.startsWith("/")) return `/${normalize(p.split("/")).join("/")}`;
    if (!cwd.startsWith("/")) return null;
    return `/${normalize(`${cwd}/${p}`.split("/")).join("/")}`;
  }
  if (path.startsWith("/")) return null; // a POSIX path printed in a Windows pane (Git Bash, WSL tools)
  const p = path.replace(/\//g, "\\");
  const drive = /^([A-Za-z]:)\\/.exec(p);
  if (drive) return `${drive[1]}\\${normalize(p.slice(3).split("\\")).join("\\")}`;
  const base = /^([A-Za-z]:)\\?(.*)$/.exec(cwd.replace(/\//g, "\\"));
  if (!base) return null;
  return `${base[1]}\\${normalize(`${base[2]}\\${p}`.split("\\")).join("\\")}`;
}

/**
 * The working folder a shell reports. OSC 7: `file://host/path` (percent-
 * encoded; `/C:/x` on Windows). OSC 9;9 (Windows Terminal): `9;"C:\x"`.
 * Null for anything else.
 */
export function parseCwdOsc(ident: 7 | 9, data: string): string | null {
  if (ident === 9) {
    const m = /^9;"?(.*?)"?$/.exec(data);
    return m && m[1] ? m[1] : null;
  }
  const m = /^file:\/\/[^/]*(\/.*)$/.exec(data);
  if (!m) return null;
  let path: string;
  try {
    path = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  return /^\/[A-Za-z]:\//.test(path) ? path.slice(1).replace(/\//g, "\\") : path;
}

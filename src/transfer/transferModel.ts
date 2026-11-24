// Pure logic of the file-transfer popup (unit-tested without a DOM).
//
// The popup shows two folders side by side: the local machine on the left and
// the SSH host on the right. Copying is directional: the files selected in one
// pane go into the folder shown in the other pane. Upload = local → remote,
// download = remote → local.

import { joinPath } from "../filepanel/target.ts";

export type Side = "local" | "remote";
export type Direction = "upload" | "download";

/** One listed entry (≙ Rust `fsops::DirEntry`). */
export interface Entry {
  name: string;
  is_dir: boolean;
  size: number | null;
}

/** The opposite pane. */
export function otherSide(side: Side): Side {
  return side === "local" ? "remote" : "local";
}

/** The transfer that copies FROM `source`. */
export function directionFrom(source: Side): Direction {
  return source === "local" ? "upload" : "download";
}

/** Which pane a direction reads from and writes to. */
export function sidesOf(direction: Direction): { source: Side; dest: Side } {
  return direction === "upload"
    ? { source: "local", dest: "remote" }
    : { source: "remote", dest: "local" };
}

/**
 * What a paste into `target` should do, given what was copied. Pasting into the
 * pane the files came from is not a transfer (null): the popup copies between
 * the machines, not within one.
 */
export function pasteDirection(copiedFrom: Side | null, target: Side): Direction | null {
  if (copiedFrom === null || copiedFrom === target) return null;
  return directionFrom(copiedFrom);
}

/** Local paths are POSIX on macOS/Linux and Windows-style on Windows. */
export function isPosixPath(path: string): boolean {
  return path.startsWith("/") || path.startsWith("~");
}

/** Absolute source paths for the selected names. */
export function sourcePaths(dir: string, names: readonly string[], posix: boolean): string[] {
  return names.map((name) => joinPath(dir, name, posix));
}

/**
 * Names that already exist in the destination listing (top level only).
 * `ignoreCase` for a local destination: Windows and default macOS folders
 * treat `README.md` and `readme.md` as the same file, so a case-only match
 * would otherwise be overwritten without asking.
 */
export function conflictingNames(names: readonly string[], dest: readonly Entry[], ignoreCase = false): string[] {
  const key = (name: string): string => (ignoreCase ? name.toLowerCase() : name);
  const existing = new Set(dest.map((e) => key(e.name)));
  return names.filter((name) => existing.has(key(name)));
}

/** Click handling for a multi-select list (Explorer/Finder rules). */
export interface SelectionState {
  selected: ReadonlySet<string>;
  /** The row Shift+click extends from. */
  anchor: string | null;
}

export interface ClickModifiers {
  /** Ctrl on Windows/Linux, Cmd on macOS. */
  toggle: boolean;
  shift: boolean;
}

export function emptySelection(): SelectionState {
  return { selected: new Set(), anchor: null };
}

export function clickSelect(
  state: SelectionState,
  order: readonly string[],
  name: string,
  mods: ClickModifiers,
): SelectionState {
  if (mods.shift && state.anchor !== null && order.includes(state.anchor)) {
    const a = order.indexOf(state.anchor);
    const b = order.indexOf(name);
    const [from, to] = a <= b ? [a, b] : [b, a];
    const range = order.slice(from, to + 1);
    const selected = new Set(mods.toggle ? [...state.selected, ...range] : range);
    return { selected, anchor: state.anchor };
  }
  if (mods.toggle) {
    const selected = new Set(state.selected);
    if (selected.has(name)) selected.delete(name);
    else selected.add(name);
    return { selected, anchor: name };
  }
  return { selected: new Set([name]), anchor: name };
}

export function selectAll(order: readonly string[]): SelectionState {
  return { selected: new Set(order), anchor: order[0] ?? null };
}

/** Selection kept only for names still listed (after a refresh). */
export function pruneSelection(state: SelectionState, order: readonly string[]): SelectionState {
  const present = new Set(order);
  const selected = new Set([...state.selected].filter((n) => present.has(n)));
  const anchor = state.anchor !== null && present.has(state.anchor) ? state.anchor : null;
  return { selected, anchor };
}

/** Selected names in list order (stable for the request and the UI). */
export function selectedInOrder(state: SelectionState, order: readonly string[]): string[] {
  return order.filter((name) => state.selected.has(name));
}

/** `1536` → `1.5 KB`. Binary units, one decimal under 10. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${bytes} B`;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** Progress as 0..1; an empty transfer (only folders) counts as complete. */
export function progressFraction(done: number, total: number): number {
  if (total <= 0) return 1;
  return Math.min(1, Math.max(0, done / total));
}

/** The one-line summary shown when a transfer ends. */
export function finishedSummary(event: {
  status: "done" | "cancelled" | "error";
  files_done: number;
  skipped: number;
  error: string | null;
}): string {
  const files = `${event.files_done} file${event.files_done === 1 ? "" : "s"}`;
  const skipped = event.skipped > 0 ? `, ${event.skipped} skipped` : "";
  if (event.status === "done") return `Copied ${files}${skipped}.`;
  if (event.status === "cancelled") return `Cancelled after ${files}${skipped}.`;
  return `Failed after ${files}${skipped}: ${event.error ?? "unknown error"}`;
}

/** The toolbar "Transfer" button for the focused pane's target: only an ssh
 *  pane has another machine to copy with. */
export function transferButtonState(
  target: { kind: string; ssh?: { username: string; host: string } } | null | undefined,
  shortcut: string | null,
): { enabled: boolean; title: string } {
  if (target?.kind !== "ssh" || target.ssh === undefined) {
    return { enabled: false, title: "Focus an SSH pane to copy files with its host" };
  }
  const chord = shortcut ? ` (${shortcut})` : "";
  return {
    enabled: true,
    title: `Copy files between this computer and ${target.ssh.username}@${target.ssh.host}${chord}`,
  };
}

// What an fs/git op runs against — the SHARED IPC contract with the Rust
// `commands::FileTarget` (serde tag = "kind", lowercased). One union covers all
// three transports so the Files & Git panel works for every focused pane:
//   • local — native host shell (PowerShell / pwsh / cmd); `cwd` is a native path
//   • wsl   — the default WSL distro; `cwd` is a Linux path
//   • ssh   — remote; carries the same SshSpawnParams an ssh pane holds + cwd
//
// Path helpers are PURE and split out here so the panel's navigation (descend /
// up) is unit-tested without a backend. The separator is chosen by kind: native
// targets use `\`, POSIX targets (wsl/ssh) use `/`.

import type { SshSpawnParams } from "../term/pane";

export type TargetKind = "local" | "wsl" | "ssh";

export type FileTarget =
  | { kind: "local"; cwd: string }
  | { kind: "wsl"; cwd: string }
  | { kind: "ssh"; ssh: SshSpawnParams; cwd: string };

/** WSL + SSH are POSIX (`/`); the native host (`local`) is Windows (`\`). */
export function isPosixKind(kind: TargetKind): boolean {
  return kind !== "local";
}

/** The path separator for a target kind. */
export function pathSep(kind: TargetKind): string {
  return isPosixKind(kind) ? "/" : "\\";
}

/** Join a child name onto a base dir using the kind's separator. An empty base
 *  yields the bare name (a relative path the backend resolves against its cwd). */
export function joinPath(base: string, name: string, posix: boolean): string {
  const sep = posix ? "/" : "\\";
  if (base === "") return name;
  return base.endsWith(sep) ? `${base}${name}` : `${base}${sep}${name}`;
}

/**
 * The parent of a directory path, or `null` when `p` is already a root (so the
 * Files browser can disable "Up"). Handles POSIX (`/`, `/a` → `/`) and Windows
 * (`C:\a` → `C:\`, drive root `C:\` → null, UNC-ish kept simple) forms.
 */
export function parentPath(p: string, posix: boolean): string | null {
  const sep = posix ? "/" : "\\";
  if (p === "") return null;
  // Strip a single trailing separator (but keep a bare root like "/" or "C:\").
  let s = p;
  if (s.length > 1 && s.endsWith(sep) && !isRoot(s, posix)) {
    s = s.slice(0, -1);
  }
  if (isRoot(s, posix)) return null;
  const idx = s.lastIndexOf(sep);
  if (idx < 0) return null; // a bare relative segment has no navigable parent
  if (posix) {
    return idx === 0 ? "/" : s.slice(0, idx);
  }
  // Windows: keep the trailing separator on a drive root ("C:" → "C:\").
  const head = s.slice(0, idx);
  return /^[A-Za-z]:$/.test(head) ? `${head}\\` : head;
}

/** True when `p` is a filesystem root: POSIX `/`, or Windows `C:\` / `C:`. */
function isRoot(p: string, posix: boolean): boolean {
  if (posix) return p === "/";
  return /^[A-Za-z]:\\?$/.test(p);
}

/** Two targets address the same place (host+user+cwd) — used to skip a needless
 *  reload on a focus bounce between panes of the same session. */
export function sameTarget(a: FileTarget | null, b: FileTarget | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.cwd !== b.cwd) return false;
  if (a.kind === "ssh" && b.kind === "ssh") {
    return (
      a.ssh.host === b.ssh.host &&
      (a.ssh.port ?? 22) === (b.ssh.port ?? 22) &&
      a.ssh.username === b.ssh.username
    );
  }
  return true;
}

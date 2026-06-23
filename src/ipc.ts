// Typed wrappers over the backend catalog commands (the SHARED IPC CONTRACT —
// these shapes must match `src-tauri` EXACTLY). `invoke()` is untyped at build
// time, so this compiles even before the backend `load_catalog`/`save_catalog`
// commands land; the calls just reject at runtime until they exist.

import { invoke } from "@tauri-apps/api/core";
import type { PaneLayoutJSON } from "./layout/paneLayout";
import type { FileTarget } from "./filepanel/target";

/** One persisted session inside a project (`order` is the visual sort key). */
export interface SessionRecord {
  id: string;
  title: string;
  tmux_id: string;
  order: number;
}

/** A single ToDo item attached to a project (added by the backend in W9). */
export interface ToDoItem {
  id: string;
  text: string;
  done: boolean;
}

/** A persisted project: connection params + its sessions + saved pane layout. */
export interface Project {
  id: string;
  name: string;
  /**
   * Connection kind the project reopens with. `"ssh"` (default — pre-existing
   * catalogs were all SSH) reopens an ssh session; `"local"` reopens a local
   * shell. May be absent on catalogs written before local projects existed.
   */
  kind?: "ssh" | "local";
  /**
   * For `kind === "local"`: which local shell to relaunch
   * (`"powershell"`/`"pwsh"`/`"wsl"`/`"cmd"`, or empty for the host default).
   * Empty/absent for SSH projects.
   */
  shell?: string;
  host: string;
  port: number;
  username: string;
  root_directory: string;
  sessions: SessionRecord[];
  pane_layout?: PaneLayoutJSON | null;
  focused_session_id?: string | null;
  /** Per-project ToDos. May be absent on catalogs written before W9 (default []). */
  todos?: ToDoItem[];
}

/**
 * The `shell` selector tag a LOCAL spawn carries — the SHARED IPC contract with
 * the Rust `SpawnConfig.shell` field. Defined HERE (not in the fenced
 * `src/term/pane.ts`) so the sidebar can attach it to a local spawn without
 * editing the `SpawnConfig` union: the sidebar builds the local config as
 * `SpawnConfig & LocalSpawnExtras` (see `sidebar.ts`), and `pane.ts` spreads the
 * whole spawn object into the `spawn` invoke payload, so the extra `shell`
 * property flows through to the backend untouched.
 */
export interface LocalSpawnExtras {
  /** `"powershell"`/`"pwsh"`/`"wsl"`/`"cmd"`, or absent for the host default. */
  shell?: string;
}

/**
 * The top-level `cwd` an SSH spawn carries to seed the project working
 * directory. The Rust backend reads the SHARED top-level spawn `cwd` into
 * `SshConfig.root_directory` (the tmux `cd` prefix — see `commands.rs` SSH
 * branch); the fenced `src/term/pane.ts` `SpawnConfig` ssh variant has no `cwd`
 * field, so — exactly like `LocalSpawnExtras` — the sidebar widens the SSH
 * literal to `SpawnConfig & SshSpawnExtras` and `pane.ts`'s `{ ...this.spawnConfig }`
 * spread carries the extra `cwd` through to the backend untouched.
 */
export interface SshSpawnExtras {
  /** Top-level working directory; empty/absent means none. */
  cwd?: string;
}

/** The whole persisted catalog. */
export interface Catalog {
  projects: Project[];
}

/**
 * True when the Tauri runtime is present (i.e. we are inside the desktop app,
 * not a plain `vite`/browser session). When false, every `invoke` would reject,
 * so callers short-circuit to in-memory defaults and the UI shell still renders.
 */
export function isTauriAvailable(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Load the persisted catalog from the backend (`%APPDATA%` JSON). Returns an
 * empty catalog (never throws) when the Tauri backend is absent, so the chrome
 * renders in a plain browser. Real backend errors still propagate to the caller.
 */
export async function loadCatalog(): Promise<Catalog> {
  if (!isTauriAvailable()) return { projects: [] };
  return invoke<Catalog>("load_catalog");
}

/**
 * Persist the catalog to the backend. A no-op (never throws) without the Tauri
 * backend so sidebar edits don't crash a browser preview.
 */
export async function saveCatalog(catalog: Catalog): Promise<void> {
  if (!isTauriAvailable()) return;
  await invoke("save_catalog", { catalog });
}

// ── Files & Git panel commands (cross-platform: local / wsl / ssh) ────────────
// The backend contract is `{ target }` (+ `{ path }` where applicable), where
// `target` is the FileTarget union (matching `commands::FileTarget`). Each wrapper
// returns null (never throws) without the Tauri runtime so the panel degrades to
// its empty state in a plain browser preview. A real backend error (e.g. auth
// failure, "not a git repository") still propagates so the panel can surface it.

/** One directory entry (mirrors the Rust `fsops::DirEntry`). */
export interface DirEntry {
  name: string;
  is_dir: boolean;
  size: number | null;
}

/** List one directory level for `target.cwd`. Returns null without a backend. */
export async function fsListDir(target: FileTarget): Promise<DirEntry[] | null> {
  if (!isTauriAvailable()) return null;
  return invoke<DirEntry[]>("fs_list_dir", { target });
}

/** Read a file (absolute, or relative to `target.cwd`), UTF-8-lossy + capped.
 *  Returns null without a backend. */
export async function fsReadFile(target: FileTarget, path: string): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("fs_read_file", { target, path });
}

/** `git status --porcelain=v2 --branch` for `target.cwd`. Returns null without a backend. */
export async function gitStatus(target: FileTarget): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_status", { target });
}

/** `git diff` for `target.cwd` (optionally scoped to `path`). Returns null without a backend. */
export async function gitDiff(target: FileTarget, path?: string): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_diff", { target, path: path ?? null });
}

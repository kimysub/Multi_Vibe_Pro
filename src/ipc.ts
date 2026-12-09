// Typed wrappers over the backend catalog commands (the SHARED IPC CONTRACT —
// these shapes must match `src-tauri` EXACTLY). `invoke()` is untyped at build
// time, so this compiles even before the backend `load_catalog`/`save_catalog`
// commands land; the calls just reject at runtime until they exist.

import { Channel, invoke } from "@tauri-apps/api/core";
import {
  writeText as tauriWriteText,
  readText as tauriReadText,
} from "@tauri-apps/plugin-clipboard-manager";
import type { PaneLayoutJSON } from "./layout/paneLayout";
import type { FileTarget } from "./filepanel/target";
import type { SshSpawnParams } from "./term/pane";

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
  /** Absent in older catalogs, which retain tmux persistence. */
  ssh_session_mode?: "shell" | "tmux";
  host: string;
  port: number;
  username: string;
  root_directory: string;
  sessions: SessionRecord[];
  pane_layout?: PaneLayoutJSON | null;
  focused_session_id?: string | null;
  /** Per-project ToDos. May be absent on catalogs written before W9 (default []). */
  todos?: ToDoItem[];
  /** Archived: settings only, hidden from the main list, no panes. Absent = false. */
  archived?: boolean;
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
  last_project_id?: string | null;
  terminal_font_size?: number | null;
  /** Terminal font-family override (a bare family name). null/absent = the
   *  default bundled-D2Coding stack. App-wide, not per-project. */
  terminal_font?: string | null;
  /** Sidebar collapsed state. null/absent = expanded. App-wide, not per-project. */
  sidebar_collapsed?: boolean | null;
  sidebar_width?: number | null;
  file_panel_width?: number | null;
  file_panel_visible?: boolean | null;
  /** WebGL terminal rendering. null/absent = ENABLED (the default). This is an
   *  escape hatch, not a setting with a "safe" off position: turning it off
   *  drops every pane to the DOM renderer so a user hitting a GPU-side failure
   *  (WebView2 blanking the window, fractional-cell glyph misalignment at
   *  125%/150% Windows DPI) can confirm the cause and keep working without a
   *  new build. App-wide, not per-project. */
  gpu_rendering?: boolean | null;
}

export type CatalogLoadResult =
  | { readonly status: "loaded"; readonly catalog: Catalog }
  | { readonly status: "missing"; readonly catalog: Catalog }
  | {
      readonly status: "recovery_required";
      readonly reason: "corrupt" | "unreadable";
      readonly catalog_path: string;
    };

export type CatalogSaveReport = {
  readonly preserved_catalog_path: string | null;
};

export type CatalogRecovery = {
  readonly reason: "corrupt" | "unreadable";
  readonly catalogPath: string | null;
};

let currentCatalogRecovery: CatalogRecovery | null = null;

/**
 * True when the Tauri runtime is present (i.e. we are inside the desktop app,
 * not a plain `vite`/browser session). When false, every `invoke` would reject,
 * so callers short-circuit to in-memory defaults and the UI shell still renders.
 */
export function isTauriAvailable(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Copy text to the OS clipboard. Uses the Tauri clipboard-manager plugin when a
 * backend is present; falls back to the browser Clipboard API in a plain `vite`
 * session. Returns true on success, false when no clipboard channel is available
 * (never throws — callers surface the boolean as user feedback).
 */
export async function clipboardWriteText(text: string): Promise<boolean> {
  try {
    if (isTauriAvailable()) {
      await tauriWriteText(text);
      return true;
    }
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Read text from the OS clipboard (for right-click paste). Uses the Tauri
 * clipboard-manager plugin when a backend is present; falls back to the browser
 * Clipboard API otherwise. Returns null when no clipboard channel is available
 * — never throws. An empty clipboard is the empty string.
 */
export async function clipboardReadText(): Promise<string | null> {
  try {
    if (isTauriAvailable()) {
      return await tauriReadText();
    }
    if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
      return await navigator.clipboard.readText();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Load the persisted catalog from the backend (`%APPDATA%` JSON). Returns an
 * empty catalog (never throws) when the Tauri backend is absent, so the chrome
 * renders in a plain browser. Real backend errors still propagate to the caller.
 */
export async function loadCatalogResult(): Promise<CatalogLoadResult> {
  if (!isTauriAvailable()) return { status: "missing", catalog: { projects: [] } };
  return invoke<CatalogLoadResult>("load_catalog");
}

export async function loadCatalog(): Promise<Catalog> {
  let result: CatalogLoadResult;
  try {
    result = await loadCatalogResult();
  } catch {
    currentCatalogRecovery = { reason: "unreadable", catalogPath: null };
    return { projects: [] };
  }
  switch (result.status) {
    case "loaded":
    case "missing":
      currentCatalogRecovery = null;
      return result.catalog;
    case "recovery_required":
      currentCatalogRecovery = {
        reason: result.reason,
        catalogPath: result.catalog_path,
      };
      return { projects: [] };
  }
}

export function catalogLoadRecovery(): CatalogRecovery | null {
  return currentCatalogRecovery;
}

/**
 * Persist the catalog to the backend. A no-op (never throws) without the Tauri
 * backend so sidebar edits don't crash a browser preview.
 */
export async function saveCatalog(
  catalog: Catalog,
  allowRecoveryOverwrite = false,
): Promise<CatalogSaveReport> {
  if (!isTauriAvailable()) return { preserved_catalog_path: null };
  return invoke<CatalogSaveReport>("save_catalog", { catalog, allowRecoveryOverwrite });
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

/** `git diff` for `target.cwd` (optionally scoped to `path`; `staged` → `--cached`).
 *  Returns null without a backend. */
export async function gitDiff(
  target: FileTarget,
  path?: string,
  staged = false,
): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_diff", { target, path: path ?? null, staged });
}

// ── lazygit write + listing commands ─────────────────────────────────────────
// Mutating wrappers return the backend's merged stdout+stderr so the panel's
// command-log can show what git said; listing wrappers return raw text for the
// pure parsers (gitStatus.ts / gitRefs.ts). All return null without the Tauri
// runtime so the panel degrades gracefully in a browser preview.

/** `git add` — stage one `path`, or everything when `path` is omitted. */
export async function gitStage(target: FileTarget, path?: string): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_stage", { target, path: path ?? null });
}

/** `git reset HEAD` — unstage one `path`, or everything when omitted. */
export async function gitUnstage(target: FileTarget, path?: string): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_unstage", { target, path: path ?? null });
}

/** Discard a path: tracked → `checkout --`, untracked → `clean -fd`. Destructive. */
export async function gitDiscard(
  target: FileTarget,
  path: string,
  untracked: boolean,
): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_discard", { target, path, untracked });
}

/** `git commit -m <message>`. */
export async function gitCommit(target: FileTarget, message: string): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_commit", { target, message });
}

/** `git branch --list --format=…` — raw TAB-separated lines for `parseBranches`. */
export async function gitBranches(target: FileTarget): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_branches", { target });
}

/** `git checkout <branch>`. */
export async function gitCheckout(target: FileTarget, branch: string): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_checkout", { target, branch });
}

/** `git checkout -b <name>`. */
export async function gitCreateBranch(target: FileTarget, name: string): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_create_branch", { target, name });
}

/** `git stash list` — raw `stash@{N}: …` lines for `parseStash`. */
export async function gitStashList(target: FileTarget): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_stash_list", { target });
}

/** `git stash push [-m <message>]`. */
export async function gitStashPush(target: FileTarget, message?: string): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_stash_push", { target, message: message ?? null });
}

/** `git stash <op> stash@{index}` for `op` ∈ {apply, pop, drop}. */
export async function gitStashOp(
  target: FileTarget,
  op: "apply" | "pop" | "drop",
  index: number,
): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_stash_op", { target, op, index });
}

/** `git log -n <limit> --pretty=format:…` — raw 0x1f-separated lines for `parseLog`. */
export async function gitLog(target: FileTarget, limit = 100): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_log", { target, limit });
}

/** `git show <rev>` — the unified diff for a commit or stash (e.g. `stash@{0}`). */
export async function gitShow(target: FileTarget, rev: string): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_show", { target, rev });
}

/** `git push` — returns the merged stdout+stderr. */
export async function gitPush(target: FileTarget): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_push", { target });
}

/** `git pull` — returns the merged stdout+stderr. */
export async function gitPull(target: FileTarget): Promise<string | null> {
  if (!isTauriAvailable()) return null;
  return invoke<string>("vcs_git_pull", { target });
}

/** Read-only host-side classification; no probing of remote SSH paths. */
export async function classifyLocalRoot(path: string): Promise<string> {
  if (!isTauriAvailable()) return "unknown";
  return invoke<string>("classify_local_root", { path });
}

/** Open a LOCAL project's root folder in the OS file manager or VS Code.
 *  Rejects with a user-facing message (folder missing, VS Code not found…). */
export async function openProjectRoot(
  target: "explorer" | "vscode",
  root: string,
  shell: string,
): Promise<void> {
  if (!isTauriAvailable()) throw new Error("Only available in the desktop app.");
  await invoke<void>("open_project_root", { target, root, shell });
}

// ── File-transfer popup (local ↔ SSH over SFTP) ─────────────────────────────
// ≙ the Rust `commands::transfer_*` surface and `remote::sftp_transfer` types
// (shapes pinned by `commands::tests::transfer_ipc_shapes_match_the_frontend`).

/** One side of the popup: the local machine, or the SSH host of the pane. */
export type TransferSide =
  | { kind: "local"; path: string }
  | { kind: "ssh"; ssh: SshSpawnParams; path: string };

export interface TransferListing {
  /** The folder actually listed (home for an empty path; canonical on SSH). */
  path: string;
  entries: DirEntry[];
}

export type TransferDirection = "upload" | "download";
export type TransferConflict = "overwrite" | "skip";
export type TransferStatus = "done" | "cancelled" | "error";

export type TransferEvent =
  | { kind: "started"; total_bytes: number; total_files: number }
  | { kind: "progress"; bytes_done: number; files_done: number; current: string }
  | {
      kind: "finished";
      status: TransferStatus;
      bytes_done: number;
      files_done: number;
      skipped: number;
      error: string | null;
    };

export interface TransferStartRequest {
  transferId: string;
  ssh: SshSpawnParams;
  direction: TransferDirection;
  /** Absolute paths on the source side. */
  sources: string[];
  /** Destination folder on the other side. */
  destDir: string;
  conflict: TransferConflict;
}

function requireBackend(): void {
  if (!isTauriAvailable()) throw new Error("File transfer needs the desktop app backend.");
}

export async function transferList(side: TransferSide): Promise<TransferListing> {
  requireBackend();
  return invoke<TransferListing>("transfer_list", { side });
}

/** Creates `name` inside `side.path`; resolves to the new folder's path. */
export async function transferMkdir(side: TransferSide, name: string): Promise<string> {
  requireBackend();
  return invoke<string>("transfer_mkdir", { side, name });
}

/** Runs a transfer; `onEvent` gets every event, ending with `finished`. */
export async function transferStart(
  request: TransferStartRequest,
  onEvent: (event: TransferEvent) => void,
): Promise<TransferStatus> {
  requireBackend();
  const channel = new Channel<TransferEvent>();
  channel.onmessage = onEvent;
  return invoke<TransferStatus>("transfer_start", { ...request, onEvent: channel });
}

export async function transferCancel(transferId: string): Promise<void> {
  if (!isTauriAvailable()) return;
  await invoke("transfer_cancel", { transferId });
}

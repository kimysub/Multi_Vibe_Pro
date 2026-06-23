// The RIGHT-side file + git viewer panel. Fills `<aside #file-panel>`.
//
// For the FOCUSED pane (local PowerShell/cmd, WSL, or SSH) the panel shows four
// views of the working dir, all driven by a transport-agnostic `FileTarget`:
//   • Files  — an in-panel directory browser seeded at the pane's launch dir;
//              click a folder to descend, a file to open it (no shell config,
//              works identically on every transport)
//   • Status — parsed `git status` (branch + ahead/behind + clickable changed files)
//   • Diff   — `git diff` (whole tree, or scoped to a file clicked in Status),
//              rendered read-only in CodeMirror 6 with +/−/@@ line decorations
//   • File   — a path input + read-only CodeMirror viewer with syntax highlight
// No focused pane shows a disabled empty state — never a crash.
//
// FOCUS TRACKING: the panel subscribes to the PaneRouter's focus changes and, on
// each change, asks a caller-supplied `resolveContext(sessionId)` for the focused
// pane's FileTarget (main.ts maps the pane's kind/shell/cwd + project). Browsing
// mutates the target's cwd locally; a focus change re-seeds it from the pane.
//
// GRACEFUL DEGRADATION: every backend call goes through ipc.ts wrappers that
// short-circuit without the Tauri runtime, so `npm run dev` in a plain browser
// renders the panel chrome + empty state with no errors.

import type { PaneRouter } from "../router";
import { gitStatus, gitDiff, fsListDir, fsReadFile, type DirEntry } from "../ipc";
import {
  type FileTarget,
  isPosixKind,
  joinPath,
  parentPath,
  sameTarget,
} from "./target";
import { parseGitStatus, type GitStatus, type GitStatusEntry } from "./gitStatus";
import { createReadOnlyEditor, createDiffEditor, type EditorHandle } from "./editor";

/** The active repo context for the focused pane (resolved by the caller). */
export interface FileContext {
  target: FileTarget;
}

/** What the panel needs from its host to track the focused pane. */
export interface FilePanelDeps {
  router: PaneRouter;
  /**
   * Resolve the FileTarget for a session id, or null when there is no focused
   * pane. Wired by main.ts from the pane's spawn config + the project.
   */
  resolveContext: (sessionId: string | null) => FileContext | null;
}

type TabId = "files" | "status" | "diff" | "file";

/** Build an element with class + optional text (local helper, ≙ sidebar's `el`). */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class FilePanel {
  private readonly root: HTMLElement;
  private readonly deps: FilePanelDeps;

  // Stable chrome (built once).
  private readonly tabBar: HTMLElement;
  private readonly body: HTMLElement;
  private readonly emptyState: HTMLElement;

  // Per-tab content hosts.
  private readonly filesView: HTMLElement;
  private readonly filesPathLabel: HTMLElement;
  private readonly filesUpButton: HTMLButtonElement;
  private readonly filesList: HTMLElement;
  private readonly statusView: HTMLElement;
  private readonly diffView: HTMLElement;
  private readonly fileView: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private readonly diffScopeLabel: HTMLElement;
  /** Hosts the CodeMirror editors mount into (assigned in the constructor). */
  private readonly diffEditorHost: HTMLElement;
  private readonly fileEditorHost: HTMLElement;

  // Live CodeMirror editors (created lazily; destroyed on context change).
  private diffEditor: EditorHandle | null = null;
  private fileEditor: EditorHandle | null = null;

  private activeTab: TabId = "files";
  private context: FileContext | null = null;
  /** When set, the Diff tab scopes to this repo-relative path (else whole tree). */
  private diffScopePath: string | null = null;
  /** Monotonic token so a stale async response can't overwrite a newer view. */
  private requestSeq = 0;
  /** Guards the first focus event so a null→null initial state still renders. */
  private initialized = false;

  constructor(root: HTMLElement, deps: FilePanelDeps) {
    this.root = root;
    this.deps = deps;
    this.root.classList.add("file-panel");

    // ── Chrome: tab bar + body, built once and reused. ───────────────────────
    const header = el("div", "file-panel-header");
    header.append(el("div", "file-panel-title", "Files & Git"));
    const refresh = el("button", "file-panel-refresh", "↻");
    refresh.type = "button";
    refresh.title = "Refresh";
    refresh.addEventListener("click", () => this.refresh());
    header.append(refresh);

    this.tabBar = el("div", "file-panel-tabs");
    this.tabBar.append(
      this.makeTab("files", "Files"),
      this.makeTab("status", "Status"),
      this.makeTab("diff", "Diff"),
      this.makeTab("file", "File"),
    );

    this.filesView = el("div", "file-panel-view files-view");
    this.statusView = el("div", "file-panel-view status-view");
    this.diffView = el("div", "file-panel-view diff-view");
    this.fileView = el("div", "file-panel-view file-view");

    // Files tab: a cwd breadcrumb row (path + Up) above the entry list.
    const filesBar = el("div", "files-bar");
    this.filesUpButton = el("button", "files-up", "↑");
    this.filesUpButton.type = "button";
    this.filesUpButton.title = "Parent directory";
    this.filesUpButton.addEventListener("click", () => this.navigateUp());
    this.filesPathLabel = el("div", "files-path");
    filesBar.append(this.filesUpButton, this.filesPathLabel);
    this.filesList = el("ul", "files-list");
    this.filesView.append(filesBar, this.filesList);

    // Diff tab: a scope label (whole-tree vs one file) above the diff editor.
    this.diffScopeLabel = el("div", "diff-scope");
    const diffEditorHost = el("div", "editor-host");
    this.diffView.append(this.diffScopeLabel, diffEditorHost);
    this.diffEditorHost = diffEditorHost;

    // File tab: a path input + a read-only editor host.
    const fileForm = el("form", "file-open-form");
    this.fileInput = el("input", "file-path-input");
    this.fileInput.type = "text";
    this.fileInput.placeholder = "path/relative/to/cwd or /abs/path";
    const openBtn = el("button", "file-open-button", "Open");
    openBtn.type = "submit";
    fileForm.append(this.fileInput, openBtn);
    fileForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const path = this.fileInput.value.trim();
      if (path) void this.loadFile(this.resolveAgainstCwd(path));
    });
    const fileEditorHost = el("div", "editor-host");
    this.fileView.append(fileForm, fileEditorHost);
    this.fileEditorHost = fileEditorHost;

    this.body = el("div", "file-panel-body");
    this.body.append(this.filesView, this.statusView, this.diffView, this.fileView);

    this.emptyState = el(
      "div",
      "file-panel-empty",
      "Focus a terminal pane to browse its files & git.",
    );

    this.root.replaceChildren(header, this.tabBar, this.body, this.emptyState);

    // Track the focused pane. The first notify fires once a pane registers.
    this.deps.router.onFocusChange((id) => this.onFocusChange(id));
    this.onFocusChange(this.deps.router.focusedSessionId);
  }

  private makeTab(id: TabId, label: string): HTMLButtonElement {
    const btn = el("button", "file-panel-tab", label);
    btn.type = "button";
    btn.dataset.tab = id;
    btn.addEventListener("click", () => this.selectTab(id));
    return btn;
  }

  private selectTab(id: TabId): void {
    this.activeTab = id;
    for (const btn of Array.from(this.tabBar.children) as HTMLElement[]) {
      btn.classList.toggle("active", btn.dataset.tab === id);
    }
    this.filesView.hidden = id !== "files";
    this.statusView.hidden = id !== "status";
    this.diffView.hidden = id !== "diff";
    this.fileView.hidden = id !== "file";
    // Lazily load a tab's content the first time it is shown for a context.
    if (id === "files" && this.context) void this.loadFiles();
    if (id === "diff" && this.context) void this.loadDiff();
  }

  /** React to a focus change: re-resolve the target and refresh the views. */
  private onFocusChange(sessionId: string | null): void {
    const next = this.deps.resolveContext(sessionId);
    // Same target → keep the current views (avoid a needless reload on a focus
    // bounce between two panes of the same session). The first event always
    // applies a state, even null→null, so the panel never shows raw chrome.
    if (this.initialized && sameContext(this.context, next)) return;
    this.initialized = true;
    this.context = next;
    this.diffScopePath = null;
    if (next === null) {
      this.showEmpty(true);
      return;
    }
    this.showEmpty(false);
    this.refresh();
  }

  /** Toggle between the empty state and the tabbed body. */
  private showEmpty(empty: boolean): void {
    this.emptyState.hidden = !empty;
    this.tabBar.hidden = empty;
    this.body.hidden = empty;
    if (!empty) this.selectTab(this.activeTab);
  }

  /** Reload the active context's status + the currently visible tab. */
  private refresh(): void {
    if (!this.context) return;
    void this.loadStatus();
    if (this.activeTab === "files") void this.loadFiles();
    if (this.activeTab === "diff") void this.loadDiff();
  }

  /** Whether the active target uses POSIX (`/`) paths (wsl/ssh) vs Windows (`\`). */
  private isPosix(): boolean {
    return this.context ? isPosixKind(this.context.target.kind) : true;
  }

  /** Point the panel at a new cwd (browser navigation), reloading the Files
   *  list. Status/Diff/File pick up the new cwd lazily when next shown. */
  private setCwd(cwd: string): void {
    if (!this.context) return;
    this.context = { target: { ...this.context.target, cwd } };
    this.diffScopePath = null;
    void this.loadFiles();
  }

  // ── Files tab (directory browser) ───────────────────────────────────────────

  private async loadFiles(): Promise<void> {
    const ctx = this.context;
    if (!ctx) return;
    const seq = ++this.requestSeq;
    this.filesPathLabel.textContent = ctx.target.cwd || "(home)";
    this.filesPathLabel.title = ctx.target.cwd;
    this.filesUpButton.disabled = parentPath(ctx.target.cwd, this.isPosix()) === null;
    this.filesList.replaceChildren(el("li", "panel-message", "Loading…"));
    try {
      const entries = await fsListDir(ctx.target);
      if (seq !== this.requestSeq) return;
      if (entries === null) {
        this.filesList.replaceChildren(el("li", "panel-message", "Files unavailable (no backend)."));
        return;
      }
      this.renderFiles(entries);
    } catch (err) {
      if (seq !== this.requestSeq) return;
      this.filesList.replaceChildren(el("li", "panel-message error", `list failed: ${String(err)}`));
    }
  }

  private renderFiles(entries: DirEntry[]): void {
    if (entries.length === 0) {
      this.filesList.replaceChildren(el("li", "panel-message", "Empty directory."));
      return;
    }
    this.filesList.replaceChildren();
    for (const entry of entries) {
      this.filesList.append(this.renderFileEntry(entry));
    }
  }

  private renderFileEntry(entry: DirEntry): HTMLElement {
    const item = el("li", `files-row ${entry.is_dir ? "is-dir" : "is-file"}`);
    const glyph = el("span", "files-glyph", entry.is_dir ? "📁" : "📄");
    const button = el("button", "files-entry-button", entry.name);
    button.type = "button";
    button.title = entry.is_dir ? `Open ${entry.name}/` : `View ${entry.name}`;
    button.addEventListener("click", () => {
      const ctx = this.context;
      if (!ctx) return;
      const full = joinPath(ctx.target.cwd, entry.name, this.isPosix());
      if (entry.is_dir) {
        this.setCwd(full);
      } else {
        this.fileInput.value = full;
        this.selectTab("file");
        void this.loadFile(full);
      }
    });
    item.append(glyph, button);
    return item;
  }

  private navigateUp(): void {
    const ctx = this.context;
    if (!ctx) return;
    const parent = parentPath(ctx.target.cwd, this.isPosix());
    if (parent !== null) this.setCwd(parent);
  }

  // ── Status tab ────────────────────────────────────────────────────────────

  private async loadStatus(): Promise<void> {
    const ctx = this.context;
    if (!ctx) return;
    const seq = ++this.requestSeq;
    this.renderStatusMessage("Loading status…");
    try {
      const raw = await gitStatus(ctx.target);
      if (seq !== this.requestSeq) return; // a newer request superseded us
      if (raw === null) {
        this.renderStatusMessage("Git unavailable (no backend).");
        return;
      }
      this.renderStatus(parseGitStatus(raw));
    } catch (err) {
      if (seq !== this.requestSeq) return;
      this.renderStatusMessage(`git status failed: ${String(err)}`);
    }
  }

  private renderStatusMessage(text: string): void {
    this.statusView.replaceChildren(el("div", "panel-message", text));
  }

  private renderStatus(status: GitStatus): void {
    this.statusView.replaceChildren();

    if (status.error) {
      this.statusView.append(el("div", "panel-message error", status.error));
      return;
    }

    const branchRow = el("div", "git-branch");
    branchRow.append(el("span", "git-branch-name", status.branch ?? "(detached)"));
    if (status.ahead !== null || status.behind !== null) {
      const ahead = status.ahead ?? 0;
      const behind = status.behind ?? 0;
      branchRow.append(el("span", "git-ahead-behind", `↑${ahead} ↓${behind}`));
    }
    this.statusView.append(branchRow);

    if (status.entries.length === 0) {
      this.statusView.append(el("div", "panel-message", "Working tree clean."));
      return;
    }

    const list = el("ul", "git-file-list");
    for (const entry of status.entries) {
      list.append(this.renderStatusEntry(entry));
    }
    this.statusView.append(list);
  }

  private renderStatusEntry(entry: GitStatusEntry): HTMLElement {
    const item = el("li", "git-file-row");
    const badge = el("span", `git-status-badge status-${entry.status}`, entry.status);
    const button = el("button", "git-file-button", entry.path);
    button.type = "button";
    button.title = entry.untracked
      ? `${entry.path} (untracked — open in File tab)`
      : `Diff ${entry.path}`;
    button.addEventListener("click", () => {
      if (entry.untracked) {
        // No committed blob to diff — jump to the File viewer instead.
        const full = this.resolveAgainstCwd(entry.path);
        this.fileInput.value = full;
        this.selectTab("file");
        void this.loadFile(full);
      } else {
        this.diffScopePath = entry.path;
        this.selectTab("diff"); // selectTab triggers loadDiff for the diff tab
      }
    });
    item.append(badge, button);
    return item;
  }

  // ── Diff tab ──────────────────────────────────────────────────────────────

  private async loadDiff(): Promise<void> {
    const ctx = this.context;
    if (!ctx) return;
    const seq = ++this.requestSeq;
    this.diffScopeLabel.textContent = this.diffScopePath
      ? `Diff — ${this.diffScopePath}`
      : "Diff — working tree";
    this.setDiffMessage("Loading diff…");
    try {
      const raw = await gitDiff(ctx.target, this.diffScopePath ?? undefined);
      if (seq !== this.requestSeq) return;
      if (raw === null) {
        this.setDiffMessage("Git unavailable (no backend).");
        return;
      }
      this.renderDiff(raw);
    } catch (err) {
      if (seq !== this.requestSeq) return;
      this.setDiffMessage(`git diff failed: ${String(err)}`);
    }
  }

  private setDiffMessage(text: string): void {
    this.destroyDiffEditor();
    this.diffEditorHost.replaceChildren(el("div", "panel-message", text));
  }

  private renderDiff(unified: string): void {
    this.destroyDiffEditor();
    if (unified.trim() === "") {
      this.diffEditorHost.replaceChildren(
        el("div", "panel-message", "No changes."),
      );
      return;
    }
    this.diffEditorHost.replaceChildren();
    this.diffEditor = createDiffEditor(this.diffEditorHost, unified);
  }

  private destroyDiffEditor(): void {
    this.diffEditor?.destroy();
    this.diffEditor = null;
  }

  // ── File tab ──────────────────────────────────────────────────────────────

  private async loadFile(path: string): Promise<void> {
    const ctx = this.context;
    if (!ctx) return;
    const seq = ++this.requestSeq;
    this.setFileMessage(`Loading ${path}…`);
    try {
      const content = await fsReadFile(ctx.target, path);
      if (seq !== this.requestSeq) return;
      if (content === null) {
        this.setFileMessage("File read unavailable (no backend).");
        return;
      }
      this.renderFile(path, content);
    } catch (err) {
      if (seq !== this.requestSeq) return;
      this.setFileMessage(`read failed: ${String(err)}`);
    }
  }

  private setFileMessage(text: string): void {
    this.destroyFileEditor();
    this.fileEditorHost.replaceChildren(el("div", "panel-message", text));
  }

  private renderFile(path: string, content: string): void {
    this.destroyFileEditor();
    this.fileEditorHost.replaceChildren();
    this.fileEditor = createReadOnlyEditor(this.fileEditorHost, content, path);
  }

  private destroyFileEditor(): void {
    this.fileEditor?.destroy();
    this.fileEditor = null;
  }

  /** Resolve a user-typed / repo-relative path against the current cwd, honoring
   *  the target's path flavor. An absolute path is used verbatim. */
  private resolveAgainstCwd(path: string): string {
    const ctx = this.context;
    if (!ctx) return path;
    const posix = this.isPosix();
    if (isAbsolute(path, posix)) return path;
    return joinPath(ctx.target.cwd, path, posix);
  }
}

/** True when two contexts target the same place (focus bounce). */
function sameContext(a: FileContext | null, b: FileContext | null): boolean {
  return sameTarget(a?.target ?? null, b?.target ?? null);
}

/** Whether `path` is absolute for the target's path flavor. POSIX: `/…` or `~`;
 *  Windows: `C:\…`, `\\…` (UNC), or a leading separator. */
function isAbsolute(path: string, posix: boolean): boolean {
  if (posix) return path.startsWith("/") || path.startsWith("~");
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\") || path.startsWith("/");
}

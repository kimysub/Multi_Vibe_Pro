// The RIGHT-side lazygit-style Files & Git panel. Fills `<aside #file-panel>`.
//
// REDESIGN (lazygit feel): the old four-tab, one-view-at-a-time panel is replaced
// by a single keyboard-driven screen that shows a navigable LIST and a LIVE main
// view at once — moving the selection (↑↓ / j k) updates the diff/content/commit
// view instantly, with no tab round-trips. Five sections, switched with number
// keys 1–5:
//   1 Status   — staged + unstaged changes; the main view shows that file's diff
//                (or content for an untracked file). space stages/unstages, c
//                commits, d discards, a stages/unstages all.
//   2 Files    — an in-panel directory browser (seeded at the pane launch dir);
//                ⏎ opens a folder / shows a file, Backspace goes up.
//   3 Branches — local branches; ⏎ checks out, b creates a branch.
//   4 Commits  — recent log; the main view shows `git show` for the selection.
//   5 Stash    — stash entries; ⏎ applies, o pops, d drops; main shows its diff.
// Global: p pull · P push · s stash all · r refresh · / filter · ? help · Esc back.
//
// Everything is driven by a transport-agnostic `FileTarget` (local / WSL / SSH),
// so the panel works for whatever pane is focused. Mutating ops go through the
// graceful ipc.ts wrappers (they return null without the Tauri runtime), so a
// plain `npm run dev` browser still renders the chrome and degrades cleanly.
//
// KEYBOARD FOCUS: the panel root is focusable (`tabindex=0`) and its keydown
// handler is bound to the ROOT — never to `window` — so it only ever fires while
// the panel itself holds focus. A focused terminal keeps every key (typing `j` in
// vim is never intercepted); clicking into the panel hands it the keyboard.

import type { PaneRouter } from "../router";
import { CompositionGuard } from "../keyboard.ts";
import {
  gitStatus,
  gitDiff,
  fsListDir,
  fsReadFile,
  gitStage,
  gitUnstage,
  gitDiscard,
  gitCommit,
  gitBranches,
  gitCheckout,
  gitCreateBranch,
  gitStashList,
  gitStashPush,
  gitStashOp,
  gitLog,
  gitShow,
  gitPush,
  gitPull,
  clipboardWriteText,
  type DirEntry,
} from "../ipc";
import {
  type FileTarget,
  isPosixKind,
  joinPath,
  parentPath,
  sameTarget,
} from "./target";
import { parseGitStatus, type GitStatusEntry } from "./gitStatus";
import {
  parseBranches,
  parseLog,
  parseStash,
  type GitBranch,
  type GitCommit,
  type GitStashEntry,
} from "./gitRefs";
import { createReadOnlyEditor, createDiffEditor, type EditorHandle } from "./editor";
import { installPanelResizer } from "../ui/panelResize";

/** The active repo context for the focused pane (resolved by the caller). */
export interface FileContext {
  target: FileTarget;
}

/** What the panel needs from its host to track the focused pane. */
export interface FilePanelDeps {
  router: PaneRouter;
  /** Resolve the FileTarget for a session id, or null when there is no focused pane. */
  resolveContext: (sessionId: string | null) => FileContext | null;
  initialWidth: number;
  onResizeCommit: (width: number) => void;
  onResizeFinish: () => void;
  onRequestClose: () => void;
  onRequestTerminalFocus: () => void;
}

type Section = "status" | "files" | "branches" | "commits" | "stash";

const SECTIONS: ReadonlyArray<{ id: Section; label: string; key: string }> = [
  { id: "status", label: "Status", key: "1" },
  { id: "files", label: "Files", key: "2" },
  { id: "branches", label: "Branches", key: "3" },
  { id: "commits", label: "Commits", key: "4" },
  { id: "stash", label: "Stash", key: "5" },
];

/** One rendered list row (unifies every section's items for nav + rendering). */
interface Row {
  /** Primary display text (path / branch / subject / message). */
  text: string;
  /** Secondary muted text (author·date, upstream, …). */
  sub?: string;
  kind: "file" | "dir" | "up" | "branch" | "commit" | "stash";
  entry?: GitStatusEntry;
  dir?: DirEntry;
  branch?: GitBranch;
  commit?: GitCommit;
  stash?: GitStashEntry;
}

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

/** True when `node` is a text-entry control that should receive raw keys. */
function isTextInput(node: EventTarget | null): boolean {
  return node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement;
}

export class FilePanel {
  private readonly root: HTMLElement;
  private readonly deps: FilePanelDeps;

  // Chrome (built once).
  private readonly branchLabel: HTMLElement;
  private readonly sectionBar: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly mainEl: HTMLElement;
  private readonly footerEl: HTMLElement;
  private readonly filterInput: HTMLInputElement;
  private readonly filterBar: HTMLElement;
  private readonly filterComposition = new CompositionGuard();
  private readonly overlay: HTMLElement;
  private readonly emptyState: HTMLElement;
  private readonly body: HTMLElement;

  private mainEditor: EditorHandle | null = null;

  // State.
  private context: FileContext | null = null;
  private activeSection: Section = "status";
  private readonly selection: Record<Section, number> = {
    status: 0,
    files: 0,
    branches: 0,
    commits: 0,
    stash: 0,
  };
  private filter = "";

  // Per-section data caches (null = not loaded yet).
  private statusEntries: GitStatusEntry[] = [];
  private branchHead: { name: string | null; ahead: number; behind: number } = {
    name: null,
    ahead: 0,
    behind: 0,
  };
  private files: DirEntry[] | null = null;
  private branches: GitBranch[] | null = null;
  private commits: GitCommit[] | null = null;
  private stashes: GitStashEntry[] | null = null;

  /** Monotonic token so a stale async main-view response can't overwrite a newer one. */
  private mainSeq = 0;
  /** Debounce timer for the live main-view update on selection move. */
  private mainTimer: ReturnType<typeof setTimeout> | null = null;
  /** True while the main view shows a file opened from a terminal link: data
   *  reloads must not replace it; the person's next navigation does. */
  private pinnedMain = false;
  private initialized = false;

  constructor(root: HTMLElement, deps: FilePanelDeps) {
    this.root = root;
    this.deps = deps;
    this.root.classList.add("file-panel", "lazygit");
    this.root.tabIndex = 0;
    this.root.style.width = `${deps.initialWidth}px`;

    // Header: branch summary + refresh + help.
    const header = el("div", "file-panel-header");
    this.branchLabel = el("div", "lg-branch", "—");
    const refresh = el("button", "file-panel-refresh", "↻");
    refresh.type = "button";
    refresh.title = "Refresh (r)";
    refresh.addEventListener("click", () => this.refresh());
    const help = el("button", "file-panel-refresh lg-help-btn", "?");
    help.type = "button";
    help.title = "Keyboard help (?)";
    help.addEventListener("click", () => this.toggleHelp());
    const close = el("button", "file-panel-refresh file-panel-close", "Close");
    close.type = "button";
    close.title = "Close Files panel";
    close.setAttribute("aria-label", "Close Files panel");
    close.addEventListener("click", deps.onRequestClose);
    header.append(this.branchLabel, refresh, help, close);

    // Section selector chips (1–5).
    this.sectionBar = el("div", "lg-sections");
    for (const s of SECTIONS) {
      const chip = el("button", "lg-section", "");
      chip.type = "button";
      chip.dataset.section = s.id;
      chip.append(el("span", "lg-section-key", s.key), el("span", "lg-section-label", s.label));
      chip.addEventListener("click", () => {
        this.selectSection(s.id);
        this.root.focus();
      });
      this.sectionBar.append(chip);
    }

    // Filter row (hidden until `/`).
    this.filterBar = el("div", "lg-filter");
    this.filterBar.hidden = true;
    this.filterInput = el("input", "lg-filter-input");
    this.filterInput.type = "text";
    this.filterInput.placeholder = "filter… (Esc to clear)";
    this.filterInput.addEventListener("compositionstart", () => this.filterComposition.start());
    this.filterInput.addEventListener("compositionend", (event) =>
      this.filterComposition.end(event.timeStamp),
    );
    this.filterInput.addEventListener("input", () => {
      this.filter = this.filterInput.value;
      this.selection[this.activeSection] = 0;
      this.renderList();
      this.scheduleMain(true);
    });
    this.filterInput.addEventListener("keydown", (e) => {
      if (this.filterComposition.shouldSuppress(e)) {
        if (e.key === "Enter" && !this.filterComposition.isComposing(e)) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation(); // don't double-handle in the panel-root keydown
        if (e.key === "Escape") this.closeFilter();
        this.root.focus();
      }
    });
    this.filterBar.append(this.filterInput);

    // List + main view.
    this.listEl = el("div", "lg-list");
    this.listEl.setAttribute("role", "listbox");
    this.mainEl = el("div", "lg-main");

    // Footer command-log + key hints.
    this.footerEl = el("div", "lg-footer");
    this.footerEl.append(
      el("div", "lg-log", ""),
      el(
        "div",
        "lg-hints",
        "j/k move · ⇥ section · space stage · c commit · d discard · b branch · s stash · p/P pull/push · y copy path · ? help",
      ),
    );

    this.body = el("div", "lg-body");
    this.body.append(this.sectionBar, this.filterBar, this.listEl, this.mainEl, this.footerEl);

    // Overlay (prompt / confirm / help), hidden by default.
    this.overlay = el("div", "lg-overlay");
    this.overlay.hidden = true;

    this.emptyState = el(
      "div",
      "file-panel-empty",
      "Focus a terminal pane to browse its files & git.",
    );

    // A drag handle on the panel's left edge to resize it.
    const resizer = el("div", "lg-resizer");
    resizer.setAttribute("aria-label", "Resize Files panel");
    installPanelResizer(resizer, {
      min: 300,
      max: 1000,
      direction: "left",
      getWidth: () => this.root.getBoundingClientRect().width,
      applyWidth: (width) => {
        this.root.style.width = `${width}px`;
      },
      commitWidth: deps.onResizeCommit,
      finishRepaint: deps.onResizeFinish,
    });

    this.root.replaceChildren(resizer, header, this.body, this.overlay, this.emptyState);

    this.root.addEventListener("keydown", (e) => this.onKeyDown(e));

    this.deps.router.onFocusChange((id) => this.onFocusChange(id));
    this.onFocusChange(this.deps.router.focusedSessionId);
  }

  // ── Focus / context ─────────────────────────────────────────────────────────

  private onFocusChange(sessionId: string | null): void {
    const next = this.deps.resolveContext(sessionId);
    if (this.initialized && sameContext(this.context, next)) return;
    this.initialized = true;
    this.context = next;
    this.pinnedMain = false; // a file opened for another pane must not outlive its context
    this.closeOverlay();
    this.closeFilter();
    this.invalidateCaches();
    if (next === null) {
      this.showEmpty(true);
      return;
    }
    this.showEmpty(false);
    this.setActiveChips();
    // Load status + the active section FIRST, then render once — so the new
    // context never flashes the prior pane's (now-cleared) data (review #3/#4).
    void this.fullReload();
  }

  private showEmpty(empty: boolean): void {
    this.emptyState.hidden = !empty;
    this.body.hidden = empty;
  }

  /** Clear all section data + reset selection (a new context invalidates everything). */
  private invalidateCaches(): void {
    this.statusEntries = [];
    this.branchHead = { name: "…", ahead: 0, behind: 0 };
    this.files = null;
    this.branches = null;
    this.commits = null;
    this.stashes = null;
    for (const s of SECTIONS) this.selection[s.id] = 0;
  }

  private isPosix(): boolean {
    return this.context ? isPosixKind(this.context.target.kind) : true;
  }

  // ── Section switching ─────────────────────────────────────────────────────────

  private selectSection(id: Section): void {
    this.activeSection = id;
    this.pinnedMain = false;
    this.filter = "";
    this.closeFilter();
    this.setActiveChips();
    void this.showActive();
  }

  /** Reflect the active section on the selector chips. */
  private setActiveChips(): void {
    for (const chip of Array.from(this.sectionBar.children) as HTMLElement[]) {
      chip.classList.toggle("active", chip.dataset.section === this.activeSection);
    }
  }

  /** Render the active section, loading its data first (with a placeholder) when
   *  it isn't cached yet — so a section switch never shows a stale/empty flash. */
  private async showActive(): Promise<void> {
    if (!this.context) return;
    if (!this.sectionLoaded(this.activeSection)) {
      this.renderLoading();
      await this.ensureLoaded(this.activeSection);
    }
    this.renderList();
    this.scheduleMain();
  }

  /** Reload the status header + the active section from scratch, then render once.
   *  Used on a context change and by refresh() (re-fetch, not cache). */
  private async fullReload(): Promise<void> {
    if (!this.context) return;
    this.renderLoading();
    await this.loadStatus();
    await this.ensureLoaded(this.activeSection);
    this.renderList();
    this.scheduleMain();
  }

  /** Whether a section's data is already loaded (status is always "loaded" — its
   *  entries reflect the last `loadStatus`, refreshed on mutation / `r`). */
  private sectionLoaded(s: Section): boolean {
    switch (s) {
      case "status":
        return true;
      case "files":
        return this.files !== null;
      case "branches":
        return this.branches !== null;
      case "commits":
        return this.commits !== null;
      case "stash":
        return this.stashes !== null;
    }
  }

  /** Show a transient "Loading…" row in the list while a section loads. */
  private renderLoading(): void {
    this.listEl.replaceChildren(el("div", "panel-message", "Loading…"));
  }

  /** Lazily load a section's data the first time it is shown for a context. */
  private async ensureLoaded(id: Section): Promise<void> {
    if (!this.context) return;
    switch (id) {
      case "files":
        if (this.files === null) await this.loadFiles();
        break;
      case "branches":
        if (this.branches === null) await this.loadBranches();
        break;
      case "commits":
        if (this.commits === null) await this.loadCommits();
        break;
      case "stash":
        if (this.stashes === null) await this.loadStash();
        break;
      case "status":
        // Status is loaded by refresh() (the always-fresh header source).
        break;
    }
  }

  /** Reload the status header + the active section (re-fetch, not cache) + render. */
  private refresh(): void {
    if (!this.context) return;
    this.invalidateActive(); // force the active section to re-fetch
    void this.fullReload();
  }

  private invalidateActive(): void {
    switch (this.activeSection) {
      case "files":
        this.files = null;
        break;
      case "branches":
        this.branches = null;
        break;
      case "commits":
        this.commits = null;
        break;
      case "stash":
        this.stashes = null;
        break;
      case "status":
        break;
    }
  }

  // ── Loaders ─────────────────────────────────────────────────────────────────

  private async loadStatus(): Promise<void> {
    const ctx = this.context;
    if (!ctx) return;
    const raw = await gitStatus(ctx.target).catch((e) => `fatal: ${String(e)}`);
    if (raw === null) {
      this.statusEntries = [];
      this.branchHead = { name: "(no backend)", ahead: 0, behind: 0 };
      this.renderHeader();
      return;
    }
    const parsed = parseGitStatus(raw);
    this.statusEntries = parsed.error ? [] : parsed.entries;
    this.branchHead = {
      name: parsed.error ? "(not a repo)" : parsed.branch ?? "(detached)",
      ahead: parsed.ahead ?? 0,
      behind: parsed.behind ?? 0,
    };
    this.renderHeader();
  }

  private async loadFiles(): Promise<void> {
    const ctx = this.context;
    if (!ctx) return;
    const entries = await fsListDir(ctx.target).catch(() => null);
    this.files = entries ?? [];
  }

  private async loadBranches(): Promise<void> {
    const ctx = this.context;
    if (!ctx) return;
    const raw = await gitBranches(ctx.target).catch(() => null);
    this.branches = raw === null ? [] : parseBranches(raw);
  }

  private async loadCommits(): Promise<void> {
    const ctx = this.context;
    if (!ctx) return;
    const raw = await gitLog(ctx.target, 100).catch(() => null);
    this.commits = raw === null ? [] : parseLog(raw);
  }

  private async loadStash(): Promise<void> {
    const ctx = this.context;
    if (!ctx) return;
    const raw = await gitStashList(ctx.target).catch(() => null);
    this.stashes = raw === null ? [] : parseStash(raw);
  }

  // ── Header ────────────────────────────────────────────────────────────────────

  private renderHeader(): void {
    const { name, ahead, behind } = this.branchHead;
    this.branchLabel.replaceChildren(
      el("span", "lg-branch-icon", "⎇"),
      el("span", "lg-branch-name", name ?? "—"),
      el("span", "lg-ab", `↑${ahead} ↓${behind}`),
    );
    this.branchLabel.title = this.context?.target.cwd ?? "";
  }

  // ── Row model + rendering ──────────────────────────────────────────────────────

  /** All rows for a section (pre-filter), in display order. */
  private buildRows(section: Section): Row[] {
    switch (section) {
      case "status": {
        // Unstaged/untracked first (lazygit order), then staged-only.
        const unstaged = this.statusEntries.filter((e) => e.unstaged);
        const stagedOnly = this.statusEntries.filter((e) => e.staged && !e.unstaged);
        return [...unstaged, ...stagedOnly].map((entry) => ({
          text: entry.path,
          kind: "file" as const,
          entry,
        }));
      }
      case "files": {
        const rows: Row[] = [];
        if (parentPath(this.context?.target.cwd ?? "", this.isPosix()) !== null) {
          rows.push({ text: "..", kind: "up" });
        }
        for (const d of this.files ?? []) {
          rows.push({ text: d.name, kind: d.is_dir ? "dir" : "file", dir: d });
        }
        return rows;
      }
      case "branches":
        return (this.branches ?? []).map((b) => ({
          text: b.name,
          sub: b.upstream ? `→ ${b.upstream}${b.ahead || b.behind ? ` ↑${b.ahead} ↓${b.behind}` : ""}` : undefined,
          kind: "branch" as const,
          branch: b,
        }));
      case "commits":
        return (this.commits ?? []).map((c) => ({
          text: c.subject,
          sub: `${c.short} · ${c.author} · ${c.date}`,
          kind: "commit" as const,
          commit: c,
        }));
      case "stash":
        return (this.stashes ?? []).map((s) => ({
          text: s.message,
          sub: s.ref,
          kind: "stash" as const,
          stash: s,
        }));
    }
  }

  /** The currently visible rows (after the filter). */
  private visibleRows(): Row[] {
    const rows = this.buildRows(this.activeSection);
    const f = this.filter.trim().toLowerCase();
    if (f === "") return rows;
    return rows.filter((r) => `${r.text} ${r.sub ?? ""}`.toLowerCase().includes(f));
  }

  private renderList(): void {
    const rows = this.visibleRows();
    const sel = this.clampSelection(rows.length);
    this.listEl.replaceChildren();
    if (rows.length === 0) {
      this.listEl.append(el("div", "panel-message", this.emptyListMessage()));
      return;
    }
    rows.forEach((row, i) => this.listEl.append(this.renderRow(row, i, i === sel)));
    // Keep the selected row in view.
    const selEl = this.listEl.children[sel] as HTMLElement | undefined;
    selEl?.scrollIntoView({ block: "nearest" });
  }

  private emptyListMessage(): string {
    switch (this.activeSection) {
      case "status":
        return this.filter ? "No matching changes." : "Working tree clean.";
      case "files":
        return "Empty directory.";
      case "branches":
        return "No branches.";
      case "commits":
        return "No commits.";
      case "stash":
        return "No stashes.";
    }
  }

  private renderRow(row: Row, index: number, selected: boolean): HTMLElement {
    const item = el("div", "lg-row");
    item.setAttribute("role", "option");
    if (selected) {
      item.classList.add("selected");
      item.setAttribute("aria-selected", "true");
    }

    // Leading glyph / status badge.
    if (row.kind === "file" && row.entry) {
      item.append(this.statusBadge(row.entry));
    } else if (row.kind === "dir") {
      item.append(el("span", "lg-glyph", "📁"));
    } else if (row.kind === "up") {
      item.append(el("span", "lg-glyph", "↑"));
    } else if (row.kind === "file") {
      item.append(el("span", "lg-glyph", "📄"));
    } else if (row.kind === "branch") {
      item.append(el("span", `lg-glyph ${row.branch?.current ? "lg-current" : ""}`, row.branch?.current ? "●" : "○"));
    } else if (row.kind === "commit") {
      item.append(el("span", "lg-glyph lg-commit-dot", "•"));
    } else if (row.kind === "stash") {
      item.append(el("span", "lg-glyph", "≡"));
    }

    const textWrap = el("div", "lg-row-text");
    const main = el("span", "lg-row-main", row.text);
    if (row.kind === "branch" && row.branch?.current) main.classList.add("lg-current");
    if (row.kind === "dir") main.classList.add("lg-dirname");
    textWrap.append(main);
    if (row.sub) textWrap.append(el("span", "lg-row-sub", row.sub));
    item.append(textWrap);

    item.addEventListener("mousedown", (e) => {
      e.preventDefault(); // keep focus on the panel root, not the div
      this.root.focus();
      this.selection[this.activeSection] = index;
      this.renderList();
      this.scheduleMain(true);
    });
    item.addEventListener("dblclick", () => this.primaryAction());
    return item;
  }

  private statusBadge(entry: GitStatusEntry): HTMLElement {
    const badge = el("span", "lg-xy");
    const x = entry.untracked ? "?" : entry.index === "." ? " " : entry.index;
    const y = entry.untracked ? "?" : entry.worktree === "." ? " " : entry.worktree;
    badge.append(
      el("span", `lg-x status-${badgeClass(entry.index, entry.untracked)}`, x),
      el("span", `lg-y status-${badgeClass(entry.worktree, entry.untracked)}`, y),
    );
    badge.title = entry.staged
      ? entry.unstaged
        ? "staged + unstaged changes"
        : "staged"
      : "unstaged";
    return badge;
  }

  private clampSelection(count: number): number {
    let sel = this.selection[this.activeSection];
    if (count === 0) sel = 0;
    else if (sel >= count) sel = count - 1;
    else if (sel < 0) sel = 0;
    this.selection[this.activeSection] = sel;
    return sel;
  }

  // ── Main view (live preview of the selection) ──────────────────────────────────

  /** `user`: the person moved the selection (releases a pinned main view). */
  private scheduleMain(user = false): void {
    if (user) this.pinnedMain = false;
    else if (this.pinnedMain) return;
    if (this.mainTimer !== null) clearTimeout(this.mainTimer);
    this.mainTimer = setTimeout(() => {
      this.mainTimer = null;
      void this.updateMain();
    }, 60);
  }

  private currentRow(): Row | null {
    const rows = this.visibleRows();
    if (rows.length === 0) return null;
    const sel = this.clampSelection(rows.length);
    return rows[sel] ?? null;
  }

  private async updateMain(): Promise<void> {
    const ctx = this.context;
    const row = this.currentRow();
    if (!ctx || !row) {
      this.showMainMessage("");
      return;
    }
    const seq = ++this.mainSeq;
    try {
      if (row.kind === "file" && row.entry) {
        await this.showStatusMain(ctx.target, row.entry, seq);
      } else if (row.kind === "file" && row.dir) {
        const full = joinPath(ctx.target.cwd, row.dir.name, this.isPosix());
        const content = await fsReadFile(ctx.target, full);
        if (seq !== this.mainSeq) return;
        if (content === null) this.showMainMessage("File unavailable (no backend).");
        else this.showMainFile(full, content);
      } else if (row.kind === "dir") {
        this.showMainMessage(`📁 ${row.text}\n\n⏎ to open`);
      } else if (row.kind === "up") {
        this.showMainMessage("↑ parent directory\n\n⏎ to go up");
      } else if (row.kind === "branch" && row.branch) {
        this.showBranchCard(row.branch);
      } else if (row.kind === "commit" && row.commit) {
        const diff = await gitShow(ctx.target, row.commit.hash);
        if (seq !== this.mainSeq) return;
        this.showMainDiff(diff, `${row.commit.short} ${row.commit.subject}`);
      } else if (row.kind === "stash" && row.stash) {
        const diff = await gitShow(ctx.target, row.stash.ref);
        if (seq !== this.mainSeq) return;
        this.showMainDiff(diff, row.stash.ref);
      }
    } catch (err) {
      if (seq !== this.mainSeq) return;
      this.showMainMessage(`failed: ${String(err)}`);
    }
  }

  private async showStatusMain(
    target: FileTarget,
    entry: GitStatusEntry,
    seq: number,
  ): Promise<void> {
    if (entry.untracked) {
      const full = this.resolveAgainstCwd(entry.path);
      const content = await fsReadFile(target, full);
      if (seq !== this.mainSeq) return;
      if (content === null) this.showMainMessage("File unavailable (no backend).");
      else this.showMainFile(full, content);
      return;
    }
    // Prefer the unstaged diff; if the file is staged-only show the cached diff.
    const staged = entry.staged && !entry.unstaged;
    const diff = await gitDiff(target, entry.path, staged);
    if (seq !== this.mainSeq) return;
    this.showMainDiff(diff, `${staged ? "staged: " : ""}${entry.path}`);
  }

  private showMainMessage(text: string): void {
    this.destroyMainEditor();
    this.mainEl.replaceChildren(el("div", "panel-message", text));
  }

  private showMainDiff(unified: string | null, label: string): void {
    this.destroyMainEditor();
    if (unified === null) {
      this.mainEl.replaceChildren(el("div", "panel-message", "Git unavailable (no backend)."));
      return;
    }
    if (unified.trim() === "") {
      this.mainEl.replaceChildren(el("div", "panel-message", `No changes — ${label}`));
      return;
    }
    const host = el("div", "lg-main-label", label);
    const editorHost = el("div", "editor-host");
    this.mainEl.replaceChildren(host, editorHost);
    this.mainEditor = createDiffEditor(editorHost, unified);
  }

  private showMainFile(path: string, content: string, line?: number): void {
    this.destroyMainEditor();
    const host = el("div", "lg-main-label", line ? `${path}:${line}` : path);
    const editorHost = el("div", "editor-host");
    this.mainEl.replaceChildren(host, editorHost);
    this.mainEditor = createReadOnlyEditor(editorHost, content, path, line);
  }

  /**
   * Show `path` (absolute, on the focused pane's target) in the main view,
   * scrolled to `line`. Used by terminal file links. Returns whether it opened.
   */
  async openPath(path: string, line?: number): Promise<boolean> {
    const ctx = this.context;
    if (!ctx) return false;
    this.pinnedMain = true;
    if (this.mainTimer !== null) {
      clearTimeout(this.mainTimer);
      this.mainTimer = null;
    }
    const seq = ++this.mainSeq;
    let content: string | null = null;
    try {
      content = await fsReadFile(ctx.target, path);
    } catch {
      content = null;
    }
    if (seq !== this.mainSeq) return false;
    if (content === null) {
      this.pinnedMain = false;
      this.showMainMessage(`Cannot open ${path}`);
      return false;
    }
    this.showMainFile(path, content, line);
    return true;
  }

  private showBranchCard(b: GitBranch): void {
    this.destroyMainEditor();
    const card = el("div", "lg-card");
    card.append(el("div", "lg-card-title", b.name + (b.current ? "  (current)" : "")));
    card.append(el("div", "lg-card-row", `upstream: ${b.upstream ?? "(none)"}`));
    if (b.upstream) card.append(el("div", "lg-card-row", `ahead ${b.ahead} · behind ${b.behind}`));
    card.append(el("div", "lg-card-hint", b.current ? "this is the current branch" : "⏎ to check out"));
    this.mainEl.replaceChildren(card);
  }

  private destroyMainEditor(): void {
    this.mainEditor?.destroy();
    this.mainEditor = null;
  }

  // ── Keyboard ─────────────────────────────────────────────────────────────────

  private onKeyDown(e: KeyboardEvent): void {
    // Inputs (filter / overlay prompt) own their keys; let them through.
    if (isTextInput(e.target)) return;
    if (!this.overlay.hidden) {
      if (e.key === "Escape") {
        e.preventDefault();
        this.closeOverlay();
        this.root.focus(); // restore the panel keyboard (parity with the button paths)
      }
      return;
    }
    if (this.body.hidden) return; // empty state — nothing to drive

    const k = e.key;
    // Section switch by number.
    const numbered = SECTIONS.find((s) => s.key === k);
    if (numbered && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      this.selectSection(numbered.id);
      return;
    }

    switch (k) {
      case "j":
      case "ArrowDown":
        e.preventDefault();
        this.move(1);
        return;
      case "k":
      case "ArrowUp":
        e.preventDefault();
        this.move(-1);
        return;
      case "Enter":
        e.preventDefault();
        this.primaryAction();
        return;
      case "Backspace":
        if (this.activeSection === "files") {
          e.preventDefault();
          this.navigateUp();
        }
        return;
      case " ":
        if (this.activeSection === "status") {
          e.preventDefault();
          void this.toggleStage();
        }
        return;
      case "r":
        e.preventDefault();
        this.refresh();
        this.log("refreshed");
        return;
      case "/":
        e.preventDefault();
        this.openFilter();
        return;
      case "?":
        e.preventDefault();
        this.toggleHelp();
        return;
      case "Escape":
        if (!this.filterBar.hidden) {
          e.preventDefault();
          this.closeFilter();
          this.renderList();
          return;
        }
        if (this.root.classList.contains("drawer-open")) return;
        e.preventDefault();
        this.deps.onRequestTerminalFocus();
        return;
      case "c":
        e.preventDefault();
        this.promptCommit();
        return;
      case "a":
        if (this.activeSection === "status") {
          e.preventDefault();
          void this.stageAll();
        }
        return;
      case "d":
        e.preventDefault();
        if (this.activeSection === "status") this.confirmDiscard();
        else if (this.activeSection === "stash") this.confirmStashDrop();
        return;
      case "o":
        if (this.activeSection === "stash") {
          e.preventDefault();
          void this.stashPop();
        }
        return;
      case "b":
        e.preventDefault();
        this.promptNewBranch();
        return;
      case "s":
        e.preventDefault();
        this.promptStash();
        return;
      case "p":
        e.preventDefault();
        void this.runGit(() => gitPull(this.context!.target), "pull");
        return;
      case "P":
        e.preventDefault();
        void this.runGit(() => gitPush(this.context!.target), "push");
        return;
      case "y":
        e.preventDefault();
        void this.copySelectedPath();
        return;
      default:
        return;
    }
  }

  private move(delta: number): void {
    const count = this.visibleRows().length;
    if (count === 0) return;
    const cur = this.selection[this.activeSection];
    this.selection[this.activeSection] = Math.max(0, Math.min(count - 1, cur + delta));
    this.renderList();
    this.scheduleMain(true);
  }

  private primaryAction(): void {
    const row = this.currentRow();
    if (!row || !this.context) return;
    switch (row.kind) {
      case "up":
        this.navigateUp();
        break;
      case "dir":
        this.setCwd(joinPath(this.context.target.cwd, row.text, this.isPosix()));
        break;
      case "branch":
        if (row.branch && !row.branch.current) {
          void this.runGit(() => gitCheckout(this.context!.target, row.branch!.name), `checkout ${row.branch.name}`);
        }
        break;
      case "stash":
        if (row.stash) {
          void this.runGit(
            () => gitStashOp(this.context!.target, "apply", row.stash!.index),
            `stash apply ${row.stash.ref}`,
          );
        }
        break;
      // file / commit: the main view already shows the relevant content.
      default:
        break;
    }
  }

  // ── Files navigation ───────────────────────────────────────────────────────────

  private setCwd(cwd: string): void {
    if (!this.context) return;
    this.context = { target: { ...this.context.target, cwd } };
    this.files = null;
    this.selection.files = 0;
    this.renderHeader();
    void this.loadFiles().then(() => {
      this.renderList();
      this.scheduleMain(true);
    });
  }

  private navigateUp(): void {
    const ctx = this.context;
    if (!ctx) return;
    const parent = parentPath(ctx.target.cwd, this.isPosix());
    if (parent !== null) this.setCwd(parent);
  }

  // ── Git actions ────────────────────────────────────────────────────────────────

  private async toggleStage(): Promise<void> {
    const row = this.currentRow();
    if (!row || row.kind !== "file" || !row.entry || !this.context) return;
    const entry = row.entry;
    const action =
      entry.unstaged
        ? () => gitStage(this.context!.target, entry.path)
        : () => gitUnstage(this.context!.target, entry.path);
    await this.runGit(action, `${entry.unstaged ? "stage" : "unstage"} ${entry.path}`);
  }

  private async stageAll(): Promise<void> {
    if (!this.context) return;
    const anyUnstaged = this.statusEntries.some((e) => e.unstaged);
    const action = anyUnstaged
      ? () => gitStage(this.context!.target)
      : () => gitUnstage(this.context!.target);
    await this.runGit(action, anyUnstaged ? "stage all" : "unstage all");
  }

  private confirmDiscard(): void {
    const row = this.currentRow();
    if (!row || row.kind !== "file" || !row.entry || !this.context) return;
    const entry = row.entry;
    this.confirm(`Discard changes to “${entry.path}”? This cannot be undone.`, () => {
      void this.runGit(
        () => gitDiscard(this.context!.target, entry.path, entry.untracked),
        `discard ${entry.path}`,
      );
    });
  }

  private confirmStashDrop(): void {
    const row = this.currentRow();
    if (!row || row.kind !== "stash" || !row.stash || !this.context) return;
    const s = row.stash;
    this.confirm(`Drop ${s.ref}? This cannot be undone.`, () => {
      void this.runGit(() => gitStashOp(this.context!.target, "drop", s.index), `drop ${s.ref}`);
    });
  }

  private async stashPop(): Promise<void> {
    const row = this.currentRow();
    if (!row || row.kind !== "stash" || !row.stash || !this.context) return;
    await this.runGit(() => gitStashOp(this.context!.target, "pop", row.stash!.index), `stash pop ${row.stash.ref}`);
  }

  private promptCommit(): void {
    if (!this.context) return;
    if (!this.statusEntries.some((e) => e.staged)) {
      this.log("nothing staged to commit");
      return;
    }
    this.prompt("Commit message", "feat: …", (msg) => {
      if (msg.trim() === "") return;
      void this.runGit(() => gitCommit(this.context!.target, msg), "commit");
    });
  }

  private promptNewBranch(): void {
    if (!this.context) return;
    this.prompt("New branch name", "feature/…", (name) => {
      if (name.trim() === "") return;
      void this.runGit(() => gitCreateBranch(this.context!.target, name.trim()), `branch ${name.trim()}`);
    });
  }

  private promptStash(): void {
    if (!this.context) return;
    this.prompt("Stash message (optional)", "wip", (msg) => {
      void this.runGit(
        () => gitStashPush(this.context!.target, msg.trim() || undefined),
        "stash push",
      );
    });
  }

  /**
   * Run a mutating git op, surface its merged output in the footer, then refresh
   * everything (status header + the active section) so the panel reflects reality.
   */
  private async runGit(op: () => Promise<string | null>, label: string): Promise<void> {
    this.log(`${label}…`);
    try {
      const out = await op();
      if (out === null) {
        this.log(`${label}: no backend`);
      } else {
        const line = firstMeaningfulLine(out) || `✓ ${label}`;
        this.log(line, isErrorOutput(out));
      }
    } catch (err) {
      this.log(`${label} failed: ${String(err)}`, true);
    }
    // Re-fetch status + the active section (the mutation changed the world), but
    // KEEP the selection where it was — clampSelection corrects an out-of-range
    // index, so staging file after file doesn't jump back to the top each time.
    this.clearDataCaches();
    await this.loadStatus();
    await this.ensureLoaded(this.activeSection);
    this.renderList();
    this.scheduleMain();
  }

  /** Null the section data caches (force a reload) WITHOUT resetting selection. */
  private clearDataCaches(): void {
    this.files = null;
    this.branches = null;
    this.commits = null;
    this.stashes = null;
  }

  private log(text: string, error = false): void {
    const logEl = this.footerEl.querySelector(".lg-log") as HTMLElement | null;
    if (!logEl) return;
    logEl.textContent = text;
    logEl.classList.toggle("error", error);
    logEl.title = text;
  }

  // ── Filter ──────────────────────────────────────────────────────────────────────

  private openFilter(): void {
    this.filterBar.hidden = false;
    this.filterInput.value = this.filter;
    this.filterInput.focus();
    this.filterInput.select();
  }

  private closeFilter(): void {
    this.filter = "";
    this.filterInput.value = "";
    this.filterBar.hidden = true;
  }

  // ── Overlays (prompt / confirm / help) ──────────────────────────────────────────

  private prompt(title: string, placeholder: string, onSubmit: (value: string) => void): void {
    const form = el("form", "lg-prompt");
    form.append(el("div", "lg-prompt-title", title));
    const input = el("input", "lg-prompt-input");
    const composition = new CompositionGuard();
    input.type = "text";
    input.placeholder = placeholder;
    input.addEventListener("compositionstart", () => composition.start());
    input.addEventListener("compositionend", (event) => composition.end(event.timeStamp));
    const buttons = el("div", "lg-prompt-buttons");
    const ok = el("button", "lg-prompt-ok", "OK");
    ok.type = "submit";
    const cancel = el("button", "lg-prompt-cancel", "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", () => {
      this.closeOverlay();
      this.root.focus();
    });
    buttons.append(ok, cancel);
    form.append(input, buttons);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const value = input.value;
      this.closeOverlay();
      this.root.focus();
      onSubmit(value);
    });
    input.addEventListener("keydown", (e) => {
      if (composition.shouldSuppress(e)) {
        if (e.key === "Enter" && !composition.isComposing(e)) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        this.closeOverlay();
        this.root.focus();
      }
    });
    this.showOverlay(form);
    input.focus();
  }

  private confirm(message: string, onYes: () => void): void {
    const box = el("div", "lg-confirm");
    box.append(el("div", "lg-confirm-msg", message));
    const buttons = el("div", "lg-prompt-buttons");
    const yes = el("button", "lg-prompt-ok lg-danger", "Yes");
    yes.type = "button";
    yes.addEventListener("click", () => {
      this.closeOverlay();
      this.root.focus();
      onYes();
    });
    const no = el("button", "lg-prompt-cancel", "No");
    no.type = "button";
    no.addEventListener("click", () => {
      this.closeOverlay();
      this.root.focus();
    });
    buttons.append(yes, no);
    box.append(buttons);
    this.showOverlay(box);
    yes.focus();
  }

  private toggleHelp(): void {
    if (!this.overlay.hidden && this.overlay.dataset.kind === "help") {
      this.closeOverlay();
      this.root.focus();
      return;
    }
    const box = el("div", "lg-help-box");
    box.append(el("div", "lg-prompt-title", "Keyboard"));
    const dl = el("dl", "lg-help-list");
    for (const [key, desc] of HELP) {
      dl.append(el("dt", "lg-help-key", key), el("dd", "lg-help-desc", desc));
    }
    box.append(dl);
    const close = el("button", "lg-prompt-cancel", "Close (Esc)");
    close.type = "button";
    close.addEventListener("click", () => {
      this.closeOverlay();
      this.root.focus();
    });
    box.append(close);
    this.showOverlay(box, "help");
  }

  private showOverlay(content: HTMLElement, kind = "prompt"): void {
    this.overlay.dataset.kind = kind;
    this.overlay.replaceChildren(content);
    this.overlay.hidden = false;
  }

  private closeOverlay(): void {
    this.overlay.hidden = true;
    this.overlay.replaceChildren();
    delete this.overlay.dataset.kind;
  }

  private resolveAgainstCwd(path: string): string {
    const ctx = this.context;
    if (!ctx) return path;
    const posix = this.isPosix();
    if (isAbsolute(path, posix)) return path;
    return joinPath(ctx.target.cwd, path, posix);
  }

  /** Absolute path for a row, or null when the row has no filesystem path. */
  private resolveRowPath(row: Row): string | null {
    const ctx = this.context;
    if (!ctx) return null;
    if (row.entry) return this.resolveAgainstCwd(row.entry.path); // Status section (repo-relative)
    if (row.dir) return joinPath(ctx.target.cwd, row.dir.name, this.isPosix()); // Files section (file/dir)
    return null; // up / branch / commit / stash — no filesystem path
  }

  /** Copy the selected row's absolute path to the clipboard (footer feedback). */
  private async copySelectedPath(): Promise<void> {
    const row = this.currentRow();
    if (!row) return;
    const path = this.resolveRowPath(row);
    if (!path) {
      this.log("no path for this item");
      return;
    }
    const ok = await clipboardWriteText(path);
    this.log(ok ? `copied ${path}` : "clipboard unavailable", !ok);
  }
}

/** The keyboard reference shown by `?`. */
const HELP: ReadonlyArray<[string, string]> = [
  ["j / k  ↑ / ↓", "move selection"],
  ["1 … 5", "jump to Status / Files / Branches / Commits / Stash"],
  ["Enter", "open · descend · checkout · apply stash"],
  ["Backspace", "parent directory (Files)"],
  ["space", "stage / unstage file (Status)"],
  ["a", "stage / unstage everything (Status)"],
  ["c", "commit staged changes"],
  ["d", "discard file (Status) · drop stash (Stash)"],
  ["o", "pop stash (Stash)"],
  ["b", "create a new branch"],
  ["s", "stash all changes"],
  ["p / P", "pull / push"],
  ["y", "copy absolute path (Files / Status)"],
  ["r", "refresh"],
  ["/", "filter the list"],
  ["? · Esc", "toggle this help · close / back"],
];

/** True when two contexts target the same place (focus bounce). */
function sameContext(a: FileContext | null, b: FileContext | null): boolean {
  return sameTarget(a?.target ?? null, b?.target ?? null);
}

/** A color class for a porcelain status char (used on the XY badge). */
function badgeClass(ch: string, untracked: boolean): string {
  if (untracked) return "?";
  if (ch === "." || ch === undefined) return "none";
  return ch;
}

/** The first non-empty, trimmed line of a command's output (for the footer). */
function firstMeaningfulLine(out: string): string {
  for (const line of out.split("\n")) {
    const t = line.trim();
    if (t !== "") return t;
  }
  return "";
}

/** Heuristic: does git's merged output look like a failure? */
function isErrorOutput(out: string): boolean {
  return /\b(fatal|error|rejected|denied|conflict|cannot|not a git repository)\b/i.test(out);
}

/** Whether `path` is absolute for the target's path flavor. */
function isAbsolute(path: string, posix: boolean): boolean {
  if (posix) return path.startsWith("/") || path.startsWith("~");
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\") || path.startsWith("/");
}

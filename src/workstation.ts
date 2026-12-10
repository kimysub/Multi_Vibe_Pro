// The workstation: multi-pane tiling controller (plan W7).
//
// Renders N panes from a PaneLayout tree in ONE flat container — one absolutely
// positioned <div> per leaf, keyed by frontend session id. Re-layout
// (split/close/resize/zoom) repositions existing leaf divs and never recreates
// a live pane's div/xterm, so live sessions survive every structural change
// (the single-flat-ForEach identity rule). Draggable dividers update the split
// fraction. Keyboard chords (Windows-safe) target the focused pane. The catalog
// (projects + layout + focused pane) persists through the backend on change and
// restores on launch.

import {
  PaneLayout,
  Tile,
  DividerHandle,
  Rect,
  Axis,
  Direction,
  leaf,
  leaves,
  contains,
  splitting,
  splitAxis,
  removing,
  updatingFraction,
  tiles,
  neighbor,
  leafAfter,
  leafBefore,
  fromJSON,
  arrangementForProject,
} from "./layout/paneLayout";
import {
  Pane,
  SpawnConfig,
  FONT_MIN,
  FONT_MAX,
  FONT_DEFAULT,
  isWebglLatched,
  type PaneBackend,
} from "./term/pane";
import { withSshPersistence } from "./term/persistence";
import { PaneRouter } from "./router";
import { installShortcuts, ChordAction } from "./shortcuts";
import { loadCatalog, Catalog, Project } from "./ipc";
import { freshLocalProject } from "./ui/projectMutations";
import { startupProject, startupFontSize } from "./ui/catalogPreferences";
import { confirmDialog } from "./ui/dialog";
import type { PaneLifecycleState } from "./term/lifecycle";
import { AttentionTracker, type AttentionEntry } from "./term/attention";
import type { PathMatch } from "./term/fileLinks";

/** Gap (points) between tiled panes; also the divider hit/visual band width. */
const SPACING = 6;

/** Generate a fresh frontend session id (matches the Rust Uuid leaf shape). */
function newSessionId(): string {
  return crypto.randomUUID();
}

export interface WorkstationDeps {
  root: HTMLElement;
  router: PaneRouter;
  /** How a NEW pane (split) is spawned. Defaults to the local shell. */
  makeSpawnConfig: () => SpawnConfig;
  /**
   * Persist the arrangement of a SPECIFIC project (F1: the workstation is
   * project-aware, so persistence is keyed by project id, not a fixed project).
   * Debounced by the caller if desired.
   */
  persist: (
    projectId: string,
    layout: PaneLayout,
    focusedId: string | null,
    fontSize: number,
  ) => void;
  /**
   * Notify when the visible project changes (F1) so app chrome — e.g. the bottom
   * status bar — can reflect the active project's name/kind. Called on every
   * `switchToProject` (the launch project's initial state is populated by the
   * caller after `mount`).
   */
  onActiveProjectChange?: (project: Project) => void;
  paneBackend?: PaneBackend;
  /** Make the project with this id the visible one (the sidebar owns the
   *  Project records and spawn configs). Used to jump to a pane that needs
   *  the person in a background project. */
  onRequestProject?: (projectId: string) => void;
  /** A pane became newly marked as needing the person (see attention.ts). */
  onAttentionRaised?: (entry: AttentionEntry, projectId: string | null) => void;
  /** Ctrl/Cmd+click on a file path printed in a pane. */
  onOpenPath?: (sessionId: string, match: PathMatch) => void;
}

/**
 * A project's live pane arrangement (F1, Approach B). Each project keeps its own
 * layout/focus/zoom + the set of leaf ids whose DOM tiles belong to it. Panes
 * (and their leaf divs) form a GLOBAL pool across projects; only the active
 * project's tiles are visible (others are `display:none`, never disposed — so
 * local PTYs and SSH/tmux survive an A→B→A switch, the view-identity rule).
 */
interface ProjectArrangement {
  layout: PaneLayout;
  focusedId: string | null;
  zoomedId: string | null;
  leafIds: Set<string>;
}

/** Public chord-equivalent commands the toolbar buttons route through (so the
 *  visible toolbar and the Ctrl+Alt chords share ONE code path). */
export interface WorkstationCommands {
  splitHorizontal(): void;
  splitVertical(): void;
  newPane(): void;
  closePane(): Promise<void>;
  zoom(): void;
  copyFocusedSelection(): Promise<boolean>;
  pasteIntoFocused(): Promise<number>;
}

class ProjectDeleteStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProjectDeleteStateError";
  }
}

export interface WorkstationCommandState {
  canClose: boolean;
  disabledReason: string | null;
  focusedId: string | null;
  isZoomed: boolean;
  paneStates: Readonly<Record<string, PaneLifecycleState>>;
}

export class Workstation {
  private readonly root: HTMLElement;
  private readonly router: PaneRouter;
  private readonly makeSpawnConfig: () => SpawnConfig;
  private readonly persist: WorkstationDeps["persist"];
  private readonly onActiveProjectChange: WorkstationDeps["onActiveProjectChange"];
  private readonly paneBackend: PaneBackend | undefined;
  private readonly onRequestProject: WorkstationDeps["onRequestProject"];
  private readonly onAttentionRaised: WorkstationDeps["onAttentionRaised"];
  private readonly onOpenPath: WorkstationDeps["onOpenPath"];
  /** Which panes are asking for the person (agent finished / waiting). */
  readonly attention = new AttentionTracker();

  private layout: PaneLayout;
  private readonly panes = new Map<string, Pane>();
  /** Stable leaf containers keyed by session id (never recreated on re-layout). */
  private readonly leafEls = new Map<string, HTMLElement>();
  private readonly dividerEls: HTMLElement[] = [];
  /** Transiently zoomed pane (full bounds, siblings keep rects, no reconnect). */
  private zoomedId: string | null = null;
  private fontSize = FONT_DEFAULT;
  /** Terminal font-family override applied to every pane (null = default stack). */
  private fontFamily: string | null = null;
  /** WebGL renderer toggle applied to every pane (true = WebGL, matching the
   *  existing default). Mirrors fontSize/fontFamily: stored here so a NEW pane
   *  (adoptPane) picks up the current value immediately. */
  private webglEnabled = true;
  private lastTiles: Tile[] = [];
  private disposeShortcuts: (() => void) | null = null;

  /** The project whose arrangement is currently visible (F1). */
  private activeProjectId: string | null = null;
  /** Per-project arrangements (layout/focus/zoom + owned leaf ids). */
  private readonly arrangements = new Map<string, ProjectArrangement>();
  /** Re-layouts whenever `root`'s rendered box changes size (see constructor). */
  private readonly resizeObserver: ResizeObserver;
  private readonly paneStates = new Map<string, PaneLifecycleState>();
  private readonly commandStateListeners = new Set<(state: WorkstationCommandState) => void>();
  private readonly closeOperations = new Map<string, Promise<void>>();
  private readonly projectDeleteOperations = new Map<string, Promise<void>>();
  private closeConfirmation: Promise<void> | null = null;
  private readonly delayedCloseIds = new Set<string>();
  private readonly closeErrors = new Map<string, string>();

  constructor(deps: WorkstationDeps, initialLayout: PaneLayout) {
    this.root = deps.root;
    this.router = deps.router;
    this.makeSpawnConfig = deps.makeSpawnConfig;
    this.persist = deps.persist;
    this.onActiveProjectChange = deps.onActiveProjectChange;
    this.paneBackend = deps.paneBackend;
    this.onRequestProject = deps.onRequestProject;
    this.onAttentionRaised = deps.onAttentionRaised;
    this.onOpenPath = deps.onOpenPath;
    this.layout = initialLayout;
    this.root.classList.add("workstation");

    this.router.onFocusChange((id) => {
      for (const pane of this.panes.values()) pane.cancelPendingPaste();
      this.applyFocusStyles(id);
      // Looking at a pane answers its mark — but only if it is really in view:
      // `router.unregister` hands focus to the last-registered pane ANYWHERE
      // (possibly a hidden project's) on its way to the real target.
      if (id !== null && this.isViewing(id)) this.attention.clear(id);
      this.persistNow();
      this.emitCommandState();
    });

    this.disposeShortcuts = installShortcuts((action) => this.handleChord(action));

    // Coming back to the window (or un-minimizing it) counts as looking at the
    // focused pane.
    const clearViewed = (): void => {
      const id = this.router.focusedSessionId;
      if (id !== null && this.isViewing(id)) this.attention.clear(id);
    };
    window.addEventListener("focus", clearViewed);
    document.addEventListener("visibilitychange", clearViewed);
    this.attention.subscribe(() => this.applyAttentionStyles());

    window.addEventListener("resize", () => this.relayout());

    // A window "resize" event fires only for the actual OS window. It does NOT
    // fire when `root`'s box changes for other reasons — e.g. the sidebar or
    // file-panel toggles/drags mutate a CSS grid-template custom property,
    // which resizes `root` without any window resize. Left unhandled, every
    // pane div keeps its stale pixel rect, exposing the shell's background
    // through the newly (un)covered area. Observe `root` directly instead —
    // this is a strict superset of the window listener above, kept as
    // harmless redundancy.
    this.resizeObserver = new ResizeObserver(() => this.relayout());
    this.resizeObserver.observe(this.root);
  }

  /**
   * Adopt a pane for `sessionId`: create the stable leaf container + Pane and
   * register it with the router. Must be called for every leaf in the layout
   * (on init/restore and after a split) before `relayout`.
   */
  adoptPane(sessionId: string, spawn: SpawnConfig): Pane {
    const existing = this.panes.get(sessionId);
    if (existing) return existing;

    const el = document.createElement("div");
    el.className = "pane";
    el.dataset.sessionId = sessionId;
    this.root.appendChild(el);
    this.leafEls.set(sessionId, el);
    // Clicking or typing in an already-focused pane does not change focus, so
    // answer its mark here too (e.g. it was raised while the window was away).
    const answerMark = (): void => {
      if (this.attention.has(sessionId) && this.isViewing(sessionId)) this.attention.clear(sessionId);
    };
    el.addEventListener("mousedown", answerMark, true);
    el.addEventListener("keydown", answerMark, true);
    this.paneStates.set(sessionId, "connecting");

    // Activate transparent tmux persistence for SSH panes at the single spawn
    // choke point: name the tmux session after this pane's STABLE session id so
    // it re-attaches (not re-creates) on reconnect AND across an app restart
    // (the id is persisted in `pane_layout`). Local shells pass through
    // untouched. The Pane stores this enriched config, so `reconnect()` re-uses
    // the same persistent+tmux_id and `tmux new-session -A` re-attaches.
    // The renderer choice is a CONSTRUCTION option, not a post-hoc call: a pane
    // built with WebGL and switched off a moment later acquires and destroys a
    // GPU context on every launch and every split. Font settings stay post-hoc —
    // they only re-measure, they do not touch the GPU.
    const pane = new Pane(
      sessionId,
      el,
      withSshPersistence(spawn, sessionId),
      {
        onRequestFocus: (id) => this.router.focus(id),
        isActive: () => this.router.focusedSessionId === sessionId && this.leafEls.get(sessionId)?.style.display !== "none",
        onStateChange: (id, state) => this.updatePaneState(id, state),
        onAttention: (id, signal) => {
          if (!this.attention.signal(id, signal, this.isViewing(id))) return;
          const entry = this.attention.get(id);
          if (entry) this.onAttentionRaised?.(entry, this.projectOf(id));
        },
        onOpenPath: (id, match) => this.onOpenPath?.(id, match),
        onCloseDelayed: (id) => {
          if (!this.panes.has(id)) return;
          this.delayedCloseIds.add(id);
          this.renderCloseState(id);
        },
      },
      { webglEnabled: this.webglEnabled, backend: this.paneBackend },
    );
    pane.setFontSize(this.fontSize);
    pane.setFontFamily(this.fontFamily);
    this.panes.set(sessionId, pane);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "pane-close";
    closeBtn.textContent = "✕";
    closeBtn.title = "Close pane";
    closeBtn.setAttribute("aria-label", `Close pane ${sessionId}`);
    closeBtn.addEventListener("mousedown", (e) => {
      // Don't let the leaf's mousedown-focus handler steal the click.
      e.stopPropagation();
    });
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      void this.requestClosePane(sessionId).catch(() => {});
    });
    el.appendChild(closeBtn);

    // NOTE: the ToDo drop target is NO LONGER a DOM drag/drop handler here —
    // the sidebar runs a pointer-based drag and calls dropTodoAt(x, y, todo)
    // with the release coordinates (see that method for why).

    this.router.register(sessionId, {
      title: "Session",
      sink: (bytes) => pane.send(bytes),
    });

    void pane.start();
    this.refreshCloseButtons();
    this.emitCommandState();
    return pane;
  }

  /** Ensure every leaf in the current layout has an adopted pane. */
  private ensurePanesForLayout(): void {
    for (const id of leaves(this.layout)) {
      if (!this.panes.has(id)) {
        this.adoptPane(id, this.makeSpawnConfig());
      }
    }
  }

  /** Recompute geometry and position every leaf div + divider (no recreation). */
  relayout(): void {
    const bounds: Rect = {
      x: 0,
      y: 0,
      width: this.root.clientWidth,
      height: this.root.clientHeight,
    };
    if (bounds.width <= 0 || bounds.height <= 0) return;

    const { tiles: computed, dividers } = tiles(this.layout, bounds, SPACING);
    this.lastTiles = computed;

    // Position each leaf. When a pane is zoomed, it takes the full bounds and
    // all siblings hide (their rects are preserved in the tree — no reconnect).
    for (const tile of computed) {
      const el = this.leafEls.get(tile.id);
      if (!el) continue;
      if (this.zoomedId !== null) {
        if (tile.id === this.zoomedId) {
          this.placeEl(el, bounds);
          el.style.display = "block";
        } else {
          el.style.display = "none";
        }
      } else {
        this.placeEl(el, tile.rect);
        el.style.display = "block";
      }
    }

    // Dividers are hidden while zoomed.
    this.renderDividers(this.zoomedId === null ? dividers : []);

    // Re-fit every visible pane to its new container size.
    for (const tile of computed) {
      if (this.zoomedId !== null && tile.id !== this.zoomedId) continue;
      this.panes.get(tile.id)?.refit();
    }
  }

  private placeEl(el: HTMLElement, r: Rect): void {
    el.style.left = `${r.x}px`;
    el.style.top = `${r.y}px`;
    el.style.width = `${r.width}px`;
    el.style.height = `${r.height}px`;
  }

  private renderDividers(handles: DividerHandle[]): void {
    // Recreate divider elements each pass (they have no live state, unlike panes).
    for (const d of this.dividerEls) d.remove();
    this.dividerEls.length = 0;

    for (const handle of handles) {
      const el = document.createElement("div");
      el.className = `divider divider-${handle.axis}`;
      this.placeEl(el, handle.rect);
      this.attachDividerDrag(el, handle);
      this.root.appendChild(el);
      this.dividerEls.push(el);
    }
  }

  private attachDividerDrag(el: HTMLElement, handle: DividerHandle): void {
    const onPointerDown = (downEvent: PointerEvent) => {
      downEvent.preventDefault();
      const startPos = handle.axis === "horizontal" ? downEvent.clientX : downEvent.clientY;
      const startFirstSpan = handle.firstSpan;

      // Listeners go on WINDOW, not the divider element: every relayout() during
      // the drag recreates the dividers (renderDividers removes `el`), so listeners
      // bound to `el` died after the FIRST move tick — the drag looked inert. The
      // start-of-drag handle stays valid for the whole gesture (bounds don't change
      // mid-drag), matching the file-panel resizer pattern (filePanel.installResizer).
      document.body.classList.add(`divider-dragging-${handle.axis}`);

      const onMove = (moveEvent: PointerEvent) => {
        const pos = handle.axis === "horizontal" ? moveEvent.clientX : moveEvent.clientY;
        const delta = pos - startPos;
        const fraction = (startFirstSpan + delta) / handle.totalSpan;
        this.layout = updatingFraction(this.layout, handle.path, fraction);
        this.relayout();
      };
      const onEnd = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        document.body.classList.remove(`divider-dragging-${handle.axis}`);
        this.persistNow();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    };
    el.addEventListener("pointerdown", onPointerDown);
  }

  /** True when the person can see `sessionId` right now: the window has focus,
   *  the pane is the focused one, and it is not hidden (background project or
   *  a zoomed sibling). Signals from a viewed pane raise no mark. */
  private isViewing(sessionId: string): boolean {
    return (
      document.hasFocus() &&
      document.visibilityState === "visible" &&
      this.router.focusedSessionId === sessionId &&
      this.leafEls.get(sessionId)?.style.display !== "none"
    );
  }

  /** The project whose arrangement owns `sessionId`, or null if none does. */
  projectOf(sessionId: string): string | null {
    if (this.activeProjectId !== null && contains(this.layout, sessionId)) return this.activeProjectId;
    for (const [projectId, arr] of this.arrangements) {
      if (projectId !== this.activeProjectId && arr.leafIds.has(sessionId)) return projectId;
    }
    return null;
  }

  subscribeAttention(listener: () => void): () => void {
    return this.attention.subscribe(() => listener());
  }

  /** Marked panes per project id (for sidebar badges). */
  attentionByProject(): Map<string, number> {
    return this.attention.countBy((id) => this.projectOf(id));
  }

  /**
   * Focus the oldest pane that needs the person, switching project if it lives
   * in a background one. Returns false when nothing waits.
   */
  focusNextAttention(): boolean {
    const focused = this.router.focusedSessionId;
    const target = this.attention.next(focused);
    if (target === null) {
      // Only the focused pane is marked: if it is in view, the person is looking.
      if (focused !== null && this.isViewing(focused)) this.attention.clear(focused);
      return false;
    }
    if (contains(this.layout, target)) {
      if (this.zoomedId !== null && this.zoomedId !== target) {
        this.zoomedId = null;
        this.relayout();
      }
      this.router.focus(target);
      this.panes.get(target)?.focus();
      this.emitCommandState();
      return true;
    }
    const projectId = this.projectOf(target);
    const arr = projectId === null ? undefined : this.arrangements.get(projectId);
    if (projectId === null || !arr || !this.onRequestProject) return false;
    arr.focusedId = target;
    arr.zoomedId = null;
    this.onRequestProject(projectId);
    return true;
  }

  private applyAttentionStyles(): void {
    for (const [id, el] of this.leafEls) {
      const entry = this.attention.get(id);
      el.classList.toggle("needs-attention", entry !== undefined);
      if (entry) el.dataset.attention = entry.message || "Needs attention";
      else delete el.dataset.attention;
    }
  }

  private applyFocusStyles(focusedId: string | null): void {
    for (const [id, el] of this.leafEls) {
      el.classList.toggle("focused", id === focusedId);
    }
  }

  // MARK: - Chord handling

  private handleChord(action: ChordAction): void {
    const focused = this.router.focusedSessionId;
    switch (action) {
      case "focus-left":
        this.focusDirection("left", focused);
        break;
      case "focus-right":
        this.focusDirection("right", focused);
        break;
      case "focus-up":
        this.focusDirection("up", focused);
        break;
      case "focus-down":
        this.focusDirection("down", focused);
        break;
      case "cycle-next":
        this.cycle(focused, true);
        break;
      case "cycle-prev":
        this.cycle(focused, false);
        break;
      case "split-horizontal":
        this.splitHorizontal();
        break;
      case "split-vertical":
        this.splitVertical();
        break;
      case "zoom-toggle":
        this.zoom();
        break;
      case "close-pane":
        this.closePane();
        break;
      case "font-increase":
        this.adjustFont(+1);
        break;
      case "font-decrease":
        this.adjustFont(-1);
        break;
      case "font-reset":
        this.setFont(FONT_DEFAULT);
        break;
      case "copy-selection":
        // handleChord is synchronous; fire-and-forget the async delegate the
        // same way pane.ts handles its own clipboard promises.
        void this.copyFocusedSelection().catch(() => {});
        break;
      case "paste-clipboard":
        void this.pasteIntoFocused().catch(() => {});
        break;
      case "next-attention":
        this.focusNextAttention();
        break;
      case "find":
        this.paneFor(focused)?.openFind();
        break;
    }
  }

  private focusDirection(direction: Direction, focused: string | null): void {
    if (focused === null) return;
    const target = neighbor(focused, direction, this.lastTiles);
    if (target !== null) {
      this.router.focus(target);
      this.panes.get(target)?.focus();
    }
  }

  private cycle(focused: string | null, forward: boolean): void {
    if (focused === null) return;
    const target = forward
      ? leafAfter(this.layout, focused)
      : leafBefore(this.layout, focused);
    if (target !== null) {
      this.router.focus(target);
      this.panes.get(target)?.focus();
    }
  }

  private split(focused: string | null, forced: Axis | undefined, spawn?: SpawnConfig): string | null {
    if (focused === null) return null;
    const focusedTile = this.lastTiles.find((t) => t.id === focused);
    const axis = splitAxis(forced, focusedTile?.rect);
    const newId = newSessionId();
    this.layout = splitting(this.layout, focused, axis, newId);
    // A split spawns with the ACTIVE project's CURRENT spawn config via the
    // project-aware makeSpawnConfig (which reads the live project from the
    // catalog). This PRESERVES the F2 intent — an SSH project's split stays SSH,
    // a local project's split keeps its shell — while ALSO picking up an edited
    // working directory (the old `?? this.panes.get(focused)?.config` inherited
    // the focused pane's FROZEN config, so an edited cwd never reached a split).
    const inherited = spawn ?? this.makeSpawnConfig();
    this.adoptPane(newId, inherited);
    // A new split exits zoom (the geometry changed meaningfully).
    this.zoomedId = null;
    this.relayout();
    this.router.focus(newId);
    this.panes.get(newId)?.focus();
    this.persistNow();
    return newId;
  }

  private toggleZoom(focused: string | null): void {
    if (focused === null) return;
    // Transient view-only state — never persisted, never reconnects.
    this.zoomedId = this.zoomedId === focused ? null : focused;
    this.relayout();
    this.panes.get(focused)?.focus();
    this.emitCommandState();
  }

  requestClosePane(sessionId: string): Promise<void> {
    const existing = this.closeOperations.get(sessionId);
    if (existing) return existing;
    if (this.closeConfirmation) return this.closeConfirmation;
    const pane = this.panes.get(sessionId);
    if (!pane || !this.canCloseTarget(sessionId)) return Promise.resolve();

    if (pane.state === "connecting" || pane.state === "open") {
      const confirmation = this.confirmAndClose(sessionId);
      const shared = confirmation.finally(() => {
        if (this.closeConfirmation === shared) this.closeConfirmation = null;
      });
      this.closeConfirmation = shared;
      return shared;
    }
    return this.beginClose(sessionId);
  }

  private async confirmAndClose(sessionId: string): Promise<void> {
    const pane = this.panes.get(sessionId);
    if (!pane) return;
    const paneLabel = this.router.titleOf(sessionId) ?? "Terminal";
    const message = pane.config.kind === "ssh"
      ? `Close “${paneLabel}” on ${pane.config.ssh.username}@${pane.config.ssh.host}? This deletes its persistent tmux session on the remote host. Switching projects or quitting only detaches it.`
      : `Close “${paneLabel}”? This terminates the local process for this pane.`;
    const confirmed = await confirmDialog({
      title: pane.config.kind === "ssh" ? "Close remote pane?" : "Close local pane?",
      message,
      targetSessionId: sessionId,
    });
    if (!confirmed || !this.canCloseTarget(sessionId)) return;
    await this.beginClose(sessionId);
  }

  private beginClose(sessionId: string): Promise<void> {
    const existing = this.closeOperations.get(sessionId);
    if (existing) return existing;
    const pane = this.panes.get(sessionId);
    if (!pane || !this.canCloseTarget(sessionId)) return Promise.resolve();

    this.closeErrors.delete(sessionId);
    this.delayedCloseIds.delete(sessionId);
    const operation = pane.close({ reap: true }).then(
      () => this.removeClosedPane(sessionId),
      (error: unknown) => {
        this.closeErrors.set(sessionId, error instanceof Error ? error.message : String(error));
        this.renderCloseState(sessionId);
        this.emitCommandState();
        throw error;
      },
    );
    const tracked = operation.finally(() => {
      if (this.closeOperations.get(sessionId) === tracked) this.closeOperations.delete(sessionId);
    });
    this.closeOperations.set(sessionId, tracked);
    this.renderCloseState(sessionId);
    this.refreshCloseButtons();
    this.emitCommandState();
    return tracked;
  }

  /**
   * Escape hatch for a pane whose observed close FAILED (unreachable host,
   * rejected auth, a channel that never acknowledges): remove it from the
   * workstation now and detach its backend best-effort WITHOUT reaping. Without
   * this, a pane on a dead host could never be closed. Only offered from the
   * close-error tile, after the user already confirmed the close.
   */
  forceClosePane(sessionId: string): void {
    const pane = this.panes.get(sessionId);
    if (!pane || this.paneStates.get(sessionId) !== "close-error") return;
    if (this.closeOperations.has(sessionId)) return;
    if (removing(this.layout, sessionId) === null) return;
    this.removeClosedPane(sessionId);
    void pane.dispose().catch(() => {});
  }

  private removeClosedPane(sessionId: string): void {
    const focusAfterClose =
      leafAfter(this.layout, sessionId) ?? leafBefore(this.layout, sessionId);
    const next = removing(this.layout, sessionId);
    if (next === null) return; // refuse to empty the tree
    this.layout = next;
    this.panes.delete(sessionId);
    this.attention.clear(sessionId);
    this.paneStates.delete(sessionId);
    this.closeErrors.delete(sessionId);
    this.delayedCloseIds.delete(sessionId);
    this.router.unregister(sessionId);
    this.leafEls.get(sessionId)?.remove();
    this.leafEls.delete(sessionId);
    if (this.zoomedId === sessionId) this.zoomedId = null;

    this.relayout();
    if (focusAfterClose !== null && contains(this.layout, focusAfterClose)) {
      this.router.focus(focusAfterClose);
    }
    const fallback = this.router.focusedSessionId;
    if (fallback !== null) this.panes.get(fallback)?.focus();
    this.persistNow();
    this.refreshCloseButtons();
    this.emitCommandState();
  }

  private updatePaneState(sessionId: string, state: PaneLifecycleState): void {
    // A force-removed pane still finishes its best-effort detach in the
    // background; its late state changes must not resurrect bookkeeping.
    if (!this.panes.has(sessionId)) return;
    this.paneStates.set(sessionId, state);
    if (state !== "closing") this.delayedCloseIds.delete(sessionId);
    this.renderCloseState(sessionId);
    this.refreshCloseButtons();
    this.emitCommandState();
  }

  private renderCloseState(sessionId: string): void {
    const container = this.leafEls.get(sessionId);
    if (!container) return;
    const state = this.paneStates.get(sessionId);
    container.classList.toggle("pane-closing", state === "closing");
    container.classList.toggle("pane-close-error", state === "close-error");
    container.querySelector<HTMLElement>(".pane-close-status")?.remove();
    if (state !== "closing" && state !== "close-error") return;

    const status = document.createElement("div");
    status.className = "pane-close-status";
    status.dataset.role = "pane-close-status";
    if (state === "closing") {
      status.textContent = this.delayedCloseIds.has(sessionId)
        ? "Close confirmation is delayed. The session is still closing."
        : "Closing…";
    } else {
      const message = document.createElement("span");
      message.textContent = `Close failed: ${this.closeErrors.get(sessionId) ?? "Unknown error"}`;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "app-dialog-button";
      retry.textContent = "Retry close";
      retry.addEventListener("click", () => void this.requestClosePane(sessionId).catch(() => {}));
      const force = document.createElement("button");
      force.type = "button";
      force.className = "app-dialog-button";
      force.textContent = "Close anyway";
      force.title = "Remove this pane without remote cleanup. A persistent tmux session may stay on the host.";
      force.addEventListener("click", () => this.forceClosePane(sessionId));
      status.append(message, retry, force);
    }
    container.appendChild(status);
  }

  private canCloseTarget(sessionId: string): boolean {
    if (!contains(this.layout, sessionId)) return false;
    if (this.paneStates.get(sessionId) === "closing") return false;
    const remaining = leaves(this.layout).filter((id) => this.paneStates.get(id) !== "closing");
    return remaining.length > 1;
  }

  private refreshCloseButtons(): void {
    for (const [id, container] of this.leafEls) {
      const button = container.querySelector<HTMLButtonElement>(".pane-close");
      if (!button) continue;
      const isActive = contains(this.layout, id);
      const disabled = !isActive || !this.canCloseTarget(id);
      button.disabled = disabled;
      button.title = disabled ? this.closeDisabledReason(id) : "Close pane";
    }
  }

  private closeDisabledReason(sessionId: string): string {
    if (!contains(this.layout, sessionId)) return "Pane is not in the active project";
    if (this.paneStates.get(sessionId) === "closing") return "Pane is already closing";
    return "Keep at least one pane open";
  }

  private emitCommandState(): void {
    const snapshot = this.commandState;
    for (const listener of this.commandStateListeners) listener(snapshot);
  }

  // MARK: - Public commands (shared by the toolbar + the keyboard chords)

  /** Split the focused pane side-by-side (≙ Ctrl+Alt+D). */
  splitHorizontal(): void {
    this.split(this.router.focusedSessionId, "horizontal");
  }

  /** Split the focused pane stacked (≙ Ctrl+Alt+S). */
  splitVertical(): void {
    this.split(this.router.focusedSessionId, "vertical");
  }

  /** Open a brand-new pane by splitting the focused one along its long axis
   *  (auto-orientation — the same default a chord-less split would pick). When
   *  there is no focused pane yet (empty workstation), seed the first leaf. */
  newPane(): void {
    const focused = this.router.focusedSessionId;
    if (focused === null) {
      this.seedFirstPane(this.makeSpawnConfig());
      return;
    }
    this.split(focused, undefined);
  }

  closePane(): Promise<void> {
    const target = this.router.focusedSessionId;
    return target === null ? Promise.resolve() : this.requestClosePane(target);
  }

  /** Toggle zoom on the focused pane (≙ Ctrl+Alt+Z). */
  zoom(): void {
    this.toggleZoom(this.router.focusedSessionId);
  }

  /** Copy the focused pane's current selection to the clipboard (≙
   *  Ctrl+Shift+C). Delegates to `Pane.copySelection()`; `false` when there is
   *  no focused pane or nothing selected. */
  copyFocusedSelection(): Promise<boolean> {
    const pane = this.paneFor(this.router.focusedSessionId);
    if (!pane) return Promise.resolve(false);
    return pane.copySelection(true);
  }

  /** Paste the clipboard into the focused pane (≙ Ctrl+Shift+V). Delegates to
   *  `Pane.pasteFromClipboard()`; returns the number of lines pasted (0 when
   *  there is no focused pane or the clipboard is empty). */
  pasteIntoFocused(): Promise<number> {
    const pane = this.paneFor(this.router.focusedSessionId);
    if (!pane) return Promise.resolve(0);
    return pane.pasteFromClipboard();
  }

  /** Seed the very first leaf into an empty workstation (no focused pane yet). */
  private seedFirstPane(spawn: SpawnConfig, id: string = newSessionId()): string {
    this.layout = leaf(id);
    this.adoptPane(id, spawn);
    this.zoomedId = null;
    this.relayout();
    this.router.focus(id);
    this.panes.get(id)?.focus();
    this.persistNow();
    return id;
  }

  private adjustFont(direction: number): void {
    this.setFont(this.fontSize + direction);
  }

  private setFont(size: number): void {
    const clamped = Math.min(Math.max(Math.round(size), FONT_MIN), FONT_MAX);
    if (clamped === this.fontSize) return;
    this.fontSize = clamped;
    for (const pane of this.panes.values()) pane.setFontSize(clamped);
    this.relayout();
    this.persistNow();
  }

  /** Apply a terminal font-family override to every pane, live (null = the
   *  default stack). Persistence is the CALLER's job (the toolbar picker writes
   *  `catalog.terminal_font` through the CatalogStore) — this only drives the
   *  panes, mirroring how setFont drives sizes. */
  setFontFamily(family: string | null): void {
    this.fontFamily = family;
    for (const pane of this.panes.values()) pane.setFontFamily(family);
  }

  /** Fan out the WebGL renderer toggle to every live pane, live (false = DOM
   *  renderer). Remembers the value so any NEW pane (adoptPane) is created
   *  with it already applied — mirrors setFontFamily/fontSize exactly.
   *  Persistence, if any, is the CALLER's job. */
  setWebglEnabled(enabled: boolean): void {
    this.webglEnabled = enabled;
    for (const pane of this.panes.values()) pane.setWebglEnabled(enabled);
  }

  /** True once repeated GPU context losses have pinned the app to the DOM
   *  renderer for the rest of the session, making `setWebglEnabled(true)` a
   *  no-op. The toolbar reads this so it never shows a state the app will not
   *  honour. */
  get webglLatched(): boolean {
    return isWebglLatched();
  }

  // MARK: - ToDo drop (pointer-drag from the sidebar)

  /** The live pane element under a screen point, or null. The drag ghost is
   *  pointer-events:none, so elementFromPoint sees through it. */
  private paneElAt(x: number, y: number): HTMLElement | null {
    const hit = document.elementFromPoint(x, y);
    return hit instanceof Element ? hit.closest<HTMLElement>(".pane") : null;
  }

  /** Highlight the pane under (x, y) as the live drop target (clears others). */
  highlightPaneAt(x: number, y: number): void {
    const target = this.paneElAt(x, y);
    for (const el of this.leafEls.values()) {
      el.classList.toggle("drag-over", el === target);
    }
  }

  /** Clear every drop-target highlight (drag cancelled / released off-pane). */
  clearPaneHighlight(): void {
    for (const el of this.leafEls.values()) el.classList.remove("drag-over");
  }

  /**
   * Drop a ToDo at screen coordinates: TYPE its text at that pane's prompt (no
   * Enter — type-only, never auto-runs) and PIN it at the pane top. This
   * replaces the old per-pane HTML5 drop handlers: the webview's native DnD
   * pipeline proved unreliable in the packaged app (drops never fired on
   * Windows), so the sidebar drives a pointer drag and hands us the release
   * point instead. Returns false when no live pane is under the point.
   */
  dropTodoAt(x: number, y: number, todo: { id: string; text: string }): boolean {
    this.clearPaneHighlight();
    const el = this.paneElAt(x, y);
    const sessionId = el?.dataset.sessionId;
    const pane = sessionId ? this.panes.get(sessionId) : undefined;
    if (!sessionId || !pane) return false;
    pane.insertText(todo.text);
    pane.pinTodo(todo.id, todo.text); // persistent pin at the pane top
    this.router.focus(sessionId);
    return true;
  }

  // MARK: - Persistence

  private persistNow(): void {
    if (this.activeProjectId === null) return;
    this.persist(
      this.activeProjectId,
      this.layout,
      this.router.focusedSessionId,
      this.fontSize,
    );
  }

  /**
   * Mount the workstation: adopt a pane for every leaf in the layout, set the
   * font size, render the tiling, then focus the restored pane (or the first
   * leaf as a fallback). Handles both a fresh single-leaf launch and a restored
   * multi-leaf arrangement. Call exactly once after construction.
   *
   * `projectId` (F1) is the launch project whose layout we just mounted: we
   * register it as the active project and seed its arrangement, so the FIRST
   * `switchToProject` correctly snapshots + persists project[0] before swapping.
   */
  mount(projectId: string, focusedId: string | null, fontSize: number): void {
    this.fontSize = Math.min(Math.max(Math.round(fontSize), FONT_MIN), FONT_MAX);
    this.ensurePanesForLayout();
    for (const pane of this.panes.values()) pane.setFontSize(this.fontSize);
    this.relayout();

    const restore =
      focusedId !== null && contains(this.layout, focusedId) ? focusedId : leaves(this.layout)[0];
    if (restore) {
      this.router.focus(restore);
      this.panes.get(restore)?.focus();
    }

    // F1: seed the launch project's arrangement so it is a first-class member of
    // the per-project map (its leaf divs are the initial visible set).
    this.activeProjectId = projectId;
    this.arrangements.set(projectId, {
      layout: this.layout,
      focusedId: this.router.focusedSessionId,
      zoomedId: this.zoomedId,
      leafIds: new Set(leaves(this.layout)),
    });
    this.refreshCloseButtons();
    this.emitCommandState();
  }

  /**
   * Make `project` the visible project (F1, Approach B). Keeps every project's
   * panes mounted and only swaps which set of leaf tiles is shown — it NEVER
   * disposes a pane on switch, so live local PTYs and SSH/tmux sessions survive
   * an A→B→A round-trip (the view-identity rule). `spawnFor` builds the spawn
   * config for any NEW pane this project needs (the project's connection).
   */
  switchToProject(project: Project, spawnFor: () => SpawnConfig): void {
    // (1) Re-selecting the active project just refocuses it — NO new pane. This
    // is the core fix for "clicking a project always spawns a NEW session".
    if (project.id === this.activeProjectId) {
      const arr = this.arrangements.get(project.id);
      const focus = arr?.focusedId ?? leaves(this.layout)[0] ?? null;
      if (focus) {
        this.router.focus(focus);
        this.panes.get(focus)?.focus();
      }
      this.onActiveProjectChange?.(project);
      this.refreshCloseButtons();
      this.emitCommandState();
      return;
    }

    // (2) Snapshot the outgoing project's live state, then persist it.
    if (this.activeProjectId !== null) {
      const outgoing = this.arrangements.get(this.activeProjectId);
      if (outgoing) {
        outgoing.layout = this.layout;
        outgoing.focusedId = this.router.focusedSessionId;
        outgoing.zoomedId = this.zoomedId;
        // Resync leafIds from the LIVE layout: it drifts whenever the user splits
        // or opens a pane while this project is active (only the incoming project's
        // leafIds is recomputed in step 5). Without this, the hide loop below misses
        // those split-added panes → they stay display:block and OVERLAP the next
        // project. (Also keeps deleteProject's teardown from leaking them.)
        outgoing.leafIds = new Set(leaves(this.layout));
      }
      this.persistNow();

      // (3) Hide the outgoing project's tiles (display:none — NEVER dispose).
      if (outgoing) {
        for (const id of outgoing.leafIds) {
          const el = this.leafEls.get(id);
          if (el) el.style.display = "none";
        }
      }
      this.zoomedId = null;
    }

    // (4) Resolve the target arrangement; create + store one on first visit.
    let arr = this.arrangements.get(project.id);
    if (!arr) {
      const { layout, focusedId } = arrangementForProject(project, newSessionId);
      arr = {
        layout,
        focusedId,
        zoomedId: null,
        leafIds: new Set(leaves(layout)),
      };
      this.arrangements.set(project.id, arr);
    }

    // (5) Adopt panes for any of the target's leaves not already in the pool
    // (adoptPane early-returns on a live id — reused panes are NOT respawned, so
    // no reconnect). Refresh the arrangement's owned-leaf set.
    this.layout = arr.layout;
    this.activeProjectId = project.id;
    for (const id of leaves(this.layout)) {
      if (!this.panes.has(id)) this.adoptPane(id, spawnFor());
    }
    arr.leafIds = new Set(leaves(this.layout));

    // (6) Restore zoom + lay out (relayout iterates only this.layout's tiles, so
    // hidden background leaves from other projects stay hidden).
    this.zoomedId = arr.zoomedId;
    this.relayout();

    // (7) Focus the project's focused (or first) pane.
    const focus = arr.focusedId ?? leaves(this.layout)[0] ?? null;
    if (focus) {
      this.router.focus(focus);
      this.panes.get(focus)?.focus();
    }

    // (8) Persist the incoming project so a freshly-created arrangement/sessions
    // are durable immediately, and notify chrome of the new active project.
    this.persistNow();
    this.onActiveProjectChange?.(project);
    this.refreshCloseButtons();
    this.emitCommandState();
  }

  /**
   * Tear down an ENTIRE project's arrangement: dispose every pane it owns with
   * `{ reap: true }` (an explicit delete → close the channel AND destroy each
   * server-side tmux session), remove the leaf divs, unregister from the router,
   * and drop the arrangement. When deleting the ACTIVE
   * project, `fallback` MUST be provided so a surviving project is mounted FIRST
   * (keeping `this.layout` non-null); `fallback` is null for a NON-active deletion
   * or the last-project case. A never-opened project (no arrangement) is a no-op.
   */
  deleteProject(
    projectId: string,
    fallback: { project: Project; spawnFor: () => SpawnConfig } | null,
    options: { force?: boolean } = {},
  ): Promise<void> {
    const existing = this.projectDeleteOperations.get(projectId);
    if (existing) return existing;
    const operation = this.performProjectDelete(projectId, fallback, options.force ?? false);
    const tracked = operation.finally(() => {
      if (this.projectDeleteOperations.get(projectId) === tracked) {
        this.projectDeleteOperations.delete(projectId);
      }
    });
    this.projectDeleteOperations.set(projectId, tracked);
    return tracked;
  }

  private async performProjectDelete(
    projectId: string,
    fallback: { project: Project; spawnFor: () => SpawnConfig } | null,
    force: boolean,
  ): Promise<void> {
    const isActive = projectId === this.activeProjectId;
    const arr = this.arrangements.get(projectId);
    const targetIds = new Set(isActive ? leaves(this.layout) : (arr?.leafIds ?? []));
    const allowActiveWithoutFallback = isActive && fallback === null;

    // (A) Deleting the ACTIVE project: switch to the surviving fallback FIRST so
    // this.layout/activeProjectId re-point at it and the deleted project's tiles
    // are hidden — switch-first-then-dispose keeps this.layout non-null through
    // teardown (disposing first would leave it pointing at the deleted tree).
    if (isActive && fallback !== null) {
      this.switchToProject(fallback.project, fallback.spawnFor);
    }

    // (B,C) Nuke the deleted project's whole tree directly (NOT via removing()/
    // removePane — we drop every leaf it owns, not collapse a sibling).
    if (arr) {
      // A forced delete ("Delete anyway", offered only after an observed delete
      // failed) does not wait on remote cleanup again: on an unreachable host each
      // close + reap would block for its full timeout before anything is removed.
      const targets = force ? [] : [...targetIds].map((id) => {
        const pane = this.panes.get(id);
        if (!pane) {
          return Promise.reject(new ProjectDeleteStateError(
            `Pane ${id} is unavailable. The project was kept; retry deletion.`,
          ));
        }
        return pane.close({ reap: true });
      });
      const results = await Promise.allSettled(targets);
      const failed = results.find((result) => result.status === "rejected");
      if (failed?.status === "rejected" && !force) {
        if (failed.reason instanceof Error) throw failed.reason;
        throw new ProjectDeleteStateError(String(failed.reason));
      }

      const current = this.arrangements.get(projectId);
      const currentIds = new Set(
        this.activeProjectId === projectId ? leaves(this.layout) : (current?.leafIds ?? []),
      );
      const targetSetChanged = current !== arr || currentIds.size !== targetIds.size ||
        [...currentIds].some((id) => !targetIds.has(id));
      if (!force &&
          (targetSetChanged || (this.activeProjectId === projectId && !allowActiveWithoutFallback))) {
        throw new ProjectDeleteStateError(
          "The project changed while deletion was running. It was kept; retry to close the current panes.",
        );
      }

      // A forced delete (the user chose "Delete anyway" after a failed reap)
      // drops every pane the project owns NOW — including ones added in flight —
      // and detaches any that did not close cleanly, best-effort, without reaping.
      const removeIds = force ? new Set([...targetIds, ...currentIds]) : targetIds;
      for (const id of removeIds) {
        const pane = this.panes.get(id);
        this.panes.delete(id);
        this.attention.clear(id);
        if (force && pane && pane.state !== "exited") void pane.dispose().catch(() => {});
        this.paneStates.delete(id);
        this.closeErrors.delete(id);
        this.delayedCloseIds.delete(id);
        this.router.unregister(id);
        this.leafEls.get(id)?.remove();
        this.leafEls.delete(id);
        if (this.zoomedId === id) this.zoomedId = null;
      }
      this.arrangements.delete(projectId);
    }

    // (D) Last-project signal (active deletion with no surviving fallback): clear
    // the active id so a stray persistNow no-ops. The workstation does NOT create
    // a project or touch the catalog — the sidebar handles Policy B by creating +
    // switching a fresh project immediately after.
    if (isActive && fallback === null) {
      this.activeProjectId = null;
    }
    this.refreshCloseButtons();
    this.emitCommandState();
  }

  /** Look up the live pane for a session id (read-only; used by the file panel
   *  to read the focused pane's spawn config). Returns null when not adopted. */
  paneFor(sessionId: string | null): Pane | null {
    if (sessionId === null) return null;
    return this.panes.get(sessionId) ?? null;
  }

  /** Remove a pinned ToDo from EVERY pane (called by the sidebar when a ToDo is
   *  marked done or deleted, so its pinned chip disappears wherever it was dropped). */
  unpinTodoEverywhere(todoId: string): void {
    for (const pane of this.panes.values()) pane.unpinTodo(todoId);
  }

  get currentLayout(): PaneLayout {
    return this.layout;
  }

  get currentFontSize(): number {
    return this.fontSize;
  }

  get commandState(): WorkstationCommandState {
    const focusedId = this.router.focusedSessionId;
    const disabledReason =
      focusedId === null
        ? "No pane is focused"
        : this.canCloseTarget(focusedId)
          ? null
          : this.closeDisabledReason(focusedId);
    return {
      canClose: disabledReason === null,
      disabledReason,
      focusedId,
      isZoomed: focusedId !== null && this.zoomedId === focusedId,
      paneStates: Object.freeze(Object.fromEntries(this.paneStates)),
    };
  }

  subscribeCommandState(listener: (state: WorkstationCommandState) => void): () => void {
    this.commandStateListeners.add(listener);
    listener(this.commandState);
    return () => this.commandStateListeners.delete(listener);
  }

  dispose(): void {
    this.disposeShortcuts?.();
    this.disposeShortcuts = null;
    this.resizeObserver.disconnect();
    for (const pane of this.panes.values()) void pane.dispose();
    this.panes.clear();
    this.paneStates.clear();
    this.commandStateListeners.clear();
  }
}

// MARK: - Catalog bootstrap (load on launch / save on change)

/**
 * Build the initial layout from a saved catalog, or a fresh single-leaf layout.
 * Returns the layout, the restored focused id, font size, and the session
 * records to seed the catalog round-trip. A fresh launch (no catalog / empty)
 * yields one local pane.
 */
export interface BootstrapResult {
  layout: PaneLayout;
  focusedId: string | null;
  fontSize: number;
  catalog: Catalog;
  /** The project whose layout we restored (or a fresh default one). */
  project: Project;
}

export async function bootstrapCatalog(): Promise<BootstrapResult> {
  const catalog = await loadCatalog();

  const project = startupProject(catalog);
  const fontSize = startupFontSize(catalog, FONT_DEFAULT, FONT_MIN, FONT_MAX);
  if (project && project.pane_layout) {
    try {
      const layout = fromJSON(project.pane_layout);
      const ids = leaves(layout);
      const focusedId =
        project.focused_session_id && ids.includes(project.focused_session_id)
          ? project.focused_session_id
          : ids[0] ?? null;
      return { layout, focusedId, fontSize, catalog, project };
    } catch (err) {
      console.warn("saved pane_layout malformed; starting fresh:", err);
    }
  }

  // Fresh launch: one local pane.
  const rootId = newSessionId();
  const layout = leaf(rootId);
  const freshProject: Project = project ?? freshLocalProject();
  return {
    layout,
    focusedId: rootId,
    fontSize,
    catalog: {
      ...catalog,
      // All-archived (or empty) catalogs gain one fresh local project so the
      // workstation always has a usable terminal.
      projects: catalog.projects.some((p) => p.archived !== true)
        ? catalog.projects
        : [...catalog.projects, freshProject],
    },
    project: freshProject,
  };
}

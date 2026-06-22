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
  toJSON,
  fromJSON,
} from "./layout/paneLayout";
import { Pane, SpawnConfig, FONT_MIN, FONT_MAX, FONT_DEFAULT } from "./term/pane";
import { PaneRouter } from "./router";
import { installShortcuts, ChordAction } from "./shortcuts";
import { loadCatalog, saveCatalog, Catalog, Project, SessionRecord } from "./ipc";

/** Gap (points) between tiled panes; also the divider hit/visual band width. */
const SPACING = 6;

/** Generate a fresh frontend session id (matches the Rust Uuid leaf shape). */
function newSessionId(): string {
  return crypto.randomUUID();
}

interface WorkstationDeps {
  root: HTMLElement;
  router: PaneRouter;
  /** How a NEW pane (split) is spawned. Defaults to the local shell. */
  makeSpawnConfig: () => SpawnConfig;
  /** Persist the current arrangement. Debounced by the caller if desired. */
  persist: (layout: PaneLayout, focusedId: string | null, fontSize: number) => void;
}

/** Public chord-equivalent commands the toolbar buttons route through (so the
 *  visible toolbar and the Ctrl+Alt chords share ONE code path). */
export interface WorkstationCommands {
  splitHorizontal(): void;
  splitVertical(): void;
  newPane(): void;
  closePane(): void;
  zoom(): void;
}

export class Workstation {
  private readonly root: HTMLElement;
  private readonly router: PaneRouter;
  private readonly makeSpawnConfig: () => SpawnConfig;
  private readonly persist: WorkstationDeps["persist"];

  private layout: PaneLayout;
  private readonly panes = new Map<string, Pane>();
  /** Stable leaf containers keyed by session id (never recreated on re-layout). */
  private readonly leafEls = new Map<string, HTMLElement>();
  private readonly dividerEls: HTMLElement[] = [];
  /** Transiently zoomed pane (full bounds, siblings keep rects, no reconnect). */
  private zoomedId: string | null = null;
  private fontSize = FONT_DEFAULT;
  private lastTiles: Tile[] = [];
  private disposeShortcuts: (() => void) | null = null;

  constructor(deps: WorkstationDeps, initialLayout: PaneLayout) {
    this.root = deps.root;
    this.router = deps.router;
    this.makeSpawnConfig = deps.makeSpawnConfig;
    this.persist = deps.persist;
    this.layout = initialLayout;
    this.root.classList.add("workstation");

    this.router.onFocusChange((id) => {
      this.applyFocusStyles(id);
      this.persistNow();
    });

    this.disposeShortcuts = installShortcuts((action) => this.handleChord(action));

    window.addEventListener("resize", () => this.relayout());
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

    const pane = new Pane(sessionId, el, spawn, {
      onRequestFocus: (id) => this.router.focus(id),
    });
    pane.setFontSize(this.fontSize);
    this.panes.set(sessionId, pane);

    // Per-pane close control (✕). Created ONCE on the stable leaf container
    // (appended AFTER `new Pane` so xterm's `open()` already populated the
    // container) and never recreated on relayout, so the live xterm/WebGL is
    // never disturbed. Clicking it closes THIS pane immediately — the SAME
    // removePane teardown as the toolbar/chord "Close pane", but with no confirm.
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "pane-close";
    closeBtn.textContent = "✕";
    closeBtn.title = "Close pane";
    closeBtn.addEventListener("mousedown", (e) => {
      // Don't let the leaf's mousedown-focus handler steal the click.
      e.stopPropagation();
    });
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.closePaneById(sessionId, { confirm: false });
    });
    el.appendChild(closeBtn);

    this.router.register(sessionId, {
      title: "Session",
      sink: (bytes) => pane.send(bytes),
    });

    void pane.start();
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
      el.setPointerCapture(downEvent.pointerId);
      const startPos = handle.axis === "horizontal" ? downEvent.clientX : downEvent.clientY;
      const startFirstSpan = handle.firstSpan;

      const onMove = (moveEvent: PointerEvent) => {
        const pos = handle.axis === "horizontal" ? moveEvent.clientX : moveEvent.clientY;
        const delta = pos - startPos;
        const fraction = (startFirstSpan + delta) / handle.totalSpan;
        this.layout = updatingFraction(this.layout, handle.path, fraction);
        this.relayout();
      };
      const onUp = (upEvent: PointerEvent) => {
        el.releasePointerCapture(upEvent.pointerId);
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerup", onUp);
        this.persistNow();
      };
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerup", onUp);
    };
    el.addEventListener("pointerdown", onPointerDown);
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
    this.adoptPane(newId, spawn ?? this.makeSpawnConfig());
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
  }

  /**
   * Close a pane by id. The toolbar/chord "Close pane" path calls this with
   * `confirm: true` (the existing window.confirm gate); the per-pane X calls it
   * with `confirm: false` to close immediately. Either way it routes through the
   * SAME removePane teardown (which reaps the backend/tmux session on explicit
   * close). Refuses to close the last remaining pane.
   */
  private closePaneById(sessionId: string | null, options: { confirm: boolean }): void {
    if (sessionId === null) return;
    if (leaves(this.layout).length <= 1) {
      // Never close the last pane (would leave an empty workstation).
      return;
    }
    if (options.confirm) {
      const ok = window.confirm("Close this pane? The session will be terminated.");
      if (!ok) return;
    }
    this.removePane(sessionId);
  }

  private removePane(sessionId: string): void {
    const next = removing(this.layout, sessionId);
    if (next === null) return; // refuse to empty the tree
    this.layout = next;

    // Tear down the live pane + its stable container.
    const pane = this.panes.get(sessionId);
    pane?.dispose();
    this.panes.delete(sessionId);
    this.router.unregister(sessionId);
    this.leafEls.get(sessionId)?.remove();
    this.leafEls.delete(sessionId);
    if (this.zoomedId === sessionId) this.zoomedId = null;

    this.relayout();
    const fallback = this.router.focusedSessionId;
    if (fallback !== null) this.panes.get(fallback)?.focus();
    this.persistNow();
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

  /** Close the focused pane (with the same confirm prompt as Ctrl+Alt+W). */
  closePane(): void {
    this.closePaneById(this.router.focusedSessionId, { confirm: true });
  }

  /** Toggle zoom on the focused pane (≙ Ctrl+Alt+Z). */
  zoom(): void {
    this.toggleZoom(this.router.focusedSessionId);
  }

  /**
   * Open a session in the workstation with an explicit spawn config (used by
   * the sidebar's "Local shell" / SSH connect). Splits the focused pane when
   * one exists, otherwise seeds the first leaf. Returns the new session id.
   */
  openSession(spawn: SpawnConfig): string {
    const focused = this.router.focusedSessionId;
    if (focused === null) {
      return this.seedFirstPane(spawn);
    }
    // `focused` is non-null here, so `split` always returns the new id.
    return this.split(focused, undefined, spawn) ?? this.seedFirstPane(spawn);
  }

  /**
   * Focus an already-live session by id, or open it (with `spawn`) if it is not
   * yet adopted (e.g. selecting a persisted session whose pane is not mounted).
   */
  focusOrOpenSession(sessionId: string, spawn: SpawnConfig): void {
    if (this.panes.has(sessionId)) {
      if (this.zoomedId !== null && this.zoomedId !== sessionId) {
        this.zoomedId = null;
        this.relayout();
      }
      this.router.focus(sessionId);
      this.panes.get(sessionId)?.focus();
      return;
    }
    const focused = this.router.focusedSessionId;
    if (focused === null) {
      this.seedFirstPane(spawn, sessionId);
      return;
    }
    this.layout = splitting(this.layout, focused, "horizontal", sessionId);
    this.adoptPane(sessionId, spawn);
    this.zoomedId = null;
    this.relayout();
    this.router.focus(sessionId);
    this.panes.get(sessionId)?.focus();
    this.persistNow();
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

  // MARK: - Persistence

  private persistNow(): void {
    this.persist(this.layout, this.router.focusedSessionId, this.fontSize);
  }

  /**
   * Mount the workstation: adopt a pane for every leaf in the layout, set the
   * font size, render the tiling, then focus the restored pane (or the first
   * leaf as a fallback). Handles both a fresh single-leaf launch and a restored
   * multi-leaf arrangement. Call exactly once after construction.
   */
  mount(focusedId: string | null, fontSize: number): void {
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
  }

  /** Look up the live pane for a session id (read-only; used by the file panel
   *  to read the focused pane's spawn config). Returns null when not adopted. */
  paneFor(sessionId: string | null): Pane | null {
    if (sessionId === null) return null;
    return this.panes.get(sessionId) ?? null;
  }

  get currentLayout(): PaneLayout {
    return this.layout;
  }

  get currentFontSize(): number {
    return this.fontSize;
  }

  dispose(): void {
    this.disposeShortcuts?.();
    this.disposeShortcuts = null;
    for (const pane of this.panes.values()) pane.dispose();
    this.panes.clear();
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
  let catalog: Catalog = { projects: [] };
  try {
    catalog = await loadCatalog();
  } catch (err) {
    // Backend not present yet (untyped invoke) or no catalog — start fresh.
    console.warn("load_catalog failed; starting with a fresh local pane:", err);
  }

  const project = catalog.projects[0];
  if (project && project.pane_layout) {
    try {
      const layout = fromJSON(project.pane_layout);
      const ids = leaves(layout);
      const focusedId =
        project.focused_session_id && ids.includes(project.focused_session_id)
          ? project.focused_session_id
          : ids[0] ?? null;
      return { layout, focusedId, fontSize: FONT_DEFAULT, catalog, project };
    } catch (err) {
      console.warn("saved pane_layout malformed; starting fresh:", err);
    }
  }

  // Fresh launch: one local pane.
  const rootId = newSessionId();
  const layout = leaf(rootId);
  const freshProject: Project = project ?? {
    id: crypto.randomUUID(),
    name: "Local",
    host: "",
    port: 0,
    username: "",
    root_directory: "",
    sessions: [],
    pane_layout: null,
    focused_session_id: null,
  };
  return {
    layout,
    focusedId: rootId,
    fontSize: FONT_DEFAULT,
    catalog: { projects: catalog.projects.length > 0 ? catalog.projects : [freshProject] },
    project: freshProject,
  };
}

/**
 * Persist the current layout + focused pane back into the catalog's first
 * project and save. Best-effort: a missing backend just logs. The session
 * records are reconciled to the layout's current leaves so they round-trip.
 */
export async function persistCatalog(
  catalog: Catalog,
  project: Project,
  layout: PaneLayout,
  focusedId: string | null,
): Promise<void> {
  const ids = leaves(layout);
  const byId = new Map(project.sessions.map((s) => [s.id, s]));
  const sessions: SessionRecord[] = ids.map((id, index) => {
    const existing = byId.get(id);
    return (
      existing ?? {
        id,
        title: "Session",
        tmux_id: id,
        order: index,
      }
    );
  });

  const updatedProject: Project = {
    ...project,
    sessions,
    pane_layout: toJSON(layout),
    focused_session_id: focusedId,
  };
  const updatedCatalog: Catalog = {
    projects: catalog.projects.map((p) => (p.id === project.id ? updatedProject : p)),
  };
  if (!updatedCatalog.projects.some((p) => p.id === project.id)) {
    updatedCatalog.projects.push(updatedProject);
  }

  try {
    await saveCatalog(updatedCatalog);
  } catch (err) {
    console.warn("save_catalog failed (backend not present?):", err);
  }
}

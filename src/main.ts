import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { PaneRouter } from "./router";
import { PaneLayout, leaves } from "./layout/paneLayout";
import { Workstation, bootstrapCatalog } from "./workstation";
import type { SpawnConfig, SshSpawnParams } from "./term/pane";
import { mountToolbar } from "./ui/toolbar";
import { Sidebar } from "./ui/sidebar";
import { CatalogStore, reconcileArrangementIntoProject } from "./ui/catalogStore";
import { clipboardWriteText } from "./ipc";
import { FilePanel, type FileContext } from "./filepanel/filePanel";
import { StatusBar } from "./ui/statusBar";
import { createRepaintScheduler } from "./ui/repaint";
import { mountMobileToolbar } from "./ui/mobileToolbar";
import { installMobileViewport } from "./ui/mobileViewport";

// Bootstrap the workstation UI shell (plan W9). The 3-region layout (LEFT
// sidebar | CENTER toolbar+tiling | RIGHT file-panel placeholder) renders from
// index.html; here we mount the sidebar, toolbar, and the existing pane tiling.
// The whole shell degrades gracefully without the Tauri backend: catalog
// load/save are no-ops in a plain browser, so the chrome still renders.
window.addEventListener("DOMContentLoaded", () => {
  void boot();
});

/** Wait for the bundled D2Coding faces (styles.css @font-face) before the first
 *  terminal opens. Raced against a 2s timeout so a missing or slow font can
 *  never block launch — the app then starts on the fallback family exactly as
 *  it did before bundling. */
async function fontsReadyGate(): Promise<void> {
  if (!("fonts" in document)) return;
  // load() REJECTS on a missing/corrupt font asset; swallow it (never let the
  // gate's own failure block boot — that is the exact failure it exists to absorb).
  const faces = Promise.all([
    document.fonts.load('13px "D2Coding"'),
    document.fonts.load('bold 13px "D2Coding"'),
  ])
    .then(() => undefined)
    .catch(() => undefined);
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 2000));
  await Promise.race([faces, timeout]);
}

async function boot(): Promise<void> {
  const center = document.getElementById("terminal");
  const toolbarEl = document.getElementById("toolbar");
  const sidebarEl = document.getElementById("sidebar");
  const filePanelEl = document.getElementById("file-panel");
  const statusBarEl = document.getElementById("status-bar");
  const shellEl = document.getElementById("shell");
  const sidebarToggle = document.getElementById("sidebar-toggle");
  const sidebarResizer = document.getElementById("sidebar-resizer");
  if (
    !center ||
    !toolbarEl ||
    !sidebarEl ||
    !filePanelEl ||
    !statusBarEl ||
    !shellEl ||
    !sidebarToggle ||
    !sidebarResizer
  )
    return;

  const statusBar = new StatusBar(statusBarEl);
  installMobileViewport(shellEl);

  // Load the catalog and the bundled terminal font together: xterm measures its
  // cell metrics when the first pane opens, so the D2Coding faces must be ready
  // by then (a late swap from a fallback family smudged glyphs).
  const [bootData] = await Promise.all([bootstrapCatalog(), fontsReadyGate()]);
  const { layout, focusedId, fontSize, catalog, project } = bootData;

  // ONE CatalogStore is the SINGLE SOURCE OF TRUTH for the catalog. Both the
  // workstation's persist path (below) and the Sidebar mutate THIS instance, so
  // project edits + pane-layout saves never diverge into last-writer-wins drops
  // (the old dual currentCatalog/currentProject mirror + a separate sidebar copy
  // is gone).
  const store = new CatalogStore(catalog, project.id);

  const router = new PaneRouter();

  // The active project id (F1): updated on every workstation project switch via
  // onActiveProjectChange below, and seeded from the launch project. A split /
  // toolbar "New pane" builds its spawn config from THIS project's live config.
  let activeProjectId = project.id;

  // Late-bound sidebar reference. makeSpawnConfig (passed into the Workstation
  // constructor below) is only INVOKED later — on a user split / "New pane",
  // well after boot — so it can safely resolve `sidebar` lazily even though the
  // Sidebar is constructed AFTER the Workstation.
  let sidebar: Sidebar;

  // New panes (from a split / toolbar "New pane") spawn with the ACTIVE
  // project's current config (fresh cwd + correct kind/shell), so a split of an
  // SSH project stays SSH (F2) and a local project's split keeps its shell —
  // and an edited working directory propagates to NEW panes (the bug fix).
  const makeSpawnConfig = (): SpawnConfig => sidebar.spawnConfigFor(activeProjectId);

  // The status bar's connection segment mirrors the sidebar's own local/ssh
  // rule (a project is local when kind === "local" or it has no host) so a local
  // project never mislabels itself "SSH".
  const displayKind = (p: { kind?: string | null; host?: string | null }): string =>
    p.kind === "local" || !p.host ? "local" : "ssh";

  // Persist a SPECIFIC project's arrangement (F1: the workstation is now
  // project-aware). The reconcile lives in the pure `reconcileArrangementIntoProject`
  // helper so the catalog single-source path and tests share it. The StatusBar
  // pane-count update (added by the status-bar work) is preserved here, adapted
  // to the per-call `layout`. (fontSize was never persisted to the catalog and
  // stays that way.)
  const persist = (
    projectId: string,
    nextLayout: PaneLayout,
    nextFocusedId: string | null,
    _fontSize: number,
  ): void => {
    store.mutateProject(projectId, (p) =>
      reconcileArrangementIntoProject(p, nextLayout, nextFocusedId),
    );
    statusBar.update({ paneCount: leaves(nextLayout).length });
  };

  const workstation = new Workstation(
    {
      root: center,
      router,
      makeSpawnConfig,
      persist,
      // Reflect the active project (name + kind) in the status bar on every
      // project switch (F1 makes the workstation project-aware), and track the
      // active project id so makeSpawnConfig (split / "New pane") targets it.
      onActiveProjectChange: (p) => {
        activeProjectId = p.id;
        statusBar.update({ projectName: p.name, connectionKind: displayKind(p) });
      },
    },
    layout,
  );

  // The visible toolbar routes through the SAME commands the chords use.
  mountToolbar(toolbarEl, workstation);
  if (center.parentElement) {
    const syncMobileKeys = mountMobileToolbar(center.parentElement, () =>
      workstation.paneFor(router.focusedSessionId),
    );
    let previousPaneId: string | null = null;
    router.onFocusChange((id) => {
      workstation.paneFor(previousPaneId)?.resetMobileModifiers();
      previousPaneId = id;
      syncMobileKeys();
    });
  }

  // The left sidebar drives projects + ToDos and asks the workstation to switch
  // projects. It SHARES the single CatalogStore above (selecting the restored
  // project). Assigned into the outer `sidebar` so makeSpawnConfig can resolve
  // it lazily (it only runs on a user split / "New pane", after this point).
  sidebar = new Sidebar(sidebarEl, store, workstation);

  // The RIGHT file/git panel tracks the focused pane. resolveContext maps a
  // focused session id → a FileTarget describing WHERE to run fs/git ops:
  //   • ssh   → the matched project's working dir (root_directory), as before;
  //   • wsl   → a local pane whose shell tag is "wsl" (Linux cwd);
  //   • local → any other local pane (native PowerShell/pwsh/cmd cwd).
  // It returns null only when there is no focused pane (empty state). cwd seeds the
  // in-panel browser, which then navigates on its own. The panel reads through the
  // graceful ipc.ts wrappers, so it still degrades to the empty state with no backend.
  const resolveContext = (sessionId: string | null): FileContext | null => {
    const pane = workstation.paneFor(sessionId);
    if (!pane) return null;
    // pane.config carries kind plus (ssh) for ssh panes and (cwd/shell) for local
    // panes at runtime (the sidebar spreads those extras into the spawn config).
    const spawn = pane.config as {
      kind?: "local" | "ssh";
      cwd?: string;
      shell?: string;
      ssh?: SshSpawnParams;
    };
    if (spawn.kind === "ssh" && spawn.ssh) {
      const ssh = spawn.ssh;
      const match = store.projects.find(
        (p) => p.host === ssh.host && p.username === ssh.username,
      );
      const base = match ?? store.selectedProject ?? project;
      const cwd = base.root_directory || spawn.cwd || "";
      return { target: { kind: "ssh", ssh, cwd } };
    }
    // Local pane: native or WSL, keyed by the shell tag.
    const cwd = spawn.cwd || (store.selectedProject ?? project).root_directory || "";
    if ((spawn.shell ?? "").toLowerCase() === "wsl") {
      return { target: { kind: "wsl", cwd } };
    }
    return { target: { kind: "local", cwd } };
  };
  const filePanel = new FilePanel(filePanelEl, { router, resolveContext });
  void filePanel; // retained by the focus subscription; no further calls needed

  // ── Shell-geometry repaint ────────────────────────────────────────────────
  // Every change to the shell's column geometry (sidebar collapse/expand, the
  // end of a resizer drag, the file-panel toggle) resizes every pane's xterm
  // canvas at once. Two things must then happen, in this order and one frame
  // AFTER the new geometry is committed:
  //   1. relayout() — re-fits every pane and rebuilds each glyph atlas
  //      (workstation.ts → pane.refit() → repaintAfterFit()). Already public;
  //      the ResizeObserver added on 2026-07-28 also calls it, so this is belt
  //      and braces rather than the sole trigger.
  //   2. a document-level compositor nudge — a one-frame identity transform on
  //      #shell. This is the part the ResizeObserver CANNOT do: the reported
  //      Windows symptom is the WHOLE window going black (toolbar and status bar
  //      included), which no amount of correct per-pane geometry explains. That
  //      is a WebView2 compositing failure, and forcing the document surface to
  //      re-composite is the cheapest available counter-measure.
  // The scheduler itself is pure and unit-tested (`src/ui/repaint.ts`): it
  // coalesces a drag's per-frame burst into one repaint per double-frame window
  // while still guaranteeing a final repaint against the settled geometry.
  // NOTE (honesty): step 2 is a HYPOTHESIS-driven mitigation. It cannot be
  // proven from macOS/Chromium, where this class of context loss does not occur.
  const scheduleShellRepaint = createRepaintScheduler(
    () => {
      workstation.relayout();
      // Identity transform: no visual movement, but it dirties #shell's layer
      // and forces the compositor to produce a fresh frame for the whole
      // surface. Cleared on the next frame so nothing is left promoted (#shell
      // is already the containing block for its absolutely-positioned children,
      // so this never changes anyone's layout).
      shellEl.style.transform = "translateZ(0)";
      window.requestAnimationFrame(() => {
        shellEl.style.transform = "";
      });
    },
    {
      requestAnimationFrame: (cb) => window.requestAnimationFrame(cb),
      now: () => performance.now(),
    },
  );

  // A toolbar toggle to show/hide the right panel (hidden by default). Flipping
  // the `<aside hidden>` attribute never touches the center tiling, so panes keep
  // their identity (no reconnect) — only the grid's third column collapses.
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "toolbar-button file-panel-toggle";
  toggle.textContent = "Files";
  const syncToggle = (): void => {
    const open = !filePanelEl.hidden;
    toggle.classList.toggle("active", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-controls", "file-panel");
    toggle.title = open ? "Hide files & git panel" : "Show files & git panel";
  };
  toggle.addEventListener("click", () => {
    filePanelEl.hidden = !filePanelEl.hidden;
    syncToggle();
    scheduleShellRepaint.schedule();
    if (!filePanelEl.hidden && window.matchMedia("(max-width: 1100px)").matches) {
      filePanelEl.focus();
    }
  });
  syncToggle();
  toolbarEl.append(toggle);
  const closeFiles = document.createElement("button");
  closeFiles.type = "button";
  closeFiles.className = "file-panel-refresh file-panel-close";
  closeFiles.textContent = "×";
  closeFiles.setAttribute("aria-label", "Close files panel");
  closeFiles.addEventListener("click", () => {
    filePanelEl.hidden = true;
    syncToggle();
    scheduleShellRepaint.schedule();
    toggle.focus();
  });
  filePanelEl.querySelector(".file-panel-header")?.append(closeFiles);

  // ── GPU rendering escape hatch ────────────────────────────────────────────
  // A user-flippable switch between the WebGL renderer (default) and xterm's DOM
  // renderer. It exists because the two GPU-side suspects in this codebase — the
  // Windows blackout above, and Hangul columns drifting at 125%/150% DPI where
  // the cell width is fractional — can be CONFIRMED OR RULED OUT in five seconds
  // by flipping it, with no new build and no round-trip to a developer. If the
  // symptom survives with GPU off, the cause is not the GPU path.
  // Built inline here, following the "Files" toggle and font select above, so
  // `src/ui/toolbar.ts` (the shared command surface) stays untouched.
  const gpuToggle = document.createElement("button");
  gpuToggle.type = "button";
  gpuToggle.className = "toolbar-button gpu-toggle";
  gpuToggle.textContent = "GPU";
  const syncGpuToggle = (): void => {
    const on = store.gpuRendering;
    // Reflect the app-wide LATCH, not just the stored preference. After repeated
    // context losses the app pins itself to the DOM renderer for the rest of the
    // session, and `setWebglEnabled(true)` becomes a no-op. A button that still
    // turned blue and claimed "rendering ON" would be lying at the exact moment
    // the user is testing whether the GPU is the cause — they would flip it, see
    // no change, and conclude the GPU is innocent.
    const latched = workstation.webglLatched;
    gpuToggle.disabled = latched;
    gpuToggle.classList.toggle("active", on && !latched);
    gpuToggle.setAttribute("aria-pressed", String(on && !latched));
    gpuToggle.title = latched
      ? "GPU rendering disabled for this session after repeated context losses — restart to retry"
      : on
        ? "WebGL terminal rendering ON — click to fall back to the DOM renderer"
        : "WebGL terminal rendering OFF (DOM renderer) — click to re-enable " +
          "(re-enabling rebuilds each terminal; a plain shell pane loses its scrollback)";
  };
  gpuToggle.addEventListener("click", () => {
    const next = !store.gpuRendering;
    store.setGpuRendering(next);
    syncGpuToggle();
    workstation.setWebglEnabled(next);
  });
  syncGpuToggle();
  toolbarEl.append(gpuToggle);

  // A shell-level toggle to collapse/expand the LEFT sidebar. Setting the
  // --sidebar-width custom property drives the #shell grid column (styles.css);
  // the toggle button's own label mirrors the current state. Persisted via the
  // CatalogStore so the choice survives a reload, mirroring the terminalFont
  // get/set pattern.
  //
  // COLLAPSE IS WIDTH-ZERO, NOT `hidden`/`display:none` (changed 2026-08-15).
  // The aside now keeps its box, its grid slot, and its compositing layer, and
  // merely shrinks to an invisible, un-hittable 0px column (`.collapsed`,
  // styles.css). `hidden` was the third distinct bug in this one toggle: it
  // dropped the FIRST grid child out of auto-placement (fixed 2026-08-03 by
  // pinning grid-column, which is still there as an independent second layer),
  // and it tears a region's box down and rebuilds it — the leading suspect for
  // the whole WebView2 window, toolbar and status bar included, going black.
  // aria-hidden carries the semantics that `hidden` used to.
  //
  // Tracks the user's chosen expanded width across a collapse/expand cycle
  // (dragging the resizer updates this so re-expanding doesn't snap back to
  // the 280px default). Not persisted across restarts, mirroring the file
  // panel's own width, which also resets to its CSS default each launch.
  let expandedSidebarWidth = 280;
  const compactLayout = window.matchMedia("(max-width: 760px)");
  let compactSidebarCollapsed = true;
  const isSidebarCollapsed = (): boolean =>
    compactLayout.matches ? compactSidebarCollapsed : store.sidebarCollapsed;
  const applySidebarCollapsed = (collapsed: boolean): void => {
    shellEl.classList.toggle("compact-layout", compactLayout.matches);
    shellEl.style.setProperty("--sidebar-width", collapsed ? "0px" : `${expandedSidebarWidth}px`);
    sidebarEl.classList.toggle("collapsed", collapsed);
    sidebarEl.setAttribute("aria-hidden", String(collapsed));
    sidebarEl.inert = collapsed;
    sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
    sidebarToggle.setAttribute("aria-controls", "sidebar");
    // The drag handle stays in the DOM but goes inert (pointer-events:none) —
    // same no-teardown rule as the aside itself.
    sidebarResizer.classList.toggle("collapsed", collapsed);
    sidebarToggle.textContent = collapsed ? "›" : "‹";
    sidebarToggle.title = collapsed ? "Expand sidebar" : "Collapse sidebar";
    sidebarToggle.setAttribute("aria-label", sidebarToggle.title);
    scheduleShellRepaint.schedule();
  };
  // The one path both the user's click and the debug stress loop below go
  // through, so what the repro exercises is exactly what the user does.
  const setSidebarCollapsed = (collapsed: boolean): void => {
    // Phone drawer state is transient. Folding or narrowing a desktop window
    // must not overwrite the user's saved desktop sidebar preference.
    if (compactLayout.matches) compactSidebarCollapsed = collapsed;
    else store.setSidebarCollapsed(collapsed);
    applySidebarCollapsed(collapsed);
  };
  applySidebarCollapsed(isSidebarCollapsed());
  compactLayout.addEventListener("change", () => {
    compactSidebarCollapsed = true;
    applySidebarCollapsed(isSidebarCollapsed());
  });
  sidebarToggle.addEventListener("click", () => {
    setSidebarCollapsed(!isSidebarCollapsed());
  });
  center.addEventListener("pointerdown", () => {
    if (compactLayout.matches && !compactSidebarCollapsed) setSidebarCollapsed(true);
  });

  // ── Debug: deterministic blackout repro ───────────────────────────────────
  // The Windows blackout is intermittent, which is why two previous fixes were
  // declared done without ever being disproven. This drives the exact user path
  // 20 times, one frame apart, so the user can PROVOKE it on demand and then hit
  // the ⇅ status-bar segment to capture the diagnostic dump — instead of waiting
  // for it to happen while holding a phone camera.
  // Opt-in only (`?debug` in the URL, or `localStorage["mvp:debug"] = "1"` which
  // survives the Tauri window having no address bar), so it is never UI clutter.
  let debugMode = new URLSearchParams(window.location.search).has("debug");
  if (!debugMode) {
    // localStorage throws outright under some embedded/privacy configurations.
    try {
      debugMode = window.localStorage.getItem("mvp:debug") === "1";
    } catch {
      debugMode = false;
    }
  }
  if (debugMode) {
    const stress = document.createElement("button");
    stress.type = "button";
    stress.className = "toolbar-button";
    stress.textContent = "collapse×20";
    stress.title =
      "Debug: collapse/expand the sidebar 20 times, one frame apart. If the window goes black, click ⇅ to copy diagnostics.";
    let running = false;
    stress.addEventListener("click", () => {
      if (running) return; // a second click must not interleave two loops
      running = true;
      let left = 20;
      const step = (): void => {
        if (left === 0) {
          stress.textContent = "collapse×20";
          running = false;
          return;
        }
        left -= 1;
        stress.textContent = `collapse×${left}`;
        setSidebarCollapsed(!store.sidebarCollapsed);
        window.requestAnimationFrame(step);
      };
      step();
    });
    toolbarEl.append(stress);
  }

  // Drag-to-resize the sidebar, mirroring FilePanel.installResizer's pointer
  // wiring. The sidebar is the LEFT-most column (not the right-most like the
  // file panel), so it grows as the pointer moves RIGHT; and its width lives
  // entirely in --sidebar-width on #shell (the grid column), not an inline
  // width on #sidebar itself.
  sidebarResizer.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarEl.getBoundingClientRect().width;
    const onMove = (m: PointerEvent): void => {
      const w = Math.max(200, Math.min(560, startW + (m.clientX - startX)));
      expandedSidebarWidth = w;
      shellEl.style.setProperty("--sidebar-width", `${w}px`);
    };
    const onEnd = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      // One repaint against the width the drag actually settled on. The
      // scheduler guarantees this final run even though the drag coalesced
      // everything before it.
      scheduleShellRepaint.schedule();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  });

  // Terminal font picker: curated monospace families, offered only when the OS
  // actually has them (document.fonts.check resolves system faces without any
  // loading); D2Coding always qualifies (bundled via @font-face). "Custom…"
  // prompts for any family name. Selecting applies to every pane immediately
  // and persists app-wide as catalog.terminal_font (D2Coding = the default →
  // stored as null so an untouched catalog stays byte-identical).
  const FONT_CHOICES = [
    "D2Coding",
    "SF Mono",
    "Menlo",
    "Monaco",
    "JetBrains Mono",
    "Fira Code",
    "Cascadia Code",
    "Consolas",
    "Nanum Gothic Coding",
    "Courier New",
  ];
  const fontSelect = document.createElement("select");
  fontSelect.className = "toolbar-font-select";
  fontSelect.title = "Terminal font";
  const availableFonts = FONT_CHOICES.filter(
    (f) => f === "D2Coding" || document.fonts.check(`12px "${f}"`),
  );
  for (const f of availableFonts) fontSelect.add(new Option(f, f));
  const customOption = new Option("Custom…", "__custom__");
  fontSelect.add(customOption);
  const savedFont = store.terminalFont;
  if (savedFont && !availableFonts.includes(savedFont)) {
    // A persisted custom family: surface it as a real option so the select
    // reflects the truth instead of silently snapping to the default.
    fontSelect.add(new Option(savedFont, savedFont), customOption);
  }
  fontSelect.value = savedFont ?? "D2Coding";
  fontSelect.addEventListener("change", () => {
    let family = fontSelect.value;
    if (family === "__custom__") {
      const typed = window
        .prompt("Terminal font family (a single family name, e.g. Menlo)", store.terminalFont ?? "")
        ?.trim();
      if (!typed) {
        fontSelect.value = store.terminalFont ?? "D2Coding"; // cancelled — restore
        return;
      }
      family = typed;
      if (!Array.from(fontSelect.options).some((o) => o.value === family)) {
        fontSelect.add(new Option(family, family), customOption);
      }
      fontSelect.value = family;
    }
    const override = family === "D2Coding" ? null : family;
    store.setTerminalFont(override);
    workstation.setFontFamily(override);
  });
  toolbarEl.append(fontSelect);

  // The persisted GPU-rendering choice must be applied BEFORE mount, unlike the
  // font below. mount() constructs a Pane per restored leaf, and the renderer is
  // chosen at construction — setting it afterwards would make every pane acquire
  // a WebGL context and destroy it a moment later, on every launch. For a user
  // who turned GPU rendering off *because* the window blanks, that churn is the
  // one thing the setting exists to avoid.
  workstation.setWebglEnabled(store.gpuRendering);

  // Mount adopts a pane per leaf, renders the tiling, focuses the restored pane
  // (or the sole pane on a fresh launch), and seeds the launch project's active
  // arrangement (F1) so the first project switch correctly persists project[0].
  workstation.mount(project.id, focusedId, fontSize);

  // The font, by contrast, is applied AFTER mount: it only re-measures and
  // repaints, so reaching the panes mount just adopted is enough.
  if (savedFont) workstation.setFontFamily(savedFont);

  // Populate status bar with the launch project's initial state (mount() does
  // not fire onActiveProjectChange — the caller seeds it here).
  statusBar.update({
    projectName: project.name,
    connectionKind: displayKind(project),
    paneCount: leaves(workstation.currentLayout).length,
  });

  // Update connection kind whenever the focused pane changes (the kind comes
  // from the pane's spawn config, which we read via workstation.paneFor).
  let focusedPaneId: string | null = null;
  router.onFocusChange((id) => {
    focusedPaneId = id;
    const pane = workstation.paneFor(id);
    const kind = pane?.config.kind ?? null;
    statusBar.update({ connectionKind: kind });
  });

  // Diagnostics segment: the focused pane's cumulative I/O (typed→backend /
  // backend→screen bytes). Makes "input dead" vs "output dead" OBSERVABLE in
  // the running app: in a frozen full-screen program, type a few keys — if the
  // left number grows the input path is alive and the problem is output-side;
  // if it doesn't, input is dying app-side. ⚠N counts failed write invokes.
  // mount() focused the restored pane BEFORE this subscription existed — seed
  // from the router so the segment shows from the first tick, not first click.
  focusedPaneId = router.focusedSessionId;
  const fmtBytes = (n: number): string =>
    n < 1024 ? String(n) : n < 1048576 ? `${(n / 1024).toFixed(1)}k` : `${(n / 1048576).toFixed(1)}M`;
  setInterval(() => {
    // The WebGL latch can fire at any moment (a context loss, not a user action),
    // so the GPU toggle is re-synced on this same tick rather than only on click.
    // Without it the button keeps claiming "rendering ON" after the app has
    // already pinned itself to the DOM renderer.
    syncGpuToggle();
    const pane = workstation.paneFor(focusedPaneId);
    if (!pane) {
      statusBar.update({ io: null });
      return;
    }
    const { input, output, writeErrors } = pane.ioStats;
    const warn = writeErrors > 0 ? ` ⚠${writeErrors}` : "";
    // ⌖ row:col is the BUFFER-liveness signal: moving while the screen looks
    // frozen = parsing is fine, the failure is pure rendering.
    const { row, col } = pane.cursorPos;
    statusBar.update({
      io: `⇅ ${fmtBytes(input)}/${fmtBytes(output)}${warn} ⌖ ${row}:${col}`,
    });
  }, 1000);

  // Clicking ⇅ = field probe + forensics: force a full repaint (unfreezes a
  // wedged renderer if that's the failure) and copy a diagnostic snapshot —
  // including the raw byte tail that produced the current screen — to the
  // clipboard for offline analysis.
  statusBar.onIoClick(() => {
    const pane = workstation.paneFor(focusedPaneId);
    if (!pane) return;
    pane.forceRepaint();
    void clipboardWriteText(pane.diagnosticDump()).then((ok) => {
      statusBar.update({ io: ok ? "diag copied ✓" : "diag copy failed" });
    });
  });
}

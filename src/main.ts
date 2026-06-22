import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { PaneRouter } from "./router";
import { PaneLayout } from "./layout/paneLayout";
import {
  Workstation,
  bootstrapCatalog,
  persistCatalog,
} from "./workstation";
import type { SpawnConfig } from "./term/pane";
import type { Catalog, Project } from "./ipc";
import { mountToolbar } from "./ui/toolbar";
import { Sidebar } from "./ui/sidebar";
import { CatalogStore } from "./ui/catalogStore";
import { FilePanel, type FileContext } from "./filepanel/filePanel";

// Bootstrap the workstation UI shell (plan W9). The 3-region layout (LEFT
// sidebar | CENTER toolbar+tiling | RIGHT file-panel placeholder) renders from
// index.html; here we mount the sidebar, toolbar, and the existing pane tiling.
// The whole shell degrades gracefully without the Tauri backend: catalog
// load/save are no-ops in a plain browser, so the chrome still renders.
window.addEventListener("DOMContentLoaded", () => {
  void boot();
});

async function boot(): Promise<void> {
  const center = document.getElementById("terminal");
  const toolbarEl = document.getElementById("toolbar");
  const sidebarEl = document.getElementById("sidebar");
  const filePanelEl = document.getElementById("file-panel");
  if (!center || !toolbarEl || !sidebarEl || !filePanelEl) return;

  const { layout, focusedId, fontSize, catalog, project } = await bootstrapCatalog();

  // Mutable handles so the persist closure always sees the latest catalog/project.
  let currentCatalog: Catalog = catalog;
  let currentProject: Project = project;

  const router = new PaneRouter();

  // New panes (from a split / toolbar "New pane") default to the local shell;
  // the sidebar opens explicit ssh/local sessions via openSession().
  const makeSpawnConfig = (): SpawnConfig => ({ kind: "local" });

  const persist = (
    nextLayout: PaneLayout,
    nextFocusedId: string | null,
  ): void => {
    void persistCatalog(currentCatalog, currentProject, nextLayout, nextFocusedId).then(() => {
      // Keep the local mirror in sync so subsequent saves build on the latest.
      currentProject = {
        ...currentProject,
        focused_session_id: nextFocusedId,
      };
      currentCatalog = {
        projects: currentCatalog.projects.map((p) =>
          p.id === currentProject.id ? currentProject : p,
        ),
      };
    });
  };

  const workstation = new Workstation(
    { root: center, router, makeSpawnConfig, persist },
    layout,
  );

  // The visible toolbar routes through the SAME commands the chords use.
  mountToolbar(toolbarEl, workstation);

  // The left sidebar drives projects + ToDos and asks the workstation to open
  // panes. It shares the bootstrapped catalog (selecting the restored project).
  const store = new CatalogStore(currentCatalog, currentProject.id);
  new Sidebar(sidebarEl, store, workstation);

  // The RIGHT file/git panel (W9-4) tracks the focused pane. resolveContext maps
  // a focused session id → its ssh params + cwd: the cwd is the project whose
  // host+username matches the pane's ssh config (root_directory), falling back to
  // the bootstrapped project. A local pane / no focus resolves to null (empty
  // state). The panel reads through the graceful ipc.ts wrappers, so it degrades
  // to the empty state with no backend.
  const resolveContext = (sessionId: string | null): FileContext | null => {
    const pane = workstation.paneFor(sessionId);
    const spawn = pane?.config;
    if (!spawn || spawn.kind !== "ssh") return null;
    const ssh = spawn.ssh;
    const project = store.projects.find(
      (p) => p.host === ssh.host && p.username === ssh.username,
    );
    const cwd = (project ?? currentProject).root_directory ?? "";
    return { ssh, cwd };
  };
  const filePanel = new FilePanel(filePanelEl, { router, resolveContext });
  void filePanel; // retained by the focus subscription; no further calls needed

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
    toggle.title = open ? "Hide files & git panel" : "Show files & git panel";
  };
  toggle.addEventListener("click", () => {
    filePanelEl.hidden = !filePanelEl.hidden;
    syncToggle();
  });
  syncToggle();
  toolbarEl.append(toggle);

  // Mount adopts a pane per leaf, renders the tiling, and focuses the restored
  // pane (or the sole pane on a fresh launch).
  workstation.mount(focusedId, fontSize);
}

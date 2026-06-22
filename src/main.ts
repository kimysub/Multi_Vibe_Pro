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

// Bootstrap the multi-pane workstation (plan W7). On launch we load the saved
// catalog and restore the exact arrangement (projects + pane layout + focused
// pane); a fresh launch with no catalog shows one local pane. On every change
// the catalog is saved back through the backend.
window.addEventListener("DOMContentLoaded", () => {
  void boot();
});

async function boot(): Promise<void> {
  const root = document.getElementById("terminal");
  if (!root) return;

  const { layout, focusedId, fontSize, catalog, project } = await bootstrapCatalog();

  // Mutable handles so the persist closure always sees the latest catalog/project.
  let currentCatalog: Catalog = catalog;
  let currentProject: Project = project;

  const router = new PaneRouter();

  // New panes (from a split) default to the local shell. A full per-project SSH
  // connect flow layers on top of this in a later milestone.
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
    { root, router, makeSpawnConfig, persist },
    layout,
  );

  // Mount adopts a pane per leaf, renders the tiling, and focuses the restored
  // pane (or the sole pane on a fresh launch).
  workstation.mount(focusedId, fontSize);
}

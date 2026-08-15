// In-memory catalog state + persistence for the sidebar (plan W9-1).
//
// The sidebar drives projects and their ToDos; the workstation drives each
// project's pane layout. Both flow through ONE CatalogStore so a single
// save_catalog round-trip carries everything. The PURE mutation helpers live in
// projectMutations.ts (unit-testable, no I/O); this file wraps them with the
// graceful, never-throwing saveCatalog persistence.

import { Catalog, Project, saveCatalog } from "../ipc";
import { addProject, replaceProject, removeProject, moveProject } from "./projectMutations";

export {
  makeProject,
  makeLocalProject,
  freshLocalProject,
  localShellLabel,
  addProject,
  replaceProject,
  removeProject,
  moveProject,
  setWorkingDir,
  renameProject,
  duplicateProject,
  editProject,
  reconcileArrangementIntoProject,
  addTodo,
  toggleTodo,
  deleteTodo,
  projectTodos,
} from "./projectMutations";
export type { NewConnectionInput, NewLocalInput, ProjectEdits } from "./projectMutations";

/**
 * Mutable holder for the loaded catalog + the currently-selected project.
 * Every mutation persists (best-effort) through the graceful saveCatalog so a
 * missing backend never crashes the chrome.
 */
export class CatalogStore {
  private catalog: Catalog;
  private selectedId: string | null;

  constructor(catalog: Catalog, selectedId: string | null = null) {
    this.catalog = catalog;
    this.selectedId =
      selectedId ?? (catalog.projects.length > 0 ? catalog.projects[0].id : null);
  }

  get projects(): Project[] {
    return this.catalog.projects;
  }

  get selectedProjectId(): string | null {
    return this.selectedId;
  }

  get selectedProject(): Project | null {
    if (this.selectedId === null) return null;
    return this.catalog.projects.find((p) => p.id === this.selectedId) ?? null;
  }

  project(id: string): Project | null {
    return this.catalog.projects.find((p) => p.id === id) ?? null;
  }

  select(id: string | null): void {
    this.selectedId = id;
  }

  /** The persisted terminal-font override (null = default D2Coding stack). */
  get terminalFont(): string | null {
    return this.catalog.terminal_font ?? null;
  }

  /** Set (or clear with null) the terminal-font override and persist. */
  setTerminalFont(font: string | null): void {
    this.catalog = { ...this.catalog, terminal_font: font };
    this.save();
  }

  /** The persisted sidebar-collapsed state (defaults to expanded/false). */
  get sidebarCollapsed(): boolean {
    return this.catalog.sidebar_collapsed ?? false;
  }

  /** Set the sidebar-collapsed state and persist. */
  setSidebarCollapsed(collapsed: boolean): void {
    this.catalog = { ...this.catalog, sidebar_collapsed: collapsed };
    this.save();
  }

  /** The persisted WebGL-rendering state. Defaults to ENABLED — an absent key
   *  means "never touched the escape hatch", not "opted out". */
  get gpuRendering(): boolean {
    return this.catalog.gpu_rendering ?? true;
  }

  /** Set the WebGL-rendering state and persist. */
  setGpuRendering(enabled: boolean): void {
    this.catalog = { ...this.catalog, gpu_rendering: enabled };
    this.save();
  }

  /** Add a project, select it, and persist. */
  createProject(project: Project): void {
    this.catalog = addProject(this.catalog, project);
    this.selectedId = project.id;
    this.save();
  }

  /** Replace a project in place and persist (does not change selection). */
  updateProject(project: Project): void {
    this.catalog = replaceProject(this.catalog, project);
    this.save();
  }

  /** Move a project to a new list position and persist (selection unchanged —
   *  it is id-keyed, so reordering never re-points it). */
  moveProject(id: string, toIndex: number): void {
    this.catalog = moveProject(this.catalog, id, toIndex);
    this.save();
  }

  /**
   * Delete a project by id and persist. When the deleted id was the selected
   * one, re-point the selection to the first surviving project (or null when the
   * catalog is now empty). No-op (other than a redundant save) for an unknown id.
   */
  deleteProject(id: string): void {
    this.catalog = removeProject(this.catalog, id);
    if (this.selectedId === id) {
      this.selectedId = this.catalog.projects[0]?.id ?? null;
    }
    this.save();
  }

  /** Apply a pure project transform by id, persist, and return the result. */
  mutateProject(id: string, transform: (p: Project) => Project): Project | null {
    const current = this.project(id);
    if (current === null) return null;
    const next = transform(current);
    this.catalog = replaceProject(this.catalog, next);
    this.save();
    return next;
  }

  /** Best-effort persistence (no-op without the Tauri backend). */
  private save(): void {
    void saveCatalog(this.catalog).catch((err) => {
      console.warn("save_catalog failed (continuing in-memory):", err);
    });
  }
}

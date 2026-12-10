// In-memory catalog state + persistence for the sidebar (plan W9-1).
//
// The sidebar drives projects and their ToDos; the workstation drives each
// project's pane layout. Both flow through ONE CatalogStore so a single
// save_catalog round-trip carries everything. The PURE mutation helpers live in
// projectMutations.ts (unit-testable, no I/O); this file wraps them with the
// graceful, never-throwing saveCatalog persistence.

import { catalogLoadRecovery, saveCatalog } from "../ipc.ts";
import type { Catalog, Project } from "../ipc.ts";
import { addProject, replaceProject, removeProject, moveProject } from "./projectMutations.ts";
import { CatalogPersistence } from "./persistenceNotice.ts";
import { startupProject } from "./catalogPreferences.ts";
import type { CatalogPersistenceOptions, PersistenceState } from "./persistenceNotice.ts";

export type { PersistenceState } from "./persistenceNotice.ts";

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
  isArchived,
  archiveProject,
  restoreProject,
} from "./projectMutations.ts";
export type { NewConnectionInput, NewLocalInput, ProjectEdits } from "./projectMutations.ts";

const SIDEBAR_WIDTH_DEFAULT = 280;
const SIDEBAR_WIDTH_MIN = 200;
const SIDEBAR_WIDTH_MAX = 560;
const FILE_PANEL_WIDTH_DEFAULT = 460;
const FILE_PANEL_WIDTH_MIN = 300;
const FILE_PANEL_WIDTH_MAX = 1000;

export type CatalogStoreOptions = Omit<CatalogPersistenceOptions, "save"> & {
  readonly save?: CatalogPersistenceOptions["save"];
};

function clampWidth(value: number | null | undefined, fallback: number, min: number, max: number): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Mutable holder for the loaded catalog + the currently-selected project.
 * Every mutation persists (best-effort) through the graceful saveCatalog so a
 * missing backend never crashes the chrome.
 */
export class CatalogStore {
  private catalog: Catalog;
  private selectedId: string | null;
  private readonly persistence: CatalogPersistence;

  constructor(
    catalog: Catalog,
    selectedId: string | null = null,
    options: CatalogStoreOptions = {},
  ) {
    this.catalog = catalog;
    this.selectedId =
      selectedId ?? startupProject(catalog)?.id ?? null;
    this.persistence = new CatalogPersistence({
      save: options.save ?? ((snapshot, allowRecoveryOverwrite) =>
        saveCatalog(snapshot, allowRecoveryOverwrite)),
      now: options.now,
      recovery: options.recovery ?? catalogLoadRecovery() ?? undefined,
    });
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
    if (this.catalog.last_project_id !== id) this.save();
  }

  setTerminalFontSize(size: number): void {
    if (!Number.isFinite(size) || this.catalog.terminal_font_size === size) return;
    this.catalog = { ...this.catalog, terminal_font_size: size };
    this.save();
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

  get sidebarWidth(): number {
    return clampWidth(
      this.catalog.sidebar_width,
      SIDEBAR_WIDTH_DEFAULT,
      SIDEBAR_WIDTH_MIN,
      SIDEBAR_WIDTH_MAX,
    );
  }

  setSidebarWidth(width: number): void {
    this.catalog = {
      ...this.catalog,
      sidebar_width: clampWidth(width, SIDEBAR_WIDTH_DEFAULT, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX),
    };
    this.save();
  }

  get filePanelWidth(): number {
    return clampWidth(
      this.catalog.file_panel_width,
      FILE_PANEL_WIDTH_DEFAULT,
      FILE_PANEL_WIDTH_MIN,
      FILE_PANEL_WIDTH_MAX,
    );
  }

  setFilePanelWidth(width: number): void {
    this.catalog = {
      ...this.catalog,
      file_panel_width: clampWidth(
        width,
        FILE_PANEL_WIDTH_DEFAULT,
        FILE_PANEL_WIDTH_MIN,
        FILE_PANEL_WIDTH_MAX,
      ),
    };
    this.save();
  }

  get filePanelVisible(): boolean {
    return this.catalog.file_panel_visible ?? false;
  }

  setFilePanelVisible(visible: boolean): void {
    this.catalog = { ...this.catalog, file_panel_visible: visible };
    this.save();
  }

  get persistenceState(): PersistenceState {
    return this.persistence.state;
  }

  subscribePersistence(listener: (state: PersistenceState) => void): () => void {
    return this.persistence.subscribe(listener);
  }

  retryPersistence(): void {
    this.persistence.retry(this.catalog);
  }

  whenPersistenceSettled(): Promise<void> {
    return this.persistence.whenSettled();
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
      this.selectedId = this.catalog.projects.find((p) => p.archived !== true)?.id ?? null;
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

  private save(): void {
    this.catalog = { ...this.catalog, last_project_id: this.selectedId };
    this.persistence.requestSave(this.catalog);
  }
}

// Pure project + ToDo transforms for the sidebar (plan W9-1). NO I/O — the only
// value import is from the pure `layout/paneLayout` mirror (itself Tauri-free) —
// so this loads under the native `node --test` runner (which strips types but
// resolves real imports) without pulling in the Tauri runtime. CatalogStore
// wraps these with persistence.

import type { Catalog, Project, ToDoItem, SessionRecord } from "../ipc";
// Explicit `.ts` extension (allowed by tsconfig's `allowImportingTsExtensions`):
// this is the ONE src value import the `node --test` runner loads at runtime
// (via catalogStore/arrangement tests), and Node's ESM resolver needs the
// extension — matching the test files' own `.ts` imports.
import { type PaneLayout, leaves, toJSON } from "../layout/paneLayout.ts";

/** Parameters for creating a new SSH project from the connection form. */
export interface NewConnectionInput {
  name: string;
  host: string;
  port: number;
  username: string;
  rootDirectory: string;
  sshSessionMode?: "shell" | "tmux";
}

/** Parameters for creating a new LOCAL-shell project from the creation flow. */
export interface NewLocalInput {
  name: string;
  /** `"powershell"`/`"pwsh"`/`"wsl"`/`"cmd"`, or "" for the host default. */
  shell: string;
  rootDirectory: string;
}

/** Human label for a local shell tag (for the project's fallback name). */
export function localShellLabel(shell: string): string {
  switch (shell) {
    case "pwsh":
      return "PowerShell 7";
    case "powershell":
      return "PowerShell";
    case "wsl":
      return "WSL";
    case "cmd":
      return "Command Prompt";
    default:
      return "Local shell";
  }
}

/** A project's ToDos, defaulting to [] for catalogs written before W9. */
export function projectTodos(project: Project): ToDoItem[] {
  return project.todos ?? [];
}

/** Build a fresh SSH project (uuid id, no sessions/layout yet). PURE. */
export function makeProject(input: NewConnectionInput): Project {
  return {
    id: crypto.randomUUID(),
    name: input.name.trim() || input.host.trim() || "Connection",
    kind: "ssh",
    shell: "",
    ssh_session_mode: input.sshSessionMode ?? "tmux",
    host: input.host.trim(),
    port: input.port,
    username: input.username.trim(),
    root_directory: input.rootDirectory.trim(),
    sessions: [],
    pane_layout: null,
    focused_session_id: null,
    todos: [],
  };
}

/** Build a fresh LOCAL-shell project (uuid id, no sessions/layout yet). PURE. */
export function makeLocalProject(input: NewLocalInput): Project {
  const shell = input.shell.trim();
  return {
    id: crypto.randomUUID(),
    name: input.name.trim() || localShellLabel(shell),
    kind: "local",
    shell,
    host: "",
    port: 22,
    username: "",
    root_directory: input.rootDirectory.trim(),
    sessions: [],
    pane_layout: null,
    focused_session_id: null,
    todos: [],
  };
}

/**
 * Build the default fresh LOCAL project ("Local", host default shell). PURE.
 * Used by `bootstrapCatalog` for a fresh/empty launch and by the sidebar's
 * last-project deletion (Policy B): deleting the final project immediately
 * recreates one of these so the workstation never sits with a null layout.
 * Delegates to `makeLocalProject` so the local-project shape lives in one place.
 */
export function freshLocalProject(): Project {
  return makeLocalProject({ name: "Local", shell: "", rootDirectory: "" });
}

/** Append a project. PURE — returns a new catalog. (All catalog transforms
 *  spread `...catalog` so catalog-level fields — e.g. `terminal_font` — survive
 *  every project mutation.) */
export function addProject(catalog: Catalog, project: Project): Catalog {
  return { ...catalog, projects: [...catalog.projects, project] };
}

/** Replace a project by id (no-op if absent). PURE. */
export function replaceProject(catalog: Catalog, project: Project): Catalog {
  return {
    ...catalog,
    projects: catalog.projects.map((p) => (p.id === project.id ? project : p)),
  };
}

/** Remove a project by id (no-op if absent). PURE — returns a new catalog. */
export function removeProject(catalog: Catalog, projectId: string): Catalog {
  return { ...catalog, projects: catalog.projects.filter((p) => p.id !== projectId) };
}

/**
 * Move a project to `toIndex` — its FINAL resting index in the returned array,
 * clamped to the valid range. PURE — returns a new catalog; an unknown id is a
 * no-op. Array order IS the persisted display order (and `projects[0]` is the
 * launch default), so this is the whole reorder model.
 */
export function moveProject(catalog: Catalog, projectId: string, toIndex: number): Catalog {
  const from = catalog.projects.findIndex((p) => p.id === projectId);
  if (from === -1) return catalog;
  const projects = [...catalog.projects];
  const [moved] = projects.splice(from, 1);
  const clamped = Math.max(0, Math.min(toIndex, projects.length));
  projects.splice(clamped, 0, moved);
  return { ...catalog, projects };
}

/** Set a project's working directory (trimmed). PURE — returns a new project.
 *  An empty/whitespace value clears it (back to the host default). */
/** Whether a project is archived (settings only; no terminals). */
export function isArchived(project: Project): boolean {
  return project.archived === true;
}

/** Archive: keep settings and ToDos, drop the saved panes so nothing respawns. */
export function archiveProject(project: Project): Project {
  return { ...project, archived: true, sessions: [], pane_layout: null, focused_session_id: null };
}

/** Restore an archived project; it reopens with one fresh pane. */
export function restoreProject(project: Project): Project {
  return { ...project, archived: false };
}

export function setWorkingDir(project: Project, dir: string): Project {
  return { ...project, root_directory: dir.trim() };
}

/** Rename a project (trimmed). PURE — an empty/whitespace name keeps the old
 *  name (≙ Mac ProjectListView edit: a blank rename is a no-op). */
export function renameProject(project: Project, newName: string): Project {
  const trimmed = newName.trim();
  if (trimmed === "") return project;
  return { ...project, name: trimmed };
}

/** The editable connection fields for a full project edit. A field left
 *  `undefined` keeps the project's current value (the local form omits the SSH
 *  fields and vice versa). */
export interface ProjectEdits {
  name: string;
  rootDirectory: string;
  /** Local shell tag (`""` = host default). undefined = keep. */
  shell?: string;
  host?: string;
  port?: number;
  username?: string;
  sshSessionMode?: "shell" | "tmux";
}

/**
 * Apply a full "edit" to a project's connection config. PURE — returns a new
 * project. Only the connection fields change; `id`/`kind`/`sessions`/`todos`/
 * `pane_layout`/`focused_session_id` are PRESERVED (an edit retunes the
 * connection — it never resets the workspace, unlike duplicate). A blank name
 * falls back the same way the create forms do (host for ssh, shell label for
 * local). Live panes are untouched: the new config applies to NEW sessions via
 * the store lookup in `spawnFor`.
 */
export function editProject(project: Project, edits: ProjectEdits): Project {
  const shell = edits.shell !== undefined ? edits.shell.trim() : project.shell ?? "";
  const host = edits.host !== undefined ? edits.host.trim() : project.host;
  const port = edits.port !== undefined ? edits.port : project.port;
  const username = edits.username !== undefined ? edits.username.trim() : project.username;
  const isLocal = project.kind === "local" || !host;
  const fallback = isLocal ? localShellLabel(shell) : host;
  return {
    ...project,
    name: edits.name.trim() || fallback,
    shell,
    host,
    port,
    username,
    ssh_session_mode: edits.sshSessionMode ?? project.ssh_session_mode,
    root_directory: edits.rootDirectory.trim(),
  };
}

/**
 * Duplicate a project (≙ Mac ProjectDuplicator, Architecture §4.12 R21). PURE.
 * Returns a NEW project: a fresh uuid id, name "<name> copy", and COPIES the
 * connection config (kind/host/port/username/root_directory/shell) — but with
 * EMPTY sessions/todos and a null pane_layout/focused_session_id (a clone is a
 * new, empty workspace that happens to share the same connection; the source's
 * pane-layout leaf ids point at the OLD sessions so carrying them would dangle).
 *
 * Secrets do NOT travel: the in-memory SSH auth map is keyed by project id, so
 * the clone (a new id) has none and re-prompts on connect — consistent with the
 * existing "secrets never persist" model.
 */
export function duplicateProject(project: Project): Project {
  return {
    id: crypto.randomUUID(),
    name: `${project.name} copy`,
    kind: project.kind,
    shell: project.shell,
    ssh_session_mode: project.ssh_session_mode,
    host: project.host,
    port: project.port,
    username: project.username,
    root_directory: project.root_directory,
    sessions: [],
    pane_layout: null,
    focused_session_id: null,
    todos: [],
  };
}

/**
 * Reconcile a pane arrangement (layout + focused id) INTO a project (plan F1).
 * PURE — returns a new project. Rebuilds `sessions[]` from the layout's current
 * leaves, PRESERVING any existing SessionRecord by id and synthesizing a default
 * record (`{id, title:"Session", tmux_id:id, order:index}`) for a new leaf, then
 * sets `pane_layout` (serialized) and `focused_session_id`. This is the single
 * source-of-truth path the workstation persist closure (and tests) reuse — the
 * one place that reconciles a layout into a project for persistence.
 */
export function reconcileArrangementIntoProject(
  project: Project,
  layout: PaneLayout,
  focusedId: string | null,
): Project {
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
  return {
    ...project,
    sessions,
    pane_layout: toJSON(layout),
    focused_session_id: focusedId,
  };
}

/** Add a ToDo to a project. PURE — returns a new project. */
export function addTodo(project: Project, text: string): Project {
  const trimmed = text.trim();
  if (trimmed === "") return project;
  const item: ToDoItem = { id: crypto.randomUUID(), text: trimmed, done: false };
  return { ...project, todos: [...projectTodos(project), item] };
}

/** Toggle a ToDo's done flag. PURE. */
export function toggleTodo(project: Project, todoId: string): Project {
  return {
    ...project,
    todos: projectTodos(project).map((t) =>
      t.id === todoId ? { ...t, done: !t.done } : t,
    ),
  };
}

/** Delete a ToDo. PURE. */
export function deleteTodo(project: Project, todoId: string): Project {
  return {
    ...project,
    todos: projectTodos(project).filter((t) => t.id !== todoId),
  };
}

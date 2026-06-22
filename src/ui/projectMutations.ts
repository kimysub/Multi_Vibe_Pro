// Pure project + ToDo transforms for the sidebar (plan W9-1). NO I/O and NO
// value imports — only `import type` from ipc — so this loads under the native
// `node --test` runner (which strips types but resolves real imports) without
// pulling in the Tauri runtime. CatalogStore wraps these with persistence.

import type { Catalog, Project, ToDoItem } from "../ipc";

/** Parameters for creating a new SSH project from the connection form. */
export interface NewConnectionInput {
  name: string;
  host: string;
  port: number;
  username: string;
  rootDirectory: string;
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

/** Append a project. PURE — returns a new catalog. */
export function addProject(catalog: Catalog, project: Project): Catalog {
  return { projects: [...catalog.projects, project] };
}

/** Replace a project by id (no-op if absent). PURE. */
export function replaceProject(catalog: Catalog, project: Project): Catalog {
  return {
    projects: catalog.projects.map((p) => (p.id === project.id ? project : p)),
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

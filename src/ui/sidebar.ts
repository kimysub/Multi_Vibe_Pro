// The LEFT sidebar (plan W9-1): project list -> the selected project's sessions
// + ToDos, a "New connection" form, and a "Local shell" button. Mirrors the Mac
// app's WorkstationView sidebar (Architecture.md §2.1: header -> projects ->
// ToDos), adapted to vanilla TS.
//
// The sidebar owns no tiling logic: it asks the Workstation to open/focus panes
// and drives the CatalogStore for projects + ToDos. Connection secrets (the SSH
// password / PEM) are used only to spawn; only host/port/username/root persist.

import type { Project, SessionRecord } from "../ipc";
import type { SpawnConfig, SshAuth } from "../term/pane";
import {
  CatalogStore,
  makeProject,
  addTodo,
  toggleTodo,
  deleteTodo,
  projectTodos,
} from "./catalogStore";

/** What the sidebar needs from the Workstation to open/focus panes. */
export interface SidebarWorkstation {
  /** Open a session with an explicit spawn config; returns the new session id. */
  openSession(spawn: SpawnConfig): string;
  /** Focus a live session, or open it (with `spawn`) if not yet mounted. */
  focusOrOpenSession(sessionId: string, spawn: SpawnConfig): void;
}

/** Build a small element with class + text. */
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

export class Sidebar {
  private readonly root: HTMLElement;
  private readonly store: CatalogStore;
  private readonly workstation: SidebarWorkstation;
  /** Most recent SSH auth per project id (kept in memory only, never persisted). */
  private readonly authByProject = new Map<string, SshAuth>();

  constructor(root: HTMLElement, store: CatalogStore, workstation: SidebarWorkstation) {
    this.root = root;
    this.store = store;
    this.workstation = workstation;
    this.root.classList.add("sidebar");
    this.render();
  }

  /** Re-render the whole sidebar from current store state. */
  private render(): void {
    this.root.replaceChildren();
    this.root.append(
      this.renderHeader(),
      this.renderProjectList(),
      this.renderSelectedDetail(),
      this.renderNewConnection(),
    );
  }

  private renderHeader(): HTMLElement {
    const header = el("div", "sidebar-header");
    header.append(el("h1", "sidebar-title", "Multi Vibe Pro"));
    const local = el("button", "sidebar-button local-shell", "+ Local shell");
    local.title = "Open a local shell pane";
    local.addEventListener("click", () => {
      const config: SpawnConfig = { kind: "local" };
      this.workstation.openSession(config);
    });
    header.append(local);
    return header;
  }

  private renderProjectList(): HTMLElement {
    const section = el("div", "sidebar-section projects");
    section.append(el("div", "sidebar-section-title", "Projects"));
    const list = el("ul", "project-list");
    const projects = this.store.projects;
    if (projects.length === 0) {
      list.append(el("li", "empty-hint", "No connections yet."));
    } else {
      for (const project of projects) {
        list.append(this.renderProjectRow(project));
      }
    }
    section.append(list);
    return section;
  }

  private renderProjectRow(project: Project): HTMLElement {
    const item = el("li", "project-row");
    if (project.id === this.store.selectedProjectId) item.classList.add("selected");
    const button = el("button", "project-button", project.name);
    const meta = project.host
      ? `${project.username ? project.username + "@" : ""}${project.host}`
      : "local";
    button.append(el("span", "project-meta", meta));
    button.addEventListener("click", () => {
      this.store.select(project.id);
      this.render();
    });
    item.append(button);
    return item;
  }

  private renderSelectedDetail(): HTMLElement {
    const section = el("div", "sidebar-section detail");
    const project = this.store.selectedProject;
    if (!project) {
      section.append(el("div", "empty-hint", "Select a project."));
      return section;
    }
    section.append(this.renderSessions(project), this.renderTodos(project));
    return section;
  }

  private renderSessions(project: Project): HTMLElement {
    const block = el("div", "sidebar-block sessions");
    block.append(el("div", "sidebar-section-title", "Sessions"));
    const list = el("ul", "session-list");
    const sessions = [...project.sessions].sort((a, b) => a.order - b.order);
    if (sessions.length === 0) {
      list.append(el("li", "empty-hint", "No sessions."));
    } else {
      for (const session of sessions) {
        list.append(this.renderSessionRow(project, session));
      }
    }
    block.append(list);
    return block;
  }

  private renderSessionRow(project: Project, session: SessionRecord): HTMLElement {
    const item = el("li", "session-row");
    const button = el("button", "session-button", session.title || "Session");
    button.addEventListener("click", () => {
      this.workstation.focusOrOpenSession(session.id, this.spawnFor(project));
    });
    item.append(button);
    return item;
  }

  private renderTodos(project: Project): HTMLElement {
    const block = el("div", "sidebar-block todos");
    block.append(el("div", "sidebar-section-title", "ToDos"));

    const form = el("form", "todo-form");
    const input = el("input", "todo-input");
    input.type = "text";
    input.placeholder = "Add a ToDo…";
    const add = el("button", "sidebar-button", "Add");
    add.type = "submit";
    form.append(input, add);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = input.value;
      if (text.trim() === "") return;
      this.store.mutateProject(project.id, (p) => addTodo(p, text));
      this.render();
    });
    block.append(form);

    const list = el("ul", "todo-list");
    const todos = projectTodos(project);
    if (todos.length === 0) {
      list.append(el("li", "empty-hint", "No ToDos."));
    } else {
      for (const todo of todos) {
        const item = el("li", "todo-row");
        if (todo.done) item.classList.add("done");
        const checkbox = el("input", "todo-checkbox");
        checkbox.type = "checkbox";
        checkbox.checked = todo.done;
        checkbox.addEventListener("change", () => {
          this.store.mutateProject(project.id, (p) => toggleTodo(p, todo.id));
          this.render();
        });
        const label = el("span", "todo-text", todo.text);
        const remove = el("button", "todo-delete", "✕");
        remove.type = "button";
        remove.title = "Delete";
        remove.addEventListener("click", () => {
          this.store.mutateProject(project.id, (p) => deleteTodo(p, todo.id));
          this.render();
        });
        item.append(checkbox, label, remove);
        list.append(item);
      }
    }
    block.append(list);
    return block;
  }

  private renderNewConnection(): HTMLElement {
    const section = el("div", "sidebar-section new-connection");
    const details = el("details", "new-connection-details");
    const summary = el("summary", "sidebar-section-title", "New connection");
    details.append(summary);

    const form = el("form", "connection-form");

    const name = this.textField(form, "name", "Name (optional)", "");
    const host = this.textField(form, "host", "Host", "");
    const port = this.textField(form, "port", "Port", "22");
    port.type = "number";
    const username = this.textField(form, "username", "Username", "");
    const rootDir = this.textField(form, "rootDir", "Working dir (optional)", "");

    // Auth selector: password OR key.
    const authRow = el("div", "field auth-method");
    const authLabel = el("label", "field-label", "Auth");
    const authSelect = el("select", "auth-select");
    for (const [value, text] of [
      ["password", "Password"],
      ["key", "Key (PEM)"],
    ] as const) {
      const opt = el("option", undefined, text);
      opt.value = value;
      authSelect.append(opt);
    }
    authRow.append(authLabel, authSelect);
    form.append(authRow);

    // Password field.
    const passwordField = el("div", "field auth-password");
    const password = el("input", "field-input");
    password.type = "password";
    password.placeholder = "Password";
    passwordField.append(el("label", "field-label", "Password"), password);

    // Key fields (PEM + optional passphrase).
    const keyField = el("div", "field auth-key");
    keyField.hidden = true;
    const pem = el("textarea", "field-input pem-input");
    pem.placeholder = "-----BEGIN OPENSSH PRIVATE KEY-----";
    pem.rows = 4;
    const passphrase = el("input", "field-input");
    passphrase.type = "password";
    passphrase.placeholder = "Passphrase (optional)";
    keyField.append(
      el("label", "field-label", "Private key (PEM)"),
      pem,
      passphrase,
    );

    form.append(passwordField, keyField);

    authSelect.addEventListener("change", () => {
      const useKey = authSelect.value === "key";
      keyField.hidden = !useKey;
      passwordField.hidden = useKey;
    });

    const error = el("div", "form-error");
    error.hidden = true;
    form.append(error);

    const connect = el("button", "sidebar-button connect", "Connect");
    connect.type = "submit";
    form.append(connect);

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      error.hidden = true;
      const hostValue = host.value.trim();
      const userValue = username.value.trim();
      if (hostValue === "" || userValue === "") {
        error.textContent = "Host and username are required.";
        error.hidden = false;
        return;
      }
      const portValue = Number.parseInt(port.value, 10);
      const auth: SshAuth =
        authSelect.value === "key"
          ? {
              method: "key",
              pem: pem.value,
              ...(passphrase.value ? { passphrase: passphrase.value } : {}),
            }
          : { method: "password", password: password.value };

      const project = makeProject({
        name: name.value,
        host: hostValue,
        port: Number.isFinite(portValue) && portValue > 0 ? portValue : 22,
        username: userValue,
        rootDirectory: rootDir.value,
      });
      this.authByProject.set(project.id, auth);
      this.store.createProject(project);
      this.workstation.openSession(this.spawnFor(project));
      this.render();
    });

    details.append(form);
    section.append(details);
    return section;
  }

  /** A labelled text input appended to `form`; returns the input element. */
  private textField(
    form: HTMLElement,
    name: string,
    label: string,
    value: string,
  ): HTMLInputElement {
    const field = el("div", `field field-${name}`);
    const input = el("input", "field-input");
    input.type = "text";
    input.value = value;
    input.placeholder = label;
    field.append(el("label", "field-label", label), input);
    form.append(field);
    return input;
  }

  /** Build the spawn config for a project (ssh with its in-memory auth, or local).
   *  Connection secrets are never persisted, so a project restored from disk has
   *  no captured auth: we spawn ssh with empty credentials and let the backend
   *  report the auth failure inline in the pane (the task's "can't spawn shows an
   *  inline message" path). Re-running "New connection" re-captures credentials. */
  private spawnFor(project: Project): SpawnConfig {
    if (!project.host) return { kind: "local" };
    const auth: SshAuth =
      this.authByProject.get(project.id) ?? { method: "password", password: "" };
    return {
      kind: "ssh",
      ssh: {
        host: project.host,
        port: project.port || 22,
        username: project.username,
        auth,
      },
    };
  }
}

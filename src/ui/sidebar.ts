// The LEFT sidebar (plan W9-1, reworked): a prominent top "+ New" button opens a
// creation flow that first PICKS A CONNECTION TYPE (SSH / Local PowerShell /
// Local WSL / Local cmd), then shows the matching form. Below it: the PROJECTS
// list (a project IS its connection — selecting one opens/focuses its terminal
// directly) and the selected project's TODOS. The old per-project SESSIONS list
// and the bottom-anchored "New connection" form are gone.
//
// The sidebar owns no tiling logic: it asks the Workstation to switch projects
// via its public switchToProject API (which restores each project's saved pane
// arrangement, keeping all projects' panes mounted) and drives the CatalogStore
// for projects + ToDos. Connection secrets (the SSH password / PEM) are used only
// to spawn; only host/port/username/root + the local shell kind persist.

import type { Project } from "../ipc";
import { classifyLocalRoot, openProjectRoot } from "../ipc";
import { knownRootKind, resolveRootKind, ROOT_LABELS, type RootKind } from "./projectRootKind.ts";
import type { LocalSpawnExtras, SshSpawnExtras } from "../ipc";
import type { SpawnConfig, SshAuth } from "../term/pane";
import { CompositionGuard } from "../keyboard.ts";
import { confirmDialog, promptDialog } from "./dialog.ts";
import {
  CatalogStore,
  makeProject,
  makeLocalProject,
  freshLocalProject,
  setWorkingDir,
  renameProject,
  duplicateProject,
  editProject,
  addTodo,
  toggleTodo,
  deleteTodo,
  projectTodos,
  isArchived,
  archiveProject,
  restoreProject,
} from "./catalogStore";

/** What the sidebar needs from the Workstation to switch projects (F1). */
export interface SidebarWorkstation {
  /**
   * Make `project` the visible project: restore its saved pane arrangement (or
   * open one fresh pane for a never-opened project), keeping every project's
   * panes mounted (no reconnect). `spawnFor` builds the spawn config for any new
   * pane the project needs.
   */
  switchToProject(project: Project, spawnFor: () => SpawnConfig): void;
  /**
   * Tear down an entire project's arrangement (disposing each pane reaps its
   * backend). When deleting the ACTIVE project, `fallback` MUST be a surviving
   * project to mount first (keeping the layout non-null); pass null for a
   * non-active deletion or the last-project case.
   */
  deleteProject(
    projectId: string,
    fallback: { project: Project; spawnFor: () => SpawnConfig } | null,
    options?: { force?: boolean },
  ): Promise<void>;
  /**
   * Remove a ToDo's pinned chip from every pane. Called when a ToDo is marked done
   * or deleted, so a ToDo pinned into a session by drag-drop stops being shown.
   */
  unpinTodoEverywhere(todoId: string): void;
  /** Highlight the pane under the screen point as the live ToDo drop target. */
  highlightPaneAt(x: number, y: number): void;
  /** Clear every ToDo drop-target highlight (drag cancelled / off-pane release). */
  clearPaneHighlight(): void;
  /** Drop a ToDo at screen coords: type its text (no Enter) + pin it at that
   *  pane. Returns false when no live pane is under the point. */
  dropTodoAt(x: number, y: number, todo: { id: string; text: string }): boolean;
  /** Panes needing the person, per project id (optional: test doubles omit it). */
  attentionByProject?(): Map<string, number>;
  /** Re-run `listener` whenever a pane's attention mark changes. */
  subscribeAttention?(listener: () => void): () => void;
}

/** The connection types the creation flow offers. */
type CreateType = "ssh" | "powershell" | "pwsh" | "wsl" | "cmd";

/** Maps a local CreateType to the backend/catalog shell tag. */
const LOCAL_SHELL_TAG: Partial<Record<CreateType, string>> = {
  powershell: "powershell",
  pwsh: "pwsh",
  wsl: "wsl",
  cmd: "cmd",
};

/** The creation flow's state: closed, picking a type, or filling a form.
 *  `editingId` re-targets the form at an EXISTING project (the "Edit…" action):
 *  fields pre-fill and submit updates in place instead of creating. */
type CreateState =
  | { phase: "closed" }
  | { phase: "pick" }
  | { phase: "form"; type: CreateType; editingId?: string };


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
  /** The creation flow's current phase (top "+ New"). */
  private create: CreateState = { phase: "closed" };
  /** Id of the project whose "⋯" actions menu is open (null = none). */
  private openMenuProjectId: string | null = null;
  private readonly deletingProjectIds = new Set<string>();
  private readonly projectDeleteErrors = new Map<string, string>();
  /** Projects whose archive teardown is running, and their last failure. */
  private readonly archivingProjectIds = new Set<string>();
  private readonly projectArchiveErrors = new Map<string, string>();
  /** Whether the "Archived (N)" section is expanded (session-only). */
  private archivedExpanded = false;
  /** Last "Open in Explorer/VS Code" failure per project (shown inline). */
  private readonly projectOpenErrors = new Map<string, string>();

  constructor(root: HTMLElement, store: CatalogStore, workstation: SidebarWorkstation) {
    this.root = root;
    this.store = store;
    this.workstation = workstation;
    this.root.classList.add("sidebar");
    document.addEventListener("click", (event) => {
      if (this.openMenuProjectId === null || !(event.target instanceof Node)) return;
      const openMenu = this.root.querySelector(`[data-project-menu="${this.openMenuProjectId}"]`);
      if (openMenu?.contains(event.target)) return;
      this.closeProjectMenu(this.openMenuProjectId);
    });
    this.render();
    this.workstation.subscribeAttention?.(() => this.updateAttentionBadges());
  }

  /** Open the project with this id, as a click on its row would (used to jump
   *  to a pane that needs the person in a background project). */
  openProjectById(projectId: string): boolean {
    const project = this.store.projects.find((p) => p.id === projectId);
    if (!project) return false;
    this.openMenuProjectId = null;
    this.store.select(project.id);
    this.openProject(project);
    this.render();
    return true;
  }

  /** Refresh each row's "needs you" count in place (no full re-render, so an
   *  open menu or a form being typed into is left alone). */
  private updateAttentionBadges(): void {
    const counts = this.workstation.attentionByProject?.() ?? new Map<string, number>();
    for (const badge of this.root.querySelectorAll<HTMLElement>(".project-attention")) {
      this.showAttention(badge, counts.get(badge.dataset.projectId ?? "") ?? 0);
    }
  }

  private showAttention(badge: HTMLElement, count: number): void {
    badge.hidden = count === 0;
    badge.textContent = String(count);
    const label = `${count} pane${count === 1 ? "" : "s"} waiting for you`;
    badge.title = label;
    badge.setAttribute("aria-label", label);
  }

  /** Re-render the whole sidebar from current store state. */
  private render(): void {
    const active = document.activeElement;
    const focusKey = active instanceof HTMLElement ? active.dataset.sidebarField : undefined;
    const focusedId =
      active instanceof HTMLElement && active.id !== "" && this.root.contains(active) ? active.id : null;
    const fieldValues = new Map<string, string>();
    for (const field of this.root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      "[data-sidebar-field]",
    )) {
      const key = field.dataset.sidebarField;
      if (key !== undefined) fieldValues.set(key, field.value);
    }
    const activeControl =
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement
        ? active
        : null;
    const value = focusKey === undefined ? undefined : activeControl?.value;
    const selectionStart = activeControl instanceof HTMLInputElement || activeControl instanceof HTMLTextAreaElement
      ? activeControl.selectionStart
      : null;
    const selectionEnd = activeControl instanceof HTMLInputElement || activeControl instanceof HTMLTextAreaElement
      ? activeControl.selectionEnd
      : null;
    this.root.replaceChildren();
    this.root.append(this.renderHeader());
    if (this.create.phase !== "closed") {
      this.root.append(this.renderCreateFlow());
    }
    this.root.append(this.renderProjectList(), this.renderSelectedDetail());
    const fields = Array.from(this.root.querySelectorAll<HTMLElement>("[data-sidebar-field]"));
    for (const field of fields) {
      const key = field.dataset.sidebarField;
      const savedValue = key === undefined ? undefined : fieldValues.get(key);
      if (
        savedValue !== undefined &&
        (field instanceof HTMLInputElement ||
          field instanceof HTMLTextAreaElement ||
          field instanceof HTMLSelectElement)
      ) {
        field.value = savedValue;
      }
    }
    if (focusKey === undefined) {
      if (focusedId !== null) {
        this.root.querySelector<HTMLElement>(`#${CSS.escape(focusedId)}`)?.focus();
      }
      return;
    }
    const replacement = fields.find((candidate) => candidate.dataset.sidebarField === focusKey);
    if (value !== undefined && replacement instanceof HTMLInputElement) replacement.value = value;
    replacement?.focus();
    if (
      selectionStart !== null &&
      selectionEnd !== null &&
      (replacement instanceof HTMLInputElement || replacement instanceof HTMLTextAreaElement)
    ) {
      replacement.setSelectionRange(selectionStart, selectionEnd);
    }
  }

  private renderHeader(): HTMLElement {
    const header = el("div", "sidebar-header");
    header.append(el("h1", "sidebar-title", "Multi Vibe Pro"));
    const add = el("button", "sidebar-button new-button", "+ New");
    add.title = "Create a new connection";
    add.addEventListener("click", () => {
      // Toggle the picker: a second click on "+ New" closes the open flow.
      this.create = this.create.phase === "closed" ? { phase: "pick" } : { phase: "closed" };
      this.render();
    });
    header.append(add);
    return header;
  }

  // ── Creation flow ─────────────────────────────────────────────────────────

  private renderCreateFlow(): HTMLElement {
    const section = el("div", "sidebar-section create-flow");
    if (this.create.phase === "pick") {
      section.append(this.renderTypePicker());
    } else if (this.create.phase === "form") {
      // Re-resolve the edited project LIVE (the store may have replaced it since
      // the flow opened); a deleted-meanwhile id degrades to create mode.
      const editing = this.create.editingId
        ? (this.store.project(this.create.editingId) ?? undefined)
        : undefined;
      section.append(
        this.create.type === "ssh"
          ? this.renderSshForm(editing)
          : this.renderLocalForm(this.create.type, editing),
      );
    }
    return section;
  }

  private renderTypePicker(): HTMLElement {
    const block = el("div", "sidebar-block type-picker");
    block.append(el("div", "sidebar-section-title", "New connection"));
    const choices: ReadonlyArray<readonly [CreateType, string]> = [
      ["ssh", "SSH"],
      ["powershell", "Local PowerShell"],
      ["pwsh", "Local PowerShell 7"],
      ["wsl", "Local WSL"],
      ["cmd", "Local Command Prompt"],
    ];
    const list = el("div", "type-list");
    for (const [type, label] of choices) {
      const button = el("button", "sidebar-button type-choice", label);
      button.type = "button";
      button.addEventListener("click", () => {
        this.create = { phase: "form", type };
        this.render();
      });
      list.append(button);
    }
    block.append(list);
    block.append(this.cancelButton());
    return block;
  }

  /** A "Cancel" link that closes the creation flow. */
  private cancelButton(): HTMLButtonElement {
    const cancel = el("button", "create-cancel", "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", () => {
      this.create = { phase: "closed" };
      this.render();
    });
    return cancel;
  }

  /** A "← Back" link returning to the type picker. */
  private backButton(): HTMLButtonElement {
    const back = el("button", "create-cancel", "← Back");
    back.type = "button";
    back.addEventListener("click", () => {
      this.create = { phase: "pick" };
      this.render();
    });
    return back;
  }

  private renderLocalForm(type: CreateType, existing?: Project): HTMLElement {
    const shellTag = LOCAL_SHELL_TAG[type] ?? "";
    const titles: Partial<Record<CreateType, string>> = {
      powershell: "Local PowerShell",
      pwsh: "Local PowerShell 7",
      wsl: "Local WSL",
      cmd: "Local Command Prompt",
    };
    const block = el("div", "sidebar-block local-form");
    block.append(
      el(
        "div",
        "sidebar-section-title",
        existing ? `Edit — ${existing.name}` : (titles[type] ?? "Local shell"),
      ),
    );

    const form = el("form", "connection-form");
    this.guardFormComposition(form);
    const name = this.textField(form, "name", "Name (optional)", existing?.name ?? "");
    const rootDir = this.textField(
      form,
      "rootDir",
      "Working dir (optional)",
      existing?.root_directory ?? "",
    );

    // Edit mode exposes the shell tag (creation derives it from the picked type).
    let shellSelect: HTMLSelectElement | null = null;
    if (existing) {
      const row = el("div", "field shell-field");
      const shellLabel = el("label", "field-label", "Shell");
      shellSelect = el("select", "auth-select");
      shellSelect.id = "sidebar-shell";
      shellSelect.dataset.sidebarField = "shell";
      shellLabel.htmlFor = shellSelect.id;
      for (const [value, text] of [
        ["", "Host default"],
        ["powershell", "PowerShell"],
        ["pwsh", "PowerShell 7"],
        ["wsl", "WSL"],
        ["cmd", "Command Prompt"],
      ] as const) {
        const opt = el("option", undefined, text);
        opt.value = value;
        shellSelect.append(opt);
      }
      shellSelect.value = existing.shell ?? "";
      row.append(shellLabel, shellSelect);
      form.append(row);
    }

    const create = el("button", "sidebar-button connect", existing ? "Save" : "Create");
    create.type = "submit";
    form.append(create);

    const actions = el("div", "create-actions");
    if (!existing) actions.append(this.backButton()); // "← Back" targets the CREATE picker
    actions.append(this.cancelButton());
    form.append(actions);

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (existing) {
        // Edit in place: connection fields only — sessions/todos/layout survive
        // (editProject), and NEW panes pick the config up via spawnFor's live
        // store lookup. Live panes keep their current shell (never torn down).
        this.store.mutateProject(existing.id, (p) =>
          editProject(p, {
            name: name.value,
            rootDirectory: rootDir.value,
            shell: shellSelect?.value ?? existing.shell,
          }),
        );
        this.create = { phase: "closed" };
        this.render();
        return;
      }
      const project = makeLocalProject({
        name: name.value,
        shell: shellTag,
        rootDirectory: rootDir.value,
      });
      this.store.createProject(project);
      this.create = { phase: "closed" };
      // A brand-new project has no pane_layout, so switchToProject opens exactly
      // one fresh pane for it (F1).
      this.workstation.switchToProject(project, () => this.spawnFor(project));
      this.render();
    });

    block.append(form);
    return block;
  }

  private renderSshForm(existing?: Project): HTMLElement {
    const block = el("div", "sidebar-block ssh-form");
    block.append(
      el("div", "sidebar-section-title", existing ? `Edit — ${existing.name}` : "SSH connection"),
    );

    const form = el("form", "connection-form");
    this.guardFormComposition(form);

    const name = this.textField(form, "name", "Name (optional)", existing?.name ?? "");
    const host = this.textField(form, "host", "Host", existing?.host ?? "");
    const port = this.textField(form, "port", "Port", existing ? String(existing.port) : "22");
    port.type = "number";
    const username = this.textField(form, "username", "Username", existing?.username ?? "");
    const rootDir = this.textField(
      form,
      "rootDir",
      "Working dir (optional)",
      existing?.root_directory ?? "",
    );

    const sessionRow = el("div", "field");
    const sessionLabel = el("label", "field-label", "SSH session");
    const sessionMode = el("select", "auth-select");
    sessionMode.id = "ssh-session-mode";
    sessionLabel.htmlFor = sessionMode.id;
    for (const [value, text] of [
      ["tmux", "tmux 세션 유지"],
      ["shell", "기본 SSH 셸"],
    ] as const) {
      const option = el("option", undefined, text);
      option.value = value;
      sessionMode.append(option);
    }
    sessionMode.value = existing?.ssh_session_mode ?? "tmux";
    const sessionHint = el("div", "field-label ssh-session-hint");
    sessionHint.id = "ssh-session-hint";
    sessionMode.setAttribute("aria-describedby", sessionHint.id);
    const updateSessionHint = (): void => {
      sessionHint.textContent = sessionMode.value === "shell"
        ? "홈에서 새 셸을 시작합니다. 작업은 연결 종료 후 복원되지 않습니다. 작업 폴더는 파일 패널에 적용됩니다."
        : "tmux로 연결 종료 후에도 세션을 유지합니다.";
      if (existing) sessionHint.textContent += " 변경은 새 pane부터 적용됩니다.";
    };
    updateSessionHint();
    sessionMode.addEventListener("change", updateSessionHint);
    sessionRow.append(sessionLabel, sessionMode, sessionHint);
    form.append(sessionRow);

    // Auth selector: password OR key.
    const authRow = el("div", "field auth-method");
    const authLabel = el("label", "field-label", "Auth");
    const authSelect = el("select", "auth-select");
    authSelect.id = "sidebar-auth";
    authSelect.dataset.sidebarField = "auth";
    authLabel.htmlFor = authSelect.id;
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

    // Password field. In edit mode blank credentials mean "keep the current
    // in-memory auth" (secrets never persist, so there is nothing to pre-fill).
    const passwordField = el("div", "field auth-password");
    const password = el("input", "field-input");
    password.type = "password";
    password.id = "sidebar-password";
    password.dataset.sidebarField = "password";
    password.placeholder = existing ? "Password (blank = keep current)" : "Password";
    const passwordLabel = el("label", "field-label", "Password");
    passwordLabel.htmlFor = password.id;
    passwordField.append(passwordLabel, password);

    // Key fields (PEM + optional passphrase).
    const keyField = el("div", "field auth-key");
    keyField.hidden = true;
    const pem = el("textarea", "field-input pem-input");
    pem.id = "sidebar-pem";
    pem.dataset.sidebarField = "pem";
    pem.placeholder = "-----BEGIN OPENSSH PRIVATE KEY-----";
    pem.rows = 4;
    const passphrase = el("input", "field-input");
    passphrase.type = "password";
    passphrase.id = "sidebar-passphrase";
    passphrase.dataset.sidebarField = "passphrase";
    passphrase.placeholder = "Passphrase (optional)";
    const pemLabel = el("label", "field-label", "Private key (PEM)");
    pemLabel.htmlFor = pem.id;
    const passphraseLabel = el("label", "field-label", "Passphrase (optional)");
    passphraseLabel.htmlFor = passphrase.id;
    keyField.append(pemLabel, pem, passphraseLabel, passphrase);

    form.append(passwordField, keyField);

    authSelect.addEventListener("change", () => {
      const useKey = authSelect.value === "key";
      keyField.hidden = !useKey;
      passwordField.hidden = useKey;
    });

    const error = el("div", "form-error");
    error.hidden = true;
    form.append(error);

    const connect = el("button", "sidebar-button connect", existing ? "Save" : "Connect");
    connect.type = "submit";
    form.append(connect);

    const actions = el("div", "create-actions");
    if (!existing) actions.append(this.backButton()); // "← Back" targets the CREATE picker
    actions.append(this.cancelButton());
    form.append(actions);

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

      if (existing) {
        // Edit in place: sessions/todos/layout survive (editProject). Blank
        // credentials keep the current in-memory auth; entering new ones
        // replaces it (used by the NEXT spawned session — live panes are
        // never torn down by an edit).
        this.store.mutateProject(existing.id, (p) =>
          editProject(p, {
            name: name.value,
            rootDirectory: rootDir.value,
            host: hostValue,
            port: Number.isFinite(portValue) && portValue > 0 ? portValue : 22,
            username: userValue,
            sshSessionMode: sessionMode.value === "shell" ? "shell" : "tmux",
          }),
        );
        const authProvided =
          authSelect.value === "key" ? pem.value.trim() !== "" : password.value !== "";
        if (authProvided) this.authByProject.set(existing.id, auth);
        this.create = { phase: "closed" };
        this.render();
        return;
      }

      const project = makeProject({
        name: name.value,
        host: hostValue,
        port: Number.isFinite(portValue) && portValue > 0 ? portValue : 22,
        username: userValue,
        rootDirectory: rootDir.value,
        sshSessionMode: sessionMode.value === "shell" ? "shell" : "tmux",
      });
      this.authByProject.set(project.id, auth);
      this.store.createProject(project);
      this.create = { phase: "closed" };
      // A brand-new project has no pane_layout, so switchToProject opens exactly
      // one fresh pane for it (F1).
      this.workstation.switchToProject(project, () => this.spawnFor(project));
      this.render();
    });

    block.append(form);
    return block;
  }

  // ── Projects + ToDos ────────────────────────────────────────────────────────

  private renderProjectList(): HTMLElement {
    const section = el("div", "sidebar-section projects");
    section.append(el("div", "sidebar-section-title", "Projects"));
    const list = el("ul", "project-list");
    const projects = this.store.projects.filter((p) => !isArchived(p));
    if (projects.length === 0) {
      list.append(el("li", "empty-hint", "No connections yet."));
    } else {
      for (const project of projects) {
        list.append(this.renderProjectRow(project));
      }
    }
    section.append(list);
    const archived = this.store.projects.filter(isArchived);
    if (archived.length > 0) section.append(this.renderArchivedSection(archived));
    return section;
  }

  /** Collapsible "Archived (N)": settings-only projects with Restore / Delete. */
  private renderArchivedSection(archived: Project[]): HTMLElement {
    const block = el("div", "archived-section");
    const toggle = el(
      "button",
      "archived-toggle",
      `${this.archivedExpanded ? "▾" : "▸"} Archived (${archived.length})`,
    );
    toggle.type = "button";
    toggle.id = "archived-toggle";
    toggle.setAttribute("aria-expanded", String(this.archivedExpanded));
    toggle.setAttribute("aria-controls", "archived-list");
    toggle.addEventListener("click", () => {
      this.archivedExpanded = !this.archivedExpanded;
      this.render();
    });
    block.append(toggle);
    if (!this.archivedExpanded) return block;
    const list = el("ul", "project-list archived-list");
    list.id = "archived-list";
    for (const project of archived) {
      const row = el("li", "project-row archived");
      row.dataset.archivedProject = project.id;
      const info = el("div", "archived-info");
      info.append(el("span", "project-name", project.name));
      const meta =
        project.kind === "local" || !project.host
          ? this.localMeta(project)
          : `${project.username ? project.username + "@" : ""}${project.host}`;
      info.append(el("span", "project-meta", meta));
      info.title = project.root_directory || "(default working directory)";
      const actions = el("div", "archived-actions");
      const restore = el("button", "archived-action", "Restore");
      restore.type = "button";
      restore.setAttribute("aria-label", `Restore ${project.name}`);
      restore.addEventListener("click", () => this.restore(project));
      const remove = el("button", "archived-action delete", "Delete");
      remove.type = "button";
      remove.setAttribute("aria-label", `Delete ${project.name}`);
      remove.addEventListener("click", () => { void this.deleteArchived(project); });
      actions.append(restore, remove);
      row.append(info, actions);
      list.append(row);
    }
    block.append(list);
    return block;
  }

  /** Restore an archived project to the list and open it (one fresh pane). */
  private restore(project: Project): void {
    const restored = this.store.mutateProject(project.id, restoreProject);
    if (!restored) return;
    this.store.select(restored.id);
    this.openProject(restored);
    this.render();
  }

  /** Delete an archived project: it owns no panes, so only the catalog entry goes. */
  private async deleteArchived(project: Project): Promise<void> {
    const ok = await confirmDialog({
      title: "Delete archived project",
      message: `Delete archived project “${project.name}”? Its settings and ToDos are removed. This cannot be undone.`,
      confirmLabel: "Delete",
    });
    if (!ok) return;
    this.authByProject.delete(project.id);
    this.store.deleteProject(project.id);
    this.render();
  }

  /** Confirm, then archive: close every pane (SSH: delete its tmux session). */
  private async confirmArchive(project: Project): Promise<void> {
    if (this.archivingProjectIds.has(project.id)) return;
    const isLocal = project.kind === "local" || !project.host;
    const ok = await confirmDialog({
      title: "Archive project",
      message: isLocal
        ? `Archive “${project.name}”? Every terminal in this project closes and its local processes end. Settings and ToDos are kept. Restore it from Archived to use it again.`
        : `Archive “${project.name}”? Every terminal in this project closes and its tmux sessions on the host are deleted. Settings and ToDos are kept. Restore it from Archived to use it again.`,
      confirmLabel: "Archive",
    });
    if (!ok) {
      this.closeProjectMenu(project.id);
      return;
    }
    await this.archiveConfirmed(project, false);
  }

  /** Tear down the project's panes like a delete, then mark it archived.
   *  `force` ("Archive anyway") skips remote cleanup after a failed attempt. */
  private async archiveConfirmed(project: Project, force: boolean): Promise<void> {
    if (this.archivingProjectIds.has(project.id) || this.deletingProjectIds.has(project.id)) return;
    this.archivingProjectIds.add(project.id);
    try {
      this.projectArchiveErrors.delete(project.id);
      this.openMenuProjectId = null;
      this.render();

      const remaining = this.store.projects.filter((p) => p.id !== project.id && !isArchived(p));
      const isActive = project.id === this.store.selectedProjectId;
      const fallbackProject = remaining[0] ?? null;
      const fallback =
        isActive && fallbackProject
          ? { project: fallbackProject, spawnFor: () => this.spawnFor(fallbackProject) }
          : null;

      await this.workstation.deleteProject(project.id, fallback, { force });
      this.store.mutateProject(project.id, archiveProject);

      if (remaining.length === 0) {
        const fresh = freshLocalProject();
        this.store.createProject(fresh);
        this.workstation.switchToProject(fresh, () => this.spawnFor(fresh));
      } else if (isActive && fallbackProject) {
        this.store.select(fallbackProject.id);
      }
    } catch (error: unknown) {
      this.projectArchiveErrors.set(
        project.id,
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      this.archivingProjectIds.delete(project.id);
      this.render();
    }
  }

  private renderProjectRow(project: Project): HTMLElement {
    const item = el("li", "project-row");
    const deleteError = this.projectDeleteErrors.get(project.id);
    if (project.id === this.store.selectedProjectId) item.classList.add("selected");

    // Reordering is BUTTON-driven (Move up/down in the ⋯ menu), NOT drag-based.
    // Row DnD was tried and reverted: after adding draggable project rows the
    // in-app (Tauri webview) drag path regressed — the ToDo→pane drag stopped
    // working — so the ToDo drag stays the ONE drag source in the app and the
    // rows stay inert. Do not re-add `item.draggable` here.
    const button = el("button", "project-button");
    const heading = el("span", "project-heading");
    const badge = el("span", "project-root-kind");
    const rootPath = project.root_directory || "(default working directory)";
    const attention = el("span", "project-attention");
    attention.dataset.projectId = project.id;
    this.showAttention(attention, this.workstation.attentionByProject?.().get(project.id) ?? 0);
    heading.append(badge, el("span", "project-name", project.name), attention);
    button.append(heading);
    const showKind = (kind: RootKind | undefined): void => {
      const label = kind === undefined ? "checking" : ROOT_LABELS[kind];
      badge.textContent = kind === undefined ? "…" : label;
      badge.dataset.kind = kind ?? "unknown";
      badge.title = `Root location: ${label}\n${rootPath}`;
      badge.setAttribute("aria-label", `Root location: ${label}`);
    };
    // Start from the kind already resolved for this root: every render rebuilds
    // the row, and a badge that reset to "…" until the host answered again made
    // the row flicker on each project switch. Still ask again (a drive mapping
    // can change), but touch the badge only when the answer differs.
    const shown = knownRootKind(project);
    showKind(shown);
    // Update only this render's element, never a replacement for an edited root.
    void resolveRootKind(project, classifyLocalRoot).then((kind) => {
      if (kind !== shown) showKind(kind);
    });
    const meta =
      project.kind === "local" || !project.host
        ? this.localMeta(project)
        : `${project.username ? project.username + "@" : ""}${project.host}`;
    button.append(el("span", "project-meta", meta));
    // A project IS its connection: selecting it opens/focuses its terminal.
    button.addEventListener("click", () => {
      this.openMenuProjectId = null;
      this.store.select(project.id);
      this.openProject(project);
      this.render();
    });

    // A per-project "⋯" actions menu (Rename / Duplicate / Delete). Clicking the
    // trigger toggles a small popover without selecting/opening the project.
    const menu = el("div", "project-menu");
    menu.dataset.projectMenu = project.id;
    const trigger = el("button", "project-menu-trigger", "⋯");
    trigger.type = "button";
    trigger.title = "Project actions";
    trigger.id = `project-menu-trigger-${project.id}`;
    trigger.setAttribute("aria-label", `Project actions for ${project.name}`);
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", String(this.openMenuProjectId === project.id));
    trigger.setAttribute("aria-controls", `project-menu-${project.id}`);
    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      this.openMenuProjectId = this.openMenuProjectId === project.id ? null : project.id;
      this.render();
      if (this.openMenuProjectId === project.id) {
        this.root.querySelector<HTMLButtonElement>(`#project-menu-${project.id} button`)?.focus();
      }
    });
    menu.append(trigger);
    if (this.openMenuProjectId === project.id) {
      const popover = el("div", "project-menu-popover");
      popover.id = `project-menu-${project.id}`;
      popover.setAttribute("role", "menu");
      popover.setAttribute("aria-label", `Actions for ${project.name}`);
      popover.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        this.closeProjectMenu(project.id);
      });
      const edit = el("button", "project-menu-item", "Edit…");
      edit.type = "button";
      edit.setAttribute("role", "menuitem");
      edit.addEventListener("click", (e) => {
        e.stopPropagation();
        this.openEdit(project);
      });
      const rename = el("button", "project-menu-item", "Rename");
      rename.type = "button";
      rename.setAttribute("role", "menuitem");
      rename.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.promptRename(project);
      });
      const duplicate = el("button", "project-menu-item", "Duplicate");
      duplicate.type = "button";
      duplicate.setAttribute("role", "menuitem");
      duplicate.addEventListener("click", (e) => {
        e.stopPropagation();
        this.duplicate(project);
      });
      const deleting = this.deletingProjectIds.has(project.id);
      const remove = el(
        "button",
        "project-menu-item delete",
        deleting ? "Deleting…" : "Delete",
      );
      remove.type = "button";
      remove.setAttribute("role", "menuitem");
      remove.disabled = deleting;
      remove.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.confirmDelete(project);
      });
      // Reorder: final-resting-index semantics of store.moveProject make the
      // one-step moves index∓1. The menu stays open (openMenuProjectId is
      // untouched) so repeated nudges don't need re-opening it.
      // Archived projects keep their catalog slot (so Restore returns them to
      // place) but are invisible here, so a move targets the neighbouring
      // VISIBLE project's catalog index.
      const all = this.store.projects;
      const visible = all.filter((p) => !isArchived(p));
      const vIndex = visible.findIndex((p) => p.id === project.id);
      const prev = vIndex > 0 ? visible[vIndex - 1] : null;
      const next = vIndex !== -1 && vIndex < visible.length - 1 ? visible[vIndex + 1] : null;
      const moveUp = el("button", "project-menu-item", "Move up");
      moveUp.type = "button";
      moveUp.setAttribute("role", "menuitem");
      moveUp.disabled = prev === null;
      moveUp.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!prev) return;
        this.store.moveProject(project.id, all.findIndex((p) => p.id === prev.id));
        this.render();
      });
      const moveDown = el("button", "project-menu-item", "Move down");
      moveDown.type = "button";
      moveDown.setAttribute("role", "menuitem");
      moveDown.disabled = next === null;
      moveDown.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!next) return;
        this.store.moveProject(project.id, all.findIndex((p) => p.id === next.id));
        this.render();
      });
      const archiving = this.archivingProjectIds.has(project.id);
      const archive = el("button", "project-menu-item", archiving ? "Archiving…" : "Archive");
      archive.type = "button";
      archive.setAttribute("role", "menuitem");
      archive.disabled = archiving || deleting;
      archive.title = "Hide this project and close its terminals. Settings are kept.";
      archive.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.confirmArchive(project);
      });
      const openItems: HTMLButtonElement[] = [];
      if (project.kind === "local" || !project.host) {
        const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
        const openIn = (target: "explorer" | "vscode", label: string): HTMLButtonElement => {
          const item = el("button", "project-menu-item", label);
          item.type = "button";
          item.setAttribute("role", "menuitem");
          item.dataset.openRoot = target;
          item.title = project.root_directory || "(default working directory)";
          item.addEventListener("click", (e) => {
            e.stopPropagation();
            this.projectOpenErrors.delete(project.id);
            this.openMenuProjectId = null;
            this.render();
            openProjectRoot(target, project.root_directory ?? "", project.shell ?? "").catch(
              (err: unknown) => {
                this.projectOpenErrors.set(project.id, err instanceof Error ? err.message : String(err));
                this.render();
              },
            );
          });
          return item;
        };
        openItems.push(
          openIn("explorer", isMac ? "Open in Finder" : "Open in Explorer"),
          openIn("vscode", "Open in VS Code"),
        );
      }
      popover.append(...openItems, edit, rename, duplicate, moveUp, moveDown, archive, remove);
      menu.append(popover);
    }

    item.append(button, menu);
    const archiveError = this.projectArchiveErrors.get(project.id);
    if (archiveError !== undefined) {
      const failure = el("div", "form-error", `Archive failed: ${archiveError} The project was kept.`);
      failure.hidden = false;
      failure.setAttribute("role", "alert");
      failure.dataset.projectArchiveError = project.id;
      const retry = el("button", "project-menu-item", "Retry archive");
      retry.type = "button";
      retry.addEventListener("click", () => { void this.archiveConfirmed(project, false); });
      const force = el("button", "project-menu-item delete", "Archive anyway");
      force.type = "button";
      force.title = "Archive without remote cleanup. Persistent tmux sessions may stay on the host.";
      force.addEventListener("click", () => { void this.archiveConfirmed(project, true); });
      failure.append(retry, force);
      item.append(failure);
    }
    const openError = this.projectOpenErrors.get(project.id);
    if (openError !== undefined) {
      const failure = el("div", "form-error", openError);
      failure.hidden = false;
      failure.setAttribute("role", "alert");
      failure.dataset.projectOpenError = project.id;
      const dismiss = el("button", "project-menu-item", "Dismiss");
      dismiss.type = "button";
      dismiss.addEventListener("click", () => {
        this.projectOpenErrors.delete(project.id);
        this.render();
      });
      failure.append(dismiss);
      item.append(failure);
    }
    if (deleteError !== undefined) {
      const failure = el(
        "div",
        "form-error",
        `Project deletion failed: ${deleteError} The project was kept.`,
      );
      failure.hidden = false;
      failure.setAttribute("role", "alert");
      failure.dataset.projectDeleteError = project.id;
      const retry = el("button", "project-menu-item delete", "Retry delete");
      retry.type = "button";
      retry.dataset.projectDeleteRetry = project.id;
      retry.addEventListener("click", () => { void this.confirmDelete(project); });
      // Escape hatch when the remote cleanup can never succeed (host gone,
      // credentials revoked): the user already confirmed this delete once.
      const force = el("button", "project-menu-item delete", "Delete anyway");
      force.type = "button";
      force.title = "Delete without remote cleanup. Persistent tmux sessions may stay on the host.";
      force.dataset.projectDeleteForce = project.id;
      force.addEventListener("click", () => { void this.deleteConfirmed(project, true); });
      failure.append(retry, force);
      item.append(failure);
    }
    return item;
  }

  private closeProjectMenu(projectId: string): void {
    this.openMenuProjectId = null;
    this.render();
    this.root.querySelector<HTMLButtonElement>(`#project-menu-trigger-${projectId}`)?.focus();
  }

  /** Open the full "Edit…" form for a project: the creation form, re-targeted
   *  (pre-filled; submit updates in place). The form flavor follows the
   *  project's kind — ssh → SSH form; local → local form (the concrete
   *  CreateType only picks the create-mode title; edit mode shows a shell
   *  select of its own). */
  private openEdit(project: Project): void {
    this.openMenuProjectId = null;
    const isLocal = project.kind === "local" || !project.host;
    const type: CreateType = isLocal
      ? ((Object.entries(LOCAL_SHELL_TAG).find(
          ([, tag]) => tag === project.shell,
        )?.[0] as CreateType | undefined) ?? "powershell")
      : "ssh";
    this.create = { phase: "form", type, editingId: project.id };
    this.render();
  }

  /** F3 — prompt for a new name, apply the pure `renameProject`, persist + re-render. */
  private async promptRename(project: Project): Promise<void> {
    const next = await promptDialog({
      title: "Rename project",
      message: "Choose a name for this project.",
      inputLabel: "Project name",
      initialValue: project.name,
      confirmLabel: "Rename",
    });
    if (next === null) {
      this.closeProjectMenu(project.id);
      return;
    }
    this.store.mutateProject(project.id, (p) => renameProject(p, next));
    this.closeProjectMenu(project.id);
  }

  /** F4 — duplicate the project's config into a fresh empty workspace, select it. */
  private duplicate(project: Project): void {
    const clone = duplicateProject(project);
    this.openMenuProjectId = null;
    this.store.createProject(clone); // appends, selects, and persists
    this.render();
  }

  /**
   * Delete a project: confirm, tear down its panes (workstation.deleteProject
   * disposes each with `{ reap: true }`, killing its server-side tmux session),
   * drop its in-memory SSH secret, remove it from the catalog, then settle the
   * selection. The order matters:
   *  1) confirm (same window.confirm gate the pane close uses);
   *  2) compute the fallback from PRE-delete state (so the active-deletion case
   *     can mount a survivor FIRST, keeping the workstation's layout non-null);
   *  3) workstation.deleteProject — switch-first-then-dispose for an active delete;
   *  4) drop the in-memory auth (secrets never persist anyway);
   *  5) store.deleteProject — remove from the catalog + re-point selection;
   *  6) Policy B: deleting the LAST project recreates a fresh local one and
   *     switches to it (so the workstation never sits with a null layout);
   *     otherwise re-select the fallback for an active deletion (a non-active
   *     deletion leaves the selection unchanged).
   */
  private async confirmDelete(project: Project): Promise<void> {
    if (this.deletingProjectIds.has(project.id)) return;
    this.deletingProjectIds.add(project.id);
    try {
      const remoteTarget = `${project.username ? `${project.username}@` : ""}${project.host}`;
      const message = project.kind === "local" || !project.host
        ? `Delete project “${project.name}”? This terminates the local process for every pane in the project.`
        : `Delete project “${project.name}” on ${remoteTarget}? This deletes the persistent tmux session for every pane on the remote host. Switching projects or quitting only detaches them.`;
      const ok = await confirmDialog({
        title: "Delete project",
        message,
        confirmLabel: "Delete",
      });
      if (!ok) {
        this.closeProjectMenu(project.id);
        return;
      }
    } finally {
      this.deletingProjectIds.delete(project.id);
    }
    await this.deleteConfirmed(project, false);
  }

  /** Steps 2–6 of a confirmed delete. `force` (the "Delete anyway" escape
   *  hatch) removes the project even when a pane's close/reap fails. */
  private async deleteConfirmed(project: Project, force: boolean): Promise<void> {
    if (this.deletingProjectIds.has(project.id)) return;
    this.deletingProjectIds.add(project.id);
    try {
      this.projectDeleteErrors.delete(project.id);
      this.openMenuProjectId = project.id;
      this.render();

      // Fallback is computed from PRE-delete state.
      const remaining = this.store.projects.filter((p) => p.id !== project.id && !isArchived(p));
      const isActiveDeletion = project.id === this.store.selectedProjectId;
      const fallbackProject = remaining[0] ?? null;
      const fallback =
        isActiveDeletion && fallbackProject
          ? { project: fallbackProject, spawnFor: () => this.spawnFor(fallbackProject) }
          : null;

      await this.workstation.deleteProject(project.id, fallback, { force });
      this.authByProject.delete(project.id);
      this.store.deleteProject(project.id);

      if (remaining.length === 0) {
        // Policy B: never leave the workstation projectless — recreate + switch to a
        // fresh local project (createProject selects + persists it).
        const fresh = freshLocalProject();
        this.store.createProject(fresh);
        this.workstation.switchToProject(fresh, () => this.spawnFor(fresh));
      } else if (isActiveDeletion && fallbackProject) {
        this.store.select(fallbackProject.id);
      }

      this.openMenuProjectId = null;
    } catch (error: unknown) {
      this.projectDeleteErrors.set(
        project.id,
        error instanceof Error ? error.message : String(error),
      );
      this.openMenuProjectId = project.id;
    } finally {
      this.deletingProjectIds.delete(project.id);
      this.render();
    }
  }

  /** Short meta label for a local project (its shell, or "local"). */
  private localMeta(project: Project): string {
    switch (project.shell) {
      case "pwsh":
        return "local · PowerShell 7";
      case "powershell":
        return "local · PowerShell";
      case "wsl":
        return "local · WSL";
      case "cmd":
        return "local · Command Prompt";
      default:
        return "local";
    }
  }

  /** Open the project — restore its saved pane arrangement (F1). Re-selecting the
   *  already-active project just refocuses it (no new session); a never-opened
   *  project gets exactly one fresh pane. All handled by `switchToProject`. */
  private openProject(project: Project): void {
    this.workstation.switchToProject(project, () => this.spawnFor(project));
  }

  private renderSelectedDetail(): HTMLElement {
    const section = el("div", "sidebar-section detail");
    const project = this.store.selectedProject;
    if (!project) {
      section.append(el("div", "empty-hint", "Select a project."));
      return section;
    }
    section.append(this.renderWorkingDir(project), this.renderTodos(project));
    return section;
  }

  /** F2 — an editable working-directory field bound to `project.root_directory`
   *  (≙ Mac WorkingDirectoryPanel). Committing on blur/Enter applies the pure
   *  `setWorkingDir` and persists; NEW sessions then spawn in that directory
   *  (see `spawnFor`). Committing the unchanged value is a no-op re-render. */
  private renderWorkingDir(project: Project): HTMLElement {
    const block = el("div", "sidebar-block working-dir");
    block.append(el("div", "sidebar-section-title", "Working directory"));

    const form = el("form", "working-dir-form");
    this.guardFormComposition(form);
    const input = el("input", "field-input working-dir-input");
    input.type = "text";
    input.id = `working-directory-${project.id}`;
    input.setAttribute("aria-label", "Working directory");
    input.value = project.root_directory ?? "";
    input.placeholder = "Default (host)";
    form.append(input);

    const commit = (): void => {
      if (input.value.trim() === (project.root_directory ?? "").trim()) return;
      this.store.mutateProject(project.id, (p) => setWorkingDir(p, input.value));
      // Re-render so the project-row click/open closures re-capture the FRESH
      // project (with the new root_directory); otherwise NEW sessions spawned
      // from those stale closures keep the old cwd (the propagation bug).
      this.render();
    };
    // Enter commits (submit). commit() re-renders, replacing this input element,
    // so there is no detached node to blur afterwards (the old input.blur() ran
    // on a node already swapped out of the DOM).
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      commit();
    });
    input.addEventListener("blur", commit);

    block.append(form);
    if (project.kind !== "local" && project.ssh_session_mode === "shell") {
      block.append(el("div", "field-label ssh-session-hint", "기본 SSH 셸은 홈에서 시작합니다. 이 경로는 파일 패널에 적용됩니다."));
    }
    return block;
  }

  private renderTodos(project: Project): HTMLElement {
    const block = el("div", "sidebar-block todos");
    block.append(el("div", "sidebar-section-title", "ToDos"));

    const form = el("form", "todo-form");
    this.guardFormComposition(form);
    const input = el("input", "todo-input");
    input.type = "text";
    input.id = `new-todo-${project.id}`;
    input.setAttribute("aria-label", "New ToDo");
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
        // Pointer-drag onto a terminal pane types the text there (no Enter).
        // Deliberately NOT HTML5 DnD: the webview's native drag pipeline proved
        // unreliable in the packaged app (drops never fired on Windows even
        // with dragDropEnabled:false), so this uses the same window-listener
        // pointer pattern as the pane dividers. A plain click stays a click —
        // the drag only starts past a small movement threshold.
        item.addEventListener("pointerdown", (e) => {
          if (e.button !== 0) return;
          // The checkbox and delete button keep their own click behavior.
          if (e.target instanceof HTMLElement && e.target.closest("input, button")) return;
          this.beginTodoDrag(e, { id: todo.id, text: todo.text });
        });
        const checkbox = el("input", "todo-checkbox");
        checkbox.type = "checkbox";
        checkbox.id = `todo-${todo.id}`;
        checkbox.checked = todo.done;
        checkbox.addEventListener("change", () => {
          this.store.mutateProject(project.id, (p) => toggleTodo(p, todo.id));
          // Newly completed (was not done) → drop its pin from every pane.
          if (!todo.done) this.workstation.unpinTodoEverywhere(todo.id);
          this.render();
        });
        const label = el("label", "todo-text", todo.text);
        label.htmlFor = checkbox.id;
        const remove = el("button", "todo-delete", "✕");
        remove.type = "button";
        remove.title = "Delete";
        remove.addEventListener("click", () => {
          this.store.mutateProject(project.id, (p) => deleteTodo(p, todo.id));
          this.workstation.unpinTodoEverywhere(todo.id); // drop its pin from every pane
          this.render();
        });
        item.append(checkbox, label, remove);
        list.append(item);
      }
    }
    block.append(list);
    return block;
  }

  /** Movement (px) before a ToDo press becomes a drag — clicks stay clicks. */
  private static readonly TODO_DRAG_THRESHOLD = 5;

  /** Pointer-based ToDo drag: a cursor-following ghost chip + live pane
   *  highlight, dropped via hit-test on release (workstation.dropTodoAt).
   *  Listeners live on WINDOW so a re-render mid-drag can't kill the gesture
   *  (the divider-drag lesson). */
  private beginTodoDrag(down: PointerEvent, todo: { id: string; text: string }): void {
    const startX = down.clientX;
    const startY = down.clientY;
    let ghost: HTMLElement | null = null;

    const finish = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      document.body.classList.remove("todo-dragging");
      ghost?.remove();
    };
    const onMove = (e: PointerEvent): void => {
      if (!ghost) {
        if (
          Math.hypot(e.clientX - startX, e.clientY - startY) < Sidebar.TODO_DRAG_THRESHOLD
        ) {
          return;
        }
        ghost = el("div", "todo-drag-ghost", todo.text);
        document.body.append(ghost);
        document.body.classList.add("todo-dragging");
      }
      e.preventDefault();
      ghost.style.left = `${e.clientX + 10}px`;
      ghost.style.top = `${e.clientY + 8}px`;
      this.workstation.highlightPaneAt(e.clientX, e.clientY);
    };
    const onUp = (e: PointerEvent): void => {
      const dragged = ghost !== null;
      finish();
      if (dragged) this.workstation.dropTodoAt(e.clientX, e.clientY, todo);
    };
    const onCancel = (): void => {
      finish();
      this.workstation.clearPaneHighlight();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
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
    input.id = `sidebar-${name}`;
    input.name = name;
    input.dataset.sidebarField = name;
    input.value = value;
    input.placeholder = label;
    const fieldLabel = el("label", "field-label", label);
    fieldLabel.htmlFor = input.id;
    field.append(fieldLabel, input);
    form.append(field);
    return input;
  }

  private guardFormComposition(form: HTMLFormElement): void {
    const guard = new CompositionGuard();
    form.addEventListener("compositionstart", () => guard.start());
    form.addEventListener("compositionend", (event) => guard.end(event.timeStamp));
    form.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Enter" || !guard.shouldSuppress(event)) return;
        if (!guard.isComposing(event)) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      true,
    );
  }

  /** Build the spawn config for a project (ssh with its in-memory auth, or local
   *  with its persisted shell kind).
   *
   *  Connection secrets are never persisted, so an SSH project restored from disk
   *  has no captured auth: we spawn ssh with empty credentials and let the backend
   *  report the auth failure inline in the pane. Re-running the SSH form
   *  re-captures credentials.
   *
   *  The local branch attaches the persisted `shell` tag. The `SpawnConfig` union
   *  lives in the fenced `src/term/pane.ts` (which this agent must NOT edit) and
   *  has no `shell` field; to add it WITHOUT editing that file — and without
   *  tripping tsc's excess-property check on an object literal — we widen the
   *  literal to `SpawnConfig & LocalSpawnExtras` (`LocalSpawnExtras` is defined in
   *  ipc.ts). `pane.ts` spreads the whole spawn object into the `spawn` invoke
   *  payload (`{ ...this.spawnConfig }`), so the extra `shell` property flows
   *  through to the Rust `SpawnConfig.shell` field untouched. */
  private spawnFor(project: Project): SpawnConfig {
    // Re-read the LIVE project from the store at call time. Closures created
    // before a re-render (switchToProject's `() => this.spawnFor(project)`,
    // confirmDelete's fallback) capture a stale `project`; the store lookup
    // resolves the current root_directory/kind/shell/auth-by-id so a NEW pane
    // always spawns with the latest working directory.
    const fresh = this.store.project(project.id) ?? project;
    const isLocal = fresh.kind === "local" || !fresh.host;
    if (isLocal) {
      const local: SpawnConfig & LocalSpawnExtras = {
        kind: "local",
        ...(fresh.root_directory ? { cwd: fresh.root_directory } : {}),
        ...(fresh.shell ? { shell: fresh.shell } : {}),
      };
      return local;
    }
    const auth: SshAuth =
      this.authByProject.get(fresh.id) ?? { method: "password", password: "" };
    // The backend reads the top-level `cwd` into `SshConfig.root_directory` (the
    // tmux `cd` prefix), so NEW ssh sessions open in the project's working dir.
    const ssh: SpawnConfig & SshSpawnExtras = {
      kind: "ssh",
      ssh: {
        host: fresh.host,
        port: fresh.port || 22,
        username: fresh.username,
        auth,
        persistent: fresh.ssh_session_mode !== "shell",
      },
      ...(fresh.root_directory ? { cwd: fresh.root_directory } : {}),
    };
    return ssh;
  }

  /**
   * Build a project-aware spawn config for the project with `projectId`, looked
   * up LIVE from the store (reusing `spawnFor`'s fresh-lookup + the encapsulated
   * `authByProject`). Lets `main.ts`'s `makeSpawnConfig` produce a config for the
   * active project (split / "New pane") without reaching into `authByProject`.
   * Falls back to the bare local shell when the id is unknown.
   */
  spawnConfigFor(projectId: string): SpawnConfig {
    const project = this.store.project(projectId);
    if (!project) return { kind: "local" };
    return this.spawnFor(project);
  }
}

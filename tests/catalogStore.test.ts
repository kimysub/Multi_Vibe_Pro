// Pure-logic tests for the sidebar's catalog mutations (plan W9-1). These cover
// the project + ToDo transforms that back the sidebar; CatalogStore's
// persistence (saveCatalog) is graceful/no-op without a backend and not under
// test here.
//
// Run: node --test tests/catalogStore.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import type { Catalog, Project } from "../src/ipc.ts";
import { CatalogStore } from "../src/ui/catalogStore.ts";
import { startupProject, startupFontSize } from "../src/ui/catalogPreferences.ts";
import {
  makeProject,
  makeLocalProject,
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
} from "../src/ui/projectMutations.ts";

function sampleProject(overrides: Partial<Project> = {}): Project {
  return {
    id: "p1",
    name: "Box",
    host: "example.com",
    port: 22,
    username: "me",
    root_directory: "",
    sessions: [],
    pane_layout: null,
    focused_session_id: null,
    todos: [],
    ...overrides,
  };
}

test("desktop startup preferences restore and survive unrelated catalog saves", async () => {
  const projects = [sampleProject(), sampleProject({ id: "p2", name: "Second" })];
  const catalog: Catalog = { projects, last_project_id: "p2", terminal_font_size: 19 };
  assert.equal(startupProject(catalog)?.id, "p2");
  assert.equal(startupFontSize(catalog, 13, 8, 28), 19);
  assert.equal(startupProject({ ...catalog, last_project_id: "deleted" })?.id, "p1");
  assert.equal(startupFontSize({ ...catalog, terminal_font_size: NaN }, 13, 8, 28), 13);
  assert.equal(startupFontSize({ ...catalog, terminal_font_size: 300 }, 13, 8, 28), 28);
  const saved: Catalog[] = [];
  const store = new CatalogStore(catalog, null, { save: async snapshot => {
    saved.push(structuredClone(snapshot)); return { preserved_catalog_path: null };
  }});
  assert.equal(store.selectedProjectId, "p2");
  store.setSidebarCollapsed(true);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(saved.at(-1)?.last_project_id, "p2");
  assert.equal(saved.at(-1)?.terminal_font_size, 19);
  store.select("p1");
  store.setTerminalFontSize(20);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(saved.at(-1)?.last_project_id, "p1");
  assert.equal(saved.at(-1)?.terminal_font_size, 20);
});

test("SSH shell mode survives create, edit, duplicate and layout reconciliation", () => {
  const project = makeProject({
    name: "Windows", host: "example.com", port: 22, username: "me",
    rootDirectory: "/c/work", sshSessionMode: "shell",
  });
  assert.equal(project.ssh_session_mode, "shell");
  const edited = editProject(project, { name: "Renamed", rootDirectory: "/c/next" });
  assert.equal(edited.ssh_session_mode, "shell");
  assert.equal(duplicateProject(edited).ssh_session_mode, "shell");
  const restored = reconcileArrangementIntoProject(edited, { kind: "leaf", id: "pane-one" }, "pane-one");
  assert.equal(restored.ssh_session_mode, "shell");
  const tmux = editProject(edited, {
    name: "Renamed", rootDirectory: "", sshSessionMode: "tmux",
  });
  assert.equal(tmux.ssh_session_mode, "tmux");
});

test("makeProject fills defaults and a fresh uuid", () => {
  const a = makeProject({ name: "", host: "h.example", port: 2200, username: "u", rootDirectory: "/srv" });
  assert.equal(a.host, "h.example");
  assert.equal(a.port, 2200);
  assert.equal(a.username, "u");
  assert.equal(a.root_directory, "/srv");
  assert.equal(a.name, "h.example", "blank name falls back to host");
  assert.equal(a.kind, "ssh", "SSH project carries kind=ssh");
  assert.equal(a.shell, "", "SSH project has no shell tag");
  assert.deepEqual(a.todos, []);
  assert.equal(typeof a.id, "string");
  assert.ok(a.id.length >= 8);

  const b = makeProject({ name: "Named", host: "h2", port: 22, username: "u", rootDirectory: "" });
  assert.equal(b.name, "Named");
  assert.notEqual(a.id, b.id, "each project gets a distinct id");
});

test("makeLocalProject sets kind=local + the shell tag and a sensible name", () => {
  const ps = makeLocalProject({ name: "", shell: "powershell", rootDirectory: "" });
  assert.equal(ps.kind, "local");
  assert.equal(ps.shell, "powershell");
  assert.equal(ps.host, "", "local project has no host");
  assert.equal(ps.username, "");
  assert.equal(ps.name, "PowerShell", "blank name falls back to the shell label");
  assert.deepEqual(ps.todos, []);

  const wsl = makeLocalProject({ name: "Box", shell: "wsl", rootDirectory: "/home/me" });
  assert.equal(wsl.kind, "local");
  assert.equal(wsl.shell, "wsl");
  assert.equal(wsl.name, "Box", "explicit name wins");
  assert.equal(wsl.root_directory, "/home/me");

  // An empty shell tag means "host default": named "Local shell".
  const def = makeLocalProject({ name: "", shell: "", rootDirectory: "" });
  assert.equal(def.shell, "");
  assert.equal(def.name, "Local shell");
});

test("localShellLabel maps each tag to a human label", () => {
  assert.equal(localShellLabel("pwsh"), "PowerShell 7");
  assert.equal(localShellLabel("powershell"), "PowerShell");
  assert.equal(localShellLabel("wsl"), "WSL");
  assert.equal(localShellLabel("cmd"), "Command Prompt");
  assert.equal(localShellLabel(""), "Local shell", "unknown/empty -> default label");
  assert.equal(localShellLabel("bash"), "Local shell");
});

test("addProject appends without mutating the input catalog", () => {
  const cat: Catalog = { projects: [] };
  const p = sampleProject();
  const next = addProject(cat, p);
  assert.equal(next.projects.length, 1);
  assert.equal(cat.projects.length, 0, "original catalog is unchanged");
  assert.equal(next.projects[0].id, "p1");
});

test("replaceProject swaps by id and is a no-op for an unknown id", () => {
  const cat: Catalog = { projects: [sampleProject({ id: "p1", name: "Old" })] };
  const updated = replaceProject(cat, sampleProject({ id: "p1", name: "New" }));
  assert.equal(updated.projects[0].name, "New");
  // Unknown id leaves the list intact.
  const same = replaceProject(cat, sampleProject({ id: "ghost", name: "Nope" }));
  assert.equal(same.projects.length, 1);
  assert.equal(same.projects[0].name, "Old");
});

test("removeProject removes the target, keeps others, no-ops on unknown, no mutation", () => {
  const a = sampleProject({ id: "a", name: "A" });
  const b = sampleProject({ id: "b", name: "B" });
  const c = sampleProject({ id: "c", name: "C" });
  const cat: Catalog = { projects: [a, b, c] };

  // Removes only the target, preserving the others' order.
  const after = removeProject(cat, "b");
  assert.deepEqual(
    after.projects.map((p) => p.id),
    ["a", "c"],
    "only the target is removed; survivors keep their order",
  );

  // Unknown id is a no-op (all survive).
  const unchanged = removeProject(cat, "ghost");
  assert.deepEqual(
    unchanged.projects.map((p) => p.id),
    ["a", "b", "c"],
    "unknown id removes nothing",
  );

  // The input catalog is never mutated.
  assert.equal(cat.projects.length, 3, "input catalog is not mutated");
  assert.notEqual(after, cat, "returns a new catalog object");
  assert.notEqual(after.projects, cat.projects, "returns a new projects array");
});

test("setWorkingDir trims and replaces root_directory without mutating input", () => {
  const p0 = sampleProject({ root_directory: "/old" });
  const p1 = setWorkingDir(p0, "  /srv/app  ");
  assert.equal(p1.root_directory, "/srv/app");
  assert.equal(p0.root_directory, "/old", "input project is not mutated");
  // An empty/whitespace value clears it (back to the host default).
  const cleared = setWorkingDir(p0, "   ");
  assert.equal(cleared.root_directory, "");
});

test("renameProject trims; an empty name keeps the old one", () => {
  const p0 = sampleProject({ name: "Box" });
  const renamed = renameProject(p0, "  New Box  ");
  assert.equal(renamed.name, "New Box");
  assert.equal(p0.name, "Box", "input project is not mutated");
  assert.equal(renameProject(p0, "   ").name, "Box", "blank rename is a no-op");
  assert.equal(renameProject(p0, "").name, "Box");
});

test("duplicateProject clones config into a fresh empty workspace", () => {
  const source = sampleProject({
    id: "src",
    name: "Prod",
    kind: "ssh",
    shell: "",
    host: "prod.example",
    port: 2200,
    username: "deploy",
    root_directory: "/srv/app",
    sessions: [{ id: "s1", title: "Session", tmux_id: "t1", order: 0 }],
    pane_layout: { leaf: "s1" } as unknown as Project["pane_layout"],
    focused_session_id: "s1",
    todos: [{ id: "td1", text: "ship it", done: false }],
  });
  const clone = duplicateProject(source);

  // A brand-new identity.
  assert.notEqual(clone.id, source.id, "clone gets a fresh uuid");
  assert.equal(typeof clone.id, "string");
  assert.ok(clone.id.length >= 8);
  assert.equal(clone.name, "Prod copy", 'name is "<name> copy"');

  // Connection config copies verbatim.
  assert.equal(clone.kind, "ssh");
  assert.equal(clone.shell, "");
  assert.equal(clone.host, "prod.example");
  assert.equal(clone.port, 2200);
  assert.equal(clone.username, "deploy");
  assert.equal(clone.root_directory, "/srv/app");

  // But it is an EMPTY workspace.
  assert.deepEqual(clone.sessions, [], "sessions are empty");
  assert.deepEqual(clone.todos, [], "todos are empty");
  assert.equal(clone.pane_layout, null, "pane_layout is null");
  assert.equal(clone.focused_session_id, null, "focused_session_id is null");

  // Source is untouched.
  assert.equal(source.sessions.length, 1);
  assert.equal(source.todos?.length, 1);
});

test("duplicateProject copies a local project's shell tag too", () => {
  const source = makeLocalProject({ name: "Box", shell: "wsl", rootDirectory: "/home/me" });
  const clone = duplicateProject(source);
  assert.equal(clone.kind, "local");
  assert.equal(clone.shell, "wsl");
  assert.equal(clone.root_directory, "/home/me");
  assert.equal(clone.name, "Box copy");
});

test("projectTodos defaults to [] when the field is absent", () => {
  const legacy = sampleProject();
  delete (legacy as { todos?: unknown }).todos;
  assert.deepEqual(projectTodos(legacy), []);
});

test("addTodo appends a non-empty trimmed item; ignores blanks", () => {
  const p0 = sampleProject();
  const p1 = addTodo(p0, "  buy milk  ");
  assert.equal(projectTodos(p1).length, 1);
  assert.equal(projectTodos(p1)[0].text, "buy milk");
  assert.equal(projectTodos(p1)[0].done, false);
  assert.deepEqual(projectTodos(p0), [], "input project is not mutated");

  const p2 = addTodo(p1, "   ");
  assert.equal(projectTodos(p2).length, 1, "blank text is ignored");
});

test("toggleTodo flips only the targeted item", () => {
  const p1 = addTodo(addTodo(sampleProject(), "a"), "b");
  const [a, b] = projectTodos(p1);
  const toggled = toggleTodo(p1, a.id);
  const todos = projectTodos(toggled);
  assert.equal(todos.find((t) => t.id === a.id)?.done, true);
  assert.equal(todos.find((t) => t.id === b.id)?.done, false);
});

test("deleteTodo removes only the targeted item", () => {
  const p1 = addTodo(addTodo(sampleProject(), "a"), "b");
  const [a, b] = projectTodos(p1);
  const after = deleteTodo(p1, a.id);
  const todos = projectTodos(after);
  assert.equal(todos.length, 1);
  assert.equal(todos[0].id, b.id);
});

// ── moveProject (drag-to-reorder) ───────────────────────────────────────────

/** Catalog of three projects with ids a, b, c (in that order). */
function sampleCatalog(): Catalog {
  return {
    projects: [
      sampleProject({ id: "a", name: "A" }),
      sampleProject({ id: "b", name: "B" }),
      sampleProject({ id: "c", name: "C" }),
    ],
  };
}

const idsOf = (c: Catalog): string[] => c.projects.map((p) => p.id);

test("moveProject moves forward to the final resting index", () => {
  const next = moveProject(sampleCatalog(), "a", 2);
  assert.deepEqual(idsOf(next), ["b", "c", "a"]);
});

test("moveProject moves backward", () => {
  const next = moveProject(sampleCatalog(), "c", 0);
  assert.deepEqual(idsOf(next), ["c", "a", "b"]);
});

test("moveProject clamps an out-of-range index", () => {
  assert.deepEqual(idsOf(moveProject(sampleCatalog(), "a", 99)), ["b", "c", "a"]);
  assert.deepEqual(idsOf(moveProject(sampleCatalog(), "c", -5)), ["c", "a", "b"]);
});

test("moveProject with an unknown id is a no-op", () => {
  const base = sampleCatalog();
  assert.deepEqual(idsOf(moveProject(base, "nope", 1)), ["a", "b", "c"]);
});

test("moveProject is pure (the input catalog is untouched)", () => {
  const base = sampleCatalog();
  moveProject(base, "a", 2);
  assert.deepEqual(idsOf(base), ["a", "b", "c"]);
});

test("moveProject to the same position keeps the order", () => {
  assert.deepEqual(idsOf(moveProject(sampleCatalog(), "b", 1)), ["a", "b", "c"]);
});

// ── editProject (full "Edit…" action) ───────────────────────────────────────

test("editProject changes ssh connection fields and trims", () => {
  const base = sampleProject({ kind: "ssh" });
  const edited = editProject(base, {
    name: "  Prod  ",
    rootDirectory: " /srv/app ",
    host: " new.example.com ",
    port: 2222,
    username: " deploy ",
  });
  assert.equal(edited.name, "Prod");
  assert.equal(edited.host, "new.example.com");
  assert.equal(edited.port, 2222);
  assert.equal(edited.username, "deploy");
  assert.equal(edited.root_directory, "/srv/app");
});

test("editProject preserves the workspace (id/kind/sessions/todos/layout/focus)", () => {
  const base = addTodo(
    sampleProject({
      kind: "ssh",
      sessions: [{ id: "s1", title: "Session", tmux_id: "s1", order: 0 }],
      focused_session_id: "s1",
    }),
    "keep me",
  );
  const edited = editProject(base, {
    name: "X",
    rootDirectory: "",
    host: "h",
    port: 22,
    username: "u",
  });
  assert.equal(edited.id, base.id);
  assert.equal(edited.kind, base.kind);
  assert.deepEqual(edited.sessions, base.sessions);
  assert.deepEqual(edited.todos, base.todos);
  assert.equal(edited.focused_session_id, "s1");
});

test("editProject: undefined fields keep the current values (local form omits ssh)", () => {
  const base = makeLocalProject({ name: "Loc", shell: "wsl", rootDirectory: "C:\\w" });
  const edited = editProject(base, { name: "Loc2", rootDirectory: "D:\\x" });
  assert.equal(edited.shell, "wsl");
  assert.equal(edited.host, "");
  assert.equal(edited.port, 22);
  assert.equal(edited.username, "");
  assert.equal(edited.root_directory, "D:\\x");
});

test("editProject: blank name falls back to host (ssh) / shell label (local)", () => {
  const ssh = editProject(sampleProject({ kind: "ssh" }), {
    name: "  ",
    rootDirectory: "",
    host: "box.example.com",
    port: 22,
    username: "me",
  });
  assert.equal(ssh.name, "box.example.com");

  const local = makeLocalProject({ name: "L", shell: "pwsh", rootDirectory: "" });
  const editedLocal = editProject(local, { name: "", rootDirectory: "", shell: "cmd" });
  assert.equal(editedLocal.name, localShellLabel("cmd"));
  assert.equal(editedLocal.shell, "cmd");
});

test("catalog transforms preserve catalog-level fields (terminal_font)", () => {
  const base: Catalog = { ...sampleCatalog(), terminal_font: "Menlo" };
  assert.equal(moveProject(base, "a", 2).terminal_font, "Menlo");
  assert.equal(addProject(base, sampleProject({ id: "d" })).terminal_font, "Menlo");
  assert.equal(removeProject(base, "a").terminal_font, "Menlo");
  assert.equal(
    replaceProject(base, sampleProject({ id: "b", name: "B2" })).terminal_font,
    "Menlo",
  );
});

// ── CatalogStore preferences + serialized persistence ───────────────────────

type PendingSave = {
  readonly catalog: Catalog;
  readonly allowRecoveryOverwrite: boolean;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
};

function controlledPersistence(): {
  readonly pending: PendingSave[];
  readonly save: (catalog: Catalog, allowRecoveryOverwrite: boolean) => Promise<void>;
} {
  const pending: PendingSave[] = [];
  return {
    pending,
    save: (catalog, allowRecoveryOverwrite) =>
      new Promise<void>((resolve, reject) => {
        pending.push({ catalog, allowRecoveryOverwrite, resolve, reject });
      }),
  };
}

test("CatalogStore applies legacy defaults and clamps persisted panel preferences", () => {
  // Given: a legacy catalog and one containing invalid persisted widths.
  const legacy = new CatalogStore({ projects: [] });
  const outOfRange = new CatalogStore({
    projects: [],
    sidebar_width: 10,
    file_panel_width: 50_000,
    file_panel_visible: true,
  });

  // When: preference getters are read.
  // Then: legacy defaults and contract bounds are returned.
  assert.equal(legacy.sidebarWidth, 280);
  assert.equal(legacy.filePanelWidth, 460);
  assert.equal(legacy.filePanelVisible, false);
  assert.equal(outOfRange.sidebarWidth, 200);
  assert.equal(outOfRange.filePanelWidth, 1000);
  assert.equal(outOfRange.filePanelVisible, true);
});

test("CatalogStore setters clamp values and serialize only the latest snapshot", async () => {
  // Given: a persistence adapter whose completions are controlled by the test.
  const persistence = controlledPersistence();
  const store = new CatalogStore({ projects: [] }, null, { save: persistence.save });

  // When: a second preference changes while the first snapshot is in flight.
  store.setSidebarWidth(320);
  store.setSidebarWidth(420);

  // Then: only the first snapshot starts until it completes.
  assert.equal(persistence.pending.length, 1);
  assert.equal(persistence.pending[0].catalog.sidebar_width, 320);
  persistence.pending[0].resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(persistence.pending.length, 2);
  assert.equal(persistence.pending[1].catalog.sidebar_width, 420);
  assert.equal(store.persistenceState.status, "saving");

  persistence.pending[1].resolve();
  await store.whenPersistenceSettled();
  assert.equal(store.persistenceState.status, "saved");
  assert.notEqual(store.persistenceState.lastSuccessfulSaveAt, null);
});

test("CatalogStore reports a failed save without starting an overlapping write", async () => {
  // Given: one in-flight save and a subscriber observing status transitions.
  const persistence = controlledPersistence();
  const store = new CatalogStore({ projects: [] }, null, { save: persistence.save });
  const statuses: string[] = [];
  const unsubscribe = store.subscribePersistence((state) => statuses.push(state.status));

  // When: the first save fails and another mutation occurs before explicit retry.
  store.setFilePanelWidth(600);
  store.setFilePanelVisible(true);
  persistence.pending[0].reject(new Error("test-owned write failure"));
  await Promise.resolve();
  await Promise.resolve();

  // Then: the failure is visible and no overlapping save starts.
  assert.equal(store.persistenceState.status, "failed");
  assert.equal(persistence.pending.length, 1);
  assert.deepEqual(statuses, ["idle", "saving", "failed"]);
  unsubscribe();
});

test("CatalogStore retry writes the latest snapshot after a concurrent failure", async () => {
  // Given: a failed write with a newer in-memory snapshot waiting.
  const persistence = controlledPersistence();
  const store = new CatalogStore({ projects: [] }, null, { save: persistence.save });
  store.setFilePanelWidth(600);
  store.setFilePanelVisible(true);
  persistence.pending[0].reject(new Error("test-owned write failure"));
  await Promise.resolve();
  await Promise.resolve();

  // When: retry is requested once.
  store.retryPersistence();

  // Then: the latest snapshot is written and success is reported only after completion.
  assert.equal(persistence.pending.length, 2);
  assert.equal(persistence.pending[1].catalog.file_panel_width, 600);
  assert.equal(persistence.pending[1].catalog.file_panel_visible, true);
  persistence.pending[1].resolve();
  await store.whenPersistenceSettled();
  assert.equal(store.persistenceState.status, "saved");
});

test("CatalogStore blocks automatic saves after corrupt load", () => {
  // Given: boot supplied a corrupt-catalog recovery state and controlled persistence.
  const persistence = controlledPersistence();
  const store = new CatalogStore({ projects: [] }, null, {
    save: persistence.save,
    recovery: { reason: "corrupt", catalogPath: "test-fixtures/catalog.json" },
  });

  // When: preferences change before recovery replacement is confirmed.
  store.setSidebarWidth(333);
  store.setFilePanelVisible(true);

  // Then: no write starts and recovery guidance remains observable.
  assert.equal(persistence.pending.length, 0);
  assert.deepEqual(store.persistenceState, {
    status: "recovery_required",
    lastSuccessfulSaveAt: null,
    reason: "corrupt",
    catalogPath: "test-fixtures/catalog.json",
  });

});

test("CatalogStore recovery retry explicitly preserves and writes the latest snapshot", async () => {
  // Given: a recovery-blocked store with a newer in-memory snapshot.
  const persistence = controlledPersistence();
  const store = new CatalogStore({ projects: [] }, null, {
    save: persistence.save,
    recovery: { reason: "corrupt", catalogPath: "test-fixtures/catalog.json" },
  });
  store.setSidebarWidth(333);
  store.setFilePanelVisible(true);

  // When: the user explicitly retries.
  store.retryPersistence();

  // Then: one recovery-authorized latest snapshot is written before success.
  assert.equal(persistence.pending.length, 1);
  assert.equal(persistence.pending[0].allowRecoveryOverwrite, true);
  assert.equal(persistence.pending[0].catalog.sidebar_width, 333);
  assert.equal(persistence.pending[0].catalog.file_panel_visible, true);
  persistence.pending[0].resolve();
  await store.whenPersistenceSettled();

  assert.equal(store.persistenceState.status, "saved");
});

test("CatalogStore retains the last successful save time when a later save fails", async () => {
  // Given: one successful persisted snapshot at a deterministic time.
  const persistence = controlledPersistence();
  const store = new CatalogStore({ projects: [] }, null, {
    save: persistence.save,
    now: () => 1234,
  });
  store.setSidebarWidth(300);
  persistence.pending[0].resolve();
  await store.whenPersistenceSettled();

  // When: a later snapshot fails to save.
  store.setSidebarWidth(301);
  persistence.pending[1].reject(new Error("test-owned later failure"));
  await store.whenPersistenceSettled();

  // Then: failure is visible with the prior success timestamp intact.
  assert.deepEqual(store.persistenceState, {
    status: "failed",
    lastSuccessfulSaveAt: 1234,
    message: "test-owned later failure",
  });
});

test("CatalogStore exposes the preserved original path after recovery succeeds", async () => {
  // Given: a recovery-blocked store whose backend reports a preserved original.
  const store = new CatalogStore({ projects: [] }, null, {
    recovery: { reason: "corrupt", catalogPath: "test-fixtures/catalog.json" },
    now: () => 5678,
    save: async () => ({ preserved_catalog_path: "test-fixtures/catalog.json.corrupt" }),
  });

  // When: explicit recovery completes.
  store.retryPersistence();
  await store.whenPersistenceSettled();

  // Then: the success state identifies the preserved bytes for user guidance.
  assert.deepEqual(store.persistenceState, {
    status: "saved",
    lastSuccessfulSaveAt: 5678,
    preservedCatalogPath: "test-fixtures/catalog.json.corrupt",
  });
});

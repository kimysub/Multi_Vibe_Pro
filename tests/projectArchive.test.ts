// Archive/restore transforms and archived-aware startup selection.
import test from "node:test";
import assert from "node:assert/strict";

import type { Catalog } from "../src/ipc.ts";
import { startupProject } from "../src/ui/catalogPreferences.ts";
import { CatalogStore } from "../src/ui/catalogStore.ts";
import {
  makeLocalProject,
  archiveProject,
  restoreProject,
  isArchived,
  addTodo,
} from "../src/ui/projectMutations.ts";

function project(name: string) {
  return makeLocalProject({ name, shell: "", rootDirectory: "D:/x" });
}

test("archive keeps settings and ToDos but drops saved panes; restore clears the flag", () => {
  const base = addTodo({ ...project("a"), pane_layout: { leaf: { id: "s1" } } as never, focused_session_id: "s1" }, "keep me");
  const archived = archiveProject(base);
  assert.equal(isArchived(archived), true);
  assert.equal(archived.pane_layout, null);
  assert.equal(archived.focused_session_id, null);
  assert.deepEqual(archived.sessions, []);
  assert.equal(archived.root_directory, base.root_directory);
  assert.equal(archived.todos?.[0]?.text, "keep me");
  const restored = restoreProject(archived);
  assert.equal(isArchived(restored), false);
  assert.equal(restored.pane_layout, null);
});

test("startup never selects an archived project", () => {
  const a = archiveProject(project("a"));
  const b = project("b");
  const catalog: Catalog = { projects: [a, b], last_project_id: a.id };
  assert.equal(startupProject(catalog)?.id, b.id);
  assert.equal(startupProject({ projects: [a] }), undefined);
});

test("deleting the selected project falls back to a non-archived one", () => {
  const sel = project("sel");
  const arch = archiveProject(project("arch"));
  const live = project("live");
  const store = new CatalogStore({ projects: [sel, arch, live] }, sel.id, {
    save: async () => ({ preserved_catalog_path: null }),
  });
  store.deleteProject(sel.id);
  assert.equal(store.selectedProjectId, live.id);
});

// Pure-logic tests for the sidebar's catalog mutations (plan W9-1). These cover
// the project + ToDo transforms that back the sidebar; CatalogStore's
// persistence (saveCatalog) is graceful/no-op without a backend and not under
// test here.
//
// Run: node --test tests/catalogStore.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import type { Catalog, Project } from "../src/ipc.ts";
import {
  makeProject,
  addProject,
  replaceProject,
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

test("makeProject fills defaults and a fresh uuid", () => {
  const a = makeProject({ name: "", host: "h.example", port: 2200, username: "u", rootDirectory: "/srv" });
  assert.equal(a.host, "h.example");
  assert.equal(a.port, 2200);
  assert.equal(a.username, "u");
  assert.equal(a.root_directory, "/srv");
  assert.equal(a.name, "h.example", "blank name falls back to host");
  assert.deepEqual(a.todos, []);
  assert.equal(typeof a.id, "string");
  assert.ok(a.id.length >= 8);

  const b = makeProject({ name: "Named", host: "h2", port: 22, username: "u", rootDirectory: "" });
  assert.equal(b.name, "Named");
  assert.notEqual(a.id, b.id, "each project gets a distinct id");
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

// Pure-logic tests for the project-aware pane arrangement (plan F1). These cover
// `arrangementForProject` (which layout/focus a project switch restores) and
// `reconcileArrangementIntoProject` (how a live arrangement is written back into
// a project for persistence). Both are pure (no DOM, no I/O), so they run under
// the native `node --test` runner without the Tauri runtime.
//
// Run: node --test tests/arrangement.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import type { Project } from "../src/ipc.ts";
import {
  leaf,
  split,
  leaves,
  toJSON,
  arrangementForProject,
} from "../src/layout/paneLayout.ts";
import { reconcileArrangementIntoProject } from "../src/ui/projectMutations.ts";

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

// A deterministic id minter so the "fresh leaf" cases are assertable.
function fixedNewId(value = "FRESH"): () => string {
  let n = 0;
  return () => (n++ === 0 ? value : `${value}-${n}`);
}

test("arrangementForProject: null pane_layout -> one fresh leaf, focused on it", () => {
  const project = sampleProject({ pane_layout: null });
  const { layout, focusedId } = arrangementForProject(project, fixedNewId("X"));
  assert.equal(layout.kind, "leaf");
  assert.deepEqual(leaves(layout), ["X"]);
  assert.equal(focusedId, "X", "focusedId is the fresh leaf");
});

test("arrangementForProject: a valid 2-leaf split round-trips and honors focus", () => {
  const saved = split("horizontal", 0.5, leaf("a"), leaf("b"));
  const project = sampleProject({
    pane_layout: toJSON(saved),
    sessions: [
      { id: "a", title: "Session", tmux_id: "a", order: 0 },
      { id: "b", title: "Session", tmux_id: "b", order: 1 },
    ],
    focused_session_id: "b",
  });
  const { layout, focusedId } = arrangementForProject(project, fixedNewId());
  assert.deepEqual(leaves(layout), ["a", "b"], "both leaves restored");
  assert.equal(focusedId, "b", "saved focus is honored");
});

test("arrangementForProject: malformed pane_layout JSON -> a fresh leaf", () => {
  const project = sampleProject({
    // A shape fromJSON cannot decode (throws) -> fall back to one fresh leaf.
    pane_layout: { bogus: 1 } as unknown as Project["pane_layout"],
  });
  const { layout, focusedId } = arrangementForProject(project, fixedNewId("Z"));
  assert.equal(layout.kind, "leaf");
  assert.deepEqual(leaves(layout), ["Z"]);
  assert.equal(focusedId, "Z");
});

test("arrangementForProject: stale focused_session_id falls back to leaves[0]", () => {
  const saved = split("horizontal", 0.5, leaf("a"), leaf("b"));
  const project = sampleProject({
    pane_layout: toJSON(saved),
    sessions: [
      { id: "a", title: "Session", tmux_id: "a", order: 0 },
      { id: "b", title: "Session", tmux_id: "b", order: 1 },
    ],
    focused_session_id: "ghost", // not a live leaf
  });
  const { layout, focusedId } = arrangementForProject(project, fixedNewId());
  assert.deepEqual(leaves(layout), ["a", "b"]);
  assert.equal(focusedId, "a", "stale focus falls back to the first leaf");
});

test("reconcileArrangementIntoProject: rebuilds sessions from leaves, preserving by id", () => {
  const project = sampleProject({
    sessions: [
      // An existing record (carries a distinct title/tmux_id/order) must be kept.
      { id: "a", title: "Keep me", tmux_id: "tmux-a", order: 7 },
    ],
  });
  const layout = split("horizontal", 0.5, leaf("a"), leaf("b"));
  const next = reconcileArrangementIntoProject(project, layout, "b");

  assert.equal(next.sessions.length, 2, "one session per leaf");
  const a = next.sessions.find((s) => s.id === "a");
  const b = next.sessions.find((s) => s.id === "b");
  assert.equal(a?.title, "Keep me", "existing record preserved verbatim");
  assert.equal(a?.tmux_id, "tmux-a");
  assert.equal(a?.order, 7);
  // A new leaf gets a synthesized default record.
  assert.equal(b?.title, "Session");
  assert.equal(b?.tmux_id, "b");
  assert.equal(b?.order, 1, "new leaf order is its index");

  // pane_layout serialized + focus set.
  assert.deepEqual(next.pane_layout, toJSON(layout), "pane_layout is the serialized tree");
  assert.equal(next.focused_session_id, "b");

  // Input project is not mutated.
  assert.equal(project.sessions.length, 1);
  assert.equal(project.pane_layout, null);
});

test("reconcileArrangementIntoProject: a single-leaf layout yields one session", () => {
  const project = sampleProject();
  const next = reconcileArrangementIntoProject(project, leaf("solo"), "solo");
  assert.equal(next.sessions.length, 1);
  assert.equal(next.sessions[0].id, "solo");
  assert.deepEqual(next.pane_layout, { leaf: "solo" });
  assert.equal(next.focused_session_id, "solo");
});

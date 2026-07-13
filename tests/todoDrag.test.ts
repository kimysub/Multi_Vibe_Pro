// Pure-logic test for the ToDo→pane text normalization. (The HTML5-DnD
// encode/parse helpers and their tests were removed with the pointer-drag
// rewrite, 2026-07-13 — the drag itself is DOM-driven and browser-verified.)
//
// Run: node --test tests/todoDrag.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import { insertTextForTodo } from "../src/ui/todoDrag.ts";

test("insertTextForTodo never yields a newline (type-only guarantee)", () => {
  const out = insertTextForTodo("deploy\nnow\n");
  assert.equal(out.includes("\n"), false);
  assert.equal(out, "deploy now");
  // Carriage returns are handled too, and a single-line value is unchanged.
  assert.equal(insertTextForTodo("git status\r\n").includes("\n"), false);
  assert.equal(insertTextForTodo("git status"), "git status");
});

// Pure-logic tests for the ToDo drag payload (encode/decode + the type-only,
// no-newline normalization). The DOM wiring (draggable rows, pane drop handlers,
// badge overlay) is browser-verifiable and not under test here.
//
// Run: node --test tests/todoDrag.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import {
  TODO_DND_MIME,
  encodeTodoDrag,
  parseTodoDrag,
  insertTextForTodo,
} from "../src/ui/todoDrag.ts";

/** Build a DataTransfer.getData-shaped getter over a {mime: value} map. */
function getter(map: Record<string, string>): (mime: string) => string {
  return (mime) => map[mime] ?? "";
}

test("encode → parse round-trips {id,text} via the custom MIME", () => {
  const data = { id: "abc-123", text: "npm test" };
  const raw = encodeTodoDrag(data);
  const parsed = parseTodoDrag(getter({ [TODO_DND_MIME]: raw }));
  assert.deepEqual(parsed, data);
});

test("parse returns null when nothing usable is present", () => {
  assert.equal(parseTodoDrag(getter({})), null);
});

test("parse does not throw on malformed JSON and falls back to text/plain", () => {
  // Malformed custom payload + a plain-text fallback → use the plain text.
  const parsed = parseTodoDrag(
    getter({ [TODO_DND_MIME]: "{not json", "text/plain": "deploy" }),
  );
  assert.deepEqual(parsed, { id: "", text: "deploy" });
});

test("parse returns null on malformed JSON with no plain-text fallback", () => {
  assert.equal(parseTodoDrag(getter({ [TODO_DND_MIME]: "{not json" })), null);
});

test("parse falls back to text/plain when only plain text is present", () => {
  const parsed = parseTodoDrag(getter({ "text/plain": "ls -la" }));
  assert.deepEqual(parsed, { id: "", text: "ls -la" });
});

test("parse rejects a JSON payload missing string id/text", () => {
  // Valid JSON but wrong shape → no custom hit; no plain fallback → null.
  assert.equal(parseTodoDrag(getter({ [TODO_DND_MIME]: '{"id":1}' })), null);
});

test("insertTextForTodo never yields a newline (type-only guarantee)", () => {
  const out = insertTextForTodo("deploy\nnow\n");
  assert.equal(out.includes("\n"), false);
  assert.equal(out, "deploy now");
  // Carriage returns are handled too, and a single-line value is unchanged.
  assert.equal(insertTextForTodo("git status\r\n").includes("\n"), false);
  assert.equal(insertTextForTodo("git status"), "git status");
});

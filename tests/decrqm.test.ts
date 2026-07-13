// Pure-logic tests for the DECRQM (Request Mode) bypass reply. The parser
// registration + PTY send are wired in pane.ts (browser side); here we lock the
// reply string and mode extraction.
//
// Run: node --test tests/decrqm.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import { decrqmMode, decrqmReply } from "../src/term/decrqm.ts";

test("decrqmReply: DEC-private query gets a `?...;0$y` (not recognized) reply", () => {
  assert.equal(decrqmReply(2026, false), "\x1b[?2026;0$y");
  assert.equal(decrqmReply(2004, false), "\x1b[?2004;0$y");
  assert.equal(decrqmReply(25, false), "\x1b[?25;0$y");
});

test("decrqmReply: ANSI query omits the `?`", () => {
  assert.equal(decrqmReply(4, true), "\x1b[4;0$y");
  assert.equal(decrqmReply(20, true), "\x1b[20;0$y");
});

test("decrqmMode: reads params[0], sub-param and empty tolerant", () => {
  assert.equal(decrqmMode([2026]), 2026);
  // Real xterm shape for `?2026:1$p`: the main value stays a bare number at [0]
  // and sub-params are a separate number[] at the NEXT index.
  assert.equal(decrqmMode([2026, [1]]), 2026);
  // Defensive: xterm never nests the main value itself, but the branch handles it.
  assert.equal(decrqmMode([[2026, 1]]), 2026);
  assert.equal(decrqmMode([]), 0);
});

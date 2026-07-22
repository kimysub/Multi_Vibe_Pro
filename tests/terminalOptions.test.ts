// Pure-logic tests for the pane terminal options builder. The crux is the
// macOptionClickForcesSelection flag — without it there is no way to drag-select
// over tmux mouse mode on macOS (see terminalOptions.ts).
//
// Run: node --test tests/terminalOptions.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import {
  buildTerminalOptions,
  TERMINAL_BACKGROUND,
  TERMINAL_FOREGROUND,
} from "../src/term/terminalOptions.ts";

test("macOptionClickForcesSelection is enabled (the ssh+tmux drag-copy fix)", () => {
  const opts = buildTerminalOptions("monospace", 14);
  assert.equal(opts.macOptionClickForcesSelection, true);
});

test("fontFamily and fontSize are passed through verbatim", () => {
  const opts = buildTerminalOptions("'Fira Code', monospace", 17);
  assert.equal(opts.fontFamily, "'Fira Code', monospace");
  assert.equal(opts.fontSize, 17);
});

test("keeps the established terminal defaults (cursorBlink, allowProposedApi, theme)", () => {
  const opts = buildTerminalOptions("monospace", 14);
  assert.equal(opts.cursorBlink, true);
  assert.equal(opts.allowProposedApi, true);
  assert.equal(opts.theme?.background, TERMINAL_BACKGROUND);
  assert.equal(opts.theme?.foreground, TERMINAL_FOREGROUND);
});

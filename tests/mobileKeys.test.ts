import { test } from "node:test";
import assert from "node:assert/strict";
import { blocksMobileGesture, encodeMobileKey, MobileKeyState } from "../src/term/mobileKeys.ts";

test("Ctrl then C sends SIGINT once and releases Ctrl", () => {
  const state = new MobileKeyState();
  state.toggle("ctrl");
  assert.equal(state.consume("c"), "\x03");
  assert.equal(state.consume("c"), "c");
});

test("a gesture ending native IME composition cannot also inject a terminal key", () => {
  assert.equal(blocksMobileGesture(true, Infinity), true);
  assert.equal(blocksMobileGesture(false, 0), true);
  assert.equal(blocksMobileGesture(false, 49), true);
  assert.equal(blocksMobileGesture(false, 100), false);
  assert.equal(blocksMobileGesture(false, Infinity), false);
});

test("reserved Ctrl punctuation remains terminal C0 bytes", () => {
  for (const [key, byte] of [["[", 27], ["\\", 28], ["]", 29], ["^", 30], ["_", 31], [" ", 0]] as const) {
    assert.equal(encodeMobileKey(key, { ctrl: true, alt: false }), String.fromCharCode(byte));
  }
});

test("Alt prefixes ESC and Ctrl Alt combines without app shortcuts", () => {
  assert.equal(encodeMobileKey("b", { ctrl: true, alt: false }), "\x02");
  assert.equal(encodeMobileKey("b", { ctrl: false, alt: true }), "\x1bb");
  assert.equal(encodeMobileKey("c", { ctrl: true, alt: true }), "\x1b\x03");
});

test("cursor keys honor DECCKM and xterm modifier sequences", () => {
  assert.equal(encodeMobileKey("ArrowUp", { ctrl: false, alt: false }), "\x1b[A");
  assert.equal(encodeMobileKey("ArrowLeft", { ctrl: false, alt: false }, true), "\x1bOD");
  assert.equal(encodeMobileKey("ArrowRight", { ctrl: true, alt: true }, true), "\x1b[1;7C");
  assert.equal(encodeMobileKey("Tab", { ctrl: false, alt: false }), "\t");
  assert.equal(encodeMobileKey("Escape", { ctrl: false, alt: false }), "\x1b");
});

test("composition, Unicode, paste and terminal reports pass through unchanged", () => {
  const state = new MobileKeyState();
  state.toggle("ctrl");
  for (const data of ["한", "hello", "\x1b[0n", "\r"]) assert.equal(state.transformInput(data, false), data);
  assert.equal(state.transformInput("c", true), "c");
  state.reset();
  assert.equal(state.transformInput("c", false), "c");
});

test("modifier toggles cancel and invalid control keys do not consume a latch", () => {
  const state = new MobileKeyState();
  state.toggle("ctrl");
  assert.equal(state.consume("한"), null);
  assert.equal(state.consume("1"), null);
  assert.equal(state.modifiers.ctrl, true);
  state.toggle("ctrl");
  assert.equal(state.consume("c"), "c");
});

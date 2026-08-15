// Pure-logic tests for copy-on-select (PuTTY-style). The DOM wiring (the
// mousedown/mouseup listeners + real xterm/clipboard) is browser-side; here we
// inject fakes for the selection source and clipboard, and pass the pointer
// travel as data.
//
// Run: node --test tests/selectionCopy.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import {
  handleSelectionCopy,
  SELECTION_DRAG_MIN_PX,
  type SelectionSource,
} from "../src/term/selectionCopy.ts";

// `SelectionSource` intentionally omits `clearSelection`, so "copy-on-select must
// not clear the selection" is a compile-time guarantee — the code under test
// cannot reach a clear method. The fake therefore only models the read side.
function fakeTerm(selection: string, hasSel = selection.length > 0): SelectionSource {
  return {
    hasSelection() {
      return hasSel;
    },
    getSelection() {
      return selection;
    },
  };
}

/** A fake clipboard recording the last write. */
function fakeClip(): { write(text: string): Promise<boolean>; wrote: string | null } {
  return {
    wrote: null,
    async write(text: string) {
      this.wrote = text;
      return true;
    },
  };
}

test("a real drag with a non-empty selection copies, returns 'copied'", async () => {
  const term = fakeTerm("selected text");
  const clip = fakeClip();
  const r = await handleSelectionCopy(term, clip, { movedPx: 5 });
  assert.equal(r, "copied");
  assert.equal(clip.wrote, "selected text");
});

test("a 3px twitch does NOT copy — the accidental-clipboard-overwrite bug", async () => {
  const term = fakeTerm("stray char");
  const clip = fakeClip();
  const r = await handleSelectionCopy(term, clip, { movedPx: 3 });
  assert.equal(r, "noop");
  assert.equal(clip.wrote, null, "a click must never touch the clipboard");
});

test("exactly SELECTION_DRAG_MIN_PX copies (the threshold is inclusive)", async () => {
  const term = fakeTerm("x");
  const clip = fakeClip();
  const r = await handleSelectionCopy(term, clip, { movedPx: SELECTION_DRAG_MIN_PX });
  assert.equal(r, "copied");
  assert.equal(clip.wrote, "x");
});

test("a dead-still click (0px) is a noop", async () => {
  const term = fakeTerm("whatever");
  const clip = fakeClip();
  const r = await handleSelectionCopy(term, clip, { movedPx: 0 });
  assert.equal(r, "noop");
  assert.equal(clip.wrote, null);
});

test("an unknown distance (NaN) is treated as a click, not a drag", async () => {
  const term = fakeTerm("whatever");
  const clip = fakeClip();
  const r = await handleSelectionCopy(term, clip, { movedPx: Number.NaN });
  assert.equal(r, "noop");
  assert.equal(clip.wrote, null);
});

test("no selection → 'noop', nothing written (even after a long drag)", async () => {
  const term = fakeTerm("");
  const clip = fakeClip();
  const r = await handleSelectionCopy(term, clip, { movedPx: 100 });
  assert.equal(r, "noop");
  assert.equal(clip.wrote, null);
});

test("hasSelection true but empty getSelection → 'noop' (empty string not copied)", async () => {
  const term = fakeTerm("", true);
  const clip = fakeClip();
  const r = await handleSelectionCopy(term, clip, { movedPx: 100 });
  assert.equal(r, "noop");
  assert.equal(clip.wrote, null);
});

test("the threshold is smaller than a terminal cell (single-char drags still copy)", () => {
  // Guards the UX regression risk: a one-character drag must remain copyable.
  assert.ok(SELECTION_DRAG_MIN_PX <= 4);
});

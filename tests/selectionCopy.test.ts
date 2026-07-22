// Pure-logic tests for copy-on-select (PuTTY-style). The DOM wiring (the mouseup
// listener + real xterm/clipboard) is browser-side; here we inject fakes for the
// selection source and clipboard.
//
// Run: node --test tests/selectionCopy.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import {
  handleSelectionCopy,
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

test("non-empty selection → copies to clipboard, returns 'copied'", async () => {
  const term = fakeTerm("selected text");
  const clip = fakeClip();
  const r = await handleSelectionCopy(term, clip);
  assert.equal(r, "copied");
  assert.equal(clip.wrote, "selected text");
});

test("no selection → 'noop', nothing written", async () => {
  const term = fakeTerm("");
  const clip = fakeClip();
  const r = await handleSelectionCopy(term, clip);
  assert.equal(r, "noop");
  assert.equal(clip.wrote, null);
});

test("hasSelection true but empty getSelection → 'noop' (empty string not copied)", async () => {
  const term = fakeTerm("", true);
  const clip = fakeClip();
  const r = await handleSelectionCopy(term, clip);
  assert.equal(r, "noop");
  assert.equal(clip.wrote, null);
});

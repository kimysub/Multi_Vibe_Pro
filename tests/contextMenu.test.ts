// Pure-logic tests for the right-click copy/paste decision (PuTTY-style). The
// DOM wiring (the contextmenu listener + real xterm/clipboard) is browser-side;
// here we inject fakes for the terminal surface and clipboard.
//
// Run: node --test tests/contextMenu.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import { handleRightClick, type TerminalSurface, type ClipboardIO } from "../src/term/contextMenu.ts";

/** A fake terminal surface recording paste/clear calls. */
function fakeTerm(selection: string): TerminalSurface & {
  cleared: boolean;
  pasted: string | null;
} {
  return {
    cleared: false,
    pasted: null,
    hasSelection() {
      return selection.length > 0 || this._hasSel;
    },
    getSelection() {
      return selection;
    },
    clearSelection() {
      this.cleared = true;
    },
    paste(text: string) {
      this.pasted = text;
    },
    // allow forcing hasSelection true with an empty getSelection (edge case)
    _hasSel: false,
  } as TerminalSurface & { cleared: boolean; pasted: string | null; _hasSel: boolean };
}

/** A fake clipboard recording writes/reads and returning a fixed read value. */
function fakeClip(
  readValue: string | null,
): ClipboardIO & { wrote: string | null; readCalled: boolean } {
  return {
    wrote: null,
    readCalled: false,
    async write(text: string) {
      this.wrote = text;
      return true;
    },
    async read() {
      this.readCalled = true;
      return readValue;
    },
  } as ClipboardIO & { wrote: string | null; readCalled: boolean };
}

test("selection present → copies to clipboard, clears selection, returns 'copied'", async () => {
  const term = fakeTerm("hello world");
  const clip = fakeClip(null);
  const r = await handleRightClick(term, clip);
  assert.equal(r, "copied");
  assert.equal(clip.wrote, "hello world");
  assert.equal(term.cleared, true);
  assert.equal(term.pasted, null, "must not paste when copying");
  assert.equal(clip.readCalled, false, "copy path must not read the clipboard");
});

test("no selection → pastes clipboard text at the cursor, returns 'pasted'", async () => {
  const term = fakeTerm("");
  const clip = fakeClip("pasted text");
  const r = await handleRightClick(term, clip);
  assert.equal(r, "pasted");
  assert.equal(term.pasted, "pasted text");
  assert.equal(clip.wrote, null, "must not copy when pasting");
  assert.equal(term.cleared, false);
});

test("no selection + empty clipboard → 'noop' (no paste)", async () => {
  const term = fakeTerm("");
  const clip = fakeClip(null);
  const r = await handleRightClick(term, clip);
  assert.equal(r, "noop");
  assert.equal(term.pasted, null);
});

test("no selection + empty-string clipboard → 'noop' (empty string is not pasted)", async () => {
  const term = fakeTerm("");
  const clip = fakeClip("");
  const r = await handleRightClick(term, clip);
  assert.equal(r, "noop");
  assert.equal(term.pasted, null);
});

test("hasSelection but empty getSelection → clears, does not copy or paste, 'noop'", async () => {
  const term = fakeTerm("");
  term._hasSel = true; // force hasSelection() true with empty getSelection()
  const clip = fakeClip("clip");
  const r = await handleRightClick(term, clip);
  assert.equal(r, "noop");
  assert.equal(clip.wrote, null);
  assert.equal(term.pasted, null);
  assert.equal(term.cleared, true, "an empty selection is still cleared");
});

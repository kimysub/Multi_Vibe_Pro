// Pure-logic tests for the right-click copy/paste decision (PuTTY-style). The
// DOM wiring (the mousedown snapshot + contextmenu listener + real
// xterm/clipboard) is browser-side; here we inject fakes for the terminal
// surface and clipboard and pass the snapshot as data.
//
// Run: node --test tests/contextMenu.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import {
  handleRightClick,
  type TerminalSurface,
  type ClipboardIO,
} from "../src/term/contextMenu.ts";

/** A fake terminal surface recording paste/clear calls.
 *
 *  `TerminalSurface` has no `hasSelection`, so "the decision comes from the
 *  mousedown snapshot" is a compile-time guarantee — the code under test cannot
 *  read live selection state even if it wanted to. */
function fakeTerm(selection: string): TerminalSurface & {
  cleared: boolean;
  pasted: string | null;
} {
  return {
    cleared: false,
    pasted: null,
    getSelection() {
      return selection;
    },
    clearSelection() {
      this.cleared = true;
    },
    paste(text: string) {
      this.pasted = text;
    },
  } as TerminalSurface & { cleared: boolean; pasted: string | null };
}

/** A fake clipboard recording writes/reads and returning a fixed read value.
 *  `onRead` runs while the read is in flight, so a test can mutate the world
 *  between the decision and its completion. */
function fakeClip(
  readValue: string | null,
  onRead?: () => void,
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
      onRead?.();
      return readValue;
    },
  } as ClipboardIO & { wrote: string | null; readCalled: boolean };
}

test("snapshot says selection → copies, clears selection, returns 'copied'", async () => {
  const term = fakeTerm("hello world");
  const clip = fakeClip(null);
  const r = await handleRightClick(term, clip, { hadSelectionAtPress: true });
  assert.equal(r, "copied");
  assert.equal(clip.wrote, "hello world");
  assert.equal(term.cleared, true);
  assert.equal(term.pasted, null, "must not paste when copying");
  assert.equal(clip.readCalled, false, "copy path must not read the clipboard");
});

test("snapshot says no selection → pastes clipboard text, returns 'pasted'", async () => {
  const term = fakeTerm("");
  const clip = fakeClip("pasted text");
  const r = await handleRightClick(term, clip, { hadSelectionAtPress: false });
  assert.equal(r, "pasted");
  assert.equal(term.pasted, "pasted text");
  assert.equal(clip.wrote, null, "must not copy when pasting");
  assert.equal(term.cleared, false);
});

test("a selection created by the right-press itself cannot flip a paste to a copy", async () => {
  // The reported misfire: tmux mouse mode lets the right-button press create a
  // selection, so a live `hasSelection()` read at contextmenu time turned an
  // intended PASTE into a COPY. Here the selection appears mid-flight and the
  // outcome must still be a paste.
  let selectionAppeared = false;
  const term = fakeTerm("accidentally selected");
  const clip = fakeClip("clipboard text", () => {
    selectionAppeared = true;
  });
  const r = await handleRightClick(term, clip, { hadSelectionAtPress: false });
  assert.equal(selectionAppeared, true, "the test must actually exercise the race");
  assert.equal(r, "pasted");
  assert.equal(term.pasted, "clipboard text");
  assert.equal(clip.wrote, null, "the mid-flight selection must not be copied");
  assert.equal(term.cleared, false);
});

test("snapshot says selection, but the live selection is now empty → 'noop', still cleared", async () => {
  const term = fakeTerm("");
  const clip = fakeClip("clip");
  const r = await handleRightClick(term, clip, { hadSelectionAtPress: true });
  assert.equal(r, "noop");
  assert.equal(clip.wrote, null);
  assert.equal(term.pasted, null);
  assert.equal(term.cleared, true, "an empty selection is still cleared");
  assert.equal(clip.readCalled, false, "the copy branch never reads the clipboard");
});

test("no selection + empty clipboard → 'noop' (no paste)", async () => {
  const term = fakeTerm("");
  const clip = fakeClip(null);
  const r = await handleRightClick(term, clip, { hadSelectionAtPress: false });
  assert.equal(r, "noop");
  assert.equal(term.pasted, null);
});

test("no selection + empty-string clipboard → 'noop' (empty string is not pasted)", async () => {
  const term = fakeTerm("");
  const clip = fakeClip("");
  const r = await handleRightClick(term, clip, { hadSelectionAtPress: false });
  assert.equal(r, "noop");
  assert.equal(term.pasted, null);
});

test("pasted clipboard text is CRLF-normalized (Windows clipboard)", async () => {
  const term = fakeTerm("");
  const clip = fakeClip("one\r\ntwo\r\n");
  const r = await handleRightClick(term, clip, { hadSelectionAtPress: false });
  assert.equal(r, "pasted");
  assert.equal(term.pasted, "one\ntwo\n");
});

test("a clipboard holding only NULs normalizes to empty → 'noop', no phantom Enter", async () => {
  const term = fakeTerm("");
  const clip = fakeClip("\0\0");
  const r = await handleRightClick(term, clip, { hadSelectionAtPress: false });
  assert.equal(r, "noop");
  assert.equal(term.pasted, null);
});

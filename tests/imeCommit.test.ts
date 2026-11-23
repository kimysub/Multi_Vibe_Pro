import { test } from "node:test";
import assert from "node:assert/strict";
import { ImeCommitState, plainImeInput } from "../src/term/imeCommit.ts";

test("compositionend commits its own data exactly once", () => {
  const s = new ImeCommitState();
  s.start(); s.update("ㅎ"); s.update("하"); s.update("한"); s.end("한");
  assert.equal(s.finalize(true), "한");
  assert.equal(s.finalize(true), "", "a second finalize has nothing left to send");
});

test("consecutive syllables commit in order with no timer involved", () => {
  const s = new ImeCommitState();
  const sent: string[] = [];
  for (const syllable of ["안", "녕", "하", "세", "요"]) {
    s.start(); s.update(syllable); s.end(syllable); sent.push(s.finalize(true));
  }
  assert.deepEqual(sent, ["안", "녕", "하", "세", "요"]);
});

test("a key that interrupts the composition commits the preview and suppresses the later end", () => {
  const s = new ImeCommitState();
  s.start(); s.update("요");
  assert.equal(s.finalize(false), "요");
  s.end("요");
  assert.equal(s.finalize(true), "", "the matching compositionend must not resend");
});

test("an interrupt without a following end does not swallow the next syllable", () => {
  const s = new ImeCommitState();
  s.start(); s.update("가"); assert.equal(s.finalize(false), "가");
  s.start(); s.update("나"); s.end("나");
  assert.equal(s.finalize(true), "나");
});

test("consonant moving to the next syllable: the committed data wins over the last preview", () => {
  // 각 + ㅏ → commits 가, new composition 가
  const s = new ImeCommitState();
  s.start(); s.update("가"); s.update("각"); s.end("가");
  assert.equal(s.finalize(true), "가");
});

test("compositionend without data falls back to the last preview", () => {
  const s = new ImeCommitState();
  s.start(); s.update("한");
  assert.equal(s.finalize(true), "한");
});

test("plainImeInput only forwards non-composition input that followed a 229 keydown", () => {
  const space = { inputType: "insertText", data: " ", isComposing: false };
  assert.equal(plainImeInput(space, true), " ");
  assert.equal(plainImeInput(space, false), null, "xterm owns input without a 229 keydown");
  assert.equal(plainImeInput({ inputType: "insertCompositionText", data: "한", isComposing: true }, true), null);
  assert.equal(plainImeInput({ inputType: "insertText", data: "한", isComposing: true }, true), null);
  assert.equal(plainImeInput({ inputType: "deleteContentBackward", data: null, isComposing: false }, true), "\x7f");
  assert.equal(plainImeInput({ inputType: "insertFromPaste", data: "x", isComposing: false }, true), null);
  assert.equal(plainImeInput({ inputType: "insertText", data: "", isComposing: false }, true), null);
  assert.equal(plainImeInput({ inputType: "insertLineBreak", data: null, isComposing: false }, true), "\r");
  assert.equal(plainImeInput({ inputType: "insertParagraph", data: null, isComposing: false }, true), "\r");
  assert.equal(plainImeInput({ inputType: "insertLineBreak", data: null, isComposing: false }, false), null);
});

test("an empty compositionend (cancelled composition) sends nothing", () => {
  const s = new ImeCommitState();
  s.start(); s.update("하"); s.update(""); s.end("");
  assert.equal(s.finalize(true), "");
});

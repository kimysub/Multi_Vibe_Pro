// Pure-logic tests for clipboard-paste normalization. The clipboard read and
// `term.paste()` call are browser-side; only the text rules live here.
//
// Run: node --test tests/paste.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import { normalizePaste, countPasteLines } from "../src/term/paste.ts";

test("CRLF becomes a single LF (the Windows double-newline bug)", () => {
  assert.equal(normalizePaste("a\r\nb\r\n"), "a\nb\n");
});

test("a lone CR becomes LF", () => {
  assert.equal(normalizePaste("a\rb"), "a\nb");
});

test("mixed CRLF / CR / LF all normalize to LF", () => {
  assert.equal(normalizePaste("a\r\nb\rc\nd"), "a\nb\nc\nd");
});

test("NUL bytes are stripped", () => {
  assert.equal(normalizePaste("a\0b\0"), "ab");
});

test("an interior CR inside CRLF is not double-converted", () => {
  assert.equal(normalizePaste("\r\n\r\n"), "\n\n");
});

test("text without line breaks passes through untouched", () => {
  assert.equal(normalizePaste("echo hello"), "echo hello");
});

test("empty string stays empty", () => {
  assert.equal(normalizePaste(""), "");
});

test("tabs and unicode (incl. Hangul) survive normalization", () => {
  assert.equal(normalizePaste("가나\t다\r\n라"), "가나\t다\n라");
});

test("countPasteLines: empty text is 0 lines", () => {
  assert.equal(countPasteLines(""), 0);
  assert.equal(countPasteLines("\0"), 0, "NUL-only text normalizes to empty");
});

test("countPasteLines: single line is 1", () => {
  assert.equal(countPasteLines("echo hi"), 1);
});

test("countPasteLines: a trailing newline is not an extra empty line", () => {
  assert.equal(countPasteLines("a\nb\n"), 2);
  assert.equal(countPasteLines("a\r\nb\r\n"), 2);
});

test("countPasteLines: no trailing newline still counts every line", () => {
  assert.equal(countPasteLines("a\nb\nc"), 3);
});

test("countPasteLines: interior blank lines are counted", () => {
  assert.equal(countPasteLines("a\n\nb"), 3);
});

test("countPasteLines: a bare newline is one (empty) line", () => {
  assert.equal(countPasteLines("\n"), 1);
});

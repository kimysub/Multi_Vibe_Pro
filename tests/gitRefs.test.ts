// Pure-logic tests for the lazygit panel's branch / log / stash parsers
// (gitRefs.ts). These consume the raw text the backend git builders produce; the
// DOM panel + IPC are graceful/no-op without a backend and not under test here.
//
// Run: node --test tests/gitRefs.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import { parseBranches, parseLog, parseStash } from "../src/filepanel/gitRefs.ts";

// The unit separator git emits for %x1f in the log format (built explicitly so
// the test source carries no raw control byte).
const US = String.fromCharCode(31);
const TAB = "\t";

test("parseBranches reads the current marker, upstream, and ahead/behind", () => {
  const raw = [
    ["*", "main", "origin/main", "ahead 2, behind 1"].join(TAB),
    [" ", "feature/x", "origin/feature/x", ""].join(TAB),
    [" ", "local-only", "", ""].join(TAB),
  ].join("\n");
  const bs = parseBranches(raw);
  assert.equal(bs.length, 3);

  assert.deepEqual(bs[0], {
    current: true,
    name: "main",
    upstream: "origin/main",
    ahead: 2,
    behind: 1,
  });
  assert.equal(bs[1].current, false);
  assert.equal(bs[1].name, "feature/x");
  assert.equal(bs[1].ahead, 0);
  assert.equal(bs[1].behind, 0);

  assert.equal(bs[2].name, "local-only");
  assert.equal(bs[2].upstream, null);
});

test("parseBranches skips blanks and a folded git error", () => {
  const raw = "fatal: not a git repository\n\n";
  assert.deepEqual(parseBranches(raw), []);
});

test("parseLog splits the 0x1f-separated fields", () => {
  const raw = [
    ["abc123def456", "abc123d", "Ada Lovelace", "2 hours ago", "feat: add thing"].join(US),
    ["999000111222", "9990001", "Alan Turing", "3 days ago", "fix: a bug; not a new field"].join(US),
  ].join("\n");
  const cs = parseLog(raw);
  assert.equal(cs.length, 2);
  assert.deepEqual(cs[0], {
    hash: "abc123def456",
    short: "abc123d",
    author: "Ada Lovelace",
    date: "2 hours ago",
    subject: "feat: add thing",
  });
  assert.equal(cs[1].author, "Alan Turing");
  assert.equal(cs[1].subject, "fix: a bug; not a new field");
});

test("parseLog skips malformed / short lines", () => {
  const raw = "fatal: your current branch 'main' does not have any commits yet\n";
  assert.deepEqual(parseLog(raw), []);
});

test("parseStash reads the index, ref, and message", () => {
  const raw = [
    "stash@{0}: WIP on main: 1a2b3c4 tweak the panel",
    "stash@{1}: On feature/x: experiment",
  ].join("\n");
  const ss = parseStash(raw);
  assert.equal(ss.length, 2);
  assert.deepEqual(ss[0], {
    index: 0,
    ref: "stash@{0}",
    message: "WIP on main: 1a2b3c4 tweak the panel",
  });
  assert.equal(ss[1].index, 1);
  assert.equal(ss[1].ref, "stash@{1}");
  assert.equal(ss[1].message, "On feature/x: experiment");
});

test("parseStash ignores non-stash lines (empty / error)", () => {
  assert.deepEqual(parseStash(""), []);
  assert.deepEqual(parseStash("fatal: not a git repository\n"), []);
});

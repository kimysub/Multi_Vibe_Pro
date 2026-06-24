// Pure-logic tests for the file panel's git-status parser + language detection
// (plan W9-4). The parser consumes the backend's raw `git status --porcelain=v2
// --branch` text (newline separated, stderr folded in via 2>&1); the DOM panel +
// IPC are graceful/no-op without a backend and not under test here.
//
// Run: node --test tests/gitStatus.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import { parseGitStatus } from "../src/filepanel/gitStatus.ts";
import { languageIdForPath } from "../src/filepanel/language.ts";

test("parses the branch header (head, upstream, ahead/behind)", () => {
  const raw = [
    "# branch.oid abc123",
    "# branch.head main",
    "# branch.upstream origin/main",
    "# branch.ab +2 -1",
  ].join("\n");
  const s = parseGitStatus(raw);
  assert.equal(s.branch, "main");
  assert.equal(s.upstream, "origin/main");
  assert.equal(s.ahead, 2);
  assert.equal(s.behind, 1);
  assert.deepEqual(s.entries, []);
  assert.equal(s.error, null);
});

test("a detached head reports a null branch", () => {
  const s = parseGitStatus("# branch.head (detached)\n");
  assert.equal(s.branch, null);
});

test("parses an ordinary modified entry (type-1)", () => {
  // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
  const raw =
    "# branch.head main\n" +
    "1 .M N... 100644 100644 100644 1111 2222 src/app.ts\n";
  const s = parseGitStatus(raw);
  assert.equal(s.entries.length, 1);
  assert.deepEqual(s.entries[0], {
    path: "src/app.ts",
    status: "M",
    untracked: false,
    index: ".",
    worktree: "M",
    staged: false,
    unstaged: true,
  });
});

test("parses a staged-added entry (index column carries the change)", () => {
  const raw = "1 A. N... 000000 100644 100644 0000 3333 new_file.py\n";
  const s = parseGitStatus(raw);
  assert.equal(s.entries[0].status, "A");
  assert.equal(s.entries[0].path, "new_file.py");
});

test("parses a deleted entry", () => {
  const raw = "1 .D N... 100644 100644 000000 4444 0000 gone.txt\n";
  const s = parseGitStatus(raw);
  assert.equal(s.entries[0].status, "D");
});

test("a path containing spaces is preserved as the final field", () => {
  const raw = "1 .M N... 100644 100644 100644 1111 2222 dir with spaces/a b.ts\n";
  const s = parseGitStatus(raw);
  assert.equal(s.entries[0].path, "dir with spaces/a b.ts");
});

test("parses a rename (type-2) keeping the NEW path before the TAB", () => {
  // 2 <XY> <sub> <…> <X###> <newPath>\t<origPath>
  const raw =
    "2 R. N... 100644 100644 100644 1111 2222 R100 new/name.ts\told/name.ts\n";
  const s = parseGitStatus(raw);
  assert.equal(s.entries.length, 1);
  assert.equal(s.entries[0].status, "R");
  assert.equal(s.entries[0].path, "new/name.ts");
});

test("parses an unmerged (type-u) entry", () => {
  // u <xy> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
  const raw =
    "u UU N... 100644 100644 100644 100644 1111 2222 3333 conflict.ts\n";
  const s = parseGitStatus(raw);
  assert.equal(s.entries.length, 1);
  assert.equal(s.entries[0].status, "U");
  assert.equal(s.entries[0].path, "conflict.ts");
});

test("parses untracked entries and marks them untracked", () => {
  const raw = "# branch.head main\n? scratch.log\n? build/out.js\n";
  const s = parseGitStatus(raw);
  assert.equal(s.entries.length, 2);
  assert.deepEqual(s.entries[0], {
    path: "scratch.log",
    status: "?",
    untracked: true,
    index: ".",
    worktree: "?",
    staged: false,
    unstaged: true,
  });
  assert.equal(s.entries[1].path, "build/out.js");
  assert.equal(s.entries[1].untracked, true);
});

test("exposes staged vs unstaged from the porcelain X/Y columns", () => {
  const raw = [
    "1 A. N... 000000 100644 100644 0000 3333 staged_only.py", // index set, worktree clean
    "1 .M N... 100644 100644 100644 1111 2222 unstaged_only.ts", // worktree only
    "1 MM N... 100644 100644 100644 1111 2222 both.ts", // staged AND unstaged
    "? brand_new.txt", // untracked → unstaged
  ].join("\n");
  const s = parseGitStatus(raw);
  const by = (p: string) => s.entries.find((e) => e.path === p)!;

  assert.equal(by("staged_only.py").staged, true);
  assert.equal(by("staged_only.py").unstaged, false);

  assert.equal(by("unstaged_only.ts").staged, false);
  assert.equal(by("unstaged_only.ts").unstaged, true);

  assert.equal(by("both.ts").staged, true);
  assert.equal(by("both.ts").unstaged, true);
  assert.equal(by("both.ts").index, "M");
  assert.equal(by("both.ts").worktree, "M");

  assert.equal(by("brand_new.txt").staged, false);
  assert.equal(by("brand_new.txt").unstaged, true);
});

test("an unmerged entry is unstaged (needs resolution)", () => {
  const s = parseGitStatus(
    "u UU N... 100644 100644 100644 100644 1111 2222 3333 conflict.ts\n",
  );
  assert.equal(s.entries[0].staged, false);
  assert.equal(s.entries[0].unstaged, true);
});

test("ignored (type-!) entries are skipped", () => {
  const raw = "# branch.head main\n! node_modules/\n? real.ts\n";
  const s = parseGitStatus(raw);
  assert.equal(s.entries.length, 1);
  assert.equal(s.entries[0].path, "real.ts");
});

test("a clean tree has a branch and no entries", () => {
  const s = parseGitStatus("# branch.head main\n# branch.ab +0 -0\n");
  assert.equal(s.branch, "main");
  assert.equal(s.entries.length, 0);
});

test("a folded git error is surfaced, not parsed as entries", () => {
  const s = parseGitStatus("fatal: not a git repository (or any parent up to mount point /)\n");
  assert.ok(s.error && s.error.startsWith("fatal:"));
  assert.equal(s.entries.length, 0);
  assert.equal(s.branch, null);
});

test("tolerates a trailing newline, CRLF, and blank lines", () => {
  const raw = "# branch.head main\r\n\r\n1 .M N... 100644 100644 100644 1 2 a.ts\r\n";
  const s = parseGitStatus(raw);
  assert.equal(s.branch, "main");
  assert.equal(s.entries.length, 1);
  assert.equal(s.entries[0].path, "a.ts");
});

test("languageIdForPath maps known extensions case-insensitively", () => {
  assert.equal(languageIdForPath("src/app.TS"), "typescript");
  assert.equal(languageIdForPath("a/b.tsx"), "typescript");
  assert.equal(languageIdForPath("main.js"), "javascript");
  assert.equal(languageIdForPath("mod.rs"), "rust");
  assert.equal(languageIdForPath("data.JSON"), "json");
  assert.equal(languageIdForPath("script.py"), "python");
});

test("languageIdForPath returns plain for unknown ext, dotfiles, and no ext", () => {
  assert.equal(languageIdForPath("README.md"), "plain");
  assert.equal(languageIdForPath("Makefile"), "plain");
  assert.equal(languageIdForPath(".gitignore"), "plain", "leading-dot file has no real ext");
  assert.equal(languageIdForPath("dir.with.dot/file"), "plain", "dir dot does not leak");
});

// Pure-logic tests for the Files & Git panel's path helpers (FileTarget
// navigation). The DOM panel + IPC are graceful/no-op without a backend and not
// under test here. `target.ts` only `import type`s SshSpawnParams, so this loads
// no xterm/runtime deps.
//
// Run: node --test tests/target.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import {
  isPosixKind,
  pathSep,
  joinPath,
  parentPath,
  sameTarget,
  type FileTarget,
} from "../src/filepanel/target.ts";

test("isPosixKind: wsl/ssh are POSIX, local is not", () => {
  assert.equal(isPosixKind("wsl"), true);
  assert.equal(isPosixKind("ssh"), true);
  assert.equal(isPosixKind("local"), false);
});

test("pathSep matches the kind", () => {
  assert.equal(pathSep("ssh"), "/");
  assert.equal(pathSep("wsl"), "/");
  assert.equal(pathSep("local"), "\\");
});

test("joinPath: POSIX joins with /", () => {
  assert.equal(joinPath("/home/me", "proj", true), "/home/me/proj");
  assert.equal(joinPath("/home/me/", "proj", true), "/home/me/proj");
  assert.equal(joinPath("", "proj", true), "proj");
});

test("joinPath: Windows joins with backslash", () => {
  assert.equal(joinPath("C:\\Users\\me", "proj", false), "C:\\Users\\me\\proj");
  assert.equal(joinPath("C:\\Users\\me\\", "proj", false), "C:\\Users\\me\\proj");
  assert.equal(joinPath("", "proj", false), "proj");
});

test("parentPath: POSIX", () => {
  assert.equal(parentPath("/home/me/proj", true), "/home/me");
  assert.equal(parentPath("/home/me/proj/", true), "/home/me");
  assert.equal(parentPath("/home", true), "/");
  assert.equal(parentPath("/", true), null); // root has no parent
});

test("parentPath: Windows", () => {
  assert.equal(parentPath("C:\\Users\\me\\proj", false), "C:\\Users\\me");
  assert.equal(parentPath("C:\\Users", false), "C:\\");
  assert.equal(parentPath("C:\\", false), null); // drive root has no parent
  assert.equal(parentPath("C:", false), null);
});

test("parentPath then joinPath round-trips a descend/ascend", () => {
  const cwd = "/home/me/proj";
  const child = joinPath(cwd, "src", true);
  assert.equal(child, "/home/me/proj/src");
  assert.equal(parentPath(child, true), cwd);
});

test("sameTarget: identity by kind+cwd (+ssh coords)", () => {
  const a: FileTarget = { kind: "local", cwd: "/x" };
  const b: FileTarget = { kind: "local", cwd: "/x" };
  const c: FileTarget = { kind: "wsl", cwd: "/x" };
  assert.equal(sameTarget(a, b), true);
  assert.equal(sameTarget(a, c), false); // different kind
  assert.equal(sameTarget(a, { kind: "local", cwd: "/y" }), false);
  assert.equal(sameTarget(null, null), true);
  assert.equal(sameTarget(a, null), false);

  const auth = { method: "password", password: "x" } as const;
  const s1: FileTarget = { kind: "ssh", cwd: "/r", ssh: { host: "h", username: "u", auth } };
  const s2: FileTarget = { kind: "ssh", cwd: "/r", ssh: { host: "h", username: "u", auth } };
  const s3: FileTarget = { kind: "ssh", cwd: "/r", ssh: { host: "OTHER", username: "u", auth } };
  assert.equal(sameTarget(s1, s2), true);
  assert.equal(sameTarget(s1, s3), false);
});

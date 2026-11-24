import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clickSelect,
  conflictingNames,
  directionFrom,
  emptySelection,
  finishedSummary,
  formatBytes,
  isPosixPath,
  pasteDirection,
  progressFraction,
  pruneSelection,
  selectAll,
  selectedInOrder,
  sidesOf,
  sourcePaths,
  transferButtonState,
} from "../src/transfer/transferModel.ts";

const order = ["a", "b", "c", "d", "e"];
const plain = { toggle: false, shift: false };
const toggle = { toggle: true, shift: false };
const shift = { toggle: false, shift: true };

test("plain click selects exactly one row and sets the anchor", () => {
  const s = clickSelect(selectAll(order), order, "c", plain);
  assert.deepEqual([...s.selected], ["c"]);
  assert.equal(s.anchor, "c");
});

test("ctrl/cmd click toggles rows without touching the others", () => {
  let s = clickSelect(emptySelection(), order, "b", plain);
  s = clickSelect(s, order, "d", toggle);
  assert.deepEqual(selectedInOrder(s, order), ["b", "d"]);
  s = clickSelect(s, order, "b", toggle);
  assert.deepEqual(selectedInOrder(s, order), ["d"]);
});

test("shift click selects the range from the anchor in both directions", () => {
  let s = clickSelect(emptySelection(), order, "b", plain);
  s = clickSelect(s, order, "d", shift);
  assert.deepEqual(selectedInOrder(s, order), ["b", "c", "d"]);
  s = clickSelect(s, order, "a", shift);
  assert.deepEqual(selectedInOrder(s, order), ["a", "b"], "the range is re-cut from the same anchor");
  s = clickSelect(clickSelect(s, order, "e", toggle), order, "c", { toggle: true, shift: true });
  assert.deepEqual(selectedInOrder(s, order), ["a", "b", "c", "d", "e"], "ctrl+shift adds the range");
});

test("shift click without an anchor behaves like a plain click", () => {
  const s = clickSelect(emptySelection(), order, "c", shift);
  assert.deepEqual([...s.selected], ["c"]);
});

test("a refresh keeps only rows that still exist", () => {
  const s = pruneSelection({ selected: new Set(["a", "gone"]), anchor: "gone" }, order);
  assert.deepEqual([...s.selected], ["a"]);
  assert.equal(s.anchor, null);
});

test("paste goes to the other machine and never within one", () => {
  assert.equal(pasteDirection("local", "remote"), "upload");
  assert.equal(pasteDirection("remote", "local"), "download");
  assert.equal(pasteDirection("local", "local"), null);
  assert.equal(pasteDirection(null, "remote"), null);
  assert.equal(directionFrom("remote"), "download");
  assert.deepEqual(sidesOf("upload"), { source: "local", dest: "remote" });
  assert.deepEqual(sidesOf("download"), { source: "remote", dest: "local" });
});

test("source paths join with the right separator for the local OS", () => {
  assert.equal(isPosixPath("/Users/me"), true);
  assert.equal(isPosixPath("C:\\Users\\me"), false);
  assert.deepEqual(sourcePaths("/home/u", ["a", "b c"], true), ["/home/u/a", "/home/u/b c"]);
  assert.deepEqual(sourcePaths("C:\\Users\\me", ["x.txt"], false), ["C:\\Users\\me\\x.txt"]);
  assert.deepEqual(sourcePaths("C:\\", ["x.txt"], false), ["C:\\x.txt"]);
});

test("conflicts are the selected names already in the destination", () => {
  const dest = [
    { name: "a", is_dir: false, size: 1 },
    { name: "docs", is_dir: true, size: null },
  ];
  assert.deepEqual(conflictingNames(["docs", "new", "a"], dest), ["docs", "a"]);
  assert.deepEqual(conflictingNames(["new"], dest), []);
  assert.deepEqual(conflictingNames(["A", "DOCS"], dest), [], "remote (POSIX) names are case-sensitive");
  assert.deepEqual(conflictingNames(["A", "DOCS"], dest, true), ["A", "DOCS"], "local folders ignore case");
});

test("byte formatting and progress", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1023), "1023 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(50 * 1024 * 1024), "50 MB");
  assert.equal(formatBytes(-1), "");
  assert.equal(progressFraction(5, 10), 0.5);
  assert.equal(progressFraction(0, 0), 1, "a folders-only transfer is complete");
  assert.equal(progressFraction(20, 10), 1);
});

test("finished summaries", () => {
  assert.equal(finishedSummary({ status: "done", files_done: 1, skipped: 0, error: null }), "Copied 1 file.");
  assert.equal(
    finishedSummary({ status: "done", files_done: 3, skipped: 2, error: null }),
    "Copied 3 files, 2 skipped.",
  );
  assert.equal(
    finishedSummary({ status: "cancelled", files_done: 0, skipped: 0, error: null }),
    "Cancelled after 0 files.",
  );
  assert.equal(
    finishedSummary({ status: "error", files_done: 1, skipped: 0, error: "disk full" }),
    "Failed after 1 file: disk full",
  );
});

test("the Transfer button is enabled only for an ssh pane", () => {
  const ssh = { kind: "ssh", ssh: { username: "u", host: "h" }, cwd: "~" };
  assert.deepEqual(transferButtonState(ssh, "Ctrl+Alt+U"), {
    enabled: true,
    title: "Copy files between this computer and u@h (Ctrl+Alt+U)",
  });
  assert.equal(transferButtonState(ssh, null).title, "Copy files between this computer and u@h");
  for (const target of [{ kind: "local", cwd: "C:\\" }, { kind: "wsl", cwd: "/" }, null, undefined]) {
    assert.equal(transferButtonState(target, "Ctrl+Alt+U").enabled, false);
  }
});

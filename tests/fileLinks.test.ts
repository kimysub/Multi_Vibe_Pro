import test from "node:test";
import assert from "node:assert/strict";
import { cellRange, findPathLinks, parseCwdOsc, resolveLinkPath, rowText } from "../src/term/fileLinks.ts";

const paths = (text: string) => findPathLinks(text).map(({ path, line, col }) => ({ path, line, col }));

test("finds relative paths with line and column suffixes", () => {
  assert.deepEqual(paths("Edited src/term/pane.ts:123 and ./a/b.rs:4:2."), [
    { path: "src/term/pane.ts", line: 123, col: undefined },
    { path: "./a/b.rs", line: 4, col: 2 },
  ]);
});

test("finds absolute POSIX, Windows, and MSBuild-style paths", () => {
  assert.deepEqual(paths("/home/u/app/main.py:10 C:\\work\\x.py(12,5) D:/y/z.ts(3)"), [
    { path: "/home/u/app/main.py", line: 10, col: undefined },
    { path: "C:\\work\\x.py", line: 12, col: 5 },
    { path: "D:/y/z.ts", line: 3, col: undefined },
  ]);
});

test("bare file names need an extension; folders-only paths need a separator", () => {
  assert.deepEqual(paths("see README.md and src/Makefile"), [
    { path: "README.md", line: undefined, col: undefined },
    { path: "src/Makefile", line: undefined, col: undefined },
  ]);
  assert.deepEqual(paths("hello world 42 items"), []);
});

test("skips URLs, version numbers, and trailing punctuation", () => {
  assert.deepEqual(paths("open https://example.com/a/b.html now"), []);
  assert.deepEqual(paths("upgraded to 1.2.3"), []);
  assert.deepEqual(paths("(see lib/x.ts)."), [{ path: "lib/x.ts", line: undefined, col: undefined }]);
});

test("review cases: ~ paths, dotted folders, e-mail and e.g are not split or linked", () => {
  assert.deepEqual(paths("see ~/a.ts"), []);
  assert.deepEqual(paths("run node_modules/.bin/tsc"), [{ path: "node_modules/.bin/tsc", line: undefined, col: undefined }]);
  assert.deepEqual(paths("mail me@host.com, e.g this"), []);
});

test("Korean file names are paths too", () => {
  assert.deepEqual(paths("저장: 문서/보고서.md:3"), [{ path: "문서/보고서.md", line: 3, col: undefined }]);
});

test("rowText maps wide cells to columns and cellRange gives 1-based inclusive x", () => {
  // "가 a/b.ts" — 가 is a wide glyph (2 cells: width 2 then width 0).
  const cells = [
    { chars: "가", width: 2 },
    { chars: "", width: 0 },
    { chars: " ", width: 1 },
    ..."a/b.ts".split("").map((chars) => ({ chars, width: 1 })),
  ];
  const { text, colOf, widthOf } = rowText(cells);
  assert.equal(text, "가 a/b.ts");
  const [match] = findPathLinks(text);
  assert.equal(match.path, "a/b.ts");
  assert.deepEqual(cellRange(match, colOf, widthOf), { startX: 4, endX: 9 });
});

test("resolveLinkPath: POSIX", () => {
  assert.equal(resolveLinkPath("src/a.ts", "/home/u/app", true), "/home/u/app/src/a.ts");
  assert.equal(resolveLinkPath("../b/c.ts", "/home/u/app", true), "/home/u/b/c.ts");
  assert.equal(resolveLinkPath("/etc/x.conf", "", true), "/etc/x.conf");
  assert.equal(resolveLinkPath("a.ts", "", true), null);
  assert.equal(resolveLinkPath("~/a.ts", "/home/u", true), null);
});

test("resolveLinkPath: Windows", () => {
  assert.equal(resolveLinkPath("src/a.ts", "C:\\work\\app", false), "C:\\work\\app\\src\\a.ts");
  assert.equal(resolveLinkPath("..\\b.ts", "C:\\work\\app", false), "C:\\work\\b.ts");
  assert.equal(resolveLinkPath("D:/y/z.ts", "C:\\work", false), "D:\\y\\z.ts");
  assert.equal(resolveLinkPath("a.ts", "", false), null);
  assert.equal(resolveLinkPath("/usr/x.ts", "C:\\w", false), null);
});

test("parseCwdOsc: OSC 7 and OSC 9;9", () => {
  assert.equal(parseCwdOsc(7, "file://host/home/u/my%20app"), "/home/u/my app");
  assert.equal(parseCwdOsc(7, "file:///C:/work/app"), "C:\\work\\app");
  assert.equal(parseCwdOsc(7, "nonsense"), null);
  assert.equal(parseCwdOsc(9, '9;"C:\\work\\app"'), "C:\\work\\app");
  assert.equal(parseCwdOsc(9, "9;/home/u"), "/home/u");
  assert.equal(parseCwdOsc(9, "4;1;50"), null);
});

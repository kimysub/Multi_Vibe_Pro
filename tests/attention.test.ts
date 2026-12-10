import test from "node:test";
import assert from "node:assert/strict";
import {
  AttentionTracker,
  MESSAGE_MAX,
  Osc99Assembler,
  parseOsc777,
  parseOsc9,
} from "../src/term/attention.ts";

const bell = { source: "bell", message: "" } as const;
const done = { source: "osc9", message: "Claude is waiting for your input" } as const;

test("OSC 9 plain text is a notification", () => {
  assert.deepEqual(parseOsc9("Build finished"), { source: "osc9", message: "Build finished" });
});

test("OSC 9 ConEmu sub-commands (progress, cwd, …) are not notifications", () => {
  for (const data of ["4;1;50", "4;0", "9;C:\\work", "1;500", "12", "2;hello"]) {
    assert.equal(parseOsc9(data), null, data);
  }
  // A message that merely starts with a larger number is still a message.
  assert.equal(parseOsc9("42 tests passed")?.message, "42 tests passed");
});

test("notification text is flattened and clipped", () => {
  const signal = parseOsc9(`line1\nline2\t${"x".repeat(500)}`);
  assert.ok(signal);
  assert.ok(signal.message.startsWith("line1 line2 x"));
  assert.equal(signal.message.length, MESSAGE_MAX);
  assert.ok(signal.message.endsWith("…"));
});

test("OSC 777 notify joins title and body; other verbs are ignored", () => {
  assert.equal(parseOsc777("notify;Claude Code;Task done; all green")?.message, "Claude Code: Task done; all green");
  assert.equal(parseOsc777("notify;Only title")?.message, "Only title");
  assert.equal(parseOsc777("notify;;Only body")?.message, "Only body");
  assert.equal(parseOsc777("preexec"), null);
});

test("OSC 99 single message, chunked by id, base64, and control messages", () => {
  const kitty = new Osc99Assembler();
  assert.equal(kitty.feed(";Hello")?.message, "Hello");
  assert.equal(kitty.feed("i=7:d=0:p=title;Claude Code"), null);
  assert.equal(kitty.feed("i=7:d=0:p=body;Waiting"), null);
  assert.equal(kitty.feed("i=7:d=1:a=focus;")?.message, "Claude Code: Waiting");
  assert.equal(kitty.feed(`e=1;${btoa(String.fromCharCode(...new TextEncoder().encode("완료")))}`)?.message, "완료");
  assert.equal(kitty.feed("i=1:p=?;"), null);
  assert.equal(kitty.feed("i=1:p=close;"), null);
});

test("OSC 99 keeps at most MAX_PENDING unfinished notifications", () => {
  const kitty = new Osc99Assembler();
  for (let i = 0; i < 100; i++) kitty.feed(`i=${i}:d=0;x`);
  assert.equal((kitty as unknown as { pending: Map<string, unknown> }).pending.size, Osc99Assembler.MAX_PENDING);
  assert.equal(kitty.feed("i=99:d=1;y")?.message, "xy"); // the newest survived
  assert.equal(kitty.feed("i=0:d=1;y")?.message, "y"); // the oldest was dropped
});

test("a signal from the viewed pane raises nothing", () => {
  const t = new AttentionTracker();
  assert.equal(t.signal("a", done, true), false);
  assert.equal(t.size, 0);
});

test("first signal raises once; repeats keep the first place in the queue", () => {
  const t = new AttentionTracker();
  assert.equal(t.signal("a", done, false, 1), true);
  assert.equal(t.signal("b", bell, false, 2), true);
  assert.equal(t.signal("a", bell, false, 3), false);
  assert.deepEqual(t.list().map((e) => e.sessionId), ["a", "b"]);
  assert.equal(t.get("a")?.message, done.message);
});

test("a bell's empty text is upgraded by a later message", () => {
  const t = new AttentionTracker();
  t.signal("a", bell, false);
  assert.equal(t.signal("a", done, false), false);
  assert.equal(t.get("a")?.message, done.message);
  assert.equal(t.get("a")?.source, "osc9");
});

test("clearing (looking at the pane) lets the next signal ask again", () => {
  const t = new AttentionTracker();
  t.signal("a", done, false);
  assert.equal(t.clear("a"), true);
  assert.equal(t.clear("a"), false);
  assert.equal(t.clear(null), false);
  assert.equal(t.signal("a", done, false), true);
});

test("next() walks oldest first and skips the current pane", () => {
  const t = new AttentionTracker();
  assert.equal(t.next(null), null);
  t.signal("a", done, false);
  t.signal("b", done, false);
  assert.equal(t.next(null), "a");
  assert.equal(t.next("a"), "b");
  t.clear("b");
  assert.equal(t.next("a"), null);
});

test("countBy groups marks by project and skips unknown panes", () => {
  const t = new AttentionTracker();
  t.signal("a", done, false);
  t.signal("b", done, false);
  t.signal("c", done, false);
  const owner: Record<string, string | null> = { a: "p1", b: "p1", c: null };
  assert.deepEqual([...t.countBy((id) => owner[id] ?? null)], [["p1", 2]]);
});

test("listeners see every change and can unsubscribe", () => {
  const t = new AttentionTracker();
  const seen: number[] = [];
  const off = t.subscribe((entries) => seen.push(entries.length));
  t.signal("a", done, false);
  t.signal("a", done, false); // no change → no emit
  t.clear("a");
  off();
  t.signal("b", done, false);
  assert.deepEqual(seen, [1, 0]);
});

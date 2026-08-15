// Pure-logic tests for the per-pane IME/keyboard/data trace ring. The DOM wiring
// (textarea composition listeners + `term.onData`) is browser-side; here the
// clock is injected and the events are pushed by hand.
//
// Run: node --test tests/imeTrace.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import {
  ImeTrace,
  IME_TRACE_CAP,
  IME_TRACE_DETAIL_CAP,
} from "../src/term/imeTrace.ts";

/** A monotonic fake clock so ordering assertions are exact, not wall-clock. */
function fakeClock(): () => number {
  let t = 0;
  return () => ++t;
}

test("entries are returned oldest-first with the recorded clock", () => {
  const trace = new ImeTrace(IME_TRACE_CAP, fakeClock());
  trace.push("keydown", "a");
  trace.push("data", "a");
  const e = trace.entries();
  assert.deepEqual(
    e.map((x) => [x.at, x.kind, x.detail]),
    [
      [1, "keydown", "a"],
      [2, "data", "a"],
    ],
  );
});

test("entries() returns a copy — the dump cannot mutate live state", () => {
  const trace = new ImeTrace(4, fakeClock());
  trace.push("data", "x");
  trace.entries().push({ at: 99, kind: "data", detail: "injected" });
  assert.equal(trace.entries().length, 1);
});

test("ring evicts the oldest entries at capacity", () => {
  const cap = 4;
  const trace = new ImeTrace(cap, fakeClock());
  for (let i = 0; i < 10; i++) trace.push("data", String(i));
  const e = trace.entries();
  assert.equal(e.length, cap);
  assert.deepEqual(
    e.map((x) => x.detail),
    ["6", "7", "8", "9"],
  );
});

test("default capacity is IME_TRACE_CAP", () => {
  const trace = new ImeTrace();
  for (let i = 0; i < IME_TRACE_CAP + 5; i++) trace.push("data", String(i));
  assert.equal(trace.entries().length, IME_TRACE_CAP);
});

test("composing flips true on compositionstart and false on compositionend", () => {
  const trace = new ImeTrace(IME_TRACE_CAP, fakeClock());
  assert.equal(trace.composing, false);
  trace.push("compositionstart", "");
  assert.equal(trace.composing, true);
  trace.push("compositionupdate", "ㄱ");
  assert.equal(trace.composing, true, "an update must not end the composition");
  trace.push("keydown", "Enter");
  assert.equal(trace.composing, true, "a keydown must not end the composition");
  trace.push("compositionend", "가");
  assert.equal(trace.composing, false);
});

test("an unmatched compositionend is tolerated and leaves composing false", () => {
  const trace = new ImeTrace(IME_TRACE_CAP, fakeClock());
  trace.push("compositionend", "가");
  assert.equal(trace.composing, false);
  // ...and a later, well-formed composition still works.
  trace.push("compositionstart", "");
  assert.equal(trace.composing, true);
  trace.push("compositionend", "나");
  assert.equal(trace.composing, false);
});

test("a repeated compositionstart keeps composing true (no toggle semantics)", () => {
  const trace = new ImeTrace(IME_TRACE_CAP, fakeClock());
  trace.push("compositionstart", "");
  trace.push("compositionstart", "");
  assert.equal(trace.composing, true);
  trace.push("compositionend", "가");
  assert.equal(trace.composing, false);
});

test("composing survives eviction of the compositionstart entry", () => {
  // The flag must be derived incrementally, not recomputed from the ring —
  // otherwise a long burst of `data` events would silently "end" a composition
  // and let a resurrection tear down the textarea mid-syllable.
  const trace = new ImeTrace(2, fakeClock());
  trace.push("compositionstart", "");
  trace.push("data", "x");
  trace.push("data", "y");
  assert.equal(trace.entries().length, 2);
  assert.equal(trace.composing, true);
});

test("an oversized detail is truncated with the dropped length noted", () => {
  const trace = new ImeTrace(IME_TRACE_CAP, fakeClock());
  const big = "z".repeat(IME_TRACE_DETAIL_CAP + 40);
  trace.push("data", big);
  const [entry] = trace.entries();
  assert.ok(entry.detail.startsWith("z".repeat(IME_TRACE_DETAIL_CAP)));
  assert.ok(entry.detail.endsWith("…(+40)"));
});

test("a detail exactly at the cap is kept verbatim", () => {
  const trace = new ImeTrace(IME_TRACE_CAP, fakeClock());
  const exact = "q".repeat(IME_TRACE_DETAIL_CAP);
  trace.push("data", exact);
  assert.equal(trace.entries()[0].detail, exact);
});

// Pure-logic tests for the shell-geometry repaint scheduler. The DOM side (the
// `workstation.relayout()` call and the `#shell` compositor nudge) is browser-
// side and deliberately not modelled here — what IS under test is the part that
// has burned us before: coalescing a per-frame burst down to one repaint WITHOUT
// dropping the final one that observes the settled geometry.
//
// Run: node --test tests/repaint.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import { createRepaintScheduler, type FrameClock } from "../src/ui/repaint.ts";

/** A hand-driven frame clock: `tick()` runs exactly the callbacks queued for the
 *  next frame, so a double-rAF takes two ticks — same as a real browser. */
function fakeClock(): FrameClock & { tick(): void; ticks: number; setNow(t: number): void } {
  let queue: Array<() => void> = [];
  let t = 0;
  return {
    ticks: 0,
    requestAnimationFrame(cb: () => void) {
      queue.push(cb);
    },
    now() {
      return t;
    },
    setNow(next: number) {
      t = next;
    },
    tick() {
      // Snapshot: callbacks queued BY this frame belong to the NEXT frame.
      const due = queue;
      queue = [];
      this.ticks += 1;
      for (const cb of due) cb();
    },
  };
}

test("a single schedule() repaints once, on the second frame", () => {
  const clock = fakeClock();
  let runs = 0;
  const s = createRepaintScheduler(() => (runs += 1), clock);

  s.schedule();
  assert.equal(runs, 0, "nothing runs synchronously");
  assert.equal(s.pending, true);

  clock.tick();
  assert.equal(runs, 0, "first frame is too early — layout is not committed yet");

  clock.tick();
  assert.equal(runs, 1, "repaint lands on the second frame");
  assert.equal(s.pending, false);
  assert.equal(s.runCount, 1);
});

test("a burst coalesces to one repaint per double-frame window", () => {
  const clock = fakeClock();
  let runs = 0;
  const s = createRepaintScheduler(() => (runs += 1), clock);

  // 50 pointermove-driven schedules inside one window (a resizer drag).
  for (let i = 0; i < 50; i += 1) s.schedule();
  clock.tick();
  for (let i = 0; i < 50; i += 1) s.schedule(); // still mid-window
  clock.tick();

  assert.equal(runs, 1, "100 schedules → exactly one repaint in the first window");
});

test("the FINAL repaint after a burst always runs (settled geometry is observed)", () => {
  const clock = fakeClock();
  const seen: number[] = [];
  let width = 200;
  const s = createRepaintScheduler(() => seen.push(width), clock);

  s.schedule(); // drag start
  clock.tick();
  width = 340;
  s.schedule(); // mid-drag, coalesced into the open window
  clock.tick(); // → repaint #1 observes 340, and re-arms because of the coalesce

  assert.deepEqual(seen, [340]);

  width = 512; // the width the drag actually settled on
  s.schedule();
  clock.tick();
  clock.tick();

  assert.deepEqual(seen, [340, 512], "the settled width gets its own repaint");
});

test("a coalesced schedule buys exactly ONE trailing repaint, then quiesces", () => {
  const clock = fakeClock();
  let runs = 0;
  const s = createRepaintScheduler(() => (runs += 1), clock);

  s.schedule();
  s.schedule(); // coalesced → arms the trailing window
  clock.tick();
  clock.tick();
  assert.equal(runs, 1);
  assert.equal(s.pending, true, "trailing window is armed");

  clock.tick();
  clock.tick();
  assert.equal(runs, 2, "trailing repaint ran");
  assert.equal(s.pending, false, "and nothing is left armed");

  // No further schedules → the scheduler must stop completely, not self-feed.
  clock.tick();
  clock.tick();
  clock.tick();
  clock.tick();
  assert.equal(runs, 2, "an idle scheduler never repaints again");
});

test("schedules after the burst settles arm a fresh window", () => {
  const clock = fakeClock();
  let runs = 0;
  const s = createRepaintScheduler(() => (runs += 1), clock);

  for (let cycle = 0; cycle < 3; cycle += 1) {
    s.schedule();
    clock.tick();
    clock.tick();
  }
  assert.equal(runs, 3, "three separate collapses → three repaints");
});

test("a schedule() made from inside repaint() arms a new window, is not swallowed", () => {
  const clock = fakeClock();
  let runs = 0;
  let s: ReturnType<typeof createRepaintScheduler>;
  s = createRepaintScheduler(() => {
    runs += 1;
    if (runs === 1) s.schedule(); // e.g. relayout() itself changed the geometry
  }, clock);

  s.schedule();
  clock.tick();
  clock.tick();
  assert.equal(runs, 1);
  assert.equal(s.pending, true, "the re-entrant schedule armed its own window");

  clock.tick();
  clock.tick();
  assert.equal(runs, 2);
  assert.equal(s.pending, false, "and it did not arm a third");
});

test("lastRunAt / runCount record when repaints actually happened", () => {
  const clock = fakeClock();
  const s = createRepaintScheduler(() => {}, clock);

  assert.equal(s.lastRunAt, null, "no repaint has run yet");
  assert.equal(s.runCount, 0);

  clock.setNow(1000);
  s.schedule();
  clock.tick();
  clock.setNow(1016); // one frame later at 60Hz
  clock.tick();

  assert.equal(s.runCount, 1);
  assert.equal(s.lastRunAt, 1016, "stamped at the frame the repaint ran in, not when it was scheduled");
});

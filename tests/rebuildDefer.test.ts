import test from "node:test";
import assert from "node:assert/strict";
import { shouldDeferRebuild, COMPOSITION_DEFER_MAX_MS } from "../src/term/rebuildDefer.ts";

test("no composition in flight → rebuild now", () => {
  assert.equal(shouldDeferRebuild({ composing: false, pendingSince: null, now: 0 }), false);
  // Even with something already pending: the composition ended, so release it.
  assert.equal(shouldDeferRebuild({ composing: false, pendingSince: 100, now: 200 }), false);
});

test("first request during a composition starts the deferral", () => {
  assert.equal(shouldDeferRebuild({ composing: true, pendingSince: null, now: 5_000 }), true);
});

test("keeps deferring while the chain is younger than the cap", () => {
  const pendingSince = 1_000;
  assert.equal(shouldDeferRebuild({ composing: true, pendingSince, now: 1_000 }), true);
  assert.equal(
    shouldDeferRebuild({ composing: true, pendingSince, now: 1_000 + COMPOSITION_DEFER_MAX_MS }),
    true,
    "exactly at the cap is still within budget",
  );
});

// THE REGRESSION THIS MODULE EXISTS FOR. An IME that abandons a composition
// without emitting `compositionend` leaves `composing` stuck true; unbounded,
// that postpones parser-wedge recovery forever and the pane can never even ask
// for a diagnostic dump.
test("a stuck composing flag stops blocking the rebuild past the cap", () => {
  const pendingSince = 1_000;
  assert.equal(
    shouldDeferRebuild({
      composing: true,
      pendingSince,
      now: 1_000 + COMPOSITION_DEFER_MAX_MS + 1,
    }),
    false,
  );
});

// The age must be measured from when the chain STARTED. A watchdog re-requesting
// every ~2s would otherwise keep resetting the clock, which is unbounded by
// another name — so this asserts the caller-visible contract that repeated
// requests do NOT extend the budget.
test("repeated requests do not extend the budget (age is from chain start)", () => {
  const pendingSince = 0;
  // Simulate a watchdog re-requesting every 500ms across the cap.
  const decisions = [500, 1_000, 1_500, 2_000, 2_500].map((now) =>
    shouldDeferRebuild({ composing: true, pendingSince, now }),
  );
  assert.deepEqual(decisions, [true, true, true, false, false]);
});

test("clock going backwards never releases early", () => {
  // A negative age is younger than the cap, so it defers — the safe direction.
  assert.equal(shouldDeferRebuild({ composing: true, pendingSince: 5_000, now: 1_000 }), true);
});

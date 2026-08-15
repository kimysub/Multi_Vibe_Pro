// Pure-logic tests for the WebGL detach decision. The renderer teardown itself
// (addon.dispose + repaint) is browser-side; only the "may I?" matrix lives here.
//
// Run: node --test tests/webglPolicy.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import { shouldDetachWebgl, type WebglDropState } from "../src/term/webglPolicy.ts";

/** A live, mounted pane with WebGL attached — the baseline each case perturbs. */
function live(overrides: Partial<WebglDropState> = {}): WebglDropState {
  return { disposed: false, webglAttached: true, ...overrides };
}

test("a live pane with a renderer attached detaches", () => {
  assert.equal(shouldDetachWebgl(live()), true);
});

test("a disposed pane is untouchable — disposal outranks an explicit request", () => {
  // The xterm Terminal is gone; disposing an addon or refreshing it throws.
  assert.equal(shouldDetachWebgl(live({ disposed: true })), false);
});

test("no attached renderer → no-op (idempotent repeat calls)", () => {
  assert.equal(shouldDetachWebgl(live({ webglAttached: false })), false);
});

test("disposed AND already detached is still false", () => {
  assert.equal(shouldDetachWebgl({ disposed: true, webglAttached: false }), false);
});

test("THE REGRESSION GUARD: a closed session is not part of the decision at all", () => {
  // `WebglDropState` deliberately has no `sessionClosed` field, so a
  // session-closed pane CANNOT be skipped — not by a user toggle (which would
  // make the H1 field falsifier lie) and not by a context-loss cascade (which
  // would leave the dead-black canvas the cascade exists to repaint).
  //
  // Asserted structurally: any extra state a caller passes is inert, so nobody
  // can reintroduce the skip by widening the input without also changing the
  // predicate — and changing the predicate breaks the exhaustive matrix below.
  const withStaleField = { ...live(), sessionClosed: true } as WebglDropState;
  assert.equal(shouldDetachWebgl(withStaleField), true);
  assert.equal(Object.keys(live()).sort().join(","), "disposed,webglAttached");
});

test("full matrix: only disposal and a missing renderer block a detach", () => {
  // Exhaustive over the 2x2 state space, so a future edit to the guard order
  // cannot quietly change one cell.
  const cells: Array<[WebglDropState, boolean]> = [];
  for (const disposed of [false, true]) {
    for (const webglAttached of [false, true]) {
      cells.push([{ disposed, webglAttached }, !disposed && webglAttached]);
    }
  }
  assert.equal(cells.length, 4);
  for (const [state, want] of cells) {
    assert.equal(shouldDetachWebgl(state), want, JSON.stringify(state));
  }
});

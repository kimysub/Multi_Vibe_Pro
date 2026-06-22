// Pure-logic tests for the TS PaneLayout mirror — ported from the Rust
// `pane_layout.rs` test module. The serde round-trip test is the load-bearing
// one: it proves the TS encode/decode reproduces the EXACT Rust serde wire shape
// so layouts survive `save_catalog`/`load_catalog`.
//
// Run: node --test tests/paneLayout.test.ts  (Node 22+ strips TS types natively).

import test from "node:test";
import assert from "node:assert/strict";

import {
  leaf,
  split,
  leaves,
  contains,
  splitting,
  splitAxis,
  removing,
  updatingFraction,
  reconciled,
  tiles,
  neighbor,
  leafAfter,
  leafBefore,
  toJSON,
  fromJSON,
  rect,
  FRACTION_MIN,
  FRACTION_MAX,
  type Tile,
} from "../src/layout/paneLayout.ts";

test("leaves in visual order after nested splits", () => {
  const tree = split("horizontal", 0.5, leaf("a"), split("vertical", 0.5, leaf("b"), leaf("c")));
  assert.deepEqual(leaves(tree), ["a", "b", "c"]);
  assert.ok(contains(tree, "a"));
  assert.ok(contains(tree, "c"));
  assert.ok(!contains(tree, "z"));
});

test("splitting a leaf -> even 0.5 split; absent target unchanged", () => {
  const tree = leaf("a");
  const st = splitting(tree, "a", "horizontal", "b");
  assert.equal(st.kind, "split");
  if (st.kind === "split") {
    assert.equal(st.axis, "horizontal");
    assert.equal(st.fraction, 0.5);
    assert.deepEqual(st.first, leaf("a"));
    assert.deepEqual(st.second, leaf("b"));
  }
  assert.deepEqual(leaves(st), ["a", "b"]);
  assert.deepEqual(splitting(tree, "absent", "vertical", "b"), tree);
});

test("removing collapses to sibling; last leaf -> null; absent no-op", () => {
  const tree = split("horizontal", 0.5, leaf("a"), leaf("b"));
  const collapsed = removing(tree, "a");
  assert.deepEqual(collapsed, leaf("b"));
  assert.equal(removing(leaf("b"), "b"), null);
  assert.deepEqual(removing(tree, "absent"), tree);
});

test("updatingFraction at root + nested path + clamps", () => {
  const tree = split("horizontal", 0.5, leaf("a"), split("vertical", 0.5, leaf("b"), leaf("c")));

  const root = updatingFraction(tree, [], 0.3);
  assert.equal(root.kind === "split" && root.fraction, 0.3);

  const nested = updatingFraction(tree, [true], 0.7);
  if (nested.kind === "split") {
    assert.equal(nested.fraction, 0.5, "root untouched");
    assert.equal(nested.second.kind === "split" && nested.second.fraction, 0.7);
  }

  const low = updatingFraction(tree, [], 0.01);
  assert.equal(low.kind === "split" && low.fraction, FRACTION_MIN);
  const high = updatingFraction(tree, [], 0.99);
  assert.equal(high.kind === "split" && high.fraction, FRACTION_MAX);

  // non-split target / path past a leaf -> unchanged.
  assert.deepEqual(updatingFraction(leaf("a"), [], 0.3), leaf("a"));
  assert.deepEqual(updatingFraction(tree, [false, true], 0.3), tree);
});

test("tiles: horizontal split geometry matches Rust floor/max rules", () => {
  const tree = split("horizontal", 0.5, leaf("a"), leaf("b"));
  const { tiles: ts, dividers } = tiles(tree, rect(0, 0, 100, 40), 1);
  assert.equal(ts.length, 2);
  assert.equal(dividers.length, 1);
  assert.deepEqual(dividers[0].path, []);

  const [first, second] = ts;
  assert.equal(first.id, "a");
  assert.equal(second.id, "b");
  // total_span = max(2, 100-1) = 99; first_span = floor(99*0.5) = 49.
  assert.equal(first.rect.width, 49);
  assert.equal(first.rect.width, Math.floor(first.rect.width));
  // second_span = max(1, 99-49) = 50.
  assert.equal(second.rect.width, 50);
  // no overlap: second starts at first.maxX + spacing.
  assert.equal(first.rect.x + first.rect.width + 1, second.rect.x);
  // full width coverage.
  assert.equal(first.rect.width + 1 + second.rect.width, 100);
  assert.equal(dividers[0].firstSpan, 49);
  assert.equal(dividers[0].totalSpan, 99);
  assert.equal(dividers[0].axis, "horizontal");
});

test("tiles: single leaf returns one tile == bounds, no dividers", () => {
  const bounds = rect(5, 7, 200, 120);
  const { tiles: ts, dividers } = tiles(leaf("a"), bounds, 4);
  assert.equal(ts.length, 1);
  assert.equal(dividers.length, 0);
  assert.equal(ts[0].id, "a");
  assert.deepEqual(ts[0].rect, bounds);
});

test("tiles: nested divider path prefixing (root stays [])", () => {
  const tree = split("horizontal", 0.5, leaf("a"), split("vertical", 0.5, leaf("b"), leaf("c")));
  const { dividers } = tiles(tree, rect(0, 0, 100, 100), 1);
  assert.equal(dividers.length, 2);
  assert.deepEqual(dividers[0].path, []);
  assert.deepEqual(dividers[1].path, [true]);
  assert.equal(dividers[1].axis, "vertical");
});

test("neighbor in a 2x2 grid + off-edge null", () => {
  const grid: Tile[] = [
    { id: "tl", rect: rect(0, 0, 50, 50) },
    { id: "tr", rect: rect(50, 0, 50, 50) },
    { id: "bl", rect: rect(0, 50, 50, 50) },
    { id: "br", rect: rect(50, 50, 50, 50) },
  ];
  assert.equal(neighbor("tl", "right", grid), "tr");
  assert.equal(neighbor("tl", "down", grid), "bl");
  assert.equal(neighbor("tl", "left", grid), null);
  assert.equal(neighbor("tl", "up", grid), null);
  assert.equal(neighbor("br", "left", grid), "bl");
  assert.equal(neighbor("br", "up", grid), "tr");
  assert.equal(neighbor("br", "right", grid), null);
  assert.equal(neighbor("br", "down", grid), null);
  assert.equal(neighbor("zzz", "left", grid), null);
});

test("leafAfter / leafBefore wrap and the <2-leaf guard", () => {
  const tree = split("horizontal", 0.5, leaf("a"), split("vertical", 0.5, leaf("b"), leaf("c")));
  assert.equal(leafAfter(tree, "a"), "b");
  assert.equal(leafAfter(tree, "c"), "a", "wraps forward");
  assert.equal(leafBefore(tree, "a"), "c", "wraps backward");
  assert.equal(leafBefore(tree, "b"), "a");
  assert.equal(leafAfter(tree, "absent"), null);
  assert.equal(leafAfter(leaf("a"), "a"), null);
});

test("splitAxis decision table", () => {
  assert.equal(splitAxis("vertical", rect(0, 0, 100, 10)), "vertical", "forced wins");
  assert.equal(splitAxis(undefined, undefined), "horizontal");
  assert.equal(splitAxis(undefined, rect(0, 0, 0, 0)), "horizontal", "zero -> horizontal");
  assert.equal(splitAxis(undefined, rect(0, 0, 100, 40)), "horizontal", "wide -> horizontal");
  assert.equal(splitAxis(undefined, rect(0, 0, 40, 100)), "vertical", "tall -> vertical");
  assert.equal(splitAxis(undefined, rect(0, 0, 50, 50)), "horizontal", "equal -> horizontal");
});

test("reconciled prunes stale + appends new + empty -> null", () => {
  const tree = split("horizontal", 0.5, leaf("a"), leaf("b"));
  const r = reconciled(tree, ["a", "c"]);
  assert.notEqual(r, null);
  if (r) {
    const ls = leaves(r);
    assert.ok(ls.includes("a"));
    assert.ok(ls.includes("c"));
    assert.ok(!ls.includes("b"), "stale pruned");
    assert.equal(r.kind, "split");
    if (r.kind === "split") {
      assert.equal(r.axis, "vertical");
      assert.equal(r.fraction, 0.5);
      assert.deepEqual(r.first, leaf("a"), "surviving collapsed to leaf a");
      assert.deepEqual(r.second, leaf("c"));
    }
  }
  assert.equal(reconciled(tree, []), null);
});

test("serde round-trip matches the EXACT Rust wire shape", () => {
  const tree = split("horizontal", 0.5, leaf("a"), split("vertical", 0.25, leaf("b"), leaf("c")));

  // The encoded JSON must be the externally-tagged serde shape of the Rust enum.
  const json = toJSON(tree);
  assert.deepEqual(json, {
    split: {
      axis: "horizontal",
      fraction: 0.5,
      first: { leaf: "a" },
      second: {
        split: {
          axis: "vertical",
          fraction: 0.25,
          first: { leaf: "b" },
          second: { leaf: "c" },
        },
      },
    },
  });

  // A bare leaf encodes as {"leaf": "<id>"}.
  assert.deepEqual(toJSON(leaf("x")), { leaf: "x" });

  // Round-trip: decode(encode(tree)) === tree (structural).
  const decoded = fromJSON(json);
  assert.deepEqual(decoded, tree);

  // And it survives an actual JSON string round-trip (what save/load_catalog do).
  const restored = fromJSON(JSON.parse(JSON.stringify(json)));
  assert.deepEqual(restored, tree);
});

test("fromJSON rejects a malformed shape", () => {
  // @ts-expect-error deliberately malformed
  assert.throws(() => fromJSON({ bogus: 1 }));
});

// Pure split-tree pane layout — a faithful TypeScript mirror of the Rust
// `PaneLayout` (`src-tauri/src/model/pane_layout.rs`).
//
// The Rust enum is the AUTHORITATIVE algebra; this file exists so the DOM
// container can compute geometry (`tiles`) and keyboard navigation
// (`neighbor`/`leafAfter`/`leafBefore`) client-side, and so a saved layout
// round-trips losslessly through `save_catalog`/`load_catalog`.
//
// SERDE SHAPE (must match the Rust serde encoding EXACTLY):
//   leaf  -> {"leaf": "<uuid>"}
//   split -> {"split": {"axis": "horizontal"|"vertical",
//                       "fraction": <number>,
//                       "first":  PaneLayoutJSON,
//                       "second": PaneLayoutJSON}}
// Axis is `#[serde(rename_all = "lowercase")]` on the Rust enum, and the
// PaneLayout enum is the default externally-tagged serde shape (variant name as
// the single key) — so `Leaf(Uuid)` => `{"leaf": "<uuid>"}` and the struct
// variant => `{"split": { ... }}`. The TS encode/decode below reproduces this
// byte-for-byte so layouts survive the JSON catalog round-trip.

import type { Project } from "../ipc";

export type Axis = "horizontal" | "vertical";

/** Divider travel limits — a pane never shrinks below 15% of its split. */
export const FRACTION_MIN = 0.15;
export const FRACTION_MAX = 0.85;

/** Arrow direction for spatial pane focus. */
export type Direction = "left" | "right" | "up" | "down";

/** A simple axis-aligned rectangle (x/y are the top-left corner). */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function rect(x: number, y: number, width: number, height: number): Rect {
  return { x, y, width, height };
}

const minX = (r: Rect): number => r.x;
const minY = (r: Rect): number => r.y;
const maxX = (r: Rect): number => r.x + r.width;
const maxY = (r: Rect): number => r.y + r.height;
const midX = (r: Rect): number => r.x + r.width / 2;
const midY = (r: Rect): number => r.y + r.height / 2;

/** Matches the Rust `Rect::is_zero` sentinel used by `splitAxis`. */
const isZero = (r: Rect): boolean =>
  r.x === 0 && r.y === 0 && r.width === 0 && r.height === 0;

/** One pane's absolute cell. */
export interface Tile {
  id: string;
  rect: Rect;
}

/**
 * A draggable divider between a split's children. `path` addresses the split
 * for `updatingFraction` (`false` = descend into `first`, `true` = `second`);
 * `firstSpan`/`totalSpan` (points along the split axis) turn a drag delta into
 * the new fraction: `(firstSpan + delta) / totalSpan`.
 */
export interface DividerHandle {
  path: boolean[];
  axis: Axis;
  rect: Rect;
  firstSpan: number;
  totalSpan: number;
}

/**
 * The split-tree itself. Leaves are session ids; splits divide the area along
 * `axis` at `fraction` into `first` (top/left) and `second` (bottom/right).
 *
 * This is the IN-MEMORY shape. `toJSON`/`fromJSON` convert to/from the serde
 * wire shape (`PaneLayoutJSON`).
 */
export type PaneLayout =
  | { kind: "leaf"; id: string }
  | {
      kind: "split";
      axis: Axis;
      fraction: number;
      first: PaneLayout;
      second: PaneLayout;
    };

/** The exact serde JSON shape the Rust enum encodes to / decodes from. */
export type PaneLayoutJSON =
  | { leaf: string }
  | {
      split: {
        axis: Axis;
        fraction: number;
        first: PaneLayoutJSON;
        second: PaneLayoutJSON;
      };
    };

// MARK: - Constructors

export function leaf(id: string): PaneLayout {
  return { kind: "leaf", id };
}

export function split(
  axis: Axis,
  fraction: number,
  first: PaneLayout,
  second: PaneLayout,
): PaneLayout {
  return { kind: "split", axis, fraction, first, second };
}

// MARK: - serde round-trip (the load-bearing contract with the Rust backend)

/** Encode to the Rust serde wire shape (`{"leaf":…}` | `{"split":{…}}`). */
export function toJSON(layout: PaneLayout): PaneLayoutJSON {
  if (layout.kind === "leaf") {
    return { leaf: layout.id };
  }
  return {
    split: {
      axis: layout.axis,
      fraction: layout.fraction,
      first: toJSON(layout.first),
      second: toJSON(layout.second),
    },
  };
}

/** Decode from the Rust serde wire shape; throws on a malformed shape. */
export function fromJSON(json: PaneLayoutJSON): PaneLayout {
  if (json && typeof json === "object" && "leaf" in json) {
    return leaf(json.leaf);
  }
  if (json && typeof json === "object" && "split" in json) {
    const s = json.split;
    return split(s.axis, s.fraction, fromJSON(s.first), fromJSON(s.second));
  }
  throw new Error(`malformed PaneLayout JSON: ${JSON.stringify(json)}`);
}

// MARK: - Algebra (all operations are non-mutating; they return a new tree)

/** All leaf ids, in visual order (first/top before second/bottom). */
export function leaves(layout: PaneLayout): string[] {
  if (layout.kind === "leaf") return [layout.id];
  return [...leaves(layout.first), ...leaves(layout.second)];
}

export function contains(layout: PaneLayout, id: string): boolean {
  return leaves(layout).includes(id);
}

/**
 * Replaces the `target` leaf with an even split of (target, newLeaf). Returns
 * the tree unchanged when `target` is absent.
 */
export function splitting(
  layout: PaneLayout,
  target: string,
  axis: Axis,
  newLeaf: string,
): PaneLayout {
  if (layout.kind === "leaf") {
    if (layout.id !== target) return layout;
    return split(axis, 0.5, leaf(layout.id), leaf(newLeaf));
  }
  return split(
    layout.axis,
    layout.fraction,
    splitting(layout.first, target, axis, newLeaf),
    splitting(layout.second, target, axis, newLeaf),
  );
}

/**
 * Picks the axis for a NEW split. An explicit `forced` choice always wins;
 * otherwise the focused cell's longer side decides — wide -> side-by-side
 * (horizontal), tall -> stacked (vertical). Before the first layout pass the
 * cell is undefined/zero, so default to horizontal.
 */
export function splitAxis(forced: Axis | undefined, focusedCell: Rect | undefined): Axis {
  if (forced) return forced;
  if (focusedCell && !isZero(focusedCell)) {
    return focusedCell.width >= focusedCell.height ? "horizontal" : "vertical";
  }
  return "horizontal";
}

/**
 * Removes the `target` leaf, collapsing its parent split to the surviving
 * sibling. Returns `null` when the tree empties (the last leaf removed).
 */
export function removing(layout: PaneLayout, target: string): PaneLayout | null {
  if (layout.kind === "leaf") {
    return layout.id === target ? null : layout;
  }
  const newFirst = removing(layout.first, target);
  const newSecond = removing(layout.second, target);
  if (newFirst === null && newSecond === null) return null;
  if (newFirst !== null && newSecond === null) return newFirst;
  if (newFirst === null && newSecond !== null) return newSecond;
  return split(layout.axis, layout.fraction, newFirst!, newSecond!);
}

/**
 * Sets the fraction of the split at `path` (root-to-node route; `false` =
 * descend into `first`, `true` = `second`; `[]` = the root). Clamped to
 * `[FRACTION_MIN, FRACTION_MAX]`. Unchanged when the path does not address a
 * split.
 */
export function updatingFraction(
  layout: PaneLayout,
  path: boolean[],
  fraction: number,
): PaneLayout {
  if (layout.kind === "leaf") return layout;

  if (path.length === 0) {
    const clamped = Math.min(Math.max(fraction, FRACTION_MIN), FRACTION_MAX);
    return split(layout.axis, clamped, layout.first, layout.second);
  }

  const [step, ...rest] = path;
  if (step) {
    return split(
      layout.axis,
      layout.fraction,
      layout.first,
      updatingFraction(layout.second, rest, fraction),
    );
  }
  return split(
    layout.axis,
    layout.fraction,
    updatingFraction(layout.first, rest, fraction),
    layout.second,
  );
}

/**
 * Brings the tree in line with the project's ACTUAL session ids: leaves whose
 * session vanished are pruned (collapsing their splits), sessions missing from
 * the tree are appended as root-level even splits. Returns `null` when `ids` is
 * empty.
 */
export function reconciled(layout: PaneLayout, ids: string[]): PaneLayout | null {
  const valid = new Set(ids);
  let tree: PaneLayout | null = layout;

  for (const stale of leaves(layout)) {
    if (!valid.has(stale) && tree !== null) {
      tree = removing(tree, stale);
    }
  }

  const present = new Set(tree !== null ? leaves(tree) : []);
  for (const id of ids) {
    if (!present.has(id)) {
      tree =
        tree !== null
          ? split("vertical", 0.5, tree, leaf(id))
          : leaf(id);
    }
  }

  return tree;
}

/**
 * Resolve the pane arrangement to restore for a project (plan F1). PURE — no DOM,
 * no I/O — so it is unit-testable and shared by the workstation's project switch.
 *
 *   - No / malformed `pane_layout`  -> a fresh single leaf (a brand-new or
 *     never-opened project opens exactly one pane). `focusedId` is that leaf.
 *   - A valid saved layout          -> decoded and reconciled against the
 *     project's ACTUAL session ids (stale leaves pruned, missing sessions
 *     appended), so the restored tree matches the persisted sessions. The
 *     restored `focusedId` is the saved `focused_session_id` when it still
 *     names a live leaf, else the first leaf.
 */
export function arrangementForProject(
  project: Pick<Project, "pane_layout" | "focused_session_id" | "sessions">,
  newId: () => string,
): { layout: PaneLayout; focusedId: string } {
  let layout: PaneLayout | null = null;
  if (project.pane_layout) {
    try {
      layout = fromJSON(project.pane_layout);
    } catch {
      layout = null;
    }
  }
  if (layout) {
    const ids = project.sessions.map((s) => s.id);
    // Reconcile the saved tree against the project's real session ids so a stale
    // leaf (session gone) is pruned and a session missing from the tree is added.
    // Invariant: `reconcileArrangementIntoProject` rebuilds sessions[] FROM the
    // layout's leaves on every persist, so in normal flow sessions and leaves are
    // already in sync and this reconcile only drops genuinely-orphaned leaves.
    // Empty ids would collapse to null, so only reconcile when there ARE sessions.
    layout = ids.length > 0 ? (reconciled(layout, ids) ?? layout) : layout;
  }
  if (!layout) {
    const id = newId();
    return { layout: leaf(id), focusedId: id };
  }
  const ls = leaves(layout);
  const focusedId =
    project.focused_session_id && ls.includes(project.focused_session_id)
      ? project.focused_session_id
      : ls[0];
  return { layout, focusedId };
}

// MARK: - Geometry (flat tiles for identity-stable rendering)

/**
 * Flattens the tree into absolute pane rects + divider handles within `r`.
 * First-child spans are floored to integral points (fractional offsets smudge
 * terminal glyphs); the divider occupies `spacing` between the children. The
 * root handle has path `[]`; descendant handles are prefixed with `false` (into
 * `first`) / `true` (into `second`). Mirrors the Rust `tiles` exactly, including
 * the `max(2)` / `max(1)` clamps.
 */
export function tiles(
  layout: PaneLayout,
  r: Rect,
  spacing: number,
): { tiles: Tile[]; dividers: DividerHandle[] } {
  if (layout.kind === "leaf") {
    return { tiles: [{ id: layout.id, rect: r }], dividers: [] };
  }

  let firstRect: Rect;
  let dividerRect: Rect;
  let secondRect: Rect;
  let firstSpan: number;
  let totalSpan: number;

  if (layout.axis === "horizontal") {
    totalSpan = Math.max(r.width - spacing, 2);
    firstSpan = Math.max(Math.floor(totalSpan * layout.fraction), 1);
    const secondSpan = Math.max(totalSpan - firstSpan, 1);
    firstRect = rect(minX(r), minY(r), firstSpan, r.height);
    dividerRect = rect(minX(r) + firstSpan, minY(r), spacing, r.height);
    secondRect = rect(minX(r) + firstSpan + spacing, minY(r), secondSpan, r.height);
  } else {
    totalSpan = Math.max(r.height - spacing, 2);
    firstSpan = Math.max(Math.floor(totalSpan * layout.fraction), 1);
    const secondSpan = Math.max(totalSpan - firstSpan, 1);
    firstRect = rect(minX(r), minY(r), r.width, firstSpan);
    dividerRect = rect(minX(r), minY(r) + firstSpan, r.width, spacing);
    secondRect = rect(minX(r), minY(r) + firstSpan + spacing, r.width, secondSpan);
  }

  const firstResult = tiles(layout.first, firstRect, spacing);
  const secondResult = tiles(layout.second, secondRect, spacing);

  const handle: DividerHandle = {
    path: [],
    axis: layout.axis,
    rect: dividerRect,
    firstSpan,
    totalSpan,
  };

  const outTiles = [...firstResult.tiles, ...secondResult.tiles];
  const outDividers: DividerHandle[] = [handle];
  for (const d of firstResult.dividers) {
    outDividers.push({ ...d, path: [false, ...d.path] });
  }
  for (const d of secondResult.dividers) {
    outDividers.push({ ...d, path: [true, ...d.path] });
  }

  return { tiles: outTiles, dividers: outDividers };
}

// MARK: - Keyboard navigation (pure logic over leaves / tiles)

function step(layout: PaneLayout, id: string, delta: number): string | null {
  const ls = leaves(layout);
  if (ls.length <= 1) return null;
  const i = ls.indexOf(id);
  if (i < 0) return null;
  const n = ls.length;
  const idx = (((i + delta) % n) + n) % n;
  return ls[idx];
}

/** Next leaf in visual order, wrapping. `null` if `id` is absent or <2 leaves. */
export function leafAfter(layout: PaneLayout, id: string): string | null {
  return step(layout, id, 1);
}

/** Previous leaf in visual order, wrapping. `null` if `id` absent or <2 leaves. */
export function leafBefore(layout: PaneLayout, id: string): string | null {
  return step(layout, id, -1);
}

/**
 * The tile adjacent to `id` in `direction`. Prefers a tile strictly on that
 * side whose perpendicular span overlaps the focused tile (smallest gap wins,
 * tie broken by nearest perpendicular center); falls back to the nearest
 * perpendicular-center tile on that side. `null` if no tile lies on that side.
 * Mirrors the Rust `neighbor` lexicographic (gap, perpCenter) min.
 */
export function neighbor(id: string, direction: Direction, tilesIn: Tile[]): string | null {
  const focused = tilesIn.find((t) => t.id === id);
  if (!focused) return null;
  const f = focused.rect;

  const onSide = (rr: Rect): boolean => {
    switch (direction) {
      case "left":
        return midX(rr) < minX(f);
      case "right":
        return midX(rr) > maxX(f);
      case "up":
        return midY(rr) < minY(f);
      case "down":
        return midY(rr) > maxY(f);
    }
  };
  const overlaps = (rr: Rect): boolean => {
    switch (direction) {
      case "left":
      case "right":
        return maxY(rr) > minY(f) && minY(rr) < maxY(f);
      case "up":
      case "down":
        return maxX(rr) > minX(f) && minX(rr) < maxX(f);
    }
  };
  const gap = (rr: Rect): number => {
    switch (direction) {
      case "left":
        return minX(f) - maxX(rr);
      case "right":
        return minX(rr) - maxX(f);
      case "up":
        return minY(f) - maxY(rr);
      case "down":
        return minY(rr) - maxY(f);
    }
  };
  const perpCenter = (rr: Rect): number => {
    switch (direction) {
      case "left":
      case "right":
        return Math.abs(midY(rr) - midY(f));
      case "up":
      case "down":
        return Math.abs(midX(rr) - midX(f));
    }
  };

  const candidates = tilesIn.filter((t) => t.id !== id && onSide(t.rect));
  if (candidates.length === 0) return null;

  const overlapping = candidates.filter((t) => overlaps(t.rect));
  const pool = overlapping.length === 0 ? candidates : overlapping;

  let best = pool[0];
  for (const t of pool.slice(1)) {
    const gT = gap(t.rect);
    const gB = gap(best.rect);
    if (gT < gB || (gT === gB && perpCenter(t.rect) < perpCenter(best.rect))) {
      best = t;
    }
  }
  return best.id;
}

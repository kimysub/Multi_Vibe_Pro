//! Pure split-tree pane layout — a Rust port of the Swift `PaneLayout`.
//!
//! A PURE value tree describing how a project's panes tile the detail area:
//! leaves are session ids ([`Uuid`]), internal nodes are H/V splits with a
//! fraction. The tree serializes to JSON (round-trips via serde), so a relaunch
//! restores the exact arrangement. All operations are non-mutating (they return
//! a new tree).
//!
//! Geometry: [`PaneLayout::tiles`] flattens the tree into absolute rects so the
//! container can render panes in one flat list keyed by session id — a pane's
//! identity survives every structural layout change (split/close/resize). First
//! spans are FLOORED to integral points (fractional offsets smudge terminal
//! glyphs), mirroring the Swift implementation exactly.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Divider travel limits — a pane never shrinks below 15% of its split.
pub const FRACTION_MIN: f64 = 0.15;
pub const FRACTION_MAX: f64 = 0.85;

/// `Horizontal` lays children SIDE-BY-SIDE (the split line is vertical);
/// `Vertical` STACKS them. Named for the axis the children spread along.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Axis {
    Horizontal,
    Vertical,
}

/// A simple axis-aligned rectangle (Tauri has no geometry crate, so we define
/// our own). `x`/`y` are the minimum (top-left) corner.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    pub fn new(x: f64, y: f64, width: f64, height: f64) -> Self {
        Rect {
            x,
            y,
            width,
            height,
        }
    }

    #[inline]
    fn min_x(&self) -> f64 {
        self.x
    }

    #[inline]
    fn min_y(&self) -> f64 {
        self.y
    }

    #[inline]
    fn max_x(&self) -> f64 {
        self.x + self.width
    }

    #[inline]
    fn max_y(&self) -> f64 {
        self.y + self.height
    }

    #[inline]
    fn mid_x(&self) -> f64 {
        self.x + self.width / 2.0
    }

    #[inline]
    fn mid_y(&self) -> f64 {
        self.y + self.height / 2.0
    }

    /// Matches Swift's `CGRect.zero` sentinel used by `splitAxis`.
    #[inline]
    fn is_zero(&self) -> bool {
        self.x == 0.0 && self.y == 0.0 && self.width == 0.0 && self.height == 0.0
    }
}

/// One pane's absolute cell.
#[derive(Debug, Clone, PartialEq)]
pub struct Tile {
    pub id: Uuid,
    pub rect: Rect,
}

/// A draggable divider between a split's children. `path` addresses the split
/// for [`PaneLayout::updating_fraction`]; `first_span`/`total_span` (points
/// along the split axis) turn a drag delta into the new fraction:
/// `(first_span + delta) / total_span`.
#[derive(Debug, Clone, PartialEq)]
pub struct DividerHandle {
    pub path: Vec<bool>,
    pub axis: Axis,
    pub rect: Rect,
    pub first_span: f64,
    pub total_span: f64,
}

/// Arrow direction for spatial pane focus.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    Left,
    Right,
    Up,
    Down,
}

/// The split-tree itself. Leaves are session ids; splits divide the area along
/// `axis` at `fraction` into `first` (top/left) and `second` (bottom/right).
///
/// Serializes as a tagged JSON enum so it round-trips losslessly:
/// `{"leaf": "<uuid>"}` or
/// `{"split": {"axis": "horizontal", "fraction": 0.5, "first": …, "second": …}}`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PaneLayout {
    Leaf(Uuid),
    Split {
        axis: Axis,
        fraction: f64,
        first: Box<PaneLayout>,
        second: Box<PaneLayout>,
    },
}

impl PaneLayout {
    /// All leaf ids, in visual order (first/top before second/bottom).
    pub fn leaves(&self) -> Vec<Uuid> {
        match self {
            PaneLayout::Leaf(id) => vec![*id],
            PaneLayout::Split { first, second, .. } => {
                let mut out = first.leaves();
                out.extend(second.leaves());
                out
            }
        }
    }

    pub fn contains(&self, id: Uuid) -> bool {
        self.leaves().contains(&id)
    }

    /// Replaces the `target` leaf with an even split of (target, new_leaf).
    /// Returns the tree unchanged when `target` is absent.
    pub fn splitting(&self, target: Uuid, axis: Axis, new_leaf: Uuid) -> PaneLayout {
        match self {
            PaneLayout::Leaf(id) => {
                if *id != target {
                    return self.clone();
                }
                PaneLayout::Split {
                    axis,
                    fraction: 0.5,
                    first: Box::new(PaneLayout::Leaf(*id)),
                    second: Box::new(PaneLayout::Leaf(new_leaf)),
                }
            }
            PaneLayout::Split {
                axis: a,
                fraction: f,
                first,
                second,
            } => PaneLayout::Split {
                axis: *a,
                fraction: *f,
                first: Box::new(first.splitting(target, axis, new_leaf)),
                second: Box::new(second.splitting(target, axis, new_leaf)),
            },
        }
    }

    /// Picks the axis for a NEW split. An explicit `forced` choice always wins;
    /// otherwise the focused cell's longer side decides — wide -> side-by-side
    /// (`Horizontal`), tall -> stacked (`Vertical`). Before the first layout
    /// pass the cell is `None`/zero, so default to `Horizontal`.
    pub fn split_axis(forced: Option<Axis>, focused_cell: Option<Rect>) -> Axis {
        if let Some(forced) = forced {
            return forced;
        }
        match focused_cell {
            Some(cell) if !cell.is_zero() => {
                if cell.width >= cell.height {
                    Axis::Horizontal
                } else {
                    Axis::Vertical
                }
            }
            _ => Axis::Horizontal,
        }
    }

    /// Removes the `target` leaf, collapsing its parent split to the surviving
    /// sibling. Returns `None` when the tree empties (the last leaf removed).
    pub fn removing(&self, target: Uuid) -> Option<PaneLayout> {
        match self {
            PaneLayout::Leaf(id) => {
                if *id == target {
                    None
                } else {
                    Some(self.clone())
                }
            }
            PaneLayout::Split {
                axis,
                fraction,
                first,
                second,
            } => {
                let new_first = first.removing(target);
                let new_second = second.removing(target);
                match (new_first, new_second) {
                    (None, None) => None,
                    // collapse: the surviving sibling takes the split's place
                    (Some(only), None) | (None, Some(only)) => Some(only),
                    (Some(f), Some(s)) => Some(PaneLayout::Split {
                        axis: *axis,
                        fraction: *fraction,
                        first: Box::new(f),
                        second: Box::new(s),
                    }),
                }
            }
        }
    }

    /// Sets the fraction of the split at `path` (root-to-node route; `false` =
    /// descend into `first`, `true` = `second`; `[]` = the root). Clamped to
    /// `[FRACTION_MIN, FRACTION_MAX]`. Unchanged when the path does not address
    /// a split.
    pub fn updating_fraction(&self, path: &[bool], fraction: f64) -> PaneLayout {
        let (axis, current, first, second) = match self {
            PaneLayout::Split {
                axis,
                fraction,
                first,
                second,
            } => (*axis, *fraction, first, second),
            PaneLayout::Leaf(_) => return self.clone(),
        };

        match path.split_first() {
            None => {
                let clamped = fraction.clamp(FRACTION_MIN, FRACTION_MAX);
                PaneLayout::Split {
                    axis,
                    fraction: clamped,
                    first: first.clone(),
                    second: second.clone(),
                }
            }
            Some((&step, rest)) => {
                if step {
                    PaneLayout::Split {
                        axis,
                        fraction: current,
                        first: first.clone(),
                        second: Box::new(second.updating_fraction(rest, fraction)),
                    }
                } else {
                    PaneLayout::Split {
                        axis,
                        fraction: current,
                        first: Box::new(first.updating_fraction(rest, fraction)),
                        second: second.clone(),
                    }
                }
            }
        }
    }

    /// Brings the tree in line with the project's ACTUAL session ids: leaves
    /// whose session vanished are pruned (collapsing their splits), sessions
    /// missing from the tree are appended as root-level even splits. Returns
    /// `None` when `ids` is empty.
    pub fn reconciled(&self, ids: &[Uuid]) -> Option<PaneLayout> {
        let valid: std::collections::HashSet<Uuid> = ids.iter().copied().collect();
        let mut tree: Option<PaneLayout> = Some(self.clone());

        for stale in self.leaves() {
            if !valid.contains(&stale) {
                tree = tree.and_then(|t| t.removing(stale));
            }
        }

        let present: std::collections::HashSet<Uuid> =
            tree.as_ref().map(|t| t.leaves()).unwrap_or_default().into_iter().collect();

        for &id in ids {
            if !present.contains(&id) {
                tree = match tree {
                    Some(current) => Some(PaneLayout::Split {
                        axis: Axis::Vertical,
                        fraction: 0.5,
                        first: Box::new(current),
                        second: Box::new(PaneLayout::Leaf(id)),
                    }),
                    None => Some(PaneLayout::Leaf(id)),
                };
            }
        }

        tree
    }

    // MARK: - Geometry (flat tiles for identity-stable rendering)

    /// Flattens the tree into absolute pane rects + divider handles within
    /// `rect`. First-child spans are floored to integral points; the divider
    /// occupies `spacing` between the children. The root handle has path `[]`;
    /// descendant handles are prefixed with `false` (into `first`) / `true`
    /// (into `second`).
    pub fn tiles(&self, rect: Rect, spacing: f64) -> (Vec<Tile>, Vec<DividerHandle>) {
        match self {
            PaneLayout::Leaf(id) => (vec![Tile { id: *id, rect }], Vec::new()),
            PaneLayout::Split {
                axis,
                fraction,
                first,
                second,
            } => {
                let first_rect: Rect;
                let divider_rect: Rect;
                let second_rect: Rect;
                let first_span: f64;
                let total_span: f64;

                match axis {
                    Axis::Horizontal => {
                        total_span = (rect.width - spacing).max(2.0);
                        first_span = (total_span * fraction).floor().max(1.0);
                        let second_span = (total_span - first_span).max(1.0);
                        first_rect = Rect::new(rect.min_x(), rect.min_y(), first_span, rect.height);
                        divider_rect = Rect::new(
                            rect.min_x() + first_span,
                            rect.min_y(),
                            spacing,
                            rect.height,
                        );
                        second_rect = Rect::new(
                            rect.min_x() + first_span + spacing,
                            rect.min_y(),
                            second_span,
                            rect.height,
                        );
                    }
                    Axis::Vertical => {
                        total_span = (rect.height - spacing).max(2.0);
                        first_span = (total_span * fraction).floor().max(1.0);
                        let second_span = (total_span - first_span).max(1.0);
                        first_rect = Rect::new(rect.min_x(), rect.min_y(), rect.width, first_span);
                        divider_rect = Rect::new(
                            rect.min_x(),
                            rect.min_y() + first_span,
                            rect.width,
                            spacing,
                        );
                        second_rect = Rect::new(
                            rect.min_x(),
                            rect.min_y() + first_span + spacing,
                            rect.width,
                            second_span,
                        );
                    }
                }

                let (first_tiles, first_dividers) = first.tiles(first_rect, spacing);
                let (second_tiles, second_dividers) = second.tiles(second_rect, spacing);

                let handle = DividerHandle {
                    path: Vec::new(),
                    axis: *axis,
                    rect: divider_rect,
                    first_span,
                    total_span,
                };

                let mut tiles = first_tiles;
                tiles.extend(second_tiles);

                let mut dividers = vec![handle];
                for d in first_dividers {
                    let mut path = Vec::with_capacity(d.path.len() + 1);
                    path.push(false);
                    path.extend(d.path);
                    dividers.push(DividerHandle { path, ..d });
                }
                for d in second_dividers {
                    let mut path = Vec::with_capacity(d.path.len() + 1);
                    path.push(true);
                    path.extend(d.path);
                    dividers.push(DividerHandle { path, ..d });
                }

                (tiles, dividers)
            }
        }
    }

    // MARK: - Keyboard navigation (pure logic over leaves / tiles)

    /// Next leaf in visual (`leaves`) order, wrapping. `None` if `id` is absent
    /// or there are fewer than two leaves.
    pub fn leaf_after(&self, id: Uuid) -> Option<Uuid> {
        self.step(id, 1)
    }

    /// Previous leaf in visual (`leaves`) order, wrapping. `None` if `id` is
    /// absent or there are fewer than two leaves.
    pub fn leaf_before(&self, id: Uuid) -> Option<Uuid> {
        self.step(id, -1)
    }

    fn step(&self, id: Uuid, delta: isize) -> Option<Uuid> {
        let ls = self.leaves();
        if ls.len() <= 1 {
            return None;
        }
        let i = ls.iter().position(|x| *x == id)? as isize;
        let n = ls.len() as isize;
        let idx = ((i + delta) % n + n) % n;
        Some(ls[idx as usize])
    }

    /// The tile adjacent to `id` in `direction`. Prefers a tile strictly on that
    /// side whose perpendicular span overlaps the focused tile (smallest gap
    /// wins, tie broken by nearest perpendicular center); falls back to the
    /// nearest perpendicular-center tile on that side. `None` if no tile lies on
    /// that side. Pure over `[Tile]` (hand-buildable in tests), like
    /// [`PaneLayout::split_axis`].
    pub fn neighbor(id: Uuid, direction: Direction, tiles: &[Tile]) -> Option<Uuid> {
        let f = tiles.iter().find(|t| t.id == id)?.rect;

        let on_side = |r: &Rect| -> bool {
            match direction {
                Direction::Left => r.mid_x() < f.min_x(),
                Direction::Right => r.mid_x() > f.max_x(),
                Direction::Up => r.mid_y() < f.min_y(),
                Direction::Down => r.mid_y() > f.max_y(),
            }
        };
        let overlaps = |r: &Rect| -> bool {
            // perpendicular-axis overlap
            match direction {
                Direction::Left | Direction::Right => r.max_y() > f.min_y() && r.min_y() < f.max_y(),
                Direction::Up | Direction::Down => r.max_x() > f.min_x() && r.min_x() < f.max_x(),
            }
        };
        let gap = |r: &Rect| -> f64 {
            // primary-axis distance (smaller = closer)
            match direction {
                Direction::Left => f.min_x() - r.max_x(),
                Direction::Right => r.min_x() - f.max_x(),
                Direction::Up => f.min_y() - r.max_y(),
                Direction::Down => r.min_y() - f.max_y(),
            }
        };
        let perp_center = |r: &Rect| -> f64 {
            match direction {
                Direction::Left | Direction::Right => (r.mid_y() - f.mid_y()).abs(),
                Direction::Up | Direction::Down => (r.mid_x() - f.mid_x()).abs(),
            }
        };

        let candidates: Vec<&Tile> = tiles
            .iter()
            .filter(|t| t.id != id && on_side(&t.rect))
            .collect();
        if candidates.is_empty() {
            return None;
        }

        let overlapping: Vec<&Tile> =
            candidates.iter().copied().filter(|t| overlaps(&t.rect)).collect();
        let pool = if overlapping.is_empty() {
            candidates
        } else {
            overlapping
        };

        // Lexicographic min over (gap, perp_center) — mirrors the Swift tuple
        // comparison. f64 has no Ord, so compare components explicitly.
        pool.into_iter()
            .min_by(|a, b| {
                let (ga, pa) = (gap(&a.rect), perp_center(&a.rect));
                let (gb, pb) = (gap(&b.rect), perp_center(&b.rect));
                ga.partial_cmp(&gb)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then(pa.partial_cmp(&pb).unwrap_or(std::cmp::Ordering::Equal))
            })
            .map(|t| t.id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn leaf(id: Uuid) -> PaneLayout {
        PaneLayout::Leaf(id)
    }

    fn split(axis: Axis, fraction: f64, first: PaneLayout, second: PaneLayout) -> PaneLayout {
        PaneLayout::Split {
            axis,
            fraction,
            first: Box::new(first),
            second: Box::new(second),
        }
    }

    /// 1. leaves order after nested splits.
    #[test]
    fn leaves_in_visual_order() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let c = Uuid::new_v4();
        // a | (b / c) — first before second, depth-first.
        let tree = split(
            Axis::Horizontal,
            0.5,
            leaf(a),
            split(Axis::Vertical, 0.5, leaf(b), leaf(c)),
        );
        assert_eq!(tree.leaves(), vec![a, b, c]);
        assert!(tree.contains(a));
        assert!(tree.contains(c));
        assert!(!tree.contains(Uuid::new_v4()));
    }

    /// 2. splitting a leaf -> even 0.5 split; splitting absent target -> unchanged.
    #[test]
    fn splitting_leaf_and_absent_target() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let tree = leaf(a);

        let split_tree = tree.splitting(a, Axis::Horizontal, b);
        match &split_tree {
            PaneLayout::Split {
                axis,
                fraction,
                first,
                second,
            } => {
                assert_eq!(*axis, Axis::Horizontal);
                assert_eq!(*fraction, 0.5);
                assert_eq!(**first, leaf(a));
                assert_eq!(**second, leaf(b));
            }
            _ => panic!("expected a split"),
        }
        assert_eq!(split_tree.leaves(), vec![a, b]);

        // absent target leaves the tree untouched
        let absent = Uuid::new_v4();
        let unchanged = tree.splitting(absent, Axis::Vertical, b);
        assert_eq!(unchanged, tree);
    }

    /// 3. removing collapses to sibling; removing last leaf -> None.
    #[test]
    fn removing_collapses_and_empties() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let tree = split(Axis::Horizontal, 0.5, leaf(a), leaf(b));

        // removing one child collapses the split to the surviving sibling.
        let collapsed = tree.removing(a).expect("tree should survive");
        assert_eq!(collapsed, leaf(b));

        // removing the lone remaining leaf empties the tree.
        assert_eq!(collapsed.removing(b), None);

        // removing an absent id is a no-op.
        let absent = Uuid::new_v4();
        assert_eq!(tree.removing(absent), Some(tree.clone()));
    }

    /// 4. updating_fraction at root + nested path; clamp below 0.15 and above 0.85.
    #[test]
    fn updating_fraction_root_nested_and_clamp() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let c = Uuid::new_v4();
        // root split, with a nested split inside `second`.
        let tree = split(
            Axis::Horizontal,
            0.5,
            leaf(a),
            split(Axis::Vertical, 0.5, leaf(b), leaf(c)),
        );

        // root: empty path.
        let root_updated = tree.updating_fraction(&[], 0.3);
        match &root_updated {
            PaneLayout::Split { fraction, .. } => assert_eq!(*fraction, 0.3),
            _ => panic!("expected split"),
        }

        // nested split lives at path [true] (descend into `second`).
        let nested_updated = tree.updating_fraction(&[true], 0.7);
        match &nested_updated {
            PaneLayout::Split { fraction, second, .. } => {
                assert_eq!(*fraction, 0.5, "root fraction untouched");
                match &**second {
                    PaneLayout::Split { fraction, .. } => assert_eq!(*fraction, 0.7),
                    _ => panic!("expected nested split"),
                }
            }
            _ => panic!("expected split"),
        }

        // clamp below the floor.
        let low = tree.updating_fraction(&[], 0.01);
        match &low {
            PaneLayout::Split { fraction, .. } => assert_eq!(*fraction, FRACTION_MIN),
            _ => panic!("expected split"),
        }
        // clamp above the ceiling.
        let high = tree.updating_fraction(&[], 0.99);
        match &high {
            PaneLayout::Split { fraction, .. } => assert_eq!(*fraction, FRACTION_MAX),
            _ => panic!("expected split"),
        }

        // bad path / non-split target returns self unchanged.
        let leaf_only = leaf(a);
        assert_eq!(leaf_only.updating_fraction(&[], 0.3), leaf_only);
        // path that runs past a leaf is a no-op on that subtree.
        let deep = tree.updating_fraction(&[false, true], 0.3);
        assert_eq!(deep, tree);
    }

    /// 5. tiles: two-leaf horizontal split, integral first span, no overlap,
    ///    full width coverage including the divider.
    #[test]
    fn tiles_horizontal_split_geometry() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let tree = split(Axis::Horizontal, 0.5, leaf(a), leaf(b));
        let bounds = Rect::new(0.0, 0.0, 100.0, 40.0);
        let spacing = 1.0;

        let (tiles, dividers) = tree.tiles(bounds, spacing);
        assert_eq!(tiles.len(), 2);
        assert_eq!(dividers.len(), 1);
        assert_eq!(dividers[0].path, Vec::<bool>::new(), "root handle path is empty");

        let first = &tiles[0];
        let second = &tiles[1];
        assert_eq!(first.id, a);
        assert_eq!(second.id, b);

        // total_span = max(2, 100 - 1) = 99; first_span = floor(99*0.5) = 49.
        assert_eq!(first.rect.width, 49.0, "first span is integral (floored)");
        assert_eq!(first.rect.width, first.rect.width.floor());
        // second_span = max(1, 99 - 49) = 50.
        assert_eq!(second.rect.width, 50.0);

        // no overlap: second starts at first.maxX + spacing.
        assert_eq!(first.rect.max_x() + spacing, second.rect.min_x());

        // full width coverage: first + divider + second == bounds width.
        let covered = first.rect.width + spacing + second.rect.width;
        assert_eq!(covered, bounds.width);

        // height carries through; divider occupies the spacing band.
        assert_eq!(first.rect.height, 40.0);
        assert_eq!(second.rect.height, 40.0);
        assert_eq!(dividers[0].rect.width, spacing);
        assert_eq!(dividers[0].first_span, 49.0);
        assert_eq!(dividers[0].total_span, 99.0);
        assert_eq!(dividers[0].axis, Axis::Horizontal);
    }

    /// 6. tiles: a lone leaf returns one tile == the input rect, no dividers.
    #[test]
    fn tiles_single_leaf() {
        let a = Uuid::new_v4();
        let bounds = Rect::new(5.0, 7.0, 200.0, 120.0);
        let (tiles, dividers) = leaf(a).tiles(bounds, 4.0);
        assert_eq!(tiles.len(), 1);
        assert!(dividers.is_empty());
        assert_eq!(tiles[0].id, a);
        assert_eq!(tiles[0].rect, bounds);
    }

    /// 7. neighbor: a hand-made 2x2 grid; left/right/up/down + off-edge None.
    #[test]
    fn neighbor_in_2x2_grid() {
        // Layout (50x50 cells in a 100x100 area):
        //   tl | tr
        //   ---+---
        //   bl | br
        let tl = Uuid::new_v4();
        let tr = Uuid::new_v4();
        let bl = Uuid::new_v4();
        let br = Uuid::new_v4();
        let tiles = vec![
            Tile { id: tl, rect: Rect::new(0.0, 0.0, 50.0, 50.0) },
            Tile { id: tr, rect: Rect::new(50.0, 0.0, 50.0, 50.0) },
            Tile { id: bl, rect: Rect::new(0.0, 50.0, 50.0, 50.0) },
            Tile { id: br, rect: Rect::new(50.0, 50.0, 50.0, 50.0) },
        ];

        // from top-left
        assert_eq!(PaneLayout::neighbor(tl, Direction::Right, &tiles), Some(tr));
        assert_eq!(PaneLayout::neighbor(tl, Direction::Down, &tiles), Some(bl));
        assert_eq!(PaneLayout::neighbor(tl, Direction::Left, &tiles), None);
        assert_eq!(PaneLayout::neighbor(tl, Direction::Up, &tiles), None);

        // from bottom-right
        assert_eq!(PaneLayout::neighbor(br, Direction::Left, &tiles), Some(bl));
        assert_eq!(PaneLayout::neighbor(br, Direction::Up, &tiles), Some(tr));
        assert_eq!(PaneLayout::neighbor(br, Direction::Right, &tiles), None);
        assert_eq!(PaneLayout::neighbor(br, Direction::Down, &tiles), None);

        // unknown id -> None.
        assert_eq!(PaneLayout::neighbor(Uuid::new_v4(), Direction::Left, &tiles), None);
    }

    /// 8. reconciled: prune a stale leaf and append a new id; serde JSON
    ///    round-trip (encode then decode equals original).
    #[test]
    fn reconciled_prune_append_and_serde_roundtrip() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let c = Uuid::new_v4(); // new id to append
        let tree = split(Axis::Horizontal, 0.5, leaf(a), leaf(b));

        // keep `a`, drop `b` (stale), add `c` (new).
        let reconciled = tree.reconciled(&[a, c]).expect("non-empty result");
        let leaves = reconciled.leaves();
        assert!(leaves.contains(&a));
        assert!(leaves.contains(&c));
        assert!(!leaves.contains(&b), "stale leaf pruned");

        // appended as a root-level vertical 0.5 split with the new leaf second.
        match &reconciled {
            PaneLayout::Split {
                axis,
                fraction,
                first,
                second,
            } => {
                assert_eq!(*axis, Axis::Vertical);
                assert_eq!(*fraction, 0.5);
                assert_eq!(**first, leaf(a), "surviving tree collapsed to leaf a");
                assert_eq!(**second, leaf(c));
            }
            _ => panic!("expected a root split"),
        }

        // empty ids -> None.
        assert_eq!(tree.reconciled(&[]), None);

        // serde round-trip: encode -> decode equals the original.
        let json = serde_json::to_string(&reconciled).expect("encode");
        let decoded: PaneLayout = serde_json::from_str(&json).expect("decode");
        assert_eq!(decoded, reconciled);
    }

    /// Extra: split_axis decision table (forced wins; zero/None -> Horizontal;
    /// wide -> Horizontal; tall -> Vertical).
    #[test]
    fn split_axis_rules() {
        assert_eq!(
            PaneLayout::split_axis(Some(Axis::Vertical), Some(Rect::new(0.0, 0.0, 100.0, 10.0))),
            Axis::Vertical,
            "forced wins"
        );
        assert_eq!(PaneLayout::split_axis(None, None), Axis::Horizontal);
        assert_eq!(
            PaneLayout::split_axis(None, Some(Rect::new(0.0, 0.0, 0.0, 0.0))),
            Axis::Horizontal,
            "zero cell defaults horizontal"
        );
        assert_eq!(
            PaneLayout::split_axis(None, Some(Rect::new(0.0, 0.0, 100.0, 40.0))),
            Axis::Horizontal,
            "wide -> horizontal"
        );
        assert_eq!(
            PaneLayout::split_axis(None, Some(Rect::new(0.0, 0.0, 40.0, 100.0))),
            Axis::Vertical,
            "tall -> vertical"
        );
        // equal sides -> width >= height is true -> Horizontal.
        assert_eq!(
            PaneLayout::split_axis(None, Some(Rect::new(0.0, 0.0, 50.0, 50.0))),
            Axis::Horizontal
        );
    }

    /// Extra: leaf_after / leaf_before wrap and the <2-leaf guard.
    #[test]
    fn leaf_navigation_wraps() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let c = Uuid::new_v4();
        let tree = split(
            Axis::Horizontal,
            0.5,
            leaf(a),
            split(Axis::Vertical, 0.5, leaf(b), leaf(c)),
        );
        // order: [a, b, c]
        assert_eq!(tree.leaf_after(a), Some(b));
        assert_eq!(tree.leaf_after(c), Some(a), "wraps forward");
        assert_eq!(tree.leaf_before(a), Some(c), "wraps backward");
        assert_eq!(tree.leaf_before(b), Some(a));
        // absent id -> None.
        assert_eq!(tree.leaf_after(Uuid::new_v4()), None);
        // single-leaf tree -> None (fewer than two leaves).
        assert_eq!(leaf(a).leaf_after(a), None);
    }

    /// Extra: nested tiles divider path prefixing (false into first, true into
    /// second), confirming the root handle stays `[]`.
    #[test]
    fn tiles_nested_divider_paths() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let c = Uuid::new_v4();
        // root H split; `second` is a nested V split.
        let tree = split(
            Axis::Horizontal,
            0.5,
            leaf(a),
            split(Axis::Vertical, 0.5, leaf(b), leaf(c)),
        );
        let (_tiles, dividers) = tree.tiles(Rect::new(0.0, 0.0, 100.0, 100.0), 1.0);
        // two splits -> two handles.
        assert_eq!(dividers.len(), 2);
        assert_eq!(dividers[0].path, Vec::<bool>::new(), "root handle empty");
        // the nested handle is inside `second`, so prefixed with `true`.
        assert_eq!(dividers[1].path, vec![true]);
        assert_eq!(dividers[1].axis, Axis::Vertical);
    }
}

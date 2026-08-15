// May a pane detach its WebGL renderer and fall back to xterm's DOM one?
//
// The predicate turns on exactly two things: whether the pane object still
// exists, and whether a renderer is attached. It does NOT consider whether the
// pane's backend session has ended, and that omission is deliberate — see below.
//
// WHY THERE IS NO session-closed SKIP (do not "restore" one):
//
// Both callers — an explicit user toggle of GPU rendering, and the app-wide
// cascade after a GPU context loss — must reach a pane whose ssh session dropped
// but which is still mounted, still on screen, and still painting scrollback
// through WebGL.
//
//   * For the USER toggle: the GPU on/off switch is the field FALSIFIER for "is
//     the whole-window blackout a GPU-compositing failure?". A user toggling it
//     off while one pane's session had dropped would have watched that pane keep
//     rendering through WebGL and concluded the exact opposite of the truth. A
//     diagnostic that lies is worse than no diagnostic.
//
//   * For the CONTEXT-LOSS cascade: the whole point of dropping to the DOM
//     renderer is to "force a repaint so the live buffer paints instead of a
//     dead-black canvas". Skipping a session-closed pane produces precisely that
//     dead-black canvas — on a pane the user can still see and scroll — in the
//     exact failure mode this code exists to handle.
//
// An earlier version skipped session-closed panes on both paths. That was not a
// policy; it was incidental conflation of an overloaded `closed` flag whose only
// stated job was disposal safety. `disposed` now serves that job precisely.
//
// PURE (no DOM, no xterm) so the matrix is unit-tested with `node --test`.

/** The pane state the decision reads. */
export interface WebglDropState {
  /**
   * The pane object was torn down (`Pane.dispose`) — the xterm Terminal is gone.
   * NOTHING may touch the renderer after this: disposing an addon or refreshing
   * a disposed terminal throws.
   *
   * Distinct from the pane's `closed` flag on purpose. `Pane.dispose()` sets
   * BOTH (it deliberately unifies the inactive flag so deferred refit/recover
   * paths no-op), so `closed` alone cannot tell "the ssh session ended but the
   * pane is still on screen" from "the pane no longer exists". Only the latter
   * blocks a detach.
   */
  disposed: boolean;
  /** A WebGL addon is currently attached. */
  webglAttached: boolean;
}

/** True when the caller should go ahead and detach the WebGL renderer. */
export function shouldDetachWebgl(state: WebglDropState): boolean {
  // Disposal outranks everything, including an explicit user request — there is
  // no terminal left to act on.
  if (state.disposed) return false;
  // Already on the DOM renderer: idempotent, so a repeat call is a no-op.
  return state.webglAttached;
}

// Shell-geometry repaint scheduler (PURE — the frame clock is injected).
//
// WHY THIS EXISTS
// Changing the shell's geometry (collapsing/expanding the left sidebar, ending a
// resizer drag, toggling the right file panel) resizes every pane's xterm canvas
// at once. On Windows WebView2 that is the moment the whole window has been
// observed to go black — toolbar and status bar included — which is a COMPOSITOR
// symptom, not a box-placement one. The cure is to re-fit every pane and then
// force the document to re-composite, one frame after the new geometry has
// actually been laid out.
//
// WHY IT IS DEBOUNCED
// A resizer drag fires `pointermove` on (or faster than) every frame. Running a
// full relayout + glyph-atlas rebuild per move event is exactly the kind of GPU
// churn we are trying to avoid, so bursts coalesce into at most ONE repaint per
// double-`requestAnimationFrame` window. The FINAL repaint after the burst ends
// is guaranteed: whatever geometry the drag settled on always gets one repaint
// that observes it. Dropping that last one is how you end up with panes fitted
// to a stale rect — the 2026-07-28 bug in a new costume.
//
// WHY DOUBLE-rAF
// One rAF fires BEFORE the style/layout produced by the change we just made has
// been committed for the next frame; the second one runs after it. Measuring in
// the first frame reads the OLD rect. This is the same reason the DOM wiring in
// `main.ts` nudges the compositor from inside the callback rather than inline.
//
// PURE by construction: `requestAnimationFrame` and `now` are injected, so the
// coalescing and the final-run guarantee are unit-tested with a fake frame clock
// and no browser. The DOM side (relayout + the `#shell` transform nudge) lives in
// `main.ts` and is deliberately NOT modelled here.

/** The frame clock this scheduler runs on. Both members are injected so tests
 *  can drive frames by hand. */
export interface FrameClock {
  /** Schedule `cb` for the next animation frame. */
  requestAnimationFrame(cb: () => void): void;
  /** Monotonic milliseconds — used only to record when repaints actually ran. */
  now(): number;
}

/** A debounced repaint handle. `schedule()` is cheap and safe to call per frame. */
export interface RepaintScheduler {
  /** Request a repaint. Coalesces into the in-flight window when there is one. */
  schedule(): void;
  /** True while a repaint is armed and has not run yet. */
  readonly pending: boolean;
  /** How many times the repaint callback has actually run. */
  readonly runCount: number;
  /** `now()` at the last actual run; null before the first one. */
  readonly lastRunAt: number | null;
}

/**
 * Build a repaint scheduler around `repaint`.
 *
 * Semantics:
 *  - the first `schedule()` arms a double-`requestAnimationFrame`; `repaint()`
 *    runs in the second frame;
 *  - every `schedule()` that lands while that window is open is COALESCED — it
 *    does not add a run;
 *  - if at least one such call landed, ONE more double-rAF window is armed after
 *    the run, so the last geometry of a burst always gets its own repaint;
 *  - a `schedule()` after everything has settled arms a fresh window as usual.
 *
 * `repaint` is called with no arguments and its return value is ignored; it must
 * not throw (the DOM side in `main.ts` is exception-free by construction).
 */
export function createRepaintScheduler(
  repaint: () => void,
  clock: FrameClock,
): RepaintScheduler {
  let armed = false;
  // Set when a schedule() arrives while a window is already open — the flag that
  // buys the trailing repaint.
  let coalesced = false;
  let runCount = 0;
  let lastRunAt: number | null = null;

  const arm = (): void => {
    armed = true;
    clock.requestAnimationFrame(() => {
      clock.requestAnimationFrame(() => {
        // Clear BEFORE running: a schedule() made from inside repaint() (or from
        // a listener it triggers) must arm a new window rather than be swallowed.
        armed = false;
        const trailing = coalesced;
        coalesced = false;
        runCount += 1;
        lastRunAt = clock.now();
        // `finally` makes the trailing-run guarantee STRUCTURAL rather than a
        // documented expectation. If repaint() throws, the counters above have
        // already advanced and `coalesced` is already cleared, so without this the
        // settled-geometry repaint would be silently dropped — the one thing this
        // module promises never to drop. (A throw escaping an rAF callback also
        // reaches installGlobalErrorCapture, where the pane watchdog can read it
        // as a parser wedge, so swallowing it here is not an option either.)
        try {
          repaint();
        } finally {
          // Re-arm only for work that arrived DURING the window we just closed —
          // never for work scheduled by repaint() itself, which took the branch
          // above and armed its own window.
          if (trailing && !armed) arm();
        }
      });
    });
  };

  return {
    schedule(): void {
      if (armed) {
        coalesced = true;
        return;
      }
      arm();
    },
    get pending(): boolean {
      return armed;
    },
    get runCount(): number {
      return runCount;
    },
    get lastRunAt(): number | null {
      return lastRunAt;
    },
  };
}

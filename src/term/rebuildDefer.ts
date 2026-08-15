// Should a terminal rebuild be postponed because an IME composition is in flight?
//
// Rebuilding disposes `term.textarea`, and an in-flight Hangul syllable lives
// ENTIRELY in that element until `compositionend` commits it. A watchdog tick
// landing mid-composition evaporates the syllable (or, if the IME re-commits
// against the fresh textarea, duplicates it).
//
// WHY THE DEFERRAL IS BOUNDED (the part that matters):
//
// The composing flag clears on `compositionend`. An IME can abandon a
// composition WITHOUT emitting one — focus stolen, textarea detached mid-edit,
// platform quirk. Left unbounded, the flag stays true forever and EVERY later
// rebuild request takes the deferral branch. The pane is then never resurrected,
// so a wedged parser is never recovered; worse, the anti-loop counter in
// `resurrectTerminal` is never reached, so `parserRecoveryGaveUp` never trips and
// the "Terminal wedged repeatedly — click the ⇅ status bar to copy diagnostics"
// notice never appears. A permanently frozen pane that cannot even ask for a
// diagnostic dump is the worst possible outcome for a fix whose completion
// criterion IS a user-captured dump.
//
// So the age is measured from when the deferral CHAIN started, not from the
// latest request. A watchdog re-requesting every 2s must not keep resetting the
// clock — that would be unbounded by another name.
//
// PURE (no DOM, no xterm, no clock of its own — `now` is injected) so the policy
// is unit-tested with `node --test`. `pane.ts` owns the mutable pending record.

/**
 * How long a rebuild may stay postponed behind a composition. Generous relative
 * to a human syllable (~100-300ms), so a real composition is never cut short,
 * but short enough that a stuck flag costs a user ~1.5s rather than the session.
 */
export const COMPOSITION_DEFER_MAX_MS = 1500;

export interface RebuildDeferState {
  /** Is an IME composition in flight right now? */
  composing: boolean;
  /**
   * When the CURRENT deferral chain began (`null` = nothing pending). Not the
   * time of the latest request — see the header on why that distinction is the
   * whole safety property.
   */
  pendingSince: number | null;
  /** Injected clock reading. */
  now: number;
}

/**
 * True when the caller should postpone the rebuild and record/keep a pending
 * request; false when it should rebuild now.
 */
export function shouldDeferRebuild(state: RebuildDeferState): boolean {
  if (!state.composing) return false;
  // First request of a chain: start deferring (and start the clock).
  if (state.pendingSince === null) return true;
  // Bounded: past the cap, run regardless of what the composing flag claims.
  return state.now - state.pendingSince <= COMPOSITION_DEFER_MAX_MS;
}

// A bounded, time-ordered ring of IME / keyboard / PTY-data events for ONE pane.
//
// Why this exists: the Hangul input bug ("the last syllable disappears or is
// duplicated") reproduces only on Windows WebView2 — there is no IME in headless
// Chromium and the dev box is macOS, so the event ORDER that causes it can never
// be observed here. Without a trace, the three candidate causes are
// indistinguishable from a user's bug report:
//
//   (a) `keydown(Enter)` reaching the PTY BEFORE `compositionend` (the in-flight
//       syllable lands after the command ran, or twice),
//   (b) `compositionend` firing twice, or
//   (c) the render watchdog resurrecting the terminal mid-composition, which
//       destroys `term.textarea` and evaporates the syllable.
//
// With the ring in the diagnostic dump, one ⇅ click from the affected user
// settles it as a fact instead of a guess.
//
// PURE (no DOM, no xterm, no Tauri) so the eviction + composition-state logic is
// unit-tested with `node --test`; `pane.ts` feeds it from real textarea listeners.
//
// PRIVACY NOTE: `kind: "data"` entries are the bytes actually sent to the PTY,
// i.e. what the user typed. The dump is copied to the clipboard only on an
// explicit user action, and `detail` is truncated (DETAIL_CAP), but treat a
// pasted dump as sensitive — it is keystroke content.

/** The event families worth correlating for an IME defect. */
export type ImeTraceKind =
  | "compositionstart"
  | "compositionupdate"
  | "compositionend"
  | "keydown"
  | "data";

export interface ImeTraceEntry {
  /** Epoch ms — the ORDER (and the gaps) are the whole diagnostic value. */
  at: number;
  kind: ImeTraceKind;
  detail: string;
}

/** Ring capacity. 32 covers a full Hangul word plus its Enter with room to
 *  spare, while staying small enough to paste into a bug report. */
export const IME_TRACE_CAP = 32;

/** Per-entry `detail` cap. A single paste can carry kilobytes through `onData`;
 *  without this one paste would evict the entire ring AND bloat the dump. */
export const IME_TRACE_DETAIL_CAP = 120;

/**
 * A fixed-capacity ring of IME/keyboard/data events plus the derived
 * "is a composition in flight" flag that `Pane` uses to postpone destructive
 * work (see `Pane.resurrectTerminal`).
 */
export class ImeTrace {
  private readonly ring: ImeTraceEntry[] = [];
  private composingFlag = false;
  private readonly cap: number;
  private readonly now: () => number;

  /** `now` is injected so tests can assert ordering without wall-clock flake.
   *  (Written as explicit fields, not constructor parameter properties: the
   *  unit tests run through Node's strip-only TypeScript loader, which rejects
   *  parameter properties because they emit runtime code.) */
  constructor(cap: number = IME_TRACE_CAP, now: () => number = Date.now) {
    this.cap = cap;
    this.now = now;
  }

  /** Record one event, evicting the oldest once `cap` is exceeded. */
  push(kind: ImeTraceKind, detail: string): void {
    // The flag is derived HERE rather than tracked by the caller so that the
    // trace and the flag can never disagree — the dump is only trustworthy if
    // the `composing` decision was made from the same events it shows.
    if (kind === "compositionstart") this.composingFlag = true;
    // An `end` with no matching `start` is tolerated (it happens when a
    // composition began before this pane was built, or on a resurrected
    // terminal): it just re-asserts "not composing", which is the safe state —
    // a stuck-true flag would postpone parser-wedge recovery forever.
    else if (kind === "compositionend") this.composingFlag = false;

    this.ring.push({
      at: this.now(),
      kind,
      detail: detail.length > IME_TRACE_DETAIL_CAP
        ? `${detail.slice(0, IME_TRACE_DETAIL_CAP)}…(+${detail.length - IME_TRACE_DETAIL_CAP})`
        : detail,
    });
    while (this.ring.length > this.cap) this.ring.shift();
  }

  /** Snapshot, oldest first. A copy — the dump must not alias live state. */
  entries(): ImeTraceEntry[] {
    return this.ring.slice();
  }

  /** True between `compositionstart` and `compositionend`. */
  get composing(): boolean {
    return this.composingFlag;
  }
}

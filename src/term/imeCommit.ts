// Deterministic IME commit for xterm.js.
//
// xterm's CompositionHelper does not send a committed syllable from the
// `compositionend` event. It re-derives it from `textarea.value` offsets inside
// a `setTimeout(0)`, and it records the composition end offset in another
// timer. When input events arrive faster than those timers run (fast typing, or
// a main thread busy with terminal output), the offsets go stale. Committed
// Hangul syllables are then dropped, duplicated, or reordered. The typical
// field symptom is that "everything but the last syllable disappears", because
// only the final syllable is flushed synchronously by the Enter keydown.
// A Chromium CDP IME probe reproduces this reliably, while the
// `compositionend.data` values in the same run were all correct.
//
// This module keeps xterm's composition preview but replaces its commit step:
// the syllable is sent synchronously, in event order, straight from
// `compositionend.data`. A key that interrupts a live composition (xterm's
// `_finalizeComposition(false)` path) commits the latest `compositionupdate`
// text and suppresses the matching `compositionend`.
//
// The same timer race exists in xterm's handling of a NON-composition key typed
// while an IME is active (keyCode 229, e.g. Space or punctuation in Korean
// mode). xterm diffs the textarea in a `setTimeout(0)`; under batched input that
// diff also picks up syllables that were already committed and sends them
// again. That path is replaced too: the plain text comes from the `input`
// event itself (`insertText` / `deleteContentBackward` with
// `isComposing === false`; committed syllables arrive as
// `insertCompositionText`, so the two never overlap).
//
// It reaches into xterm's PRIVATE CompositionHelper, so it is shape-checked: if
// a future xterm renames those members, the patch declines and xterm's own
// behaviour stays in place.

/** The private CompositionHelper members this patch relies on. */
interface CompositionHelperShape {
  _isComposing: boolean;
  _isSendingComposition: boolean;
  _compositionView: HTMLElement;
  _coreService: { triggerDataEvent(data: string, wasUserInput?: boolean): void };
  _finalizeComposition: (waitForPropagation: boolean) => void;
  _handleAnyTextareaChanges: () => void;
}

const DEL = "\x7f";

function compositionHelperOf(term: unknown): CompositionHelperShape | null {
  const core = (term as { _core?: { _compositionHelper?: unknown } })._core;
  const helper = core?._compositionHelper as Partial<CompositionHelperShape> | undefined;
  if (
    !helper ||
    typeof helper._finalizeComposition !== "function" ||
    typeof helper._handleAnyTextareaChanges !== "function" ||
    typeof helper._isComposing !== "boolean" ||
    typeof helper._coreService?.triggerDataEvent !== "function" ||
    !(helper._compositionView instanceof HTMLElement)
  ) {
    return null;
  }
  return helper as CompositionHelperShape;
}

/** Pure commit bookkeeping, unit-tested without a DOM. */
export class ImeCommitState {
  private latest = "";
  private committedEarly = false;
  private endData: string | null = null;

  start(): void {
    this.latest = "";
    this.committedEarly = false;
    this.endData = null;
  }

  update(data: string): void {
    this.latest = data;
  }

  /** Called (capture phase) before xterm's own `compositionend` handler. */
  end(data: string): void {
    this.endData = data;
  }

  /** What to send when xterm finalizes; `fromCompositionEnd` mirrors xterm's
   *  `waitForPropagation` argument. Returns "" when nothing must be sent. */
  finalize(fromCompositionEnd: boolean): string {
    if (fromCompositionEnd) {
      const data = this.committedEarly ? "" : (this.endData ?? this.latest);
      this.committedEarly = false;
      this.endData = null;
      this.latest = "";
      return data;
    }
    // A key interrupted the live composition: commit what is on screen now and
    // let the composition's eventual `compositionend` be a no-op.
    const data = this.latest;
    this.committedEarly = true;
    this.latest = "";
    return data;
  }
}

/**
 * What a NON-composition `input` event must send, or null. Only events that
 * follow a keyCode-229 keydown are ours: xterm itself sends (and cancels)
 * ordinary keys, and handles keydown-less `insertText` (emoji pickers) in its
 * own `input` listener.
 */
export function plainImeInput(
  event: { inputType: string; data: string | null; isComposing: boolean },
  armedBy229: boolean,
): string | null {
  if (!armedBy229 || event.isComposing) return null;
  if (event.inputType === "insertText" && event.data) return event.data;
  if (event.inputType === "deleteContentBackward") return DEL;
  // WebKit can deliver Enter right after a commit as a 229 keydown whose only
  // effect is a line-break `input`; xterm's old diff turned that into a send.
  if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") return "\r";
  return null;
}

/**
 * Patch `term` (an opened xterm Terminal) so IME commits come from
 * `compositionend.data`. Returns false when the private shape is not
 * recognised (xterm's default behaviour is kept).
 */
export function installImeCommit(term: unknown, textarea: HTMLTextAreaElement | undefined): boolean {
  const helper = compositionHelperOf(term);
  if (!helper || !textarea) return false;
  const state = new ImeCommitState();

  // Capture listeners on the target run before xterm's own (non-capture) ones,
  // so `end()` has the data by the time xterm calls `_finalizeComposition`.
  textarea.addEventListener("compositionstart", () => state.start(), true);
  textarea.addEventListener("compositionupdate", (e) => state.update((e as CompositionEvent).data ?? ""), true);
  textarea.addEventListener("compositionend", (e) => state.end((e as CompositionEvent).data ?? ""), true);

  // The flag lives exactly as long as xterm's own `_keyDownSeen` (set on
  // keydown, cleared on keyup). One 229 keystroke can deliver a commit AND a
  // trailing plain character (e.g. Space), so it must NOT be cleared per input.
  // Clearing on keyup keeps a later keydown-less `insertText` (emoji panel,
  // dictation) with xterm's `_inputEvent` alone, so the two never both send.
  let armedBy229 = false;
  textarea.addEventListener("keydown", (e) => { armedBy229 = e.keyCode === 229; }, true);
  textarea.addEventListener("keyup", () => { armedBy229 = false; }, true);
  textarea.addEventListener("input", (e) => {
    const data = plainImeInput(e as InputEvent, armedBy229 && !helper._isComposing);
    if (data !== null) helper._coreService.triggerDataEvent(data, true);
  }, true);
  helper._handleAnyTextareaChanges = (): void => { /* replaced by the input listener above */ };

  helper._finalizeComposition = (waitForPropagation: boolean): void => {
    helper._compositionView.classList.remove("active");
    helper._isComposing = false;
    helper._isSendingComposition = false;
    const data = state.finalize(waitForPropagation);
    if (data.length > 0) helper._coreService.triggerDataEvent(data, true);
  };
  return true;
}

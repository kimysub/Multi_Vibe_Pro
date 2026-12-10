// Windows-safe keyboard chords for the workstation (plan W7 / finding M3).
//
// THE COLLISION HAZARD: a terminal turns certain Ctrl combos into C0 control
// codes the PTY needs — `Ctrl+[` = ESC (0x1b), `Ctrl+]` = GS (0x1d),
// `Ctrl+\` = FS (0x1c). If an app chord ever bound one of those, typing it in
// vim would be swallowed before reaching the PTY (vim's `Ctrl+[` = ESC would
// break). So the chord set is deliberately built from combos that are NOT
// control codes, and the handler only ever preventDefault()s a key it actually
// owns — every other key (including `Ctrl+[`/`]`/`\`) falls straight through to
// xterm and the PTY.
//
// Chord set (all Windows-safe):
//   focus left/right/up/down   Ctrl+Alt+Arrow      (via neighbor())
//   cycle next / previous      Ctrl+Tab / Ctrl+Shift+Tab   (leafAfter/leafBefore)
//   split side-by-side         Ctrl+Alt+D          (horizontal)
//   split stacked              Ctrl+Alt+S          (vertical)
//   zoom toggle                Ctrl+Alt+Z          (transient — no reconnect)
//   close (confirm)            Ctrl+Alt+W
//   font increase / decrease   Ctrl+= / Ctrl+-     (clamp 8..28)
//   font reset                 Ctrl+0
//   find in terminal            Ctrl+Shift+F
//   copy selection              Ctrl+Shift+C       (Windows terminal convention;
//                                                    bare Ctrl+C stays SIGINT)
//   paste clipboard             Ctrl+Shift+V       (bare Ctrl+V stays 0x16)
//   next pane needing you       Ctrl+Alt+J         (agent attention queue)
//   find in terminal            Ctrl+Shift+F       (bare Ctrl+F stays 0x06)
//
// IME COMPOSITION GUARD: `resolveChord` returns `null` for any event with
// `isComposing === true` or the legacy `keyCode === 229` ("IME processing" —
// still emitted by Windows WebView2), before even checking the chord table.
// Without this, a chord matching mid-composition would preventDefault() and
// abort a Hangul/CJK composition in progress. The guard lives in
// `resolveChord` itself (not just the installed handler) so it is
// unit-testable without a DOM/IME.

import {
  CompositionGuard,
  detectShortcutPlatform,
  hasOpenModal,
  isEditableShortcutTarget,
  isTargetInsideModal,
  type ShortcutPlatform,
} from "./keyboard.ts";

export type ChordAction =
  | "focus-left"
  | "focus-right"
  | "focus-up"
  | "focus-down"
  | "cycle-next"
  | "cycle-prev"
  | "split-horizontal"
  | "split-vertical"
  | "zoom-toggle"
  | "close-pane"
  | "font-increase"
  | "font-decrease"
  | "font-reset"
  | "copy-selection"
  | "paste-clipboard"
  | "next-attention"
  | "find";

export type PanelAction = "toggle-sidebar" | "toggle-files" | "open-transfer";

/**
 * A parsed chord descriptor. `key` is the `KeyboardEvent.key` value (or for
 * letters, the lowercased character — we match case-insensitively so Shift
 * state for letters does not matter). Modifier flags are exact-match: a chord
 * with `shift: false` must NOT fire when Shift is held.
 */
export interface Chord {
  action: ChordAction;
  /** Matched against `KeyboardEvent.key`, case-insensitively for letters. */
  key: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  /** On macOS dev, Meta (Cmd) stands in for Ctrl so chords are testable. */
  meta: boolean;
}

/** Reserved terminal control-code combos that a chord must NEVER occupy. */
export const RESERVED_CONTROL_COMBOS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "[", label: "Ctrl+[ (ESC)" },
  { key: "]", label: "Ctrl+] (GS)" },
  { key: "\\", label: "Ctrl+\\ (FS)" },
];

/**
 * The chord map. Built once; immutable. Ctrl-based chords also accept Meta
 * (Cmd) so they can be exercised on a macOS dev box, but the *Windows* binding
 * is Ctrl.
 */
export const CHORDS: ReadonlyArray<Chord> = [
  { action: "focus-left", key: "ArrowLeft", ctrl: true, alt: true, shift: false, meta: false },
  { action: "focus-right", key: "ArrowRight", ctrl: true, alt: true, shift: false, meta: false },
  { action: "focus-up", key: "ArrowUp", ctrl: true, alt: true, shift: false, meta: false },
  { action: "focus-down", key: "ArrowDown", ctrl: true, alt: true, shift: false, meta: false },
  { action: "cycle-next", key: "Tab", ctrl: true, alt: false, shift: false, meta: false },
  { action: "cycle-prev", key: "Tab", ctrl: true, alt: false, shift: true, meta: false },
  { action: "split-horizontal", key: "d", ctrl: true, alt: true, shift: false, meta: false },
  { action: "split-vertical", key: "s", ctrl: true, alt: true, shift: false, meta: false },
  { action: "zoom-toggle", key: "z", ctrl: true, alt: true, shift: false, meta: false },
  { action: "close-pane", key: "w", ctrl: true, alt: true, shift: false, meta: false },
  // Font: bare Ctrl (no Alt) — these are NOT control codes (`=`, `-`, `0`).
  { action: "font-increase", key: "=", ctrl: true, alt: false, shift: false, meta: false },
  { action: "font-decrease", key: "-", ctrl: true, alt: false, shift: false, meta: false },
  { action: "font-reset", key: "0", ctrl: true, alt: false, shift: false, meta: false },
  // Copy/paste: Shift is REQUIRED so bare Ctrl+C/Ctrl+V (SIGINT / 0x16) are
  // untouched and keep reaching the PTY — `matches()` is exact on `shift`, so
  // these two can never accidentally swallow the bare combos.
  { action: "copy-selection", key: "c", ctrl: true, alt: false, shift: true, meta: false },
  { action: "paste-clipboard", key: "v", ctrl: true, alt: false, shift: true, meta: false },
  { action: "next-attention", key: "j", ctrl: true, alt: true, shift: false, meta: false },
  { action: "find", key: "f", ctrl: true, alt: false, shift: true, meta: false },
];

const isLetterOrChar = (k: string): boolean => k.length === 1;

/**
 * INVARIANT GUARD: no chord may occupy a reserved terminal control-code combo
 * (a Ctrl chord whose key is `[`, `]`, or `\`). Called at module load so a
 * regression (someone adding `Ctrl+[`) fails fast instead of silently breaking
 * vim's ESC inside the terminal. Returns the list of offending chords (empty =
 * safe).
 */
export function findReservedCollisions(chords: ReadonlyArray<Chord> = CHORDS): Chord[] {
  const reservedKeys = new Set(RESERVED_CONTROL_COMBOS.map((c) => c.key));
  return chords.filter((c) => (c.ctrl || c.meta) && reservedKeys.has(c.key));
}

/** Throws if any chord collides with a reserved control code. */
export function assertNoReservedCollisions(chords: ReadonlyArray<Chord> = CHORDS): void {
  const bad = findReservedCollisions(chords);
  if (bad.length > 0) {
    const names = bad.map((c) => `${c.action} -> Ctrl+${c.key}`).join(", ");
    throw new Error(`shortcut chord collides with a reserved terminal control code: ${names}`);
  }
}

// Fail fast at import time — the chord map is a constant, so this can never
// regress silently.
assertNoReservedCollisions();

/** True when `event` matches `chord` (letters compared case-insensitively). */
function matches(event: KeyboardEvent, chord: Chord): boolean {
  // Treat Ctrl and Meta(Cmd) as interchangeable for Ctrl-based chords so they
  // work on a macOS dev box; on Windows only Ctrl is pressed.
  if (event.ctrlKey && event.metaKey) return false;
  const ctrlDown = event.ctrlKey || event.metaKey;
  if (chord.ctrl !== ctrlDown) return false;
  if (chord.alt !== event.altKey) return false;
  if (chord.shift !== event.shiftKey) return false;

  const evKey = event.key;
  if (isLetterOrChar(chord.key) && isLetterOrChar(evKey)) {
    return evKey.toLowerCase() === chord.key.toLowerCase();
  }
  return evKey === chord.key;
}

const hasAltGraph = (event: KeyboardEvent): boolean => event.getModifierState?.("AltGraph") === true;

export function resolvePanelChord(
  event: KeyboardEvent,
  platform: ShortcutPlatform = detectShortcutPlatform(),
): PanelAction | null {
  if (isComposingEvent(event) || hasAltGraph(event)) return null;
  if (event.shiftKey) return null;
  if (platform === "windows") {
    if (!event.ctrlKey || !event.altKey || event.metaKey) return null;
  } else if (platform === "macos") {
    if (!event.metaKey || !event.altKey || event.ctrlKey) return null;
  } else {
    return null;
  }

  const key = event.key.toLowerCase();
  if (key === "b" || event.code === "KeyB") return "toggle-sidebar";
  if (key === "e" || event.code === "KeyE") return "toggle-files";
  if (key === "u" || event.code === "KeyU") return "open-transfer";
  return null;
}

export function panelShortcutLabel(
  action: PanelAction,
  platform: ShortcutPlatform = detectShortcutPlatform(),
): string | null {
  const key = action === "toggle-sidebar" ? "B" : action === "toggle-files" ? "E" : "U";
  if (platform === "windows") return `Ctrl+Alt+${key}`;
  if (platform === "macos") return `Cmd+Option+${key}`;
  return null;
}

/**
 * True while an IME composition is in flight for this event. Checks both the
 * standard `isComposing` flag and the legacy `keyCode === 229` ("IME
 * processing") that Windows WebView2 still emits — some composition-internal
 * keydowns carry 229 without `isComposing` being set, depending on IME/OS
 * version, so both are checked for the guarantee to actually hold on Windows.
 */
const isComposingEvent = (event: KeyboardEvent): boolean =>
  event.isComposing === true || event.keyCode === 229;

/**
 * Resolve a keyboard event to a chord action, or `null` when no chord matches.
 * `null` means "let it through to the terminal" — including every reserved
 * control code, since none of them are in `CHORDS`.
 *
 * IME GUARD: always `null` while a composition is in flight (see
 * `isComposingEvent`), so a chord can never abort a Hangul/CJK composition by
 * preventDefault()-ing a composition-internal keydown.
 */
export function resolveChord(
  event: KeyboardEvent,
  chords: ReadonlyArray<Chord> = CHORDS,
): ChordAction | null {
  if (isComposingEvent(event) || hasAltGraph(event)) return null;
  for (const chord of chords) {
    if (matches(event, chord)) return chord.action;
  }
  return null;
}

export type ShortcutGuardOptions = {
  readonly isModalOpen?: () => boolean;
  readonly compositionGuard?: CompositionGuard;
};

export type InstallPanelShortcutOptions = ShortcutGuardOptions & {
  readonly platform?: ShortcutPlatform;
};

function isKeyboardEvent(event: Event): event is KeyboardEvent {
  return (
    "key" in event &&
    typeof event.key === "string" &&
    "ctrlKey" in event &&
    "altKey" in event &&
    "shiftKey" in event &&
    "metaKey" in event
  );
}

function isShortcutBlocked(
  event: KeyboardEvent,
  composition: CompositionGuard,
  isModalOpen: (() => boolean) | undefined,
): boolean {
  return (
    composition.shouldSuppress(event) ||
    isEditableShortcutTarget(event.target) ||
    isTargetInsideModal(event.target) ||
    (isModalOpen?.() ?? hasOpenModal())
  );
}

function installCompositionTracking(target: EventTarget, composition: CompositionGuard): () => void {
  const onCompositionStart = (): void => composition.start();
  const onCompositionEnd = (event: Event): void => composition.end(event.timeStamp);
  target.addEventListener("compositionstart", onCompositionStart, true);
  target.addEventListener("compositionend", onCompositionEnd, true);
  return () => {
    target.removeEventListener("compositionstart", onCompositionStart, true);
    target.removeEventListener("compositionend", onCompositionEnd, true);
  };
}

/**
 * Install a single capturing key handler on `target` (default `window`). When a
 * registered chord matches, `onAction` runs and the event is consumed
 * (preventDefault + stopPropagation) so it never reaches xterm. ANY other key —
 * including `Ctrl+[` / `Ctrl+]` / `Ctrl+\` — is left completely untouched and
 * flows to the focused terminal as its control code. Returns a disposer.
 */
export function installShortcuts(
  onAction: (action: ChordAction) => void,
  target: EventTarget = window,
  options: ShortcutGuardOptions = {},
): () => void {
  const composition = options.compositionGuard ?? new CompositionGuard();
  const handler = (ev: Event): void => {
    if (!isKeyboardEvent(ev)) return;
    const event = ev;
    if (isShortcutBlocked(event, composition, options.isModalOpen)) return;
    const action = resolveChord(event);
    if (action === null) return; // not ours — let the terminal have it
    if (action === "copy-selection" || action === "paste-clipboard") {
      // Own the gesture even on permission/readiness failure; neither xterm nor
      // the browser may run a second clipboard action. Ignore key auto-repeat.
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) onAction(action);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onAction(action);
  };
  // Capture phase so we see the key before xterm's textarea, but we only ever
  // consume keys we own.
  target.addEventListener("keydown", handler, true);
  const disposeComposition = installCompositionTracking(target, composition);
  return () => {
    target.removeEventListener("keydown", handler, true);
    disposeComposition();
  };
}

export function installPanelShortcuts(
  onAction: (action: PanelAction) => void,
  target: EventTarget = window,
  options: InstallPanelShortcutOptions = {},
): () => void {
  const composition = options.compositionGuard ?? new CompositionGuard();
  const handler = (event: Event): void => {
    if (!isKeyboardEvent(event) || isShortcutBlocked(event, composition, options.isModalOpen)) return;
    const action = resolvePanelChord(event, options.platform ?? detectShortcutPlatform());
    if (action === null) return;
    event.preventDefault();
    event.stopPropagation();
    onAction(action);
  };
  target.addEventListener("keydown", handler, true);
  const disposeComposition = installCompositionTracking(target, composition);
  return () => {
    target.removeEventListener("keydown", handler, true);
    disposeComposition();
  };
}

export { CompositionGuard, detectShortcutPlatform, type ShortcutPlatform } from "./keyboard.ts";

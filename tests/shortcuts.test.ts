// Pure-logic tests for the Windows-safe chord map (plan W7 / M3). The headline
// assertion: the chord map contains NONE of the reserved terminal control-code
// combos (Ctrl+[, Ctrl+], Ctrl+\) — so typing those inside a focused pane still
// reaches the PTY as ESC/GS/FS instead of being swallowed by an app chord.
//
// Run: node --test tests/shortcuts.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import {
  CHORDS,
  RESERVED_CONTROL_COMBOS,
  findReservedCollisions,
  assertNoReservedCollisions,
  resolveChord,
  type Chord,
} from "../src/shortcuts.ts";

test("the chord map contains no reserved control-code combos", () => {
  assert.equal(findReservedCollisions().length, 0);
  // Also assert the guard does not throw for the real map.
  assert.doesNotThrow(() => assertNoReservedCollisions());
});

test("a deliberately bad chord IS detected (guard works)", () => {
  const bad: Chord[] = [
    { action: "zoom-toggle", key: "[", ctrl: true, alt: false, shift: false, meta: false },
  ];
  assert.equal(findReservedCollisions(bad).length, 1);
  assert.throws(() => assertNoReservedCollisions(bad));
});

test("every reserved combo is genuinely absent from CHORDS", () => {
  const reservedKeys = new Set(RESERVED_CONTROL_COMBOS.map((c) => c.key));
  for (const chord of CHORDS) {
    if (chord.ctrl || chord.meta) {
      assert.ok(!reservedKeys.has(chord.key), `chord ${chord.action} must not use ${chord.key}`);
    }
  }
});

// A minimal KeyboardEvent stand-in for resolveChord (it reads only these props).
function ev(props: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: "",
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...props,
  } as KeyboardEvent;
}

test("resolveChord maps the documented chords", () => {
  assert.equal(resolveChord(ev({ key: "ArrowLeft", ctrlKey: true, altKey: true })), "focus-left");
  assert.equal(resolveChord(ev({ key: "ArrowRight", ctrlKey: true, altKey: true })), "focus-right");
  assert.equal(resolveChord(ev({ key: "Tab", ctrlKey: true })), "cycle-next");
  assert.equal(resolveChord(ev({ key: "Tab", ctrlKey: true, shiftKey: true })), "cycle-prev");
  assert.equal(resolveChord(ev({ key: "d", ctrlKey: true, altKey: true })), "split-horizontal");
  assert.equal(resolveChord(ev({ key: "s", ctrlKey: true, altKey: true })), "split-vertical");
  assert.equal(resolveChord(ev({ key: "z", ctrlKey: true, altKey: true })), "zoom-toggle");
  assert.equal(resolveChord(ev({ key: "w", ctrlKey: true, altKey: true })), "close-pane");
  assert.equal(resolveChord(ev({ key: "=", ctrlKey: true })), "font-increase");
  assert.equal(resolveChord(ev({ key: "-", ctrlKey: true })), "font-decrease");
  assert.equal(resolveChord(ev({ key: "0", ctrlKey: true })), "font-reset");
});

test("letters match case-insensitively (Shift-D still splits)", () => {
  assert.equal(resolveChord(ev({ key: "D", ctrlKey: true, altKey: true })), "split-horizontal");
});

test("a reserved control code resolves to null (falls through to the PTY)", () => {
  // Ctrl+[ is ESC; the handler must NOT claim it.
  assert.equal(resolveChord(ev({ key: "[", ctrlKey: true })), null);
  assert.equal(resolveChord(ev({ key: "]", ctrlKey: true })), null);
  assert.equal(resolveChord(ev({ key: "\\", ctrlKey: true })), null);
});

test("plain keys and unmodified arrows fall through to null", () => {
  assert.equal(resolveChord(ev({ key: "a" })), null);
  assert.equal(resolveChord(ev({ key: "ArrowLeft" })), null, "bare arrow is terminal navigation");
  assert.equal(resolveChord(ev({ key: "Tab" })), null, "bare Tab is terminal input");
  // Ctrl+Alt+Arrow is a chord, but Ctrl-only Arrow is not (word-nav in shells).
  assert.equal(resolveChord(ev({ key: "ArrowLeft", ctrlKey: true })), null);
});

test("Ctrl+Shift+C / Ctrl+Shift+V resolve to copy/paste", () => {
  assert.equal(
    resolveChord(ev({ key: "c", ctrlKey: true, shiftKey: true })),
    "copy-selection",
  );
  assert.equal(
    resolveChord(ev({ key: "v", ctrlKey: true, shiftKey: true })),
    "paste-clipboard",
  );
  // Cmd+Shift+C/V too — the existing ctrl||meta interchangeability rule.
  assert.equal(
    resolveChord(ev({ key: "c", metaKey: true, shiftKey: true })),
    "copy-selection",
  );
  assert.equal(
    resolveChord(ev({ key: "v", metaKey: true, shiftKey: true })),
    "paste-clipboard",
  );
});

test("bare Ctrl+C / Ctrl+V stay null — SIGINT and 0x16 must reach the PTY", () => {
  assert.equal(resolveChord(ev({ key: "c", ctrlKey: true })), null);
  assert.equal(resolveChord(ev({ key: "v", ctrlKey: true })), null);
  // Shift is the ONLY thing that distinguishes them — Alt held is still not
  // the copy/paste chord (it also does not collide with anything else).
  assert.equal(resolveChord(ev({ key: "c", ctrlKey: true, altKey: true })), null);
});

test("copy/paste chords do not collide with reserved control codes or cycle-prev", () => {
  assert.equal(findReservedCollisions().length, 0);
  assert.doesNotThrow(() => assertNoReservedCollisions());
  // cycle-prev is Ctrl+Shift+Tab — a different key, but exercise both to
  // pin the shift-matching is exact and the two chord sets don't bleed.
  assert.equal(resolveChord(ev({ key: "Tab", ctrlKey: true, shiftKey: true })), "cycle-prev");
  assert.equal(resolveChord(ev({ key: "c", ctrlKey: true, shiftKey: true })), "copy-selection");
});

test("IME composition guard: isComposing or keyCode 229 always resolves to null", () => {
  // Every documented chord — composing must beat all of them, not just some.
  const composingCases: Array<Partial<KeyboardEvent>> = [
    { key: "ArrowLeft", ctrlKey: true, altKey: true, isComposing: true },
    { key: "Tab", ctrlKey: true, isComposing: true },
    { key: "Tab", ctrlKey: true, shiftKey: true, isComposing: true },
    { key: "d", ctrlKey: true, altKey: true, isComposing: true },
    { key: "s", ctrlKey: true, altKey: true, isComposing: true },
    { key: "z", ctrlKey: true, altKey: true, isComposing: true },
    { key: "w", ctrlKey: true, altKey: true, isComposing: true },
    { key: "=", ctrlKey: true, isComposing: true },
    { key: "-", ctrlKey: true, isComposing: true },
    { key: "0", ctrlKey: true, isComposing: true },
    { key: "c", ctrlKey: true, shiftKey: true, isComposing: true },
    { key: "v", ctrlKey: true, shiftKey: true, isComposing: true },
  ];
  for (const props of composingCases) {
    assert.equal(resolveChord(ev(props)), null, `isComposing must suppress ${JSON.stringify(props)}`);
  }
  // Legacy keyCode 229 (Windows WebView2) without isComposing set.
  assert.equal(
    resolveChord(ev({ key: "c", ctrlKey: true, shiftKey: true, keyCode: 229 })),
    null,
  );
  // Sanity: the same event WITHOUT the IME flag resolves normally.
  assert.equal(resolveChord(ev({ key: "c", ctrlKey: true, shiftKey: true })), "copy-selection");
});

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
  CompositionGuard,
  installPanelShortcuts,
  installShortcuts,
  panelShortcutLabel,
  resolvePanelChord,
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

class ShortcutTarget extends EventTarget {
  readonly nodeName: string;
  readonly className: string;
  readonly isContentEditable: boolean;
  readonly classList: { readonly contains: (name: string) => boolean };

  constructor(nodeName: string, classes: readonly string[] = [], isContentEditable = false) {
    super();
    this.nodeName = nodeName;
    this.className = classes.join(" ");
    this.isContentEditable = isContentEditable;
    this.classList = { contains: (name) => classes.includes(name) };
  }

  closest(): null {
    return null;
  }
}

class ShortcutEvent extends Event {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly isComposing = false;
  readonly keyCode = 0;
  readonly altGraph: boolean;

  constructor(props: Partial<KeyboardEvent> & { readonly altGraph?: boolean }) {
    super("keydown", { bubbles: true, cancelable: true });
    this.key = props.key ?? "";
    this.code = props.code ?? "";
    this.ctrlKey = props.ctrlKey ?? false;
    this.altKey = props.altKey ?? false;
    this.shiftKey = props.shiftKey ?? false;
    this.metaKey = props.metaKey ?? false;
    this.altGraph = props.altGraph ?? false;
  }

  getModifierState(key: string): boolean {
    return key === "AltGraph" && this.altGraph;
  }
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

test("panel chords use exact OS modifiers and code fallback only after they match", () => {
  assert.equal(
    resolvePanelChord(ev({ key: "b", code: "KeyB", ctrlKey: true, altKey: true }), "windows"),
    "toggle-sidebar",
  );
  assert.equal(
    resolvePanelChord(ev({ key: "∫", code: "KeyB", metaKey: true, altKey: true }), "macos"),
    "toggle-sidebar",
  );
  assert.equal(
    resolvePanelChord(ev({ key: "e", code: "KeyE", metaKey: true, altKey: true }), "macos"),
    "toggle-files",
  );
  assert.equal(resolvePanelChord(ev({ key: "b", code: "KeyB", metaKey: true, altKey: true }), "windows"), null);
  assert.equal(resolvePanelChord(ev({ key: "b", code: "KeyB", ctrlKey: true, altKey: true }), "macos"), null);
  assert.equal(resolvePanelChord(ev({ key: "∫", code: "KeyB", altKey: true }), "macos"), null);
  assert.equal(resolvePanelChord(ev({ key: "b", code: "KeyB", ctrlKey: true, altKey: true }), "other"), null);
});

test("the transfer popup chord is Ctrl+Alt+U / Cmd+Option+U", () => {
  assert.equal(
    resolvePanelChord(ev({ key: "u", code: "KeyU", ctrlKey: true, altKey: true }), "windows"),
    "open-transfer",
  );
  // Option+U is a dead key on macOS, so the key arrives as "¨": the code decides.
  assert.equal(
    resolvePanelChord(ev({ key: "¨", code: "KeyU", metaKey: true, altKey: true }), "macos"),
    "open-transfer",
  );
  assert.equal(resolvePanelChord(ev({ key: "u", code: "KeyU", ctrlKey: true }), "windows"), null);
  assert.equal(panelShortcutLabel("open-transfer", "windows"), "Ctrl+Alt+U");
  assert.equal(panelShortcutLabel("open-transfer", "macos"), "Cmd+Option+U");
  assert.equal(panelShortcutLabel("toggle-files", "windows"), "Ctrl+Alt+E");
});

test("legacy control and clipboard passthrough contracts stay unchanged", () => {
  for (const key of ["b", "g", "[", "]", "\\", "c", "v"]) {
    assert.equal(resolveChord(ev({ key, ctrlKey: true })), null, `Ctrl+${key}`);
  }
  assert.equal(resolveChord(ev({ key: "c", metaKey: true, shiftKey: true })), "copy-selection");
  assert.equal(resolveChord(ev({ key: "v", metaKey: true, shiftKey: true })), "paste-clipboard");
});

test("AltGraph and extra modifiers never resolve app shortcuts", () => {
  const altGraph = ev({ key: "d", code: "KeyD", ctrlKey: true, altKey: true });
  Object.defineProperty(altGraph, "getModifierState", { value: (name: string) => name === "AltGraph" });
  assert.equal(resolveChord(altGraph), null);
  assert.equal(resolvePanelChord(altGraph, "windows"), null);
  assert.equal(resolvePanelChord(ev({ key: "b", code: "KeyB", ctrlKey: true, altKey: true, shiftKey: true }), "windows"), null);
  assert.equal(resolvePanelChord(ev({ key: "b", code: "KeyB", ctrlKey: true, altKey: true, metaKey: true }), "windows"), null);
});

test("installed shortcuts ignore editable and modal contexts but allow xterm textarea", () => {
  const seen: string[] = [];
  const input = new ShortcutTarget("INPUT");
  const disposeInput = installShortcuts((action) => seen.push(action), input);
  input.dispatchEvent(new ShortcutEvent({ key: "w", ctrlKey: true, altKey: true }));
  disposeInput();

  const modalSurface = new ShortcutTarget("DIV");
  const disposeModal = installShortcuts((action) => seen.push(action), modalSurface, { isModalOpen: () => true });
  modalSurface.dispatchEvent(new ShortcutEvent({ key: "d", ctrlKey: true, altKey: true }));
  disposeModal();

  const xterm = new ShortcutTarget("TEXTAREA", ["xterm-helper-textarea"]);
  const disposeXterm = installShortcuts((action) => seen.push(action), xterm);
  xterm.dispatchEvent(new ShortcutEvent({ key: "d", ctrlKey: true, altKey: true }));
  disposeXterm();
  assert.deepEqual(seen, ["split-horizontal"]);
});

test("panel shortcuts dispatch only through the shell-owned installer", () => {
  const panels: string[] = [];
  const target = new ShortcutTarget("DIV");
  const dispose = installPanelShortcuts((action) => panels.push(action), target, {
    platform: "windows",
  });
  target.dispatchEvent(new ShortcutEvent({ key: "b", code: "KeyB", ctrlKey: true, altKey: true }));
  dispose();
  assert.deepEqual(panels, ["toggle-sidebar"]);
});

test("panel tooltip labels come from the same injected platform mapping", () => {
  assert.equal(panelShortcutLabel("toggle-sidebar", "windows"), "Ctrl+Alt+B");
  assert.equal(panelShortcutLabel("toggle-files", "windows"), "Ctrl+Alt+E");
  assert.equal(panelShortcutLabel("toggle-sidebar", "macos"), "Cmd+Option+B");
  assert.equal(panelShortcutLabel("toggle-files", "macos"), "Cmd+Option+E");
  assert.equal(panelShortcutLabel("toggle-files", "other"), null);
});

test("composition lifecycle suppresses in-flight keys and the immediate end Enter", () => {
  const guard = new CompositionGuard();
  guard.start();
  guard.start();
  assert.equal(guard.shouldSuppress(ev({ key: "Enter", timeStamp: 10 })), true);
  guard.end(20);
  assert.equal(guard.shouldSuppress(ev({ key: "Enter", timeStamp: 25 })), true);
  assert.equal(guard.shouldSuppress(ev({ key: "Enter", timeStamp: 26 })), false);
  guard.end(30);
  assert.equal(guard.shouldSuppress(ev({ key: "Enter", timeStamp: 200 })), false);
});

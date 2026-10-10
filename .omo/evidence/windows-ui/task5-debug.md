# Task 5 keyboard/IME core debug journal

Started: 2026-09-19
Goal: Implement the independently owned keyboard/IME core without editing shell/UI-owner files.

## Environment snapshot

- Runtime: Node.js v24.19.0, package runner npm 11.17.0, ESM TypeScript executed by `node --test`.
- Worktree: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`.
- HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f` (detached); plan base `362f2e2406619973e7b153cad297d22dd5d57a1d` is an ancestor.
- Existing unrelated work: `.omo/boulder.json`, `.omo/evidence/`, `.omo/start-work/`, and `tests/shellLayout.test.ts` are untracked and preserved.
- References read: programming `SKILL.md`; TypeScript `README.md`, type patterns, data modeling; debugging `SKILL.md`, Node runtime, setup, investigation, fix, QA, cleanup, and partial-runtime-evidence references; frontend router (pure logic lane, no rendered-surface route).
- Native Windows/macOS/SSH/IME validation: unavailable in this lane and must remain unexecuted.

## Hypotheses

1. [CONFIRMED] Modifier aliasing could not express OS-specific panel commands. Platform-injected red tests returned `null` for the required panel action. Fixed with the separate panel resolver/installer and one platform boundary.
2. [CONFIRMED] Event-local `isComposing`/229 checks had no lifecycle or post-end Enter state. Fixed with `CompositionGuard`, used by shortcut installers and Sidebar forms.
3. [CONFIRMED] The capture handler dispatched close/split actions from input and modal targets. The red observable was `['close-pane', 'split-horizontal', 'split-horizontal']` instead of only xterm's `['split-horizontal']`. Fixed with target/modal guards.

## Artifacts to revert or retain

- [ ] Retain `tests/shortcuts.test.ts` failing-first and regression coverage.
- [ ] Retain scoped product changes in `src/shortcuts.ts` and a new small shared keyboard/composition helper module.
- [ ] Retain `.omo/evidence/windows-ui/05-keyboard-ime.md` and this lane journal as required evidence.
- [ ] No background process, port, user catalog/session, SSH session, or temporary repository is authorized or planned for this core lane.

## Findings

- Baseline source resolves all Ctrl-based chords through `event.ctrlKey || event.metaKey` and has no injectable platform parameter.
- Baseline install handler has only event-local composition checks and no editable/modal/AltGraph target guard.
- Existing tests already preserve Ctrl/Cmd copy/paste aliases, bare Ctrl+C/V passthrough, and reserved Ctrl+[/]/backslash passthrough.

## Failed hypothesis rounds

- None.

## Final fix

- `src/keyboard.ts`: platform detection, composition lifecycle, editable/modal target helpers.
- `src/shortcuts.ts`: exact legacy guards plus shell-owned panel resolver/installer and tooltip API.
- `tests/shortcuts.test.ts`: legacy preservation, OS mapping, modifier/AltGraph/context/composition coverage.

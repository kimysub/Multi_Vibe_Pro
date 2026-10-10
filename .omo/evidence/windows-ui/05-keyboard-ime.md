# Task 5 keyboard/IME evidence

Date: 2026-09-19
Worktree: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`
HEAD at lane start: `73d357f7f8b51a0946130c3545c334f18e07015f`

## Core contract

- Legacy owner: `ChordAction`, `resolveChord`, and `installShortcuts` remain Workstation-only.
- Shell owner: `PanelAction`, `resolvePanelChord`, `installPanelShortcuts`, and `panelShortcutLabel` are separate exports. Panel actions cannot enter `Workstation.handleChord`.
- OS boundary: `ShortcutPlatform` and `detectShortcutPlatform` in `src/keyboard.ts`; tests inject `windows`, `macos`, and `other` directly.
- Shared IME boundary: `CompositionGuard` tracks composition lifecycle and suppresses an immediate post-`compositionend` Enter.
- Global guards: exact modifiers, AltGraph, event-local IME flags, tracked composition, ordinary editable targets, open modal/inside-dialog targets; xterm's `.xterm-helper-textarea` remains eligible.

## Baseline and red/green proof

| Scenario | Invocation | Binary observable | Exit | Artifact |
| --- | --- | --- | ---: | --- |
| Legacy baseline before product edits | `node --test tests/shortcuts.test.ts` | `11 pass, 0 fail`; reserved Ctrl+[/]/\\, Ctrl+C/V passthrough and Ctrl/Cmd copy/paste aliases green | 0 | This file; raw output captured in task transcript |
| Failing-first safeguards | same invocation after tests only | `12 pass, 4 fail`: panel chord unresolved, AltGraph resolved `split-horizontal`, input/modal dispatched actions, panel owner callback absent | 1 | `.omo/evidence/windows-ui/task5-debug.md`; raw output captured in task transcript |
| Core after implementation | same invocation | `18 pass, 0 fail` | 0 | This file; raw output captured in task transcript |
| Repetition/flakiness probe after final test update | five sequential `node --test tests/shortcuts.test.ts` runs | `RUN_1..RUN_5_EXIT_CODE=0` | 0 each | This file; raw output captured in task transcript |
| Relevant unit matrix | `node --test tests/shortcuts.test.ts tests/catalogStore.test.ts tests/todoDrag.test.ts` | `47 pass, 0 fail` | 0 | This file; raw output captured in task transcript |
| FilePanel failing-first scenario | `npx playwright test tests/ui/accessibility.spec.ts --project=chromium --grep "FilePanel"` before product edit | Tab remained on `#file-panel`; assertion timed out | 1 | This file records the observable; the runner's transient failure directory was cleared by the later successful run |
| FilePanel corrected scenario | same invocation after product edit | native Tab leaves root; overlay/filter/drawer/terminal Escape order and composition-end Enter pass | 0 | This file; raw output captured in task transcript |
| Full unit suite at final lane source freeze | `npm run test:unit` | `188 pass, 0 fail, 0 skipped` | 0 | This file; raw output captured in task transcript |
| TypeScript check before later owner-file drift | `./node_modules/.bin/tsc --noEmit` | no diagnostics | 0 | This file; raw output captured in task transcript |
| Final shared type-check attempt | `./node_modules/.bin/tsc --noEmit` | `src/term/lifecycle.ts(108,90) TS2352: DelayHandle to number` | 2 | Reported to root and lifecycle owner; final shared suite awaits that fix |

## Exact shortcut scenarios

- Windows: Ctrl+Alt+B/E resolves Sidebar/Files; Cmd+Alt does not.
- macOS: Cmd+Option+B/E resolves Sidebar/Files, including `event.key` transformed by Option with `event.code` KeyB/KeyE; Ctrl+Option does not.
- `event.code` is read only after the exact OS modifier predicate succeeds.
- Shift, Ctrl+Meta together, AltGraph, unsupported platform, composition, ordinary input, and modal contexts resolve/dispatch nothing.
- Ctrl+B/G/[/]/]/\\/C/V remain passthrough. Existing Ctrl/Cmd+Shift+C/V aliases remain unchanged.
- A dedicated panel installer dispatches only `PanelAction`; the legacy installer cannot consume panel chords.

## Adversarial assessment

| Class | Probe and observable |
| --- | --- |
| Malformed input | Unsupported platform and extra modifier combinations return `null`; arbitrary plain keys remain unclaimed. |
| Prompt injection | Not an external-text boundary. Event `key`/`code` values are compared to fixed literals and never executed or interpolated into commands. Plain/unrecognized strings return `null`. |
| Cancel/resume | Composition start/end and immediate Enter are exercised; a second Enter proceeds. Dialog cancellation is covered in task 6 browser evidence. |
| Stale state | Platform is injected per resolver/installer call; no cached OS branch. Composition state resets and one post-end Enter is consumed once. |
| Dirty worktree | Initial unrelated modified/untracked files were inventoried; no revert/reset/checkout was used. Diff checks are path-scoped. |
| Hung commands | Unit runs are bounded by the test runner; browser runs use a 20-second Playwright timeout. No persistent process was started by this lane. |
| Flaky tests | Targeted shortcut suite passed five consecutive runs. |
| Misleading success | Unit success was not used to hide the later build failure; the exact TS2322 is recorded and routed to its owner. |
| Repeated interruptions | Repeated `CompositionGuard.start()` is idempotent in the test; installers return disposers and remove key/composition listeners. |

## Native validation status

- Windows WebView2 + Korean IME event sequence: **UNEXECUTED**.
- macOS WKWebView + Korean IME/Option/Dead-key sequence: **UNEXECUTED**.
- Native clipboard/PTY control-byte delivery: **UNEXECUTED**.
- SSH/tmux keyboard delivery: **UNEXECUTED**.
- Chromium/WebKit synthetic/browser checks are not native IME evidence.

## Cleanup receipt

- `Get-NetTCPConnection -LocalPort 41739 -State Listen` returned no listener after QA.
- The final successful Playwright run cleared the transient failed-run directory; retained PNGs are required evidence.
- Scoped `git diff --check` emitted no error; instrumentation scan found no `debugger`, DEBUG log, ignore directive, or unsafe type escape in lane files.
- No catalog, SSH session, terminal session, repository fixture, or user process was created.

## FilePanel integration

- Tab is no longer consumed for section cycling; number keys 1–5 remain explicit section shortcuts.
- Escape priority is overlay, visible filter, drawer handoff to ShellController, then focused terminal for a docked panel.
- Filter and internal prompt inputs use the shared `CompositionGuard`; post-composition Enter is consumed without treating the in-flight composition Enter as an app command.
- The full FilePanel scenario passes in Chromium and WebKit as part of the six-test accessibility matrix.

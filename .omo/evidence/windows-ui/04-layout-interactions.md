# Task 4 layout interaction evidence

## Implemented behavior

- Sidebar preference width is bounded to 200..560; Files preference width is bounded to 300..1000.
- The 280/460 defaults apply to absent or non-finite values.
- Responsive viewport clamping is held in shell state and never written back as a preference.
- Pointer resize owns capture and handles `pointerup`, `pointercancel`, and `lostpointercapture`; cancellation restores the gesture-start width.
- Keyboard separators expose role/orientation/value/min/max and support arrows, Home, and End.
- Pointer commits call the persistence setter once when the gesture ends; frame movement uses existing resize observation plus the coalesced repaint scheduler.
- Files and temporary Sidebar drawers share one backdrop, are mutually exclusive, close on Escape/backdrop/header close, and restore focus to the opener.

## Checks

| Scenario | Invocation | Binary observable | Artifact |
|---|---|---|---|
| Width defaults, bounds, exact 400px thresholds, keyboard steps | `node --test tests/shellLayout.test.ts` | exit 0; 7/7 pass | `tests/shellLayout.test.ts` |
| Viewports, four visibility states, 20 toggles, Escape focus, reload, pointer cancellation | `npm run test:ui -- --project=chromium --workers=1 --trace=off tests/ui/layout.spec.ts` | exit 0; 6/6 pass | screenshots listed in `03-shell-layout.md` |
| Full unit suite | `npm run test:unit` | exit 0; 188 pass, 0 fail, 0 skipped | command output recorded in task transcript |
| Type safety after shell/lifecycle integration | `.\node_modules\.bin\tsc.cmd --noEmit` | final exit 1 only for lifecycle-owner `DelayHandle` cast at `src/term/lifecycle.ts:108`; terminal-focus callback is integrated | command output recorded in task transcript |
| Production bundle | `npm run build` outside sandbox | last green run transformed 68 modules; post-fix rerun is blocked by the lifecycle-owner type error above | command output recorded in task transcript |
| Maximum Files hitbox includes border | `$env:UI_TEST_PORT='41843'; npx playwright test tests/ui/input-accessibility.spec.ts -g "instruction-like catalog labels stay inert and preference bounds recover" --workers=1 --output=test-results/catalog-persistence-lane` | exit 0; Chromium and WebKit 2/2 pass with unchanged 1000px assertion | `.omo/evidence/windows-ui/06-persistence.md` |
| Cross-engine shell regression | `npm run test:ui -- --workers=1 --trace=off tests/ui/layout.spec.ts` | exit 0; Chromium and WebKit 14/14 pass | screenshots listed in `03-shell-layout.md` |

Post-fix full unit invocation `npm run test:unit` exited 0 with 188 passed, 0 failed, and 0 skipped. The post-fix production build is blocked only by the lifecycle-owner `DelayHandle` cast at `src/term/lifecycle.ts:108`; `FilePanelDeps.onRequestTerminalFocus` is now integrated.

## Adversarial assessment

| Class | Probe/result |
|---|---|
| Malformed input | NaN, infinity, negative, and oversized widths are exercised by the unit suite and normalize to defaults/bounds. |
| Prompt injection | No prompt execution or HTML ingestion was added. Named toggle labels are constants; existing user project names continue through `textContent` in the sidebar/status surfaces. |
| Cancel/resume | `pointercancel` followed by another move keeps width stable; drawer Escape then reopen/reload is covered in the browser suite. |
| Stale state | Responsive temporary collapse is separate from persisted `sidebar_collapsed`; narrow clamping never invokes width setters. |
| Dirty worktree | Detached HEAD and unrelated concurrent edits were inspected repeatedly; only assigned files were changed and no unfamiliar changes were reverted. |
| Hung commands | Every validation command used a bounded timeout; the owned Vite session on port 41741 was stopped. |
| Flaky tests | A repeated run was attempted; live source reloads from concurrent owners invalidated that run before pane creation. It is not reported as a product pass/fail. |
| Misleading success | A “visible” 1px Files drawer was found with bounding-box/hit-test evidence, fixed, and re-probed at 461px with a valid close-button hit target. |
| Repeated interruptions | Twenty Sidebar toggles preserve pane IDs in the completed single-worker browser scenario; no shell code recreates `#terminal` or pane nodes. |

## Native environment status

Windows DPI, macOS Retina, native trackpad/mouse cancellation, real SSH session continuity, and native IME remain explicitly unexecuted. No browser result is counted as a pass for those environments.

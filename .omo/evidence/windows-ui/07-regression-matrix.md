# Task 7 Windows regression matrix

Status: integration in progress; this file does not claim native or final compatibility completion.

## Browser harness runs

| Captured state | Invocation | Exit | Observable | Artifacts |
| --- | --- | ---: | --- | --- |
| layout integration slice | `npm run test:ui -- --project=chromium tests/ui/layout.spec.ts` | 0 | 6/6 passed: three viewports, four visibility states, 20 toggles, drawer focus/restore, pointer cancel | `.omo/evidence/windows-ui/screenshots/chromium/layout-*.png`, `state-sidebar-*.png` |
| close failing-first slice | `npm run test:ui -- --project=chromium tests/ui/close.spec.ts` | 1 | 2 passed, 3 failed at missing accessible name on `.pane-close`; anchored/double/simultaneous paths could not operate the control by role | Playwright failure screenshots/traces were temporary diagnostics |
| input/AX slice during concurrent edits | `npm run test:ui -- --project=chromium tests/ui/input-accessibility.spec.ts` | interrupted | `INVALIDATED`: Vite reloaded six product files while tests booted; zero-pane observations are not classified as product failures | transient `test-results/`, to be cleaned after stable rerun |
| frozen-source unit gate | `npm run test:unit` | 0 | 189 pass, 0 fail, 0 skip after stale-generation lifecycle repair | `.omo/evidence/windows-ui/logs/final-test-unit.log` |
| frozen-source frontend build | `npm run build` | 0 | TypeScript + Vite, 68 modules; existing >500 kB chunk warning | `.omo/evidence/windows-ui/logs/final-build.log` |
| pre-fix unified browser attempt | `npm run test:ui` | incomplete | all 80 cases executed; nine observed failures before teardown hung. Four were harness expectation classes now corrected; close-dialog target identity remained a product gap; one WebKit fixture timeout occurred only under six-worker contention | `.omo/evidence/windows-ui/logs/final-test-ui.log`, `test-results/` |

The layout screenshots were captured before later same-worktree product edits and are baseline/intermediate artifacts. They must be recaptured for final visual QA.

## Native Windows matrix

| Axis | Status | Reason/evidence required |
| --- | --- | --- |
| WebView2 app and window/DPI | UNEXECUTED | no isolated native app run; browser viewport is separate evidence |
| ConPTY PowerShell/pwsh/cmd/WSL close/PID | UNEXECUTED | no Rust toolchain/native build in the environment |
| SSH/tmux lifecycle | UNEXECUTED | no approved test credentials or host supplied |
| real Korean IME and Alt+Tab | UNEXECUTED | synthetic composition tests are separate |
| 50 close / 20 reconnect repetitions | UNEXECUTED | requires isolated native sessions |
| native persistence path/recovery | UNEXECUTED | catalog worker owns the test-only catalog seam; user catalog was not touched |

## Current integration seams

- The reusable real Workstation/Pane fixture now covers renderer-dispose failure, DOM/router/layout agreement, delayed spawn, late events, close/reap failures, and retry across both engines.
- Distinct simultaneous destructive intents must not receive the same confirmation result. The pending browser case opens pane A, issues pane B while A's dialog is active, confirms A, and requires only A to close; the first dialog must expose a stable identity for pane A.
- Project deletion failure/retry and local-vs-SSH consequences are owned by the active production fix wave; task 7 will consume its released regression spec in the final unified run.

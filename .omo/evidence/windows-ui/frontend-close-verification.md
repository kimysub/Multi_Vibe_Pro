# Frontend close lane — current-source verification

Date: 2026-09-19
Verdict: **frontend seam confirmed; plan task 1 remains incomplete**

## Current-source automated proof

- `node --test tests/paneLifecycle.test.ts`: exit 0; 6 tests, 6 passed, 0 failed, 0 skipped.
- `npm run test:unit`: exit 0; 188 tests, 188 passed, 0 failed, 0 skipped.
- `npx tsc --noEmit`: exit 0 after the shell callback integration and lifecycle timer-boundary correction.
- Public-contract source probe confirmed `Pane.closeRequest`, generation event guards, `Workstation.commandState`, `subscribeCommandState`, `requestClosePane`, queued confirm/prompt dialogs, and `CompositionGuard` integration.

## Source snapshot hashes

- `src/term/lifecycle.ts`: `1E3172B809AEFFD18056330F2A48713B79F257DD176CBB83431F6330292729C0`
- `src/term/pane.ts`: `72779B35B71B07C14E7C8F99038D13CFD3A714F3BCA96F2396378D5FFB485688`
- `src/workstation.ts`: `BFAD9A93C1BFC28DA10254AEB60238221BB6B097F66A12B23FB6F11E45AD00C7`
- `src/ui/dialog.ts`: `EBF33CD1DA33A609866912FDCCC46EE6C58157B5103041CE928F6DDF70873803`
- `src/ui/dialog.css`: `DDC5A9A75A6E476DF6BB5B43C34455D9A6F09D1B6FF7DC0FE6F5C052CD4700FE`
- `tests/paneLifecycle.test.ts`: `CB34D31D34B3D5002BCB85E160968A118BAF52613EC342DBC3F7E59D49310430`

## Browser handoff

- Current `.pane-close` source exposes `aria-label="Close pane <sessionId>"`; this satisfies the shared Playwright fixture's scoped `/^Close pane /` lookup and avoids colliding with the toolbar's exact `Close pane` name.
- Reusable actual-component fixture retained at `tests/manual/close-lifecycle-fixture.html` and `tests/manual/close-lifecycle-fixture.ts`.
- Shared test `tests/ui/close-lifecycle.spec.ts` covers delayed spawn, duplicate close, close failure, reap failure, renderer disposal failure, late events, DOM/router/layout/persisted-leaf consistency, and cleanup receipt.
- This lane did not rerun the shared browser suite after root assigned global browser/output ownership to task 7. Task 7's current matrix still records its earlier close slice as failing-first and requires a stable rerun.

## Cleanup receipt

- Duplicate `frontend-close-current.html`, `.js`, and `-qa.mjs`: absent.
- Reusable shared `close-lifecycle-fixture.html` and `.ts`: retained for QA owner.
- Lane-owned Vite/browser resources: none active.
- User catalog and real local/SSH sessions: untouched.

## Why task 1 is not marked complete

- Durable ledger verdict for task 1 backend is `needs-fix`: remote nonzero exit can be reported as success and SSH close failure durability remains unresolved.
- Rust/native tests are unexecutable because Rust, MSVC, and Windows SDK toolchains are absent.
- Windows/macOS native session, PID, SSH/tmux, WebView/WKWebView, Alt+Tab/Cmd+Tab, and real IME evidence remains unexecuted.
- The caller explicitly assigned plan/ledger checkbox mutation to root; this lane did not edit plan completion state.

## Narrow integration refreeze

- Trigger: Playwright's Node timer ambient type made the default `clearTimeout(handle as number)` boundary invalid (`TS2352`).
- Fix: default DOM/Node timers now retain their native handle in one branch; injected schedulers retain their independent `DelayHandle` and optional injected cancel function in the other branch. No casts or untyped escape hatches remain.
- Validation: `node --test tests/paneLifecycle.test.ts` exit 0 (6/6); `npx tsc --noEmit` exit 0; `git diff --check -- src/term/lifecycle.ts` exit 0.
- Refrozen source hash: `src/term/lifecycle.ts` SHA-256 `1E3172B809AEFFD18056330F2A48713B79F257DD176CBB83431F6330292729C0`.

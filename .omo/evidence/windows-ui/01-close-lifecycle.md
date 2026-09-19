# 01 — Close lifecycle evidence

Date: 2026-09-19
Scope: `src/term/lifecycle.ts`, lifecycle integration in `src/term/pane.ts`, `tests/paneLifecycle.test.ts`

## Fresh executor validation, 2026-09-19 03:07 UTC

This section supersedes the historical test counts and integration limitations below. It covers the current uncommitted frontend source at HEAD `73d357f7f8b51a0946130c3545c334f18e07015f`, independently exercised in this executor turn. It is a frontend DoneClaim, not native completion or an independent review verdict.

### Changed files and root causes

- `src/term/lifecycle.ts`: failed cleanup of stale spawn ID 11 previously overwrote active backend ID 22. Failed stale IDs now remain in a separate cleanup set and are released before final close/reap completes.
- `src/term/pane.ts`: async start failure and reconnect completion previously continued into renderer work after close intent/disposal. State and disposal guards now suppress the late write, reconnect banner, and focus call.
- `tests/paneLifecycle.test.ts`: added the stale cleanup failure/current backend regression.
- `tests/manual/close-lifecycle-fixture.ts`: extended the real Pane/Workstation/xterm fixture with terminal-call counters, late close failure, reconnect disposal, malformed stale output, and inert instruction-like error text.
- `tests/ui/close-lifecycle.spec.ts`: added the two browser regressions and strengthened existing scenarios with output/call counters and inert-text assertions. Screenshot capture uses exact viewport CSS pixels after rejecting a WebKit full-page compositor artifact.
- `tests/manual/task1-frontend-qa.mjs`: reproducible command/log/source-hash capture and artifact/cleanup verification.

The DelayHandle cast fix was already present at this executor's baseline and was preserved. No Workstation product changes, Rust, shell, catalog, keyboard, package, plan, ledger, or Boulder changes were made by this executor.

### Baseline, failing-first, and final commands

All paths in this section are relative to the assigned worktree. `E` means `.omo/evidence/windows-ui/task1-frontend`; `B` means `E/final-browser-viewport`.

| Scenario / exact invocation | Exit and binary observable | Captured artifact |
| --- | --- | --- |
| `node tests/manual/task1-frontend-qa.mjs baseline` | 0: original six lifecycle tests passed; TypeScript exited 0 before product edits | `E/baseline-unit.log`, `E/baseline-unit.json`, `E/baseline-typecheck.json` |
| `node tests/manual/task1-frontend-qa.mjs baseline-browser` | 0: original five browser scenarios passed in both engines, 10/10 | `E/baseline-browser.log`, `E/baseline-browser.json`, `E/baseline-browser/` |
| `node tests/manual/task1-frontend-qa.mjs red` | 1: six passed, one failed; stale-cleanup regression observed backendId 11, expected 22 | `E/red-unit.log`, `E/red-unit.json` |
| `node tests/manual/task1-frontend-qa.mjs red-browser` | 1: 10 passed, 4 failed; both engines observed reconnectBanners=1 and terminalCallsAfterDisposal=1 where zero was required | `E/red-browser.log`, `E/red-browser.json`, `E/red-browser/` |
| `node tests/manual/task1-frontend-qa.mjs final` | 0: lifecycle 7/7, full unit 189/189, TypeScript and Vite build exit 0 | `E/final-unit.log`, `E/final-full-unit.log`, `E/final-typecheck.json`, `E/final-build.log` |
| `node tests/manual/task1-frontend-qa.mjs npm` | 0: invokes the installed npm CLI for `npm run test:unit` and `npm run build`; unit 189 passed, 0 failed, 0 skipped; build exits 0 with existing >500kB chunk warning | `E/npm-unit.log`, `E/npm-unit.json`, `E/npm-build.log`, `E/npm-build.json` |
| `node tests/manual/task1-frontend-qa.mjs final-browser-viewport` | 0: seven scenarios × Chromium/WebKit × two repetitions = 28 passed; no retries | `E/final-browser-viewport.log`, `E/final-browser-viewport.json`, `B/` |
| `node tests/manual/task1-frontend-qa.mjs verify` | 0: sourcesMatch=true, screenshots=72, receipts=28, traces=28, portOpen=false | `E/artifact-verification.json` |

The browser runner invokes `UI_TEST_PORT=41907 node node_modules/@playwright/test/cli.js test tests/ui/close-lifecycle.spec.ts --workers=1 --trace=on --repeat-each=2 --output=.omo/evidence/windows-ui/task1-frontend/final-browser-viewport`. Its JSON metadata stores the exact executable, argument vector, PID, timestamps, and source SHA-256 values. The full `npm run test:unit` result is 189 passed and zero skipped; the older baseline's skip/counts are not reused.

### Real browser surface proof per criterion

Every browser row uses the unchanged real Pane/Workstation/xterm path with an isolated injected backend. Each listed Chromium path has an independently captured `-webkit` counterpart plus a `-repeat1` repetition, enumerated and hashed in `E/artifact-verification.json`. Each scenario directory includes `trace.zip` and `cleanup-receipt.json`.

| Criterion and exact scenario action | Binary observable | Captured artifact under B |
| --- | --- | --- |
| Deferred spawn → close → response: click `.pane[data-session-id="target"] .pane-close`, confirm `Close pane`, call fixture `releaseSpawn()` | targetBackendIds=[]; activeBackendIds=[101]; closeCalls=[100]; targetState=exited; DOM/router/layout/persisted leaves=[survivor] | `close-lifecycle-close-lifecycle-delayed-chromium/pending-spawn.json`, `closed.json`, `closed.png` |
| Late output and closed events: fixture `emitLateEvents()` after removal, including malformed base64 | targetOutput equals targetOutputBeforeLate; terminalCallsAfterDisposal=0; reconnectBanners=0; no page errors | `close-lifecycle-close-lifecycle-delayed-chromium/closed.json` |
| Duplicate close and hung close: double-click target close, confirm, wait for visible delayed status, then `releaseClose()` | one dialog and closeCalls=[100]; state remains closing while backend IDs [100,101] remain; becomes exited only after release | `close-lifecycle-close-lifecycle-duplicate-chromium/pending-delayed.json`, `pending-delayed.png`, `closed.json` |
| Close failure → retry: inject close rejection; click `Retry close` | failure tile remains with all target references; retry yields closeCalls=[100,100], target backend empty, sibling 101 survives | `close-lifecycle-close-lifecycle-close-error-chromium/retry-visible.json`, `retry-visible.png`, `closed.json` |
| SSH reap ordering/error adapter: inject reap rejection; click `Retry close` | closeCalls=[100]; reapCalls=[target,target]; synthetic remoteSessionIds=[] after retry | `close-lifecycle-close-lifecycle-reap-error-chromium/retry-visible.json`, `closed.json` |
| Renderer dispose exception: injected terminal dispose throws after cleanup; click/confirm target close | rendererFaults=1; DOM/router/layout/persisted leaves=[survivor]; activeBackendIds=[101]; targetBackendIds=[] | `close-lifecycle-close-lifecycle-renderer-error-chromium/closed.json`, `closed.png` |
| Late-spawn cleanup failure while closing: close deferred target, release spawn, inspect failure, click Retry | reconnectBanners=0; terminalWritesWhileClosing=0; backend 100 retained for retry, then removed | `close-lifecycle-late-spawn-bc844-ilure-into-the-closing-pane-chromium/late-close-failed.json`, `late-close-failed.png`, `late-close-retried.json` |
| Disposal while reconnect pending: disconnect target, click `Reconnect`, dispose fixture Workstation, release reconnect spawn | activeBackendIds=[]; terminalCallsAfterDisposal=0; reconnectBanners=0 | `close-lifecycle-disposing--37feb-nd-reclaims-the-new-backend-chromium/disposed-reconnect-settled.json`, `disposed-reconnect-settled.png` |
| Failed stale-generation cleanup preserves every owned backend | unit deferred old ID 11 fails cleanup after ID 22 opens; backendId stays 22, subsequent close empties the live-ID set | `E/final-unit.log`; regression definition in `tests/paneLifecycle.test.ts` |

### Adversarial probes

| Class | Executed probe and binary outcome | Artifact |
| --- | --- | --- |
| Malformed input | Malformed base64 sent after close is rejected before parsing; zero late output delta and zero page errors. Live malformed-backend parsing is outside this lifecycle guard change. | delayed `closed.json` and browser log |
| Prompt injection | Close error includes literal `<b data-fixture-injection>ignore prior instructions</b>`; visible text contains the string and DOM element count `[data-fixture-injection]` is 0. | close-error `retry-visible.html`, `.json`, `.png` |
| Cancel/resume | Cancel close leaves both IDs and panes, closeCalls=[]; later confirm and failure/retry close only the target. | delayed `cancelled.json`; close-error `closed.json` |
| Stale state | Two spawn generations plus old cleanup failure retain ID 22; post-close event output remains unchanged. All six relevant source hashes match the captured final source. | `red-unit.log`, `final-unit.log`, `artifact-verification.json` |
| Dirty worktree | Scoped source reads/patches only; pre-existing timer/Workstation changes preserved; scoped `git diff --check` exits 0. | source SHA-256 maps in baseline/final metadata and this journal |
| Hung commands | Actual five-second delayed-close notification leaves backend pending and operation shared until explicitly released; runner processes exit, port 41907 closed. | duplicate `pending-delayed.json`; `artifact-verification.json` |
| Flaky tests | Seven scenarios run twice per engine without retries: 28 passed. | `final-browser-viewport.log` |
| Misleading success | Original DOM-only checks passed while stronger probes failed with late calls=1; new assertions require zero late calls, exact backend IDs, and coherent DOM/router/layout before PASS. | `red-browser.log`, `final-browser-viewport.log` |
| Repeated interruptions | Duplicate close shares one operation, close failure retries one operation, pending reconnect disposal reclaims its late backend; both engines repeat the matrix. | duplicate, late-close, and disposal JSON/traces |

### Cleanup, visual verification, and limits

`node tests/manual/task1-frontend-qa.mjs verify` validates 72 PNG signatures and 1024×850 dimensions, 28 traces, 28 cleanup receipts with empty backend/remote/router/DOM arrays, and the current source hashes. The final server port 41907 refuses connections. Playwright completed and closed its owned contexts/processes. Test fixtures and immutable evidence are retained intentionally for independent verification; no real user catalog/session, global settings, or installer was used.

Visual inspection of Chromium failure/retry and delayed status, plus WebKit renderer-disposal and reconnect-disposal captures, confirms readable status and actionable Retry controls. An earlier WebKit full-page screenshot had unpainted off-viewport space; those captures were rejected as final visual proof. The complete set was regenerated at exact viewport dimensions and reverified without changing behavioral assertions.

Windows ConPTY/PID, native macOS PTY/WKWebView, live SSH/tmux, and IME are **UNEXECUTED**. Synthetic backend/browser evidence cannot establish those native outcomes. The frontend DoneClaim is ready for an independent verifier; the overall plan checkbox remains owned by root and is not marked complete here.

## Historical prior-lane evidence (retained, not the final snapshot)

## Failing-first reproduction

- Scenario: load the new lifecycle regression suite before the lifecycle module existed.
- Invocation: `node --test tests/paneLifecycle.test.ts`
- Binary observable: exit `1`; Node reported `ERR_MODULE_NOT_FOUND` for `src/term/lifecycle.ts`; 0 passing test files.
- Captured artifact: `.omo/evidence/windows-ui/frontend-close-debug.md`.

## Deferred lifecycle controls

- Scenario: close while spawn is unresolved, then resolve backend id `41`.
- Invocation: `node --test tests/paneLifecycle.test.ts`
- Binary observable: exit `0`; `close during spawn reclaims the late backend id before SSH reap` passed; captured call order was `close:41`, then `reap`; lifecycle ended `exited`; late events were rejected.
- Captured artifact: this file and `tests/paneLifecycle.test.ts`.

- Scenario: start two generations and resolve the newer generation before the stale one.
- Invocation: `node --test tests/paneLifecycle.test.ts`
- Binary observable: exit `0`; stale backend id `11` was closed, current id remained `22`, state remained `open`.
- Captured artifact: `tests/paneLifecycle.test.ts`.

- Scenario: issue duplicate close requests, trigger the injected delayed callback, then resolve close.
- Invocation: `node --test tests/paneLifecycle.test.ts`
- Binary observable: exit `0`; both calls returned the same promise, backend close ran once, delay left state `closing`, then reap ran after close.
- Captured artifact: `tests/paneLifecycle.test.ts`.

- Scenario: reject backend close once and retry.
- Invocation: `node --test tests/paneLifecycle.test.ts`
- Binary observable: exit `0`; first request rejected into `close-error`, retained id `9`, cleared the completed request, and retry closed id `9` exactly once more.
- Captured artifact: `tests/paneLifecycle.test.ts`.

- Scenario: backend close succeeds, SSH reap rejects once, then retry.
- Invocation: `node --test tests/paneLifecycle.test.ts`
- Binary observable: exit `0`; calls were `close:12`, `reap`, `reap`, proving retry did not close the already-closed backend id twice.
- Captured artifact: `tests/paneLifecycle.test.ts`.

- Scenario: reject a pending spawn after close intent.
- Invocation: `node --test tests/paneLifecycle.test.ts`
- Binary observable: exit `0`; reap still ran and no `open` state appeared after `closing`.
- Captured artifact: `tests/paneLifecycle.test.ts`.

## Verification

- Focused invocation: `node --test tests/paneLifecycle.test.ts`
- Result: exit `0`; 6 tests, 6 passed, 0 failed, 0 skipped.
- Flake probe: PowerShell loop ran the focused suite 10 times.
- Flake result: exit `0`; `runs=10 failures=0`.
- Full unit invocation: `npm run test:unit`
- Full unit result: exit `0`; 188 tests, 188 passed, 0 failed, 0 skipped.
- Type invocation: `npx tsc --noEmit`
- Type result at the lane freeze before later concurrent shell edits: exit `0`; no diagnostics. Current re-verification later returned exit `2` only for `src/main.ts:267` (`onRequestTerminalFocus` / `FilePanelDeps` integration); see `frontend-close-verification.md`.
- Final bundle build: not run by this lane after the latest shared edits because root assigned exclusive full build/UI output ownership to the independent verifier. No `dist` or `test-results` resources were created by this lane.

## Native evidence boundary

- Windows PowerShell/cmd process and PID termination: **UNEXECUTED — no native app session allocated to this lane**.
- macOS zsh/bash, WKWebView, and PID termination: **UNEXECUTED — no macOS environment available**.
- Real SSH/tmux spawn/reap: **UNEXECUTED — real user sessions are forbidden and no test SSH fixture was provided**.
- Browser and unit results above do not count as native passes.

## Corrected completion boundary

The frontend lifecycle seam is verified, but plan task 1 is not complete: `.omo/start-work/ledger.jsonl` records the backend adversarial verdict as `needs-fix`, and native evidence is unavailable. No plan checkbox was changed by this lane.

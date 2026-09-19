# Task 1 frontend executor journal

Scope: lifecycle.ts, Pane/Workstation lifecycle integration, lifecycle tests and fixtures. Shared source and all other lanes are preserved. No plan/ledger/Boulder edits.

## Work tracker

- Complete: baseline six lifecycle tests, type-check, and original ten browser executions passed with logs/source hashes.
- Complete: unit failed stale backend 11/22 assertion; both engines failed late Reconnect banner and disposed focus probes.
- Complete: retained stale cleanup IDs and guarded async Pane continuations; lifecycle7/full unit189/typecheck/build passed.
- Complete: seven scenarios in two engines repeated twice, 28 passed, exact viewport captures generated.
- Complete: 72 screenshot signatures/dimensions, 28 traces, 28 empty cleanup receipts, source hashes and closed port41907 verified. DoneClaim recorded in 01-close-lifecycle.md.

## Hypotheses

1. Late reconnect completion or a stale failed start continuation can focus/write/show reconnect on an already disposed terminal. Distinguishing probe: retained Pane instrumentation counts terminal calls after teardown.
2. A failed late-spawn cleanup can replace a current backend ID and leak ownership. Distinguishing probe: deferred generation responses and cleanup failure leave no backend IDs after successful close/retry.
3. Existing browser assertions can report success while missing late renderer calls. Distinguishing probe: compare late-event terminal-write/focus counters as well as DOM/router/layout/backend IDs.

## Registered QA resources

- Task-owned runner: tests/manual/task1-frontend-qa.mjs. Retained as reproducible test tooling.
- Task-owned evidence: .omo/evidence/windows-ui/task1-frontend/. Retain logs, JSON, screenshots, trace, and source hashes.
- Browser runner port: 41907, owned by each Playwright webServer process; close through runner completion and verify not listening.
- Browser contexts: owned by Playwright; verify teardown receipts and process exit.
- Synthetic backend sessions only: fixtures must finish with backend IDs, router IDs, DOM IDs and remote-session IDs empty.

## Initial observations

- lifecycle.ts now schedules/cancels its own timer without the reported DelayHandle cast. This fix pre-exists this executor's edits and is not claimed as our change.
- Existing tests/manual/close-lifecycle-fixture.ts and tests/ui/close-lifecycle.spec.ts instantiate the real Pane, Workstation, and xterm with injected synthetic backend operations.
- Native Windows/macOS/SSH/IME results remain separate and unexecuted by this lane.

## Confirmed findings and red/green records

- Red unit: backendId actual=11, expected=22 after old cleanup rejection; `task1-frontend/red-unit.log`, exit1.
- Red browser: reconnectBanners=1 and terminalCallsAfterDisposal=1, each expected0 in Chromium and WebKit; `task1-frontend/red-browser.log`, exit1, 10pass/4fail.
- Green: separate pendingBackendCleanup set retains stale failures; Pane start/reconnect continuations check state and disposal before renderer work. Product delta is confined to lifecycle.ts and pane.ts.
- Final exact npm runs: `task1-frontend/npm-unit.log` 189pass/0fail/0skip; `task1-frontend/npm-build.log` exit0, existing large-chunk warning.
- Final browser: `task1-frontend/final-browser-viewport.log`, 28pass/0fail, traces and cleanup receipts per scenario.
- Screenshot pipeline issue: full-page WebKit capture showed unpainted off-viewport area. Exact viewport capture replaced final proof; complete 28-execution set rerun unchanged behavior assertions.
- Cleanup artifact: `task1-frontend/artifact-verification.json`, sourcesMatch=true/screenshots72/receipts28/traces28/portOpen=false. All registered resources cleaned or intentionally retained as durable tests/evidence.

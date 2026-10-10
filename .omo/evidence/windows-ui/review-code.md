# Code correctness / quality review — BLOCK

**Reviewer lane:** code correctness / quality, read-only.  
**Reviewed at:** 2026-09-19 Asia/Seoul.  
**Baseline SHA:** `73d357f7f8b51a0946130c3545c334f18e07015f` (detached HEAD).  
**Live implementation form:** 56 dirty entries: tracked modifications plus untracked product source and tests. No product commit exists, so HEAD alone was not used as implementation evidence.

## Scope and evidence inspected

I read the required plan, handoff, and review context; the live changed Rust/TypeScript lifecycle, session, catalog, shell, input, and corresponding meaningful tests; the current manifest; and the current evidence reports. I also inspected the actual call chains:

- registry close/retry/panic/cancellation: `src-tauri/src/state.rs`, `state_close_tests.rs`;
- local blocking kill/wait and SSH owner acknowledgement: `src-tauri/src/session/local_session.rs`, `ssh_session.rs`, `ssh_close_tests.rs`;
- checked reap versus legacy command execution: `src-tauri/src/remote/command_runner.rs`, `reaper.rs`, `ssh/close_tests.rs`;
- renderer lifecycle, Workstation removal/project deletion, persistence and shell/input modules;
- browser fixtures as synthetic-only tests, never as native Tauri/PTY proof.

No test, browser, server, SSH session, catalog, repository fixture, or background asset was created by this lane. No process remains owned by it.

### Current snapshot / drift check

- Manifest fingerprint supplied: `3db1eb24d8ba28bcaf802f8de4b0d7a4669c56df43a3d32268fc47508425a558` for 67 paths.
- Live manifest comparison: 66/67 listed paths matched. `tests/manual/task1-frontend-qa.mjs` differs from the manifest (`live SHA-256 7a215441ce1ceddba5a98d443b8794f88080372bc2bec8159961a05b4fcbb060`).
- Live tracked-diff fingerprint (Git's hash of the current tracked diff, excluding untracked implementation files): `3fe7c942f64c1d9a5b7784d0cb50e6e375db9ac1`.

Therefore earlier reports tied to the supplied manifest are not approval evidence for this exact live tree. This is an evidence drift, not a claim that the changed manual script is product code.

## Findings

### CRITICAL

None.

### HIGH

1. **SSH close failure has no real retry, leaving explicit close permanently stuck.**

   - **Criterion:** an explicit pane close must retain an observable failure and a retry that can complete close/reap; SSH detach/quit semantics must remain distinct from explicit reaping.
   - **Paths:** `src-tauri/src/session/ssh_session.rs:302-315`, `src-tauri/src/state.rs:123-128`, `src/term/lifecycle.ts:133-146`, `src/term/pane.ts:307-312`.
   - **Actual error path:** after `close_channel` returns an error, the SSH owner stores `Some(Err(...))` permanently in its watch channel and exits. `AppState::close` correctly resets its entry to `Idle`, but its next attempt invokes the same `SshSession`. At `ssh_session.rs:304-306`, `completion.wait_for` immediately observes the already-stored error; lines 309-315 return that error without enqueuing another close or obtaining a new owner/result. `PaneLifecycle.finishClose` therefore never reaches `reapBackend` after the failed backend close. A persistent tmux pane is left with a visible Retry button that can only repeat the old terminal error.
   - **Repro/evidence:** `src-tauri/src/session/ssh_close_tests.rs:20-43` deliberately asserts that three later `session.close()` calls return the same injected error. That is a static, isolated fixture proof of this terminal-result behavior, not a native SSH proof. The browser retry fixture instead replaces its synthetic `close` adapter, so it cannot exercise the real `SshSession`/`AppState` chain.
   - **Minimal remediation:** make an SSH terminal close failure retryable at the ownership boundary, or explicitly transition the registry to a retryable reaper path with a newly observed result. Do not advertise Retry until it can perform a new observed operation. Add an isolated test covering `AppState -> SshSession -> explicit reap` after a first close-ack failure, including that a persistent tmux session is either reaped or a concrete retryable failure is shown.

2. **Deleting a project discards asynchronous close/reap failures and removes the retry UI.**

   - **Criterion:** an explicit project delete must kill its persistent SSH/tmux sessions, surface failure, and retain an actionable retry result rather than report removal as complete.
   - **Paths:** `src/workstation.ts:936-949`, `src/term/pane.ts:1477-1480`, `src/term/lifecycle.ts:133-146`.
   - **Actual error path:** `deleteProject` launches `void pane.dispose({ reap: true })` for each leaf, then immediately deletes the pane/state/router/DOM and arrangement. `Pane.dispose` returns the lifecycle promise; rejection from backend close or `reapBackend` has no observer here. The immediate map/DOM removal also destroys the close-error state and Retry button before the rejected promise can render it. For SSH this combines with finding 1: a failed channel close prevents reaping, and project deletion then leaves no user path to retry.
   - **Repro/evidence:** this follows directly from the promise returned at `pane.ts:1477-1480` and the `void` call followed by cleanup at `workstation.ts:941-949`. The reviewed browser lifecycle tests cover a single pane close only; `tests/ui/close-lifecycle.spec.ts` contains no project-delete/reap-failure scenario. No native session was created by this review.
   - **Minimal remediation:** model project deletion as an awaited, per-pane close operation. Keep failure state/actionable retry until each requested reap has a confirmed outcome, then remove the project arrangement. If product policy permits abandoning a failed remote reap, make that explicit to the user and preserve a durable cleanup record instead of silently dropping the rejection.

### MEDIUM

1. **The implementation manifest is stale for the current review tree.**

   - **Criterion:** final review evidence must identify exactly the source/tests reviewed and cannot reuse old hashes after drift.
   - **Path:** `tests/manual/task1-frontend-qa.mjs` (live SHA-256 above); manifest: `.omo/evidence/windows-ui/implementation-manifest.json`.
   - **Evidence:** direct SHA-256 comparison found one mismatch among the declared 67 files. The manifest fingerprint must be regenerated after the final test/manual-script change and any final validation artifacts must name that new fingerprint. Earlier successful output remains historical/synthetic evidence only.
   - **Minimal remediation:** regenerate the implementation manifest and rerun only the affected validation necessary to make its reports match the final source snapshot.

2. **The retry browser tests give false confidence for the real SSH failure case.**

   - **Paths:** `tests/ui/close-lifecycle.spec.ts:80-113`; `tests/manual/close-lifecycle-fixture.ts`; real transport: `src-tauri/src/session/ssh_session.rs:302-315`.
   - **Evidence:** the fixture's retry replaces an injected frontend adapter failure; it does not preserve a terminal `watch::Receiver<Option<Result<...>>>` error or traverse `AppState::close`. The test is useful for DOM lifecycle behavior, but it mirrors the retry contract rather than testing the backend state machine that breaks it.
   - **Minimal remediation:** retain the UI fixture coverage, and add one isolated backend integration test at the actual registry/session seam. It must distinguish a terminal owner error from a successful new retry/reap rather than merely count adapter calls.

### LOW

None.

## Verification classification

| Area | Result | Evidence / limit |
| --- | --- | --- |
| TypeScript production/static review | INCONCLUSIVE | Current source was inspected. Existing report claims `tsc` exit 0, but this lane did not rerun a concurrent typecheck while primary QA was active. |
| Rust production/static review | FAIL for the two HIGH control-flow paths | Rust/MSVC/Windows SDK are unavailable; no Rust compile or native Tauri execution is claimed. |
| Browser/synthetic fixture proof | PASS only for the scenarios actually represented | Useful DOM/focus/lifecycle proof; it does not establish WebView2, WKWebView, ConPTY, real SSH, native clipboard, or IME behavior. |
| Native Windows/macOS required evidence | INCONCLUSIVE / environment-blocked | Current evidence records absent Rust/MSVC/Windows SDK and no macOS or approved SSH host. Full completion cannot be claimed on this host. |

## Required skill-perspective check

This review loaded and applied the required **`omo:programming`** and **`omo:remove-ai-slops`** perspectives before evaluating test relevance/maintainability. I also consulted `omo:git-master` for the detached/dirty baseline and `omo:frontend`/`omo:visual-qa` for the browser-versus-native evidence boundary.

- **Programming perspective:** violated by the implementation-level retry contract above: the typed watch result makes a terminal error state permanent while the UI represents it as a retryable operation. No newly introduced `any`, `@ts-ignore`, `@ts-expect-error`, `as any`, or `as unknown` escape was found in the reviewed changed TypeScript paths. Existing Rust `unwrap()` uses in `local_session.rs` were observed but are not introduced by this lane's close change and are not asserted as a regression here.
- **Remove-AI-slops perspective:** violated by the test gap in MEDIUM-2. The browser fixture verifies its own replaceable fake behavior and is not a behavioral test of the production SSH/registry retry seam. I found no deletion-only tests, prose/prompt tests, or unnecessary new parsing/normalization in the reviewed lifecycle/catalog paths. The large `src/workstation.ts` and `src/term/pane.ts` exceed the skill's module-size heuristic, but they are pre-existing broad modules with mixed responsibilities; this review does not request an unrelated refactor.

## Decision

- **codeQualityStatus:** `BLOCK`
- **recommendation:** `REQUEST_CHANGES`
- **blockers:**
  1. Repair the real SSH close/retry/reap path at `src-tauri/src/session/ssh_session.rs:302-315` and cover it through the `AppState`/persistent-reap seam.
  2. Do not discard asynchronous close/reap failures during project deletion at `src/workstation.ts:936-949`; retain an observable retry/cleanup path.
  3. Restamp the manifest and tie final evidence to the live implementation after drift is resolved.


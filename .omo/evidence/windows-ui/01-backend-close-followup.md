# Task 1 backend close/reap follow-up

Date: 2026-09-19 (Asia/Seoul)  
Workspace: `C:\Users\magne\.codex\worktrees\9bfa\Multi_Vibe_Pro`  
HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f`

## Scope and ownership

This follow-up addressed the two P1 findings in `01-backend-adversarial-verify.md`: remote command exit status loss and SSH close failure becoming success on retry. The worktree is shared. `ssh_session.rs` changed twice while this lane was preparing a patch, and both patch attempts correctly failed their context checks instead of overwriting the concurrent owner. The stabilized implementation was therefore reviewed and verified in place; this lane authored only this evidence file.

No frontend, plan, ledger, Boulder, git state, user catalog, real session, profile, PATH, registry, or original `D:\repos\Multi_Vibe_Pro` content was modified by this lane.

## Baseline, RED, and GREEN status

### Baseline contract

The pre-follow-up source used a per-call oneshot close acknowledgement and returned `Ok(())` when the SSH owner queue was gone. The independent verifier showed that a failed owner close could therefore become success on retry. The one-shot remote command runner also previously ignored nonzero/missing exit status.

### Failing-first proof

Behavior tests were present before the stabilized product implementation:

- `src-tauri/src/session/ssh_close_tests.rs`
  - `close_waits_for_owner_acknowledgement_and_surfaces_error`
  - `close_observes_natural_completion_with_close_still_queued`
  - `close_rejects_owner_loss_without_a_terminal_result`
  - `close_completion_survives_cancelled_waiter_and_full_queue`
- `src-tauri/src/state_close_tests.rs`
  - `close_shares_failure_then_retains_session_for_retry`
  - `close_resumes_in_progress_attempt_after_caller_is_cancelled`
  - `close_panic_returns_error_and_retains_entry_for_retry`
- `src-tauri/src/ssh/close_tests.rs`
  - nonzero exit and missing-status rejection cases for `RemoteCommandRunner`
  - reap failure propagation

The earlier implementation did not satisfy those behavior contracts. Cargo is unavailable, so no runtime RED execution is claimed. The tests are not source-text assertions; they drive the async close seams and in-process SSH fixture.

### Stabilized implementation

- `SshSession` now shares a watch-backed terminal result across callers. Retries return the same observed failure rather than converting a dead owner into success.
- Cancelled callers do not cancel the owner close. Concurrent callers wait on the same terminal result.
- The SSH owner treats transport loss before channel close as failure.
- Explicit channel close waits for peer close acknowledgement with a 20-second bound.
- `AppState` shares one close attempt, catches adapter-task panic as an error, retains failures, and permits retry.
- `RemoteCommandRunner` preserves output while requiring exit status `0`; nonzero, missing status, and transport loss are errors. `reap` propagates that result.

## Verification

### Required targeted Cargo attempt

Invocation:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml ssh_close -- --nocapture
```

Result: exit `1`; PowerShell reported `cargo` is not recognized. This is consistent with `00-rust-environment.md`, which records absent Rust, MSVC, and Windows SDK prerequisites. This is **UNEXECUTED Rust validation**, not a test failure and not a pass.

### Scoped structural and diff checks

`git diff --check` over the backend close/reap files and their tests exited `0`. Output contained only Git LF-to-CRLF warnings.

A bounded contract probe exited `0` with all nine booleans true:

```json
{"watchCompletion":true,"closeWaitsPeerAck":true,"ownerLossIsError":true,"nonzeroExitIsError":true,"missingExitIsError":true,"closePanicTest":true,"cancelResumeTest":true,"repeatedSshFailureTest":true,"noOneshot":true}
```

Stable source hashes at capture:

- `src-tauri/src/session/ssh_session.rs`: `453E8528E813694BFB49E6DAF7B28FA5E46F7B7BC50173C67EDF65D61FC80027`
- `src-tauri/src/remote/command_runner.rs`: `FB3D4A0D7D37E3AAFBE2DE253685A07867B4B9A327895C2CD831E6802D2CAAD9`
- `src-tauri/src/state.rs`: `D999397DA1E636070F20FCDB76C922BBB5B4C6F783EB8A398FF1B7509524FEDE`

### Manual-QA channel

Required native fixture invocation:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml ssh_close -- --nocapture
```

PASS observable would be: a nonzero remote exit is returned as `Err`, owner/channel loss without a terminal receipt is `Err`, concurrent/repeated close callers observe the same failure, and a later genuinely successful close permits registry removal. FAIL would be `Ok(())`, lost ownership, or an unbounded wait.

Status: **UNEXECUTED** because Cargo, MSVC, and Windows SDK are absent. No Windows ConPTY, real SSH/tmux, native Tauri, or macOS scenario is claimed.

## UltraQA assessment

| Class | Probe and observable | Result |
| --- | --- | --- |
| Malformed input | No new parsing/input boundary was introduced; the only identifier is the already-quoted tmux ID builder. | Ruled out by trigger: no new untrusted parser. |
| Prompt injection | No external prose, model output, or instruction-bearing content enters this backend path. | Ruled out by trigger: no prompt/untrusted-text execution. |
| Cancel/resume | `close_resumes_in_progress_attempt_after_caller_is_cancelled` and `close_completion_survives_cancelled_waiter_and_full_queue` exercise dropped waiters and resumed callers. | Authored behavior probes present; runtime UNEXECUTED. |
| Stale state | Source was re-read after two concurrent changes; final hashes are captured above. Watch-backed completion retains the terminal result for later callers. | Current stabilized state captured; runtime UNEXECUTED. |
| Dirty worktree | Patches used context matching and refused both stale writes. Verification and status were path-scoped. | Concurrent worker changes preserved; no revert or overwrite. |
| Hung commands | SSH peer-close acknowledgement is bounded by `CLOSE_TIMEOUT = 20s`; the unavailable Cargo attempt returned immediately with exit `1`. | Bounded logic present; native timeout behavior UNEXECUTED. |
| Flaky tests | Concurrency tests use watch/semaphore synchronization and three-second timeouts rather than sleeps. | Deterministic test design inspected; repetitions UNEXECUTED. |
| Misleading success | Cargo absence is recorded as UNEXECUTED. Nonzero/missing remote status and owner loss map to errors in the stabilized contract. | No native pass claimed from static checks. |
| Repeated interruptions | Tests cover three cancelled state callers and three repeated SSH failure reads; terminal result is retained. | Behavior probes present; runtime UNEXECUTED. |

## Cleanup receipt

- Owned Rust/cargo/rustup processes after checks: `0`.
- Owned temp directories: `0`.
- Owned tmux/SSH sessions: `0`.
- User catalog touched: `False`.
- No browser, server, port, native shell, or installer was launched.

## Limitation and verdict

Source-level P1 contracts are now represented by the stabilized implementation and behavior tests. Rust compile/test and native runtime proof remain blocked by the concrete environment limitation. Therefore this is a partial DoneClaim for backend source completion, not independent confirmation and not task-1 completion.

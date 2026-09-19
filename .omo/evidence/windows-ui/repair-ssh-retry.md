# SSH retry repair evidence

Date: 2026-09-19 Asia/Seoul  
Workspace: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`  
Detached HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f`

## Contract

`close(id)` remains detach-only and keeps its `Promise<void>` IPC shape. Explicit tmux reap remains the separate `reap_session` operation selected by frontend lifecycle intent. The SSH channel owner now returns one receipt per close attempt, remains alive after an acknowledgement failure, and accepts a later retry as a new observed close operation. Confirmed owner/transport termination remains an error and is never inferred as success from a closed queue.

## Failing-first characterization

Scenario: the first SSH owner acknowledgement fails, then the same `SshSession` is retried.  
Invocation: bounded PowerShell source probe comparing the pre-fix cached terminal result in `ssh_session.rs` with the failing-first per-attempt receipt assertions in `ssh_close_tests.rs`.  
Binary observable: exit `1`; `baseline_old_cached_terminal_error=True`, `failing_first_new_per_attempt_contract=True`, followed by `RED: production still exposes cached terminal completion while the failing-first test requires a new per-attempt reply`.  
Artifact: this report and `src-tauri/src/session/ssh_close_tests.rs` test `close_failure_is_shared_then_retry_starts_a_new_owner_operation`.

## Implemented behavior and static verification

Scenario: first close attempt returns an injected acknowledgement error; concurrent callers share that result; retry emits a second `Cmd::Close` with a different oneshot receipt; confirmed success releases the registry entry so explicit persistent cleanup can proceed.  
Invocation: bounded PowerShell contract probe over `ssh_session.rs`, `ssh_close_tests.rs`, `state.rs`, frontend lifecycle/caller files, and both native checklists.  
Binary observable: exit `0`; all 13 checks were `True`: `per_attempt_receipt`, `owner_retained_after_attempt_error`, `retry_resets_to_idle`, `app_state_real_session_seam`, `queue_loss_not_success`, `explicit_reap_remains_separate`, `quit_remains_detach`, `hostkey_env_override`, `production_default_preserved`, `explicit_test_constructor`, both dual-isolation checks, and `no_reaper_in_detach_files`.  
Artifact: this report; source hashes below.

Scenario: whitespace/error check for the tracked scoped diff.  
Invocation: `git diff --check -- src-tauri/src/session/ssh_session.rs src-tauri/src/state.rs tests/manual/windows-ui-regression/README.md tests/manual/macos-ui-regression/README.md`.  
Binary observable: exit `0`.  
Artifact: this report.

Scenario: a timeout/error retry must operate on the intended existing channel and must not create or reattach tmux after close intent.  
Invocation: bounded PowerShell extraction of `close_attempt` and `drive` from `src-tauri/src/session/ssh_session.rs`.  
Binary observable: exit `0`; all eight checks were `True`: retry sends through the existing owner sender, the retry helper contains no `SshConfig`, `ConnectionPool`, launcher, or tmux ID, the owner calls `close_channel(&mut channel)` on its existing mutable channel, an acknowledgement error sends an error receipt without breaking the owner, and permanent owner loss has an explicit error assertion.  
Artifact: this report and `src-tauri/src/session/ssh_session.rs`.

## Rust tests to execute on a provisioned host

Attempted invocation: `cargo test --manifest-path src-tauri/Cargo.toml session::ssh_session::tests -- --nocapture`.  
Binary observable: wrapper exit `127`, status `UNEXECUTED`, because `cargo` is not installed or not on `PATH`. No RED/GREEN, Rust compile, native SSH, Windows, or macOS pass is claimed.

Execute later, in order:

1. `cargo test --manifest-path src-tauri/Cargo.toml session::ssh_session::tests -- --nocapture`
2. `cargo test --manifest-path src-tauri/Cargo.toml state::tests -- --nocapture`
3. `cargo test --manifest-path src-tauri/Cargo.toml`

The focused backend integration is `app_state_retry_reaches_a_new_ssh_close_before_persistent_cleanup`. It uses the real `AppState` registry and real `SshSession::close` state machine, injects the owner receipt at the channel ownership boundary, proves the first failure retains the exact registry entry, and proves retry consumes a newly emitted close command before registry removal. It does not fake frontend lifecycle behavior or claim a remote tmux command ran.

## Adversarial assessment

| Class | Applicable probe and result |
| --- | --- |
| malformed input | The host-key path test uses a nested path with spaces and compares the exact `PathBuf`; native filesystem execution is deferred with Rust tests. |
| prompt injection | No input is executed as shell text in this change. Static scope check confirms the override becomes a `PathBuf` and retry files contain no reaper/shell dispatch. |
| cancel/resume | `close_completion_survives_cancelled_waiter_and_full_queue` and `close_resumes_in_progress_attempt_after_caller_is_cancelled` use bounded futures and durable spawned attempts. Execution is deferred. |
| stale state | Failing-first test requires a second `Cmd::Close` receipt after the first error; the post-fix source probe found that per-attempt path and exited `0`. |
| dirty worktree | Exact detached HEAD and six scoped file hashes are recorded; unrelated dirty entries were not reverted or edited. |
| hung commands | Every async test uses a three-second bound; production close acknowledgement remains bounded at 20 seconds. Cargo absence was surfaced as exit `127`, not retried or called a pass. |
| flaky tests | Tests use channels/watch notifications and no sleeps or wall-clock polling. They remain unexecuted until Rust is available. |
| misleading success | `close_rejects_owner_loss_without_a_terminal_result` requires queue/owner loss to return `Err`; static caller-chain probe confirms no queue-closed `Ok` fallback. |
| repeated interruptions | Registry test drops three interrupted waiters before resuming the same operation; direct SSH test cancels a waiter with the queue occupied. Execution is deferred. |

## Identity and cleanup

- `src-tauri/src/session/ssh_session.rs`: `e47dd4ddef5e27f4c762a9fda9db607f58a8c8267fc1d8c15c2d69e3ae2ffda6`
- `src-tauri/src/session/ssh_close_tests.rs`: `9ab695243a9b1749e7114b1e7bc27324cb370e70cd3c7e5218119ad27d044bf4`
- `src-tauri/src/state.rs`: `509aa6d2ad1b1be295390312f7874d051b3fbb488658cbc1ea0666d9ea4dba13`
- `src-tauri/src/state_close_tests.rs`: `1946a08b483ddd5bf37f51fc0bdd64e95c2e92b16c5c6655fe7e9bd1c67183f2`
- tracked scoped diff SHA-256: `04815c21738a2890ea8cb49b5d8bc286d47f69d47d3dd3e19fac35a31e31c807`

No native app, SSH connection, tmux session, catalog, known-host store, temporary repository, server, port, child process, or user profile was created or accessed. No owned runtime resource remains. Existing `test-results/` and unrelated dirty worktree entries were preserved.

## Post-claim direct verification

The completion claim was re-audited directly after the stop-check hook. The frozen-hash/contract command exited `0`: all six source/checklist hashes matched, all nine retry/isolation/caller checks printed `CONTRACT PASS`, `git diff --check` printed `DIFF_CHECK PASS`, and both evidence files were nonempty (`6921` and `3635` bytes before this append). The Rust-test availability command exited `127` with `RUST_TESTS UNEXECUTED` and `REASON cargo executable is not installed or not on PATH`; this remains an explicit validation gap rather than a pass.

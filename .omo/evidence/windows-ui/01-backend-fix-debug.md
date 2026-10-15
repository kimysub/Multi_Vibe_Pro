# Backend review repair journal

## Caller-compatibility follow-up

Read-only caller review identified that globally rejecting nonzero status would bypass TmuxProvisioner's existing remote-hash interpretation/cleanup path. Added test-first cases pinning legacy run output for nonzero and missing status, while checked-status tests target a separate run_checked method. Cargo remains unavailable, so these are authored source tests, not executed RED evidence. Implemented run with legacy output/EOF semantics and run_checked with strict status/peer-close semantics. Explicit reap is the sole production run_checked caller; provisioner, commands and prior SSH/watch/panic fixes are unchanged.

Follow-up changed files: remote/command_runner.rs, remote/reaper.rs, ssh/close_tests.rs. Exact final checks, source hashes and capture timestamp: `01-backend-caller-compatibility.json`. Scoped diff check exit 0; caller matrix rg exit 0 confirms existing provisioner/commands callers use run and reap uses run_checked. Rust baseline/red/green/full suite/build/native manual QA remain UNEXECUTED with no child exit code. Cleanup: no processes, ports, PTYs, SSH fixtures or user resources were created in this follow-up. No unchanged tests or toolchain searches were repeated.

Date: 2026-09-19; exact work start not captured.
Assignment: repair F1/F2 and the panic/cancellation-test findings from `01-backend-adversarial-verify.md`; no plan/ledger or commands/frontend/catalog edits.

## Work sequence

1. Inspect current runner/SSH/registry and existing hermetic SSH server.
2. Add regression tests for nonzero/missing status, persistent SSH errors and peer-close races, and registry panic/repeated-cancellation recovery.
3. Repair the shared seams and update test callers where their asserted behavior changes.
4. Run available scoped static checks, capture source hashes and evidence. Rust/native checks remain unexecuted if Cargo is unavailable.

## Availability observation

`Get-Command cargo,rustc -ErrorAction SilentlyContinue | Select-Object Name,Source` returned no rows; a same-invocation Cargo check printed `CARGO_UNAVAILABLE`. PowerShell exited 0. No Cargo/Rust process launched. Baseline/RED/GREEN/full Rust suite and native QA are UNEXECUTED, without Rust exit codes. No toolchain install or recursive search was attempted in this repair lane.

## Source hypotheses

- F1: `RemoteCommandRunner` drops ExitStatus and returns Ok at EOF. The fixture must distinguish status zero, nonzero, and missing status, including status after EOF and data after status.
- F2: SSH per-command acknowledgement disappears when the owner exits. A durable owner result must survive command queue closure, retries and concurrent callers.
- Panic: the registry drops its close task JoinHandle; a panic bypasses state reset/publication. A supervised adapter task must convert JoinError into the same failure channel as normal errors.
- Cancellation: scheduling a resumed task is not proof of subscription. Explicitly poll the resumed close future to Pending before releasing the adapter gate; bound all waits.

## Library contract checked

Fetched primary source at tag v0.61.2:
- https://raw.githubusercontent.com/Eugeny/russh/v0.61.2/russh/src/channels/mod.rs
- https://raw.githubusercontent.com/Eugeny/russh/v0.61.2/russh/src/client/encrypted.rs

The channel close API requests closure; the client forwards CHANNEL_CLOSE as ChannelMsg::Close before removing the channel. EOF is a separate event. Source fetch succeeded via context-mode; docs.rs fetch was inaccessible. This establishes an API contract, not a runtime pass.

## Test-first source checkpoint

Before repair to runner/registry/SSH production behavior, added `ssh/close_tests.rs` and the configurable hermetic fixture exit status; moved/strengthened registry and SSH close regression tests in `state_close_tests.rs` and `session/ssh_close_tests.rs`. No regression assertion was dropped: concurrent failure, retry/removal, absent-id idempotence, cancellation, and acknowledged failure remain covered, with additional owner-loss/panic/queued-close cases. Cargo is unavailable, so this is an authored test-first checkpoint only, not executed PIN or RED evidence.

## Resources and cleanup plan

- No live backend, SSH server, PTY, port, user catalog or session created.
- Associated tests use ephemeral loopback fixtures and isolated KnownHostsStore paths when executable.
- Only source/test/evidence files persist; no debug instrumentation or process cleanup is presently required.

## Source repair review

- F1: run_checked collects ExitStatus, retains output through peer Close, rejects missing/nonzero status, and rejects transport loss. EOF is not a checked-success receipt. Legacy run preserves output semantics for existing callers. Both keep the original 20-second command bound.
- F2: SSH close subscribes to a durable owner watch result; send failure never creates Ok. Natural peer Close resolves queued/concurrent callers. Explicit close waits for peer Close within 20 seconds. The owner publishes only after the drive loop returns and releases its channel. A terminal failure remains visible on every retry; it is not relabeled as recovery.
- Registry panic: an inner adapter task is awaited by the registry-owned supervisor. JoinError maps to the failed result, resets attempt state, retains the entry, and publishes to waiters.
- Cancellation tests: each dropped/replacement waiter is explicitly polled to Pending before release; three interrupted subscribers precede the final resumed observer. Bounds replace scheduling sleeps/yields.
- Result caller audit: the sole Authorized fixture constructor supplies exec_status; all Session implementations/callers retain the Result contract. No commands.rs, frontend, catalog, plan or ledger change by this repair lane.

## Remaining boundaries

- No runtime observation of these Rust paths is possible without Cargo. Test additions and source review do not prove a passing build or native lifecycle.
- A nonzero tmux exit, including an absent-target error, is surfaced; the reaper does not infer idempotent success from an unclassified failure. No remote session may be declared reaped from queue closure or missing status.
- Retrying a terminal SSH transport/owner failure repeats the same failure. Reconnecting/reconstructing an owner is outside this repair; the registry retains the failed entry rather than discarding it.

## Captured final checks

Exact command argv, exit codes, stdout/stderr, file byte sizes and SHA-256 values: `01-backend-fix-static.json` (capture time supplied by the executing process). Scoped `git diff --check` exited 0; caller audit `rg -n 'impl Session for|session(_[ab])?\.close\(\)\.await' src-tauri/src` exited 0. LF/CRLF warnings are retained. No Rust compile pass follows from these checks.

The memory-only Git Bash shell probe exited 0 with empty stderr and stdout:

```text
SYSTEM_REAP_ARG=qa-close-repair
SHELL_EXIT_STATUS=7
QUOTED_ARG_PRESERVED=1
```

The probe executed the launcher's existing POSIX system/provisioned-tmux selection form, shadowing `tmux` with a child-shell function returning 7, then a function asserting exactly three arguments with third argument `qa'; printf INJECTED; #`. No real tmux was invoked. The tested quoted literal was `'qa'\''; printf INJECTED; #'`. This establishes shell status/argv behavior only; the Rust builder and SSH runtime remain unexecuted.

Required Rust invocations, all UNEXECUTED with no child exit code:

```text
cargo test --manifest-path src-tauri/Cargo.toml state::tests::
cargo test --manifest-path src-tauri/Cargo.toml session::ssh_session::tests::
cargo test --manifest-path src-tauri/Cargo.toml ssh::tests::close_tests::
cargo test --manifest-path src-tauri/Cargo.toml
cargo build --manifest-path src-tauri/Cargo.toml
```

## Adversarial coverage and limits

| Class | Repair/check | Observed status |
|---|---|---|
| malformed input | Hermetic bad-credential and missing-status regression tests | authored; Rust UNEXECUTED |
| prompt/command injection | Memory-only hostile-id argv probe | shell probe exit 0; no LLM surface or real remote host |
| cancel/resume | Explicit Pending polling before three canceled subscribers and one resumed caller | authored; Rust UNEXECUTED |
| stale state | Durable SSH completion; panic result reset; source hashes captured | static only |
| dirty worktree | Scoped changes/checks; no commands/frontend/catalog/plan/ledger edits | preserved; scoped diff exit 0 |
| hung commands | Existing runner timeout, bounded peer-close wait, bounded tests | source only; hang injection UNEXECUTED |
| flaky tests | Removed scheduling sleeps/yields; explicit poll establishes subscription | source only; repeat runs UNEXECUTED |
| misleading success | Nonzero/missing status and lost owner reject success | shell status 7 observed; Rust UNEXECUTED |
| repeated interruptions | Three dropped Pending callers; repeated SSH error and owner-loss calls | authored; Rust UNEXECUTED |

Native Windows two-owned-PTY/PID/survivor proof, real SSH/tmux reap and macOS tests are UNEXECUTED. No browser results are used as substitutes. Final cleanup: no backend/PTYS/SSH fixture/port/test catalog was launched, the shell-only child exited 0, and no runtime resource remains. Registry test state now points at a unique temporary known-hosts path instead of the user's store. The old fixture also owns its temporary store; no tests ran against either path this turn.

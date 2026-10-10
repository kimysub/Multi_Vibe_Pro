# Task 1 backend session closure evidence

Date: 2026-09-19
Worktree: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`
HEAD at start: `73d357f7f8b51a0946130c3545c334f18e07015f` (detached)

## Outcome

Status: source implementation revised after independent review; runtime validation remains **UNEXECUTED**. The original DoneClaim was rejected by `01-backend-adversarial-verify.md` for F1/F2; the repair is recorded below and in `01-backend-fix-debug.md`. No confirmed verifier or native pass is claimed.

Final repair command outputs, exact exit codes, changed-source hashes and cleanup receipt: `01-backend-fix-static.json`. Repair scenarios, tests and all nine adversarial-class limits: `01-backend-fix-debug.md`. These supersede the first-attempt line numbers and static snapshots below. The repair adds no commands/frontend/catalog edits; it changes the runner, SSH owner, registry and associated Rust tests.

Latest caller-compatibility correction: `01-backend-caller-compatibility.json` supersedes the earlier runner/reaper/runner-test hashes. `run` again preserves legacy output semantics; `run_checked` performs strict status checking and is used only by explicit reap in production. Scoped diff and caller-matrix checks both exited 0. New legacy nonzero/missing-status tests and checked zero/nonzero/missing-status tests remain UNEXECUTED because Cargo is unavailable.

`Session::close` returns a result; `AppState::close` owns and shares one in-progress attempt, removes the registry entry only after success, retains it after failure, and lets a replacement caller observe an attempt after the original caller is cancelled. The registry now supervises adapter tasks and converts JoinError to a retryable failed attempt. Local PTY kill/wait remains on Tokio's blocking pool. SSH close now uses one durable owner result instead of individual oneshot replies, waits for actual peer ChannelMsg::Close on explicit close, and preserves terminal errors across repeated calls. The reaper-only run_checked path collects exit status and trailing output through peer Close, rejecting nonzero/missing status or transport loss. Existing run callers retain their output interpretation/cleanup paths. These are source implementation descriptions, not executed behavior claims.

Frontend-compatible IPC signatures remain:

- `close(id) -> Result<(), String>`
- `reap_session(params) -> Result<(), String>`

Disconnect and app-Quit still drop the SSH command sender/channel without invoking the explicit tmux reaper. Existing Unix `$SHELL` with `/bin/sh` fallback and `portable-pty` remain unchanged.

## Baseline and failing-first status

The baseline is source characterization only. Before product edits, direct inspection showed:

- `commands.rs` removed a registry entry before awaiting close.
- local close called blocking `kill` and `wait` inline and discarded both results.
- SSH close returned after mpsc enqueue and discarded enqueue failure.
- remote reap spawned a detached task and discarded runner failure.

No Rust baseline or failing-first test was executed. `cargo` and `rustc` were not command-resolvable, and no `cargo.exe` was found by the bounded availability checks below. This is **UNEXECUTED**, not a test failure and not runtime proof of the source hypotheses.

Bounded toolchain checks:

1. Explicit paths checked with `Test-Path`: `%USERPROFILE%/.cargo/bin/cargo.exe`, `C:/Program Files/Rust stable MSVC 1.90/bin/cargo.exe`, and `C:/Program Files/Rust/bin/cargo.exe`; no paths existed. The PowerShell probe itself completed, but no Cargo process existed to return an exit code.
2. Recursive filename checks under `%USERPROFILE%/.rustup`, `%LOCALAPPDATA%/Programs`, `%LOCALAPPDATA%/Microsoft/WinGet/Packages`, and `C:/Program Files`; no `cargo.exe` was returned. Probe script completed without launching Cargo.
3. `where.exe /R C:\ cargo.exe` returned no stdout. Its child exit code was not captured in that invocation, so no exact code is claimed.
4. `cargo --version` and `rustc --version` each raised PowerShell `CommandNotFoundException`; no executable process was launched and therefore no Cargo/Rust exit code exists.
5. `rust-analyzer` was unavailable; LSP installation was declined for this workspace-local task.

## Tests added or adapted (UNEXECUTED)

- `state::tests::close_shares_failure_then_retains_session_for_retry`: gated adapter; two concurrent callers must observe one failure, the entry remains, and explicit retry succeeds.
- `state::tests::close_is_idempotent_after_success`: unknown/already-removed id is a successful no-op.
- `state::tests::close_resumes_in_progress_attempt_after_caller_is_cancelled`: aborts the first caller, resumes from another caller, observes the owned result, then retries.
- `state::tests::close_panic_returns_error_and_retains_entry_for_retry`: injects an adapter panic, asserts error/retention, then success on the next adapter attempt.
- `ssh_session::tests::close_waits_for_owner_acknowledgement_and_surfaces_error`: close remains pending after enqueue and returns the owner-provided channel-close error.
- Existing SSH fixture close calls now consume the new `Result` contract.
- Existing Unix `local_pty_echoes_command_output` now awaits close and checks its result.

Repair tests reside in `src-tauri/src/state_close_tests.rs`, `src-tauri/src/session/ssh_close_tests.rs` and `src-tauri/src/ssh/close_tests.rs`. They preserve the prior assertions and add durable failure/retry, peer-close versus queued request, owner loss, cancellation with a full command queue, status zero after EOF, nonzero status before trailing output, missing status, reap failure and bad fixture credentials. Registry cancellation now drops explicitly polled Pending callers three times before observing the same owned attempt; no scheduler timing assumption is used. All Rust tests remain UNEXECUTED.

Intended invocation: `cargo test --manifest-path src-tauri/Cargo.toml`. Observable: **UNEXECUTED — Cargo unavailable**. No pass/fail count is claimed.

## Static verification

| Scenario | Invocation | Binary observable | Exit | Artifact |
| --- | --- | --- | ---: | --- |
| Patch integrity for owned Rust files | `git diff --check -- src-tauri/src/session/mod.rs src-tauri/src/session/local_session.rs src-tauri/src/session/ssh_session.rs src-tauri/src/state.rs src-tauri/src/commands.rs src-tauri/src/remote/reaper.rs src-tauri/src/ssh/tests.rs` | no whitespace errors; only CRLF conversion warnings | 0 | this file |
| IPC compatibility | `rg -n 'pub async fn close\\(|pub async fn reap_session\\(' src-tauri/src/commands.rs` | close at line 160 and reap at line 183 both return `Result<(), String>` | 0 | this file |
| Trait caller migration | `rg -n 'session(_[ab])?\\.close\\(\\)\\.await' src-tauri/src` | registry and every SSH/local test caller listed; test callers consume results | 0 | this file |
| Observed close wiring | `rg -n 'spawn_blocking|wait_for\\(Option::is_some\\)|sender\\.send\\(Some\\(result\\)\\)|channel_close_error|reaper::reap\\(runner' ...` | blocking local close, shared result, SSH close error, awaited reaper sites found | 0 | this file |
| Unix shell contract | `rg -n 'cfg!\\(windows\\)|std::env::var\\("SHELL"\\)|/bin/sh' src-tauri/src/session/mod.rs` | existing runtime platform branch and `$SHELL`/`/bin/sh` fallback remain | 0 | this file |
| No unguarded Windows API addition | owned Rust diff piped to `rg -n '^\\+.*(winapi|windows::|OpenProcess|TerminateProcess)'` | no matches | 1 (expected no-match) | this file |
| tmux id command quoting | `rg -n -A18 'pub fn kill_command' src-tauri/src/tmux/launcher.rs` | `kill_command` continues to pass `tmux_id` through `shell_single_quoted` | 0 | this file |

One earlier Unix-shell `rg` invocation had a malformed regular expression and exited 2. It was a probe-command error, not a product check; the corrected invocation above exited 0.

## Native and integration verification

| Environment/scenario | Invocation required | Observable required | Result |
| --- | --- | --- | --- |
| Full Rust suite | `cargo test --manifest-path src-tauri/Cargo.toml` | test summary with zero failures | **UNEXECUTED: no Cargo toolchain** |
| Native build availability | `cargo build --manifest-path src-tauri/Cargo.toml` or Tauri build | compiled Windows binary | **UNEXECUTED: no Cargo toolchain** |
| Windows local PTY | backend-created PowerShell/cmd session: spawn, write marker, resize, close, query owned PID; write second marker to sibling | closed PID absent and sibling output present | **UNEXECUTED: no compilable backend binary** |
| Windows repeated close | create/close test-owned local sessions repeatedly | no retained backend entries or owned PIDs | **UNEXECUTED** |
| SSH close acknowledgement | approved test SSH/tmux host and unique test session id | explicit close/reap absent remotely; sibling remains; errors observable | **UNEXECUTED: no approved SSH environment/credentials** |
| macOS `$SHELL`/zsh/bash | macOS native Cargo/Tauri run | spawn/write/resize/close, PID exit, EOF, sibling survives | **UNEXECUTED: no macOS environment** |
| Native GUI | Tauri WebView2/WKWebView app | close UI drives the backend contract | **UNEXECUTED; GUI absence is not treated as backend failure** |

## Adversarial assessment

| Class | Probe or implementation evidence | Status |
| --- | --- | --- |
| Malformed input | Static inspection: malformed SSH key import in `reap_session` now maps to `Err(String)` instead of `Ok(())`. Runtime malformed-key IPC test requires Cargo/Tauri. | source-verified; runtime unexecuted |
| Prompt/command injection | No prompt/LLM surface exists in this lane. The applicable remote command surface was inspected: `kill_command` still uses `shell_single_quoted(tmux_id)` (rg exit 0). | static command-boundary assessment |
| Cancel/resume | Added gated cancellation test; registry close is owned by a spawned task and replacement callers subscribe to its watch result. | test authored; unexecuted |
| Stale state | Concurrent failure/retry test asserts failed entries remain and successful entries disappear only before result publication. | test authored; unexecuted |
| Dirty worktree | `git status --short` captured many other-worker changes. Only assigned backend files and lane evidence were edited; no unfamiliar change was reverted. | observed |
| Hung commands | Local `kill`/`wait` is isolated in `spawn_blocking`; no false timeout cancellation is claimed. Remote reap retains `RemoteCommandRunner`'s existing 20-second bound. | static assessment; native hang injection unexecuted |
| Flaky tests | New adapter tests use semaphores/oneshot completion and no sleeps or wall-clock assertions. | static assessment; repeated execution unavailable |
| Misleading success | Session close, SSH channel close, key import, and remote reap now return actual errors; registry removal occurs only before success publication. | static assessment; runtime error injection unexecuted |
| Repeated interruptions | Cancellation test aborts the first close caller and attaches a replacement to the same owned attempt; duplicate close uses the same watch result. | test authored; unexecuted |

## Cleanup receipt

- No backend binary, PTY, PID, SSH/tmux session, catalog, repository fixture, port, or debugger was created because Rust/native execution was unavailable.
- No user catalog or user session was accessed.
- No owned process or temporary runtime resource remains to clean.
- Shared `.omo` state and other workers' browser/test artifacts were preserved.
- No commit, push, PR, merge, or deployment was performed.

## Remaining risks

- SSH terminal transport/owner failure is retained and repeated honestly; this patch does not reconstruct a lost owner. A nonzero tmux missing-target result remains an error rather than being guessed to mean successful reaping.
- Only explicit reap opts into run_checked. Existing Git/provisioner run callers keep legacy output semantics, including the provisioner's failed-hash cleanup/typed-error path. Runtime behavior remains unverified.
- Rust type-check, rustfmt, tests, native Windows ConPTY behavior, SSH/tmux behavior, and macOS behavior remain unverified.
- Registry and SSH closure tests are now in separate test modules. `commands.rs` and `ssh/tests.rs` remain existing oversized shared files; unrelated code was not refactored.
- A platform `wait()` that never returns remains an in-progress close on a blocking worker. This intentionally avoids claiming a timeout cancelled blocking OS work; frontend delayed-close UX can remain responsive while the backend result is pending.

## Follow-up backend executor verification (2026-09-19)

The current shared snapshot was re-read after the independent `needs-fix` report. The two P1 findings are now represented in source and dedicated tests:

- `RemoteCommandRunner` records `ExitStatus`, continues collecting trailing data until `ChannelMsg::Close`, rejects transport loss, and returns `Err` for nonzero or missing status. `reaper::reap` returns the runner result instead of detaching it.
- `SshSession` stores an owner-task terminal result in a watch channel. Explicit close waits for peer `ChannelMsg::Close`; owner loss without a result remains an error across repeated calls.
- `AppState::close` owns the adapter operation, shares its result, supervises an adapter panic, removes only after success, and returns failed entries to `Idle` for retry.
- `LocalSession::close` keeps blocking `kill`/`wait` on `spawn_blocking` and propagates both errors.

The follow-up changed `src-tauri/src/state.rs` only to replace newly introduced production mutex `unwrap()` calls with explicit poison recovery. This prevents a poisoned registry mutex from turning later close/retry calls into another panic.

### Exact follow-up checks

| Scenario | Invocation | Observable | Exit |
| --- | --- | --- | ---: |
| Scoped patch integrity | `git diff --check --` followed by the complete owned Rust file list | no whitespace errors; CRLF conversion warnings only | 0 |
| Required source/test seams | bounded PowerShell `Select-String` map over runner, reaper, SSH completion, peer-close acknowledgement, registry supervision/removal, local `spawn_blocking`, and cancellation/owner-loss/nonzero/missing-status tests | all 12 required booleans `true`; `added_production_plain_unwraps: 0`; `all_required: true` | 0 |
| Rust executable availability | `where.exe cargo.exe`, `where.exe rustc.exe`, `where.exe rust-analyzer.exe` | each returned no path | 1 for each executable lookup; wrapper PowerShell exit 0 |

One first version of the static-verifier wrapper exited `1` because its own PowerShell predicate compared the numeric count `0` to `$false`. The printed product checks were all true. The predicate was corrected to evaluate only required boolean values; the rerun above exited `0`. This harness mistake is not reported as a product failure or pass.

### Follow-up adversarial observables

- **Cancel/resume and repeated interruption:** `state_close_tests.rs` explicitly polls pending callers, drops the original and three replacements, then observes the same owned failure before retry. Authored; Rust execution remains unavailable.
- **Stale state:** failure sets the registry entry back to `Idle`; success alone sets `Closed` and removes it. Dedicated failure/retry and panic/retry tests are present.
- **Dirty worktree:** status was path-scoped; catalog, TypeScript, browser, and other worker changes were not modified or reverted.
- **Hung commands:** local blocking work is on the blocking pool; SSH peer-close and one-shot runner paths have 20-second bounds. No timeout is claimed to cancel OS `wait()`.
- **Flaky tests:** new concurrency tests use explicit polling, semaphores, watch completion, and bounded awaits rather than sleeps. They are UNEXECUTED, so repeatability is not claimed.
- **Misleading success:** nonzero/missing SSH status and owner loss are explicit errors; the runtime/native rows above remain UNEXECUTED.
- **Malformed input:** invalid SSH fixture credentials have a dedicated error test; no new parser was introduced.
- **Prompt injection:** no prompt/LLM surface exists. The applicable command boundary remains `shell_single_quoted(tmux_id)`.

### Follow-up cleanup receipt

No Rust process, native binary, PTY, PID, SSH/tmux session, port, temporary directory, user catalog, or user session was created. No commit, push, PR, merge, or deployment was performed. Rust tests, Windows native PID checks, approved-host SSH checks, and macOS native checks remain **UNEXECUTED** for the environment blockers already recorded above.

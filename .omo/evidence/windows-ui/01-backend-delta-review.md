# Task 1 backend independent delta verification

Final source-delta verdict: **confirmed**. The parent repaired the global command-runner contract regression during this review; the fresh source review is recorded below. The earlier **needs-fix** finding and its original hashes are retained for traceability. The separate Rust/native/full-task gate remains **needs-human-review**, with no runtime or task-completion pass claimed.

Reviewer: `01a0b78e-7ba8-7e43-a9f8-7deb8b6c68d9`. Parent backend executor `01a0b75e-08fc-7532-b277-919d6e2f4644` retains product ownership. This review changes only its three evidence files; no product, package, plan, ledger, or Boulder edits.

Workspace: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`.
HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f` (uncommitted shared changes).
Snapshot: `2026-09-19T02:51:20.392Z`.
Captured artifact: `.omo/evidence/windows-ui/01-backend-delta-snapshot.json` contains all 17 inspected source SHA-256 values and exact shell output/exit status.

## Original blocking finding: stricter `run` bypasses existing provisioner cleanup

**P1, source-confirmed; Rust reproduction UNEXECUTED.** At `remote/command_runner.rs:118`, `run` now returns `Err` on every nonzero/missing exit status. At `tmux/provisioner.rs:263`, `provision` creates the directory and uploads the executable. At line 269 it applies `?` to the remote hash command. With neither hash tool usable, that command exits nonzero. The new `Err` returns before line 273's removal and line 274's `UploadVerificationFailed` branch.

Old semantics: the runner returns merged diagnostic output; `parse_sha256` produces `None`; the code attempts removal, then emits `UploadVerificationFailed { actual: None }`.
Current semantics: `run` returns a generic command error at line 269; removal is not attempted and the uploaded executable remains. `is_tmux_available` uses the availability command's executable-bit check, so a later probe can identify that unverified file as present. The availability risk is a source inference, not an observed remote upload.

At line 281, a nonzero `tmux -V` now also exits before the existing typed `VerificationFailed` branch. This is a second observable contract change, even though both variants fail the overall provision call.

Minimum repair assigned by root: retain the established output-returning `run` contract, introduce an exit-status-checked API for explicit reap, and route only explicit reap through it. Add fixture assertions for old `run` negative-result behavior and checked reap rejection. No blanket `|| true` on the checked reap command and no weakened nonzero assertion. The fresh source review of that repair follows; executable validation is still missing.

## Fresh review of the parent repair

Snapshot time: `2026-09-19T02:57:29.403Z`. Artifact: `.omo/evidence/windows-ui/01-backend-delta-repair-snapshot.json`.

Only three of the 17 inspected files changed during review:

| File | Fresh SHA-256 |
| --- | --- |
| `src-tauri/src/remote/command_runner.rs` | `786a66837f86e7c085031e3a1fd434a8f2c9819851a0f8d25111cd99f6971b13` |
| `src-tauri/src/remote/reaper.rs` | `97f4e7b0ba022c83df518fef03ff4f8f56aa56417ffaec13baa1a9e3e36ceaec` |
| `src-tauri/src/ssh/close_tests.rs` | `b047eab0c9b6cef22ff5f3333beecbd7198ba609dd9a4e27039a14901dbceef4` |

The actual implementation now has `run -> execute(command, false)` and `run_checked -> execute(command, true)`. On the legacy branch, EOF/Close/transport end stops collection, channel close remains best-effort, and merged CR-stripped output is returned regardless of exit status. This matches the prior `run` contract. Existing provisioner and file/git callers still call `run`; the hash and version diagnostic branches can therefore process nonzero output again.

The checked branch waits beyond EOF until peer Close, rejects transport end before Close, then requires exit status 0. The shared outer timeout still wraps open/exec/collection. Repository-wide caller inspection found **exactly one production `run_checked` invocation**, in `reaper::reap`; the other `run_checked` uses are the method definition and dedicated tests. No git/file/provisioner caller was silently migrated to the checked API.

New fixture tests assert legacy nonzero output, legacy missing-status output, and checked zero status after EOF. Existing checked tests still require error for status 7 and Close without status, and the reaper error-propagation test remains. These are source-level test assertions, all **UNEXECUTED**.

Conclusion: the identified broad `run` regression is addressed in the reviewed source. This is not a compiled/native PASS or a `confirmed` full-task verdict. Missing Cargo/MSVC/SDK, native Windows/macOS/SSH evidence, and the residual boundaries below still prevent full confirmation.

Final independent checks after the parent declared the delta ready:

- Parsed `.omo/evidence/windows-ui/01-backend-caller-compatibility.json` and compared its three source hashes with freshly hashed files: all matched.
- Rehashed all 17 files from the repair snapshot: `{"files":17,"changed":[]}`. The parent artifact was not accepted solely on its claimed result.
- Repeated the scoped `git diff --check` over the backend implementation and test list: exit 0, empty stdout, LF/CRLF warnings only.

The requested final source-only classification is:

```json
{
  "AdversarialVerify": {
    "verdict": "confirmed",
    "scope": "source delta: restored legacy run contract, checked explicit reap only, retained watch completion and registry panic/cancellation fixes",
    "base_sha": "73d357f7f8b51a0946130c3545c334f18e07015f",
    "snapshot": ".omo/evidence/windows-ui/01-backend-delta-repair-snapshot.json",
    "runtime_gate": "needs-human-review: Rust/native execution UNEXECUTED",
    "full_task_completed": false,
    "cleanup": "read/probe subprocesses exited; evidence files only"
  }
}
```

## Complete production caller matrix at the original strict-run snapshot

The bounded repository search found eight production `run` call sites: one reaper, one shared command adapter, and six provisioner calls. Rust test calls are separate and do not establish an additional production contract.

| Direct caller | Prior `run` behavior | Current strict behavior and impact |
| --- | --- | --- |
| `remote/reaper.rs:16` | Returned output regardless of exit status; caller mapped it to `Ok(())` | Nonzero/missing status becomes `Err`. This is the intended explicit-reap fix. |
| `commands.rs:263`, shared `run_remote` | Returned folded output to file/git adapters | Now rejects a nonzero outer shell status or missing status. SSH `cd` failure changes from output to IPC `Err`; local/WSL git continue returning folded output. Inner git errors normally remain output because the trailing `head` pipeline returns zero. |
| `tmux/provisioner.rs:229`, `detect_host` | Parsed output into `Some(host)` or `None`, including command diagnostics | Nonzero/missing status now exits before parsing. Successful `uname` remains unchanged. |
| `tmux/provisioner.rs:234`, availability | Parsed `TMUX_PRESENT` / `TMUX_ABSENT` markers | Both normal branches use `echo` and return zero, so normal marker results remain unchanged. Missing exit status is newly rejected. |
| `tmux/provisioner.rs:263`, mkdir | Returned diagnostics to caller, which proceeded to upload | Now rejects nonzero before upload. This is stricter behavior outside explicit reap. |
| `tmux/provisioner.rs:269`, remote hash | Passed diagnostics into parser, then removal/typed failure if no valid hash | **Cleanup is bypassed** on nonzero/missing status. Blocking regression above. |
| `tmux/provisioner.rs:273`, remove upload | Attempted removal and ignored returned result | Still attempts removal and ignores the result when this line is reached; hash-command errors now prevent reaching it. |
| `tmux/provisioner.rs:281`, version | Parsed diagnostic output into typed `VerificationFailed` | Nonzero/missing status exits before the typed verification branch. |

The `run_remote` consumers were all inspected: `fs_list_dir`, `vcs_git_status`, `vcs_git_diff`, and `dispatch_git`. The latter covers stage, unstage, tracked/untracked discard, commit, branches, checkout, create-branch, stash-list/push/op, log, show, push, and pull. `fs_read_file` uses SFTP and is not a runner consumer. `fsops::ssh_ls_command` and all remote git builders retain `2>&1 | head -c ...`; this review does not claim the new runner checks the original command's status through those pipelines.

## Error propagation, cancellation, and queued close

The prior F1/F2 source defects are materially improved in the inspected snapshot:

- `RemoteCommandRunner` retains `ExitStatus`, accepts only `Some(0)` for its current `run`, drains trailing output through `Close`, and rejects `None` / missing status. Explicit reaper awaits and propagates that result.
- `SshSession` retains `Option<Result<(), String>>` in a watch channel independent of individual close callers. A failed command enqueue is no longer itself an `Ok` receipt. A completed owner error is returned again on later close calls. Owner loss without a published result returns an error.
- The biased close select permits an already-published terminal result to win over a full command queue. If a natural peer Close happens while a close command is still queued, publication of the shared terminal result resolves the waiters. These are source traces, not executed concurrency proof.
- `AppState::close` shares one in-progress receiver, keeps the operation alive after the caller future is dropped, removes the registry entry only on success, and resets failure to Idle. The inner adapter task is awaited so a panic produces an error rather than silently stranding Closing.
- The registry tests now explicitly poll pending callers before releasing their semaphore and drop three replacement waiters. This fixes the previously noted scheduling weakness at source level. Test execution and repeatability remain unverified.
- Local kill/wait runs inside `spawn_blocking`; `kill_sent` is set only after successful kill; a wait error retains the child for a wait retry. No new claim is made about actual Windows PID exit or Unix reader EOF.

Residual boundaries to retain in the handoff:

1. SSH owner failure is terminal and cached; later calls honestly repeat the failure but do not reconstruct a live owner/resource. This prevents false success but is not a demonstrated successful retry path for an SSH transport/owner error.
2. The 20-second SSH close timer starts inside `close_channel`, after dequeuing Close. It does not bound time spent queued behind an already-awaiting `channel.data`/resize operation. No overall close deadline or cancellation of OS wait is claimed.
3. `launcher::kill_command` documents absent-target idempotence, but redirects only stderr. A missing-target status 1 remains nonzero and the current checked runner rejects it. Distinguish confirmed target absence from an arbitrary status-1 failure rather than suppressing all errors. This question remains explicit during the new checked-API review.
4. Current fixtures cover status 0 after EOF, nonzero with trailing output, Close without status, watch owner loss, and queued/cancelled close. A Close-without-status fixture is not a transport-disappearance fixture, and a watch-only close fixture does not prove russh peer acknowledgement. Native/runtime tests remain required.

## Executed shell boundary probe

Invocation: `mcp__git_bash__run`, workspace above, timeout 20000ms, with the following script. These functions shadow executables only inside the child process. No SSH, tmux, repository mutation, hash file, or user path is used. The fixed fixture path substitutes for the remote install directory; this executes the source's shell forms, not the Rust builders or control flow.

```bash
set +e
sha256sum() { printf 'sha256sum: unavailable fixture\n' >&2; return 127; }
shasum() { printf 'shasum: unavailable fixture\n' >&2; return 127; }
(command -v sha256sum >/dev/null 2>&1 && sha256sum "/__mvp_delta_fixture__/tmux") || shasum -a 256 "/__mvp_delta_fixture__/tmux"
hash_status=$?
printf 'HASH_COMMAND_STATUS=%s\n' "$hash_status"
test "$hash_status" -eq 127 || exit 91
git() { printf 'fixture: git failed\n'; return 7; }
LANG=C git --no-pager status --porcelain=v2 --branch 2>&1 | head -c 200000
pipeline_status=$?
printf 'GIT_PIPELINE_STATUS=%s\n' "$pipeline_status"
test "$pipeline_status" -eq 0 || exit 92
(cd '/__mvp_delta_fixture_missing_cwd__' 2>&1 && LANG=C git --no-pager status --porcelain=v2 --branch 2>&1 | head -c 200000)
missing_cwd_status=$?
printf 'MISSING_CWD_COMMAND_STATUS=%s\n' "$missing_cwd_status"
test "$missing_cwd_status" -ne 0 || exit 93
tmux() { printf 'MOCK_TMUX_ARGC=%s TARGET=%s\n' "$#" "$3"; return 1; }
if command -v tmux >/dev/null 2>&1; then tmux kill-session -t 'qa-close-fixture' 2>/dev/null; elif [ -x "/__mvp_delta_fixture__/tmux" ]; then "/__mvp_delta_fixture__/tmux" kill-session -t 'qa-close-fixture' 2>/dev/null; fi
missing_target_status=$?
printf 'MISSING_TARGET_COMMAND_STATUS=%s\n' "$missing_target_status"
test "$missing_target_status" -eq 1 || exit 94
printf 'ALL_SHELL_STATUS_PROBES_MATCH=1\n'
```

Captured stdout:

```text
HASH_COMMAND_STATUS=127
fixture: git failed
GIT_PIPELINE_STATUS=0
/usr/bin/bash: line 13: cd: /__mvp_delta_fixture_missing_cwd__: No such file or directory
MISSING_CWD_COMMAND_STATUS=1
MOCK_TMUX_ARGC=3 TARGET=qa-close-fixture
MISSING_TARGET_COMMAND_STATUS=1
ALL_SHELL_STATUS_PROBES_MATCH=1
```

Captured stderr: `sha256sum: unavailable fixture` and `shasum: unavailable fixture`. Exit **0**, `timedOut: false`. These results prove the shell statuses only. Cleanup bypass and old/new result types are source-derived.

## Other checks and limitations

- `git diff --check -- src-tauri/src/state.rs src-tauri/src/state_close_tests.rs src-tauri/src/session/mod.rs src-tauri/src/session/local_session.rs src-tauri/src/session/ssh_session.rs src-tauri/src/session/ssh_close_tests.rs src-tauri/src/remote/command_runner.rs src-tauri/src/remote/reaper.rs src-tauri/src/ssh/close_tests.rs src-tauri/src/ssh/test_fixture.rs`: exit **0**, no whitespace errors, CRLF warnings only.
- `git diff --stat -- src-tauri/src/tmux/provisioner.rs src-tauri/src/remote/git.rs src-tauri/src/fsops/mod.rs src-tauri/src/fsops/local.rs src-tauri/src/fsops/wsl.rs`: empty output, confirming these caller contracts were not adjusted alongside the runner change.
- No new Cargo/toolchain search or install after root confirmed missing Cargo/MSVC/SDK. Cargo baseline, RED/GREEN tests, compile, Rust fixture execution, Windows native PID/ConPTY, real SSH/tmux, and macOS native are **UNEXECUTED**. No false exit-0 value is assigned to them.
- Read-only attempts to open the pinned russh 0.61.2 published source failed in the web tool. The library's internal peer-ack/drop behavior is not independently established here.

## Adversarial coverage

| Class | Actual evidence or missing proof |
| --- | --- |
| Malformed input | Existing runner no-status branch and fixture inspected. Missing cwd shell form produced status 1. Rust malformed-event/credential execution UNEXECUTED. |
| Prompt injection | No prompt consumer or new parser is in this delta. Probe arguments are fixed fixture literals; no fetched text is executed. Existing single-quote builders were preserved. |
| Cancel/resume | Registry and watch cancellation paths plus explicitly polled tests traced; runtime UNEXECUTED. |
| Stale state | Source hashes captured for the exact shared snapshot; cached error is distinguished from a new successful teardown. New checked API is not covered by this snapshot. |
| Dirty worktree | Scoped status/diff and 17 hashes preserve concurrent owners; zero product edits by reviewer. |
| Hung commands | Shell probe bounded to 20 seconds and exited normally. Global close deadline not asserted; Rust hung-close proof UNEXECUTED. |
| Flaky tests | Test synchronization inspected; no Rust repetitions could run, so no repeatability pass claimed. |
| Misleading success | Status-127 hash failure and status-0 Git pipeline distinguished; command acceptance and stored watch result not promoted to native success. |
| Repeated interruptions | Authored test drops three resumed waiters; inspected but UNEXECUTED. No live close was interrupted in this review. |

## Cleanup receipt

All spawned read/probe processes exited. Shell functions disappeared with their process. No native process, PTY, SSH connection, tmux session, browser, listener, package install, temp directory, toolchain, or user catalog was created. Retained artifacts are this report, `01-backend-delta-snapshot.json`, and `01-backend-delta-repair-snapshot.json`. No global orchestration state or product edits were made. No commit/push/PR/merge/deployment occurred.

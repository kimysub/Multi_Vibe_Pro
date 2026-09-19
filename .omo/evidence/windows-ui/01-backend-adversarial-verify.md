# Task 1 backend independent adversarial verification

Verdict: **needs-fix**. Confidence: **0.98** for the source-level blocking findings. Native/runtime gate: **needs-human-review**; no Rust or native pass is claimed.

Reviewer context: delegated leaf reviewer, source thread 01a0b75e-08fc-7532-b277-919d6e2f4644. No product edits, no further delegation, and no plan/ledger mutations.
Workspace: C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro
Observed HEAD: 73d357f7f8b51a0946130c3545c334f18e07015f
Snapshot timestamp captured by the verifier: 2026-09-19T02:20:37.056Z.
This review covers the uncommitted source hashes below, not HEAD contents alone.

## Blocking findings

### F1 — P1: remote reap still reports command failure as success

Requirement violated: explicit reap must await observed completion and surface actual errors.

At src-tauri/src/remote/reaper.rs:16, reap maps every successful runner return to Ok(()). Its concrete dependency src-tauri/src/remote/command_runner.rs:108 explicitly discards ChannelMsg::ExitStatus; line 109 also treats channel disappearance as normal completion, line 115 discards channel.close failure, and line 118 returns Ok(output). Thus a remote tmux command that returns a nonzero status still produces successful reap. Waiting for this runner does not repair that loss of information. The runner behavior predates the patch, but it blocks the new reaper contract.

Partial runtime evidence: the exact system-tmux shell branch from launcher.rs was executed with a memory-only tmux function returning 7. The observed shell status was 7, proving the launcher preserves that nonzero status. The Rust path that discards it was inspected, not executed. No real tmux or SSH resource was used.

Required repair: provide an exit-status-aware execution result for explicit reap, preserve idempotent missing-session handling deliberately, and propagate transport/channel failures. Preserve other runner callers' intended nonzero-status semantics. Add a real in-process SSH fixture case returning nonzero status and a transport-close-without-status case. Do not infer success from EOF alone.
The implementation evidence 01-backend-close.md:9 claims command errors are propagated; that claim is contradicted by the current runner.

### F2 — P1: an SSH close error becomes success on retry

Requirement violated: failure is observable and retained for a real retry; dead owner is not proof of successful teardown.

In session/ssh_session.rs:261-271, the owner sends Err when channel.close fails, emits Closed, and exits, destroying rx. At lines 294-295, a subsequent SshSession::close returns Ok when enqueue fails. AppState then treats that synthetic success as completion and removes the retained entry (state.rs:113-116). No new close operation or successful completion observation occurs on that retry.

There is also a related queued-close race: the channel EOF/Close arm (ssh_session.rs:235) may exit the loop while Cmd::Close is queued, so no close_reply is selected; the queued reply is dropped and the caller gets "without acknowledging close". A later retry again takes the unconditional Ok path. Direct concurrent callers can meet the same dropped-reply path. These are source control-flow findings, not reproduced Rust runtime results.

Required repair: store and share an owner terminal result independent of individual Cmd replies, distinguish observed successful closure from owner/transport failure, and keep a retry-capable owner/resource or honestly retain the terminal failure. Drain/resolve pending close waiters against the actual terminal result. Add error-then-retry, natural-exit versus queued-close, and concurrent-close fixture tests.

### F3 — verification blocker: required runtime proof is absent

Fresh bounded command discovery returned {"cargoAvailable":false,"rustcAvailable":false}. No recursive toolchain search was performed by this reviewer.

The authored tests are not executed baseline, RED, GREEN, or native evidence. No compiled backend or two-local-PTY/PID scenario was demonstrated. A search for src-tauri/tests and src-tauri/examples returned missing directories (rg exit 2); this is a bounded harness-location observation, not proof that all possible binaries are absent.

The no-toolchain portion alone yields needs-human-review, not product failure. F1 and F2 independently require code fixes. Task 1 must remain incomplete.

## Additional review observations

- state.rs:112 drops the spawned close task's JoinHandle. If a Session::close implementation panics, the sender drops and callers see "close result unavailable", but the entry stays Closing(receiver) forever. Further calls subscribe to the already-closed watch rather than retrying. This is a source-derived fault-injection case; no actual adapter panic was observed. Add supervised task failure recovery if panic/error completion is part of the guarantee.
- state.rs:278-284 spawns the resumed test caller then releases the teardown gate without waiting for that caller to subscribe. is_finished()==false can merely mean "not scheduled". This does not deterministically prove resubscription before completion and can admit a scheduler-dependent failure. Add a barrier/explicit poll to establish the intended order, and bound awaits so regressions fail rather than hang.
- The local kill/wait path is visibly isolated inside spawn_blocking and propagates both operations. kill_sent retains progress after successful kill. No fault-injecting local Child adapter test covers kill failure, wait failure/retry, or already-exited child behavior; no actual local PID/reader EOF result exists.
- SSH oneshot acknowledgement is sent after channel.close().await, before the owner finishes its sink/drop path. No peer-close event is awaited in that explicit branch. Whether the russh close API itself guarantees wire/peer completion was not established here; a primary-source documentation fetch was inaccessible. This is an unresolved boundary, not an asserted library-runtime finding.
- Existing Unix $SHELL fallback and portable-pty selection remain present. No added unguarded Windows API was found. Native macOS preservation is unverified.
- Backend source has no new Quit reaper hook; explicit reap remains wired to the IPC command. Actual app Quit/detach behavior was not run.

## Executed checks and captured observables

All artifacts for this review are embedded in this report. No separate empty or implied log is cited.

| Scenario | Exact invocation or tool input | Result / binary observable | Exit |
|---|---|---|---|
| Cargo availability | PowerShell: $found = @(Get-Command cargo,rustc -ErrorAction SilentlyContinue); [pscustomobject]@{cargoAvailable=[bool]($found \| Where-Object Name -Like 'cargo*');rustcAvailable=[bool]($found \| Where-Object Name -Like 'rustc*')} \| ConvertTo-Json -Compress | {"cargoAvailable":false,"rustcAvailable":false} | PowerShell 0; no Rust process launched |
| Scoped whitespace | git diff --check -- src-tauri/src/session/mod.rs src-tauri/src/session/local_session.rs src-tauri/src/session/ssh_session.rs src-tauri/src/state.rs src-tauri/src/commands.rs src-tauri/src/remote/reaper.rs src-tauri/src/ssh/tests.rs | stdout empty; stderr only LF/CRLF warnings | 0 |
| SHA | git rev-parse HEAD | 73d357f7f8b51a0946130c3545c334f18e07015f | 0 |
| Shared dirty worktree | git status --porcelain | 48 entries at capture; catalog/frontend/QA changes present and untouched | 0 |
| IPC signature | rg -n 'pub async fn close\(\|pub async fn reap_session\(' src-tauri/src/commands.rs (actual regex uses alternation without escaping the vertical bar) | lines 160 and 183: Result<(), String> | 0 |
| Trait/caller audit | rg -n 'impl Session for\|session(_[ab])?\.close\(\)\.await' src-tauri/src (actual regex uses alternation without escaping the vertical bar) | local/SSH/fake implementations; registry maps Result; all listed SSH/local test calls now expect Result | 0 |
| Unix/PTTY selection | rg -n 'SHELL\|native_pty_system' src-tauri/src/session/mod.rs src-tauri/src/session/local_session.rs (actual regex uses alternation without escaping the vertical bar) | mod.rs:59 uses SHELL and /bin/sh; local_session.rs:69 uses native_pty_system | 0 |
| Platform API additions | git diff -- scoped files; JavaScript filters added lines for windows::, winapi, TerminateProcess, OpenProcess | 0 matching added lines | git 0 |
| Harness locations | rg --files src-tauri/tests src-tauri/examples | both directories absent | 2, diagnostic only |
| Shell failure and quoting | Exact Git Bash script below | status 7 propagated; hostile id remains one third argument | 0 overall |

### Exact shell probe

This copies the source's emitted POSIX shell form and quoting idiom; it does not execute the Rust builder. Function shadowing guarantees real tmux is never invoked. All state stays in the child shell.

~~~bash
tmux() { printf 'FAKE_TMUX_ARGS=%s|%s|%s\n' "$1" "$2" "$3"; return 7; }
if command -v tmux >/dev/null 2>&1; then tmux kill-session -t 'qa-backend-verifier' 2>/dev/null; elif [ -x "$HOME/.local/terminalapp/bin/tmux" ]; then "$HOME/.local/terminalapp/bin/tmux" kill-session -t 'qa-backend-verifier' 2>/dev/null; fi
observed_status=$?
printf 'REAP_SHELL_STATUS=%s\n' "$observed_status"
test "$observed_status" -eq 7 || exit 91
tmux() {
  test "$#" -eq 3 && test "$1" = kill-session && test "$2" = -t && test "$3" = "qa'; printf INJECTED; #" || return 92
  printf 'QUOTED_ID_ARGV_MATCH=1\n'
}
if command -v tmux >/dev/null 2>&1; then tmux kill-session -t 'qa'\''; printf INJECTED; #' 2>/dev/null; elif [ -x "$HOME/.local/terminalapp/bin/tmux" ]; then "$HOME/.local/terminalapp/bin/tmux" kill-session -t 'qa'\''; printf INJECTED; #' 2>/dev/null; fi
~~~

Captured stdout:

~~~text
FAKE_TMUX_ARGS=kill-session|-t|qa-backend-verifier
REAP_SHELL_STATUS=7
QUOTED_ID_ARGV_MATCH=1
~~~

Captured stderr: empty. exitCode: 0. timedOut: false.
The return-7 check distinguishes a shell failure from success; the Rust runner's handling remains source-only.

## Unexecuted automated and native scenarios

The following invocations were NOT launched because Cargo was unavailable. Exit codes: none, not zero and not 101.

1. cargo test --manifest-path src-tauri/Cargo.toml state::tests::close_shares_failure_then_retains_session_for_retry
2. cargo test --manifest-path src-tauri/Cargo.toml state::tests::close_resumes_in_progress_attempt_after_caller_is_cancelled
3. cargo test --manifest-path src-tauri/Cargo.toml session::ssh_session::tests::close_waits_for_owner_acknowledgement_and_surfaces_error
4. cargo test --manifest-path src-tauri/Cargo.toml
5. Native Windows two-PTY scenario: backend spawn two test shells; write unique markers; resize; close one; query only the recorded owned PID; write again to sibling; close sibling. Required binary observable: first PID absent and survivor marker observed. **UNEXECUTED**, no runnable exact backend harness invocation was established.
6. Actual SSH/tmux reaping, sibling survival, disconnect and Quit persistence: **UNEXECUTED**.
7. macOS native shell/PID/EOF and WKWebView: **UNEXECUTED**.

No browser/synthetic test is substituted for any native result.

## Nine adversarial classes

| Class | Executed probe or source observation | Conclusion |
|---|---|---|
| malformed input | commands.rs:186-188 propagates private-key import Err; malformed PEM was not sent to a running IPC | source path present; runtime unavailable |
| prompt injection / command injection | memory-only Git Bash probe passes hostile quoted id unchanged as exactly one argv element; no LLM/prompt consumer in scope | shell partial probe passed; Rust builder and remote tmux semantics unexecuted |
| cancel/resume | registry has an owned spawned attempt, but resubscription test lacks a scheduling barrier | source review only; runtime unavailable |
| stale state | F2 failure -> dead owner -> retry Ok -> registry removal traced in source; seven source hashes stable across review | needs-fix; source-derived |
| dirty worktree | git status exit 0, 48 entries; initial/final backend hashes equal | checked; concurrent unrelated work preserved |
| hung/long commands | spawn_blocking contains kill/wait; remote runner has a timeout; adapter waits/tests have no general timeout | no native hang probe; unresolved |
| flaky tests | source audit of resumed caller scheduling and unbounded gates | scheduling weakness identified; no repeated Rust execution |
| misleading success | real shell returned 7; runner source drops ExitStatus and returns Ok; SSH enqueue failure returns Ok | F1/F2 need repair |
| repeated interruptions | single abort case authored; no repeated-interruption run; panicked owned task can retain Closing permanently | runtime unavailable; source recovery gap |

## Source snapshot hashes (SHA-256)

These hashes were captured before writing this report and matched the earlier review snapshot:

~~~text
aff164319e05460a2823c9975b37ea1b71b716128c1bce0b2baacc1349a90915 src-tauri/src/session/mod.rs
c6a410b2a4f14259f59729ccb15be0bb5dc702c363cd5f25320157dc2341b721 src-tauri/src/session/local_session.rs
6fd8fbfc6af67e0afadb3739b32e9275c1acbe601083baab2ba5bef7d612a3a1 src-tauri/src/session/ssh_session.rs
d25dda137895c3b8416f14de1b81a532643679fb981dd78c60d7fde0d934b33a src-tauri/src/state.rs
55b59f41faebd3dfaf2f56a73b6b31b82662d3743f0b2fe8346592cecbac5993 src-tauri/src/commands.rs
f40c2676d745435d4adc896e27b7525c7e688fb0c2ce3c21ba34c63a99645088 src-tauri/src/remote/reaper.rs
ddc98257f2217c188c6e6a5f9d95c4f6ec7431d9c45a91f6b0d57e19eff68d73 src-tauri/src/ssh/tests.rs
~~~

## Cleanup receipt

The verifier created only this report. All commands completed; the Git Bash probe exited 0 and its functions/variables vanished with that process. No PTYs, backend processes, SSH connections, real tmux sessions, test directories, listening ports, or user data were created or accessed. No product code, catalog, frontend, plan, or ledger was edited. No commit/push/PR/merge/deployment occurred.

## AdversarialVerify

~~~json
{
  "AdversarialVerify": {
    "verdict": "needs-fix",
    "confidence": 0.98,
    "findings": [
      "F1: explicit reap ignores remote ExitStatus through RemoteCommandRunner and can report command failure as success.",
      "F2: SSH close failure followed by owner exit becomes Ok on retry solely because enqueue fails; the registry then removes the failed entry.",
      "F3: baseline/red/green/full Rust tests and native Windows/SSH/macOS proof are unavailable; native gate remains needs-human-review."
    ],
    "evidence": [".omo/evidence/windows-ui/01-backend-adversarial-verify.md"],
    "cleanup": "Only verifier report created; all bounded child commands exited; no owned runtime resources remain."
  }
}
~~~


# Backend repair delta: independent verification

Captured check timestamp: 2026-09-19T02:49:30.200Z.
Workspace: C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro.
Original review: 01-backend-adversarial-verify.md.

**Source-delta verdict: confirmed.**
**Overall/runtime verdict: needs-human-review.**
Confidence in source-delta assessment: 0.97.

The original findings were valid at the original snapshot; their repair is now confirmed by source inspection. This is not an executed Rust test, compile pass, native pass, or approval to mark task 1 fully complete. Cargo/native remain unavailable under the assignment's environment constraint.

## Original findings

| Finding | Source-delta verdict | Direct evidence and remaining boundary |
|---|---|---|
| F1: nonzero/missing remote exit status was discarded | confirmed repaired | command_runner.rs:99-121 records ExitStatus, ignores EOF as a completion receipt, waits for peer Close, returns Ok only for Some(0), and errors for nonzero/missing status. reaper.rs:16 awaits and returns that result. |
| F1: transport disappearance and channel completion errors were hidden | confirmed repaired | command_runner.rs:111-112 distinguishes peer Close from None; transport disappearance is an error. The old discarded final channel.close result is gone; success requires a received peer Close. The outer 20-second timeout remains. Actual network behavior is unexecuted. |
| F2: dead SSH command owner fabricated success on retry | confirmed repaired | ssh_session.rs:139-148 creates/stores a durable watch result; owner publishes drive's result after drive returns. close at :302-315 observes that result even if send fails or the queue is full. Send failure never creates Ok. Missing owner result returns Err. Terminal failure remains failure across retries. |
| F2: EOF/peer close racing a queued close lost its individual reply | confirmed repaired | drive waits for peer Close or records transport failure; all callers observe the same completion watch rather than individual oneshot replies. EOF no longer ends drive. Explicit close_channel at :269-281 sends close and waits for peer Close with a bound. |
| Adapter panic left AppState stuck Closing | confirmed repaired | state.rs:117-129 supervises an inner spawned adapter task, converts JoinError to Err, resets failure to Idle, retains the registry entry, and publishes the result. Successful closure alone removes the entry. lock_recover avoids newly introduced mutex poisoning panics in this path. |
| Cancellation test assumed the resumed task had subscribed | confirmed repaired | state_close_tests.rs:28-32 polls the future directly and asserts Pending. The cancellation test at :102-122 drops the original pending future, polls/drops three pending replacements, and polls the final resumed future before releasing the adapter gate. Bounds guard asynchronous waits. |

The retained SSH error is not automatic reconnect/recovery: retries honestly repeat a terminal error and the registry keeps the session. The delta does not claim reconstruction of a lost transport.

## Test source review (all UNEXECUTED)

- state_close_tests.rs covers concurrent callers sharing one failure, registry retention and retry, removal/idempotence after success, three interrupted waiters, and adapter panic followed by retry.
- session/ssh_close_tests.rs covers delayed completion, concurrent/repeated failure, natural completion with close still queued, owner loss without a result, and cancelled waiter/full command queue.
- ssh/close_tests.rs covers status zero after EOF, nonzero status with trailing output, missing status, reaper error propagation, and invalid fixture credentials.
- test_fixture.rs emits nonzero status before output, or zero status after EOF, based on its configured exec_status. The sole Authorized constructor in ssh/tests.rs initializes Some(0); the new child test module imports through the parent and overrides status deliberately.
- Existing local/SSH Session implementations and inspected callers consume the new Result contract. These observations establish structural consistency only.
- No dedicated transport-loss fixture execution, Rust test invocation, Windows PID scenario, real SSH/tmux scenario, or macOS scenario ran in this review. No test output or exit code is invented.

Required future commands, currently UNEXECUTED (no child exit codes):

~~~text
cargo test --manifest-path src-tauri/Cargo.toml state::tests::
cargo test --manifest-path src-tauri/Cargo.toml session::ssh_session::tests::
cargo test --manifest-path src-tauri/Cargo.toml ssh::tests::close_tests::
cargo test --manifest-path src-tauri/Cargo.toml
~~~

Native gate still requires two backend-created test PTYs: write/resize, close one, prove only its owned PID exits, prove sibling output continues, and clean both. SSH/tmux and macOS require their actual environments. Browser or shell-template evidence is not substituted.

## Independently executed checks

All commands ran within the assigned worktree. Their observables are captured here.

### Scoped diff

~~~text
git diff --check -- src-tauri/src/remote/command_runner.rs src-tauri/src/session/ssh_session.rs src-tauri/src/state.rs src-tauri/src/ssh/test_fixture.rs src-tauri/src/ssh/tests.rs src-tauri/src/session/ssh_close_tests.rs src-tauri/src/ssh/close_tests.rs src-tauri/src/state_close_tests.rs src-tauri/src/commands.rs
~~~

Exit 0; stdout empty. Stderr contained only LF/CRLF conversion warnings.
Because git diff does not cover untracked file contents, the three new test modules were independently read and scanned for trailing whitespace; each returned an empty offending-line list. This is not rustfmt or compiler validation.

### Result callers

~~~text
rg -n 'impl Session for|session(_[ab])?\.close\(\)\.await' src-tauri/src
~~~

Exit 0; stderr empty. Observed implementations: LocalSession, SshSession, GatedRetrySession.
Observed production result handler: state.rs:119 awaits and matches the spawned adapter result.
Observed existing test result consumers: local_session.rs:243 and ssh/tests.rs:339,401,402,529,538,722,761,861,951 each use expect.
The newly added test modules were read directly; expected successes/errors are asserted rather than discarded.

### Fixture wiring

~~~text
rg -n 'Authorized \{|exec_status|close_tests|run\(&' src-tauri/src/ssh src-tauri/src/remote
~~~

Exit 0; stderr empty. The new test module is declared at ssh/tests.rs:25-26, exec_status is set in the fixture constructor at :63, and overridden in ssh/close_tests.rs:7. The status emit branches are at test_fixture.rs:245 and :251.

### commands.rs and catalog ownership

The entire current commands.rs SHA-256 equals the independently captured original-review hash:

~~~text
previous: 55b59f41faebd3dfaf2f56a73b6b31b82662d3743f0b2fe8346592cecbac5993
current:  55b59f41faebd3dfaf2f56a73b6b31b82662d3743f0b2fe8346592cecbac5993
unchanged: true
~~~

Thus the repair delta changed neither its close/reap code nor its catalog sections relative to that snapshot. This does not erase the earlier catalog owner's legitimate changes already present in that snapshot.

### Artifact integrity and freshness

Files were read directly. Nonempty byte sizes:

| Artifact | Bytes | Validation |
|---|---:|---|
| 01-backend-close.md | 16103 | nonempty; explicitly records prior rejection and runtime UNEXECUTED |
| 01-backend-fix-debug.md | 8173 | nonempty; describes repair, tests, and unexecuted boundaries |
| 01-backend-fix-static.json | 4698 | JSON.parse succeeds; 2 check records and 8 source records |

For every source record in 01-backend-fix-static.json, an independent filesystem read and SHA-256 computation matched the recorded hash and byte size:

| Source | Current bytes | Hash matches artifact |
|---|---:|---|
| remote/command_runner.rs | 5029 | true |
| session/ssh_session.rs | 14361 | true |
| state.rs | 5822 | true |
| ssh/test_fixture.rs | 10727 | true |
| ssh/tests.rs | 35061 | true |
| session/ssh_close_tests.rs | 2754 | true |
| ssh/close_tests.rs | 2413 | true |
| state_close_tests.rs | 4616 | true |

These are independent source freshness checks; the artifact's claimed shell-probe run was not rerun or counted as new runtime verification.

## Scope and residual risk

No new source-level blocker was found in the requested repair delta. Shared RemoteCommandRunner semantics now reject nonzero/missing status for all consumers, so full Rust and real SSH regression checks remain necessary for Git/provisioner/file operations as well as reaping. Missing-target tmux failures are surfaced honestly rather than guessed to be successful idempotent reap.

The original native and local kill/wait test gaps remain. A source-confirmed fix does not satisfy PIN/RED/GREEN/SURFACE evidence or the mandatory Windows/macOS native gates. No plan checkbox was changed.

## Cleanup

Only this verifier report was written. No product, catalog, frontend, other evidence, plan, or ledger was edited. All read-only child commands completed. No native backend, PTY, owned PID, SSH fixture, port, catalog, temporary repository, or test resource was created. No process cleanup remains; no Git mutation or deployment occurred.

## AdversarialVerify

~~~json
{
  "AdversarialVerify": {
    "verdict": "needs-human-review",
    "source_delta_verdict": "confirmed",
    "confidence": 0.97,
    "findings": {
      "F1_exit_status_and_transport": "repaired in source; Rust execution unavailable",
      "F2_durable_ssh_completion": "repaired in source; native execution unavailable",
      "adapter_panic_supervision": "repaired in source; bounded test authored",
      "cancellation_barrier": "explicit Pending polling replaces scheduler assumption"
    },
    "checks": {
      "scoped_diff_exit": 0,
      "caller_audit_exit": 0,
      "fixture_wiring_exit": 0,
      "commands_rs_unchanged": true,
      "artifact_json_valid": true,
      "artifact_source_hashes_matched": 8
    },
    "artifact": ".omo/evidence/windows-ui/01-backend-delta-verify.md",
    "cleanup": "Report only; no product edits or owned runtime resources."
  }
}
~~~


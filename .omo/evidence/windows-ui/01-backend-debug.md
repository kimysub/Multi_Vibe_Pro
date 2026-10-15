# Backend session closure debug journal

Started: 2026-09-19 (date only; exact start not recorded)
Goal: Make local and SSH session close/reap report observed completion, preserve retryable failures, and isolate blocking local teardown.

## Environment snapshot

- Runtime: Rust/Tauri; `cargo` and `rustc` are not on the current PowerShell `PATH` yet.
- Entry: `cargo test --manifest-path src-tauri/Cargo.toml` once the installed toolchain is resolved.
- Git HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f`; baseline tracked tree clean; shared untracked `.omo/boulder.json` and `.omo/start-work/` preserved.
- Plan ancestor check: `362f2e2406619973e7b153cad297d22dd5d57a1d` is an ancestor (exit 0).
- References read: programming `SKILL.md`, Rust `README.md`, `async-tokio.md`, `concurrency.md`; debugging `SKILL.md`, Rust runtime, setup, investigation, fix, QA, cleanup, partial-runtime-evidence.

## Hypotheses

1. [SOURCE-ONLY; EXECUTED RED TEST UNAVAILABLE] Registry loss can make close failures non-retryable: `commands::close` removes before awaiting close. Distinguishing evidence: a fake session whose first close errors must remain registered and succeed on retry. If true, fix is: retained entry.
2. [SOURCE-ONLY; EXECUTED RED TEST UNAVAILABLE] Concurrent close calls can report early because there is no in-progress result sharing. Distinguishing evidence: two close calls against a gated fake must observe one adapter invocation and the same completion. If true, fix is: shared attempt.
3. [SOURCE-ONLY; EXECUTED RED TEST UNAVAILABLE] Local teardown blocks Tokio and masks `kill`/`wait` failures. Distinguishing evidence: adapter close error must reach caller, and the blocking operation must execute through a blocking worker. If true, fix is: spawn blocking.
4. [SOURCE-ONLY; EXECUTED RED TEST UNAVAILABLE] SSH close and tmux reap report queue acceptance as success while actual channel/runner errors are discarded. Distinguishing evidence: close acknowledgement and reap runner errors must reach the command result. If true, fix is: awaited acknowledgement.

## Artifacts to clean

- Test-owned local PTY processes: closed by RAII/test cleanup; record PID receipts in final evidence.

## Findings

- Baseline source observation: `commands.rs:161` removes the session before `session.close().await`.
- Baseline source observation: `local_session.rs:159-162` runs `kill` and `wait` inline and discards both results.
- Baseline source observation: `ssh_session.rs:276-278` returns after mpsc enqueue, with no completion acknowledgement.
- Baseline source observation: `remote/reaper.rs:20-27` detaches a task and discards runner failure.

## Final fix

- `Session::close` now returns an observed `anyhow::Result<()>`.
- `AppState::close` owns one close attempt, shares its result, retains failures, removes successes, and survives caller cancellation.
- Local PTY kill/wait runs in `spawn_blocking`; kill progress is retained so a wait failure retries at wait.
- SSH close waits for the owning task's channel-close acknowledgement; explicit tmux reap awaits and propagates runner errors.
- Rust execution remained unavailable because no Cargo/Rust toolchain was installed or discoverable on this host.

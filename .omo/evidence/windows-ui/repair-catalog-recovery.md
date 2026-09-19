# S1 catalog interrupted-replacement recovery repair

## Scope and baseline

- Workspace: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro` only; detached HEAD `73d357f7f8b51a0946130c3545c334f18e07015f`.
- Authorized product scope: `src-tauri/src/catalog/storage.rs` and `storage_tests.rs`; `mod.rs` was inspected but does not require a change.
- Native Rust/MSVC/Windows SDK execution is unavailable by established task constraint. No toolchain search/install or runtime-pass claim is made.
- No real catalog, session, SSH target, or user profile is used. Test fixtures are process-unique temporary directories.
- Baseline SHA-256: `storage.rs` `5477bb1d27c9d9b4ac473a9b238fdc700a613a1c7ef9aa95113f68a90b2a6ed8`; `storage_tests.rs` `5d5c1e38ba8f4c8b9eeda831e89ca3fac6917bd6f42023e4ec743990b3292059`; `mod.rs` `901b847b2e174954bbb6b98e1cf3e6e6715dc4fb2e2ed003b1d9b64443e4aebe`.

## Pre-edit concrete trace

The reviewed S1 report identifies the sequence at `storage.rs:15/21/73/124-125/138`:

1. `load:15` calls `restore_interrupted_replace` and ignores whether restoration succeeds.
2. `restore_interrupted_replace:138` discards the `rename` result, so a transient restore failure is silent.
3. `load:21` sees the still-missing primary and returns `Missing`, which permits automatic persistence.
4. `preserve_existing_catalog:73` sees no primary and returns `Ok(None)` without inspecting the unresolved `.replace-backup`.
5. Windows replacement `:124-125` removes that backup after installing ordinary-save bytes, deleting the only original catalog.

## Hypotheses and baseline characterization

- H1 confirmed by source trace: discarded restore errors cause incorrect `Missing` classification. Distinguishing observable: `load` has no branch on the restore result.
- H2 confirmed by source trace: ordinary save has no unresolved-backup guard. Distinguishing observable: `preserve_existing_catalog` returns `Ok(None)` on missing primary before considering `.replace-backup`.
- H3 confirmed by source trace: the Windows cleanup cannot distinguish a newly staged backup from a pre-existing unresolved backup. Distinguishing observable: cleanup removes any backup that exists after install.

The required failing-first regression is authored before production edits. Its scenario is: an existing `.replace-backup` with a missing primary; injected restore failure; automatic save rejection with byte-for-byte backup preservation; then fault clearance and explicitly authorized recovery that reports a preserved path containing the original bytes.

## Verification ledger

### Failing-first reproduction

- Scenario: authored Rust regression exists while production still discards restoration errors and bypasses unresolved backup state.
- Invocation: bounded PowerShell source-contract probe over `storage.rs` and `storage_tests.rs`.
- Exit code: `1` (expected red).
- Binary observables: `REGRESSION_TEST_AUTHORED=True`; `INJECTION_SEAM_PRESENT=False`; `RESTORE_ERROR_DISCARDED=True`; `MISSING_PRIMARY_BYPASSES_BACKUP=True`; `RED_RESULT=EXPECTED_FAILURE`.
- Captured artifact: this file, pre-edit trace and this ledger.

### Implemented contract

- `load` delegates through a narrow injected restore function. Any failed backup restoration returns `RecoveryRequired { reason: Unreadable }` instead of falling through to `Missing`.
- `save(..., false)` checks unresolved replacement state before reading the primary and rejects the automatic save.
- `save(..., true)` restores an unresolved backup to the primary first, then the existing recovery-preservation path copies the exact bytes to a unique reported backup before replacement. This applies to valid and malformed JSON alike.
- Windows replacement records whether it staged the backup itself. It deletes only that owned stage; a pre-existing unresolved backup is rejected and never consumed by cleanup. Rollback restoration errors are propagated.
- `mod.rs` did not require a change and its hash remained identical.

### Authored Rust regressions

- Scenario A: valid JSON exists only at `.replace-backup`; injected restoration returns `PermissionDenied`; load is recovery-required; ordinary save fails; original bytes remain exact; explicit recovery restores, preserves, reports, and replaces.
- Invocation when a Rust/MSVC SDK host is available: `cargo test --manifest-path src-tauri/Cargo.toml failed_interrupted_restore_blocks_automatic_save_and_authorized_recovery_preserves_original`.
- Binary observable required at runtime: test exit `0` and exact-byte assertions pass. Runtime was not executed on this host.
- Scenario B: the same injected failure is followed by a fresh load after obstruction clearance; the load returns `Loaded` with `sidebar_width == Some(321)`, the primary bytes exactly match the original, and `.replace-backup` is absent.
- Invocation when available: `cargo test --manifest-path src-tauri/Cargo.toml fresh_load_after_failed_restore_restores_valid_catalog_state`.
- Binary observable required at runtime: test exit `0` and state/byte assertions pass. Runtime was not executed on this host.
- Existing normal corrupt, unreadable-path, and latest atomic replacement Rust tests remain in `storage_tests.rs`. Existing frontend latest/concurrent tests remain at `tests/catalogStore.test.ts:414,460,505`; they were not edited or rerun in this lane.

### Structural green verification

- Scenario: verify every repair invariant and retained regression by independent source predicates.
- Invocation: bounded PowerShell contract probe over the two scoped Rust files.
- Exit code: `0`.
- Binary observables: all `True` for restore-failure classification, save-guard ordering, explicit restore-before-preserve, restore error propagation, owned-stage-only cleanup, rollback error propagation, valid-original fault injection, unresolved-backup byte/report assertions, fresh-load valid-state restoration, and retained legacy tests; `TRAILING_WHITESPACE_COUNT=0`; `GREEN_RESULT=PASS`.
- Captured artifact: this file.

### Nine adversarial classes

- Invocation: bounded PowerShell adversarial predicate probe over the two scoped Rust files after the final test split.
- Exit code: `0`; final observable `ADVERSARIAL_RESULT=PASS`.
- `malformed_input=True`: retained corrupt-catalog recovery test and explicit `Corrupt` load classification.
- `prompt_injection=True`: scoped files contain no prompt, shell-command, or dynamic-evaluation surface.
- `cancel_resume=True`: injected interruption followed by explicit retry and by independent fresh-load resume paths.
- `stale_state=True`: explicit stale in-memory recovery action preserves and reports the valid recovered original.
- `dirty_worktree=True`: exact assigned HEAD matched; all checks were path-scoped and no unrelated changes were reverted.
- `hung_commands=True`: scoped implementation/tests contain no process launch, sleep, or unbounded loop; every verification command completed in the foreground.
- `flaky_tests=True`: fixtures are process-ID plus atomic-counter unique and contain no timing waits.
- `misleading_success=True`: restoration `Result` is propagated/classified; the former ignored rename is absent; probe exit codes were consumed.
- `repeated_interruptions=True`: both-exist state is recovery-required, replacement rejects unresolved backup, and cleanup is conditional on an owned stage.
- Captured artifact: this file.

### Hashes, scope, and cleanup

- Final SHA-256: `storage.rs` `f288486d2930e01e9e5ecaeae2d3c0082e856d8838f0af6d70466c70b7c546e8`; `storage_tests.rs` `4b7bd3cf44b37e8151117b2f5595a2b686338ab9561c54d0381fe1c3df22dd47`; unchanged `mod.rs` `901b847b2e174954bbb6b98e1cf3e6e6715dc4fb2e2ed003b1d9b64443e4aebe`.
- Pure LOC: `storage.rs=180`, `storage_tests.rs=162`, `mod.rs=249`.
- Diff/cleanup invocation: path-scoped hash, LOC, debug-marker, status, and `git diff --check` probe.
- Exit code: `0`; `DEBUG_ARTIFACT_MATCHES=0`. Storage source/test and this report are untracked shared-worktree files; `mod.rs` remains modified by other work but its before/after hash is identical in this lane.
- No temporary fixture was created because native tests could not execute. No background process, port, real catalog, session, credential, user profile, or original-repository path was touched. No commit, push, PR, merge, deployment, toolchain install, or `.omo` root-state/plan edit occurred.

## Manual/native QA and residual risk

Native Windows rename, file-sharing, ACL, crash-durability, and Rust compilation remain unverified because the known Rust/MSVC/Windows SDK is absent. macOS and SSH are outside this storage-only repair and were not claimed. The authored tests and structural probes are meaningful static evidence, not runtime passes. Independent security review remains required by the caller.

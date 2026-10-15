# Native profile isolation repair evidence

Date: 2026-09-19 Asia/Seoul  
Workspace: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`  
Detached HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f`

## Implemented behavior

`AppState::new` resolves `MULTI_VIBE_PRO_KNOWN_HOSTS_PATH` when set. When unset, it preserves the production default `<dirs::config_dir()>/TerminalApp/known_hosts.json`. `AppState::with_known_hosts_path` gives tests an explicit constructor, and all close-state test constructors now pass unique temporary paths instead of loading a real profile.

Both native checklists require `MULTI_VIBE_PRO_CATALOG_PATH` and `MULTI_VIBE_PRO_KNOWN_HOSTS_PATH` before launch, require one disposable profile directory, forbid inspecting/copying/hashing/writing the real user profile, and include removal plus environment cleanup.

## Verification

Scenario: an explicit test host-key path contains spaces, loads only its seeded fixture, persists a test-only entry to that same file, and is then removed.  
Invocation to execute later: `cargo test --manifest-path src-tauri/Cargo.toml state::tests::known_hosts_override_path_is_used_without_loading_the_default_profile -- --exact --nocapture`.  
Binary observable required: exit `0`, one passed test, disposable fixture removed.  
Current observable: `UNEXECUTED`; cargo availability probe exited `127` because `cargo` is absent.  
Artifact: `src-tauri/src/state_close_tests.rs` and this report.

Scenario: unset override preserves the original platform-neutral default.  
Invocation to execute later: `cargo test --manifest-path src-tauri/Cargo.toml state::tests::known_hosts_default_path_is_preserved_when_override_is_absent -- --exact --nocapture`.  
Binary observable required: exit `0`, one passed test.  
Current observable: `UNEXECUTED`; no production profile was read to approximate this test.  
Artifact: `src-tauri/src/state_close_tests.rs` and this report.

Scenario: Windows and macOS instructions isolate both stores and clean them.  
Invocation: bounded PowerShell contract probe reading both README files.  
Binary observable: exit `0`; `windows_dual_isolation=True`, `macos_dual_isolation=True`.  
Artifact: `tests/manual/windows-ui-regression/README.md`, `tests/manual/macos-ui-regression/README.md`, and this report.

## Native checks still required

Windows: run the Windows checklist with both environment variables pointing inside its generated `%TEMP%` directory, then capture app launch, approved test-host trust, explicit close/retry/reap, and cleanup evidence.  
macOS: run the macOS checklist with both variables inside `mktemp -d`, then capture WKWebView app launch, approved test-host trust, explicit close/retry/reap, and cleanup evidence.

This host has no Rust toolchain, no macOS environment, and no approved SSH test host. Those native cases are `UNEXECUTED`, not passes. Browser or source checks do not substitute for them.

## Identity and cleanup

- `src-tauri/src/state.rs`: `509aa6d2ad1b1be295390312f7874d051b3fbb488658cbc1ea0666d9ea4dba13`
- `src-tauri/src/state_close_tests.rs`: `1946a08b483ddd5bf37f51fc0bdd64e95c2e92b16c5c6655fe7e9bd1c67183f2`
- `tests/manual/windows-ui-regression/README.md`: `3f99a3463944a0e6c899ac7c80aa1db466001d9c859f67b25444bee9bc9bc8ce`
- `tests/manual/macos-ui-regression/README.md`: `b8ea4226029c8dace2f1e5fdc5a8ce973db91e72f7b5a23a438300344a408cf5`
- tracked scoped diff SHA-256: `04815c21738a2890ea8cb49b5d8bc286d47f69d47d3dd3e19fac35a31e31c807`

No user catalog or host-key store was opened or written. No temporary profile was created because native tests could not run. No owned native resources remain.

## Post-claim direct verification

Fresh verification rehashed the six assigned source/checklist files and matched every frozen SHA-256, found the override wiring and preserved production default, confirmed both evidence files were nonempty, and completed `git diff --check` with exit `0`. The focused Rust-test command remained `UNEXECUTED` with exit `127` because Cargo is absent. No native environment search or user-profile access was repeated.

# Security / data-integrity leaf review

**Verdict: FAIL (two source-level blockers below). Native assurance: INCONCLUSIVE.** This is an independent leaf review, not root's aggregate review or authorization to release. Product code was not changed.

## Reviewed identity

- Workspace: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro` only.
- Full detached HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f`, unchanged during this lane. Implementation is uncommitted; HEAD alone does not identify it.
- Re-read/hash timestamp: `2026-09-19T03:13:07.790Z`.
- Supplied manifest: `.omo/evidence/windows-ui/implementation-manifest.json`, 67 files, declared fingerprint `3db1eb24d8ba28bcaf802f8de4b0d7a4669c56df43a3d32268fc47508425a558`.
- Manifest file SHA-256: `972cb85feb24c95fc649298a1dfb54e1af4053463ee1cecd93a9a36ab4896d4a`.
- **Actual current 67-file fingerprint:** `f5a5fd6dfbdb42b49a3945c2c87c8faa861c40f4cd6ab247bebd10bc59d19422`. Algorithm: SHA-256 of UTF-8 `JSON.stringify` of the array of `{path,sha256}` objects in manifest order, with SHA-256 freshly computed from each file's raw bytes.
- Tracked diff fingerprint: `ca9681d5a1310101c0cc8f06ecdf9ed5956708323609b5bce57f2b31643cefb4`, SHA-256 of raw `git diff --binary HEAD --` stdout. Untracked implementation is covered by the file fingerprint above.
- **Detected drift:** `tests/manual/task1-frontend-qa.mjs` is now `7a215441ce1ceddba5a98d443b8794f88080372bc2bec8159961a05b4fcbb060`, versus manifest `65c25e908b34f9bd470796db722dd6a2e7345180eb2e33fcb9cc57681b7685af`. Its current content was read. All other 66 entries, including all product sources, matched. Do not attach this report to the original manifest without this qualification.

Read the complete approved plan, handoff and review context; reviewed live tracked diffs and relevant untracked source/tests, backend follow-up evidence, regression matrix and compatibility summary. Skills applied: review-work leaf contract, programming, context-mode, and debugging partial-evidence/Node guidance. No subreviewers were spawned. No history investigation or Git writes were needed.

## Blocking findings

### S1 — P1: failed interrupted-replacement recovery can lead to deletion of the only original catalog

**Criterion:** U12, preserve existing bytes and block automatic replacement after a read/recovery error.

**Exact source:** `src-tauri/src/catalog/storage.rs:138` discards the restoration rename error. `:15` continues loading; `:21` classifies the absent primary file as a new/missing catalog. `:73` permits saving without preserving any existing bytes, and Windows replacement `:124–125` deletes the existing `.replace-backup` after installing the new file.

**Concrete fault sequence (source trace, not a claimed native reproduction):**

1. A prior Windows save is interrupted between `:116` and `:118`, leaving the original bytes in `catalog.json.replace-backup` and no `catalog.json`.
2. At startup, restoring that backup fails transiently, for example because the backup is open without delete sharing. The failure is ignored. Reading the absent primary returns NotFound, so load reports `Missing`, not `RecoveryRequired`.
3. The transient obstruction clears. Startup/default-project persistence or a settings change saves automatically. The pre-save check sees no primary, does not inspect/preserve the backup, and permits a replacement.
4. The new catalog is installed, and `remove_file(backup)` deletes the only original catalog. No explicit recovery authorization was obtained.

This is an ordinary interrupted-write/error-recovery path, not an adversarial same-user filesystem attack. The frontend guard in `src/ipc.ts:193–197` treats `Missing` as safe, so it does not prevent this sequence. The happy-path replacement test in `storage_tests.rs:88` and unreadable-primary test at `:120` do not cover failed backup restoration.

**Required repair:** propagate interrupted-recovery errors as recovery-required; prevent saving over unresolved replacement state; preserve the original backup until recovery has succeeded. Add an isolated fault-injection regression for failed restore followed by an automatic save. Rust compilation and native filesystem behavior remain unexecuted here; this finding is a static control-flow/data-loss defect, not an assertion of OS crash-durability guarantees.

### S2 — P2: the native catalog override does not isolate the user's host-key database

**Criterion:** test-path isolation must not read or modify real user data; native SSH tests must use isolated fixtures.

**Exact source:** `src-tauri/src/catalog/mod.rs:65` applies `MULTI_VIBE_PRO_CATALOG_PATH` only to the catalog. Native startup at `src-tauri/src/lib.rs:39` calls `AppState::new`; `src-tauri/src/state.rs:60` constructs `KnownHostsStore` using the real `dirs::config_dir()/TerminalApp/known_hosts.json` path at `:67–69`. `src-tauri/src/hostkey/known_hosts.rs:59–61` immediately loads that path, and `:92–98`/`:128` persist accepted entries there.

**Repro/evidence:** tracing startup with only the new catalog environment override still reaches the real host-key store before any test pane is used. A subsequent approved test-host trust operation can modify that store. No user host-key file was opened during this review. This is a pre-existing startup path left outside the newly introduced native isolation seam, not a newly introduced host-key validation vulnerability. The native checklists describe catalog isolation (`tests/manual/windows-ui-regression/README.md:3`, macOS equivalent `:3`) but do not supply a fully isolated profile/host-key path.

**Required repair before native QA:** supply and verify an isolated host-key/data profile as well as catalog path, or explicitly require a separate disposable OS user/profile. Keep production trust behavior unchanged. Browser IPC fixtures and the new Rust unit fixtures already avoid this path; this finding does not claim those tests accessed real user data.

## Independent checks and passing boundaries

| Boundary | Verdict and evidence |
| --- | --- |
| Late spawn, stale generations, duplicate close, retry targeting | **PASS, synthetic.** Direct execution of `node --test tests/paneLifecycle.test.ts tests/catalogStore.test.ts` on Node `v24.19.0`: exit 0, 40 tests passed, 0 failed/cancelled/skipped. Tests exercise current production lifecycle and controlled persistence adapters. No Tauri/native backend was launched. |
| Different-target confirmation | **PASS, in-memory production-method probe.** Transpiled current `src/workstation.ts` in memory, used `Object.create(Workstation.prototype)`, injected a deferred confirm adapter and recorded `beginClose` targets. Requested A and B before resolving confirmation true: one dialog, shared promise, closed targets exactly `[A]`; B was not authorized. `workstation.ts:480–509` captures A before awaiting. This is not browser/modal or native proof. `src/ui/dialog.ts:26–32` separately queues distinct dialog invocations instead of distributing one boolean result to every caller. |
| Local/session registry ownership | **PASS, static boundary only.** `state.rs:103–142` retrieves one registered ID, shares its in-progress result, retains failures and removes only that entry after success. `local_session.rs:166–188` kills/waits on its stored child handle, with no global process-name kill. SSH `close_channel` operates its own channel, not the pooled connection. Native owned-PID and sibling-liveness proof remains missing. |
| SSH quoting and explicit failure propagation | **PASS, static inspection only.** Reaper `remote/reaper.rs:14–16` uses the existing `launcher::kill_command`; `tmux/launcher.rs:124–132` uses `shell_single_quoted` for the name. `remote/command_runner.rs:84–92,119–137` bounds checked execution, requires peer Close and zero status, rejects transport disappearance/missing/nonzero status, and does not treat EOF as success. Existing `run` preserves legacy output semantics; reap specifically uses `run_checked`. Read the new `ssh/close_tests.rs`, including nonzero, missing status, credentials and checked-success cases. No real remote kill or Rust test ran; exact remote target behavior remains part of native SSH validation. |
| Quit detach | **PASS, static routing only.** `workstation.ts:1009` disposes panes without reap options; `pane.ts:1477–1480` defaults reap false. Explicit pane close uses reap true. Actual Quit/network/remote survival is unverified. |
| Ordinary corrupt/read-error preservation | **PASS, static except S1.** `storage.rs:70–90` rejects unreadable originals, rejects unconfirmed corruption, writes exact original bytes to a `create_new` backup and syncs before replacement. Backup creation/write/sync failure returns before replacement. Main temporary files also use `create_new` and sync; no symlink-following truncation through an already-existing temporary filename. No new privilege boundary is claimed against an actor already controlling the user's application data directory. Native filesystem/ACL/durability behavior is not proven. |
| Serialized saves / blocked load recovery | **PASS, synthetic plus static.** The 40-test run includes concurrent save coalescing, failure and latest-snapshot retry, recovery blocking and explicit preservation. `ipc.ts:189–203` converts genuine load failure into recovery metadata; `persistenceNotice.ts:62–80` blocks automatic writes. Those protections depend on correct backend classification, which S1 violates. |
| Browser fixtures and credential hygiene | **PASS for inspected collection paths.** `tests/ui/support/tauriHarness.ts:55–61,119–168` injects an isolated catalog/IPC adapter; invoke records contain command/ID/recovery flag, not auth payloads. No real backend is called. Dialog/error text uses textContent. Added renderer logs do not explicitly log SSH auth objects. Remote nonzero errors include command output, so these are not a universal redaction guarantee; inspected tests use synthetic markers/credentials. Screenshots/traces are fixture evidence, not permission to capture a real user's terminal or PEM form. This lane did not visually audit every existing screenshot or claim an exhaustive secret scan. |
| Dependency / CI boundary | **PASS, static.** New `@playwright/test` 1.63.0 and `@types/node` 22.20.4 are exact dev pins with integrity-bearing lock entries; Playwright dependencies are also locked. Workflow has read-only contents permissions, uses pull_request rather than pull_request_target, installs via npm ci, and contains no release/deploy job or secret reference. Browser failure artifacts come from fixture tests. CI configuration is not evidence CI executed. |

## Adversarial evidence assessment

- **stale_state:** current lifecycle tests directly exercise superseded/late spawns; the production-method probe checks different-target pending confirmation. Neither relies on stale screenshots.
- **dirty_worktree:** independently enumerated live status and hashed all 67 entries, including untracked storage, lifecycle, dialog and test modules; detected and disclosed the QA script drift. No implementation commit was inferred from HEAD.
- **misleading_success_output:** consumed the test child exit status and actual final counts, not a worker summary. The first output filter missed Node's Unicode summary format; a bounded repeat captured 40/40 and exit 0. No full suite/build was run. Reviewed checked SSH status logic independently; Rust test names are not counted as passes.
- Existing `07-regression-matrix.md` and `compatibility-summary.md` still describe intermediate/failing-first browser runs. They do not establish current source failure or success. Backend delta evidence was cross-checked against current code, which now intentionally separates legacy `run` from `run_checked`. Root-reported tsc/unit188/browser totals were not rerun or promoted to this lane's independent results.

## Environment, permissions and cleanup

**INCONCLUSIVE native proof:** Rust/MSVC/Windows SDK absent; no Mac or approved SSH host. No cargo build/test, ConPTY/Unix PTY owned-process termination, remote tmux test, native catalog replacement or WebView2/WKWebView verification was performed. F3 and overall compatibility/completion remain blocked independently of the two source findings.

Only this report was written via apply_patch. No source/test/manifest/plan edits, dependency installation, full build, Git commit/push/PR/merge/deploy, or writes to `D:/repos/Multi_Vibe_Pro`. HEAD remained the assigned SHA; this verifies local review actions, not the historical absence of remote activity by others. Resources: bounded foreground read/hash/test processes and in-memory adapters only; all completed. No server, port, browser, real catalog, user secret file, native session, SSH connection, temporary repository or background test asset was created or left running. Existing worker artifacts were preserved.

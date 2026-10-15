# Task 4 catalog preference evidence

Workspace: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`  
Starting HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f`

## Baseline

Scenario: establish the pre-change catalog/unit behavior before product edits.  
Invocation: `npm run test:unit -- --test-name-pattern=catalog`  
Exit: `1`  
Observable: 171 tests, 169 pass, 2 failures in concurrently owned `paneLifecycle.test.ts`; catalog-matching assertions shown by the runner passed. This baseline was not reused as completion evidence.

Rust baseline invocation: `cargo test --manifest-path src-tauri/Cargo.toml catalog::tests`  
Exit: `1` because PowerShell reported `cargo` was not recognized. A bounded lookup later confirmed `cargo:MISSING`, `rustc:MISSING`, and `rust-analyzer:MISSING`. Rust execution is UNEXECUTED.

## Failing-first reproduction

Scenario: legacy defaults, out-of-range normalization, and serialized latest-snapshot persistence were absent.  
Invocation: `node --test --test-name-pattern=CatalogStore tests/catalogStore.test.ts`  
Exit: `1`  
Observable:

- `CatalogStore applies legacy defaults and clamps persisted panel preferences`: `undefined !== 280`.
- `CatalogStore setters clamp values and serialize only the latest snapshot`: `store.setSidebarWidth is not a function`.
- `CatalogStore reports a failed save and retries the latest snapshot once`: `store.subscribePersistence is not a function`.

## Final automated checks

Scenario: optional preference defaults and bounds.  
Invocation: `node --test --test-name-pattern=CatalogStore tests/catalogStore.test.ts`  
Exit: `0`  
Observable: 8 tests, 8 pass, 0 fail. Covered `sidebarWidth` default 280 and clamp 200..560, `filePanelWidth` default 460 and clamp 300..1000, `filePanelVisible` default false, latest queued snapshot, failure/retry, recovery blocking, last-success time, and preserved-path reporting.

Scenario: full frontend regression suite.  
Invocation: `npm run test:unit`  
Exit: `0`  
Observable at final run: 188 tests, 188 pass, 0 fail, 0 skipped.

Scenario: TypeScript and production bundle integration.  
Invocation: `npm run build` through the bounded context runner.  
Scoped-revision exit: `0`; 68 modules transformed and Vite built in 3.10s.  
Final shared-worktree exit: `2`; concurrent owner changes introduced `src/main.ts(267,5)` unknown `onRequestTerminalFocus` and `src/term/lifecycle.ts(108,90)` invalid `DelayHandle` to `number` conversion. Neither file is in this lane. The final build is recorded as failed, while the scoped build proves this lane compiled before those later edits.

Scenario: deterministic repeated interruption/queue ordering.  
Invocation: 20 sequential runs of `node --test --test-name-pattern=CatalogStore tests/catalogStore.test.ts`.  
Exit: all `0`  
Observable: `runs=20 failures=none`.

## Storage isolation and native status

- Rust storage tests use process/counter-namespaced temporary directories and RAII cleanup only.
- `MULTI_VIBE_PRO_CATALOG_PATH` is the explicit catalog override; the default remains `dirs::data_dir()/MultiVibePro/catalog.json`.
- No real user catalog, session, SSH host, or repository was used.
- Rust tests: UNEXECUTED because the Rust toolchain is absent.
- Native Windows Tauri preference restore/DPI: UNEXECUTED.
- Native macOS Tauri/WKWebView/Retina: UNEXECUTED.

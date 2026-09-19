# Task 6 persistence evidence

## Implemented contract

- Frontend saves are serialized. At most one adapter call is active; mutations coalesce to the newest pending catalog.
- A completion is reported as `saved` only after the latest pending snapshot completes.
- Failure keeps the newest in-memory catalog retryable and exposes `failed`, message, and prior `lastSuccessfulSaveAt` through subscription.
- Any native load invocation rejection and backend `recovery_required` result blocks automatic saves. Explicit retry is the only call with `allowRecoveryOverwrite: true`.
- Backend recovery save refuses implicit replacement of malformed JSON, preserves the exact original bytes to a unique sibling, then reports `preserved_catalog_path`.
- Notice mount: `mountPersistenceNotice(host: HTMLElement, source: PersistenceNoticeSource): () => void`. It uses `textContent`, subscribes to store state, exposes retry, and displays the preserved original location returned by the backend.

## Binary observables

Scenario: first snapshot is in flight while a newer snapshot arrives.  
Invocation: `node --test --test-name-pattern=CatalogStore tests/catalogStore.test.ts`  
Exit: `0`  
Observable: only snapshot 320 starts; after it resolves snapshot 420 starts; state remains `saving` until 420 resolves.

Scenario: concurrent mutation plus write failure.  
Invocation: same targeted command.  
Exit: `0`  
Observable: no overlapping second save starts after failure; explicit retry writes width 600 plus `file_panel_visible: true`, then reports success.

Scenario: corrupt-load safety and deliberate retry.  
Invocation: same targeted command.  
Exit: `0`  
Observable: recovery state plus two preference mutations produce zero automatic adapter calls; explicit retry produces exactly one call with `allowRecoveryOverwrite: true` and the latest snapshot.

Scenario: preserved-location and last-success feedback.  
Invocation: same targeted command.  
Exit: `0`  
Observable: a later failure retains timestamp 1234; a successful recovery reports `preservedCatalogPath: test-fixtures/catalog.json.corrupt` and timestamp 5678.

Scenario: malformed original byte preservation in backend storage.  
Artifact: `src-tauri/src/catalog/storage_tests.rs`, tests `corrupt_catalog_is_preserved_until_deliberate_recovery_save`, `deliberate_recovery_preserves_corrupt_bytes_before_replacement`, and `recovery_after_transient_load_failure_preserves_valid_existing_bytes`.  
Runtime status: UNEXECUTED because `cargo`, `rustc`, rust-analyzer, MSVC, and the Windows SDK are absent. The tests assert byte-for-byte equality before replacement and at the reported backup path for corrupt and valid originals; this is test coverage present, not runtime proof.

## Adversarial classes

| Class | Probe and result |
| --- | --- |
| Malformed input | Legacy/missing/out-of-range widths passed in TS; malformed and unreadable storage cases are present in Rust tests but UNEXECUTED. |
| Prompt injection | Failure text and catalog paths are assigned through DOM `textContent`; no HTML interpretation path exists. |
| Cancel/resume | Leaving recovery unconfirmed performs zero writes; explicit retry is the sole resume action and carries recovery authorization. |
| Stale state | Deferred promises prove no stale `saved` state and retry uses the latest catalog. |
| Dirty worktree | Scoped status/diff inspection preserved unrelated worker changes; no revert/reset/checkout was used. |
| Hung commands | Test/build commands used bounded 60–180 second timeouts; no owned process or session remains. |
| Flaky tests | Targeted catalog tests ran 20 times with zero failures and no sleeps/wall-clock dependency. |
| Misleading success | Save rejection emits `failed`; prior success time remains distinct; recovery path is reported only from backend success metadata. |
| Repeated interruptions | Two rapid setters serialize and coalesce; failure plus later mutation starts no overlapping write and retries latest once. |

## Synthetic browser integration

Scenario: instruction-like catalog label remains inert and out-of-range widths render within bounds.  
Invocation: `npx playwright test tests/ui/input-accessibility.spec.ts -g "instruction-like catalog labels stay inert and preference bounds recover" --workers=1 --output=test-results/catalog-persistence-lane` with `UI_TEST_PORT=41843`.  
Exit: `1` in Chromium and WebKit.  
Observable: injection remained inert in the captured UI, but `#file-panel` measured 1001 px against the 1000 px maximum because its 1 px border is outside the declared width. This is a shell CSS integration issue; the stored preference remained clamped at 1000.  
Artifacts: `.omo/evidence/windows-ui/06-persistence-browser-failure.png`, `.omo/evidence/windows-ui/06-persistence-browser-error-context.md`. The temporary lane-specific Playwright output directory was removed after preserving these artifacts.

## Unexecuted integration

- Rust catalog tests and actual filesystem byte preservation: UNEXECUTED, missing toolchain.
- Browser notice failure/retry/recovery mock-adapter fixture: assigned to the QA owner and not claimed by this lane. The component is mounted; its catalog adversarial scenario was executed above and failed on shell border geometry.
- Native Windows Tauri/WebView2 catalog corruption/retry: UNEXECUTED.
- Native macOS Tauri/WKWebView catalog corruption/retry: UNEXECUTED.
- SSH/IME are outside this storage lane and were not used.
- Real user data use: none.

## Shell geometry resolution

The shell lane reproduced the 1001px outer hitbox and confirmed that `#file-panel` used content-box sizing, placing its 1px left border outside the declared 1000px width. `box-sizing: border-box` now makes the border part of the bounded width; the persisted preference remains 1000.

Scenario: instruction-like catalog label remains inert and out-of-range widths recover within the actual 300..1000 hitbox.  
Invocation: `$env:UI_TEST_PORT='41843'; npx playwright test tests/ui/input-accessibility.spec.ts -g "instruction-like catalog labels stay inert and preference bounds recover" --workers=1 --output=test-results/catalog-persistence-lane`.  
Exit: `0`.  
Observable: Chromium and WebKit both passed, 2/2, with the original assertion unchanged.

Regression matrix invocation: `npm run test:ui -- --workers=1 --trace=off tests/ui/layout.spec.ts`.  
Exit: `0`.  
Observable: Chromium and WebKit passed all 14/14 viewport, panel-state, 20-toggle identity, drawer focus/reload, pointer-cancel, and lost-capture scenarios. The 400px central rule remains enforced.

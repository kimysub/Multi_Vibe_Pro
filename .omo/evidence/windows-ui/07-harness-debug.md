# Task 7 harness lane journal

Owner: task 7 browser/native regression harness lane  
Root session: `01a0b75a-1e61-7a82-a52d-196f10575459`  
Workspace: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`

## Baseline hypotheses

1. **Layout geometry:** the existing three-column shell lets the side panels consume the terminal's usable width at 800x600. Distinguishing evidence: browser bounding boxes show the main workspace below 300 px or controls outside the viewport. If true: shell layout.
2. **Lifecycle/UI state:** close entry points do not share one observable command state, so inactive panes, double clicks, delayed close, late spawn, and renderer-dispose failure can diverge. Distinguishing evidence: a test-owned IPC adapter records more than one close for a pane, the wrong pane ID, a leaked late-spawn ID, or success after an injected failure. If true: command state.
3. **Fixture contamination:** a preview test that uses the real catalog can appear to pass while reading or mutating user state. Distinguishing evidence: any browser test accesses the Tauri data directory or lacks a test-owned in-memory catalog and command ledger. If true: isolate fixture.

## Artifacts and cleanup

| Artifact | Owner | Cleanup |
| --- | --- | --- |
| Playwright web server | Playwright `webServer` | runner shutdown; verify configured port is free |
| `playwright-report/`, `test-results/` | task 7 | remove after recording durable evidence |
| browser contexts/pages | task 7 | Playwright fixture teardown |
| in-memory catalog, pane IDs, IPC calls | each test | new page/context per test; no filesystem catalog |
| screenshots under `.omo/evidence/windows-ui/screenshots/` | durable evidence | retain |
| downloaded Chromium/WebKit binaries | shared Playwright cache | retain; no test process owns them |

No native app, user catalog, user session, SSH host, or user repository is authorized as a fixture.

## Adversarial probes

| Class | Planned probe |
| --- | --- |
| malformed input | missing/out-of-range catalog preferences and injected IPC error |
| prompt injection | catalog labels containing instruction-like text remain inert text |
| cancel/resume | close cancel, resize cancel, close retry after delayed/error state |
| stale state | late spawn after close and persisted preference restore |
| dirty worktree | record HEAD, tracked diff hash, untracked inventory, and owned-file hashes |
| hung commands | strict web-server port, Playwright action/test timeouts, delayed-close state without unbounded waits |
| flaky tests | event/state polling only; no fixed sleeps or test retries; repeat selected scenarios |
| misleading success | assert call ledger, pane IDs, visible state, focus, and cleanup; browser pass never marks native pass |
| repeated interruptions | double-click and 20-toggle sequences remain idempotent |

## Log

- 2026-09-19 10:56 KST: snapshot captured before task 7 product-file edits. HEAD detached at `73d357f7f8b51a0946130c3545c334f18e07015f`; tracked diff empty; concurrent untracked files were already present.
- Initial `test:unit` failed because concurrent `tests/shellLayout.test.ts` referenced `src/ui/shellLayout.ts` before that file appeared. Initial build failed because dependencies were not installed.
- `npm ci --ignore-scripts --no-audit --no-fund` exited 0. Rerun: build exited 0; unit still had the same one expected concurrent-lane failure.
- Pinned `@playwright/test` `1.63.0` with lockfile update. `npx playwright install chromium webkit` exited 0.
- Pinned `@types/node` `22.20.4`; strict standalone type-check of task 7 config/support/spec files exited 0.
- Chromium layout integration slice exited 0 with 6/6 scenarios and durable screenshots. These captures became stale when concurrent product edits landed and will be recaptured for final QA.
- Chromium close failing-first slice produced 2 pass / 3 fail at the then-missing per-pane accessible name. The product later exposed `Close pane <session-id>`; specs now select that dynamic accessible name.
- Input/accessibility run was interrupted and classified `INVALIDATED` after Vite reported live reloads for multiple product files during test boot. It is neither a pass nor a product failure.
- The fixture now mirrors the discriminated `CatalogLoadResult`, `CatalogSaveReport`, and `allowRecoveryOverwrite` save argument. It can inject save failure, recovery-required load, delayed first/reconnect spawn, delayed close, close failure, and backend events.
- Reusable frontend-owned `tests/ui/close-lifecycle.spec.ts` and `tests/manual/close-lifecycle-fixture.ts` cover renderer-dispose exception, delayed spawn, duplicate close, close/reap failure, retry, DOM/router/layout/persistence agreement, late events, and cleanup. Task 7 does not duplicate that component-fixture ownership.
- Task 7 app-fixture coverage adds distinct reconnect-pending-close, 20 browser create/close cycles, 20 browser reconnect cycles, four-pane inactive hit-testing with ToDo pin and reconnect banner, Files/sidebar pointer cancellation, save failure/retry/recovery, and compact-layout preference preservation.
- Native Windows automation is unavailable in this text workspace: the exposed computer-use surface has native computer APIs disabled. No real app or user catalog was launched.
- Port check after task 7 interruption: `41739` free. Port `4187` remained owned by PID `8732` from another lane; task 7 did not terminate an unowned process and reported it to root.
- Unified pre-fix run: `npm run test:unit` first exposed a stale-generation cleanup regression (188 pass / 1 fail), which a scoped lifecycle owner fixed. The fresh rerun passed 189/189 with zero skips. `npm run build` passed after the package-owned script selected Vite's runner config loader, retaining the existing large-chunk warning.
- The first complete UI attempt executed all 80 cases but was interrupted before Playwright emitted its summary; the streamed log records nine observed failures and is retained as intermediate evidence at `logs/final-test-ui.log`. It is not a final pass.
- Root authorized four harness corrections from that attempt: (1) dispatch `mousedown` to simulate router focus changes while a native modal correctly blocks trusted pointer clicks; (2) assert immediate removal for exited panes, matching the no-confirm policy; (3) send Ctrl+Alt on Chromium and Cmd+Option on WebKit according to the declared browser project; (4) use one worker to avoid the single six-worker WebKit fixture timeout after its isolated repeated 20/20 pass. These correct false test assumptions without weakening product behavior checks.
- A remaining product contract is intentionally retained: the first destructive dialog must identify its anchored pane so a second intent cannot silently reuse consent for another target. `tests/ui/close.spec.ts` currently verifies the fixture session id appears in the dialog; root is coordinating the final visible/stable target identity with the product owner.

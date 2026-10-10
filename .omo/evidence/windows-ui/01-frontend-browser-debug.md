# Close lifecycle browser fixture repair

Date: 2026-09-19; exact start time not recorded.
Scope: tests/manual/close-lifecycle-fixture.*, tests/ui/close-lifecycle.spec.ts, browser-close evidence.

## Baseline hypotheses

1. The requested browser selector currently finds zero tests; measure the exact invocation before repairs.
2. The earlier fixture was removed; verify absence and check for a replacement before creating files.
3. The real Workstation/Pane lifecycle supports injected backend faults; use that seam to avoid testing a duplicate cleanup implementation.

## Planned resources and cleanup

- Playwright-owned Vite server on a lane-specific UI_TEST_PORT: runner must stop it after every invocation; verify that port is released.
- Playwright-owned browser contexts: runner fixture teardown must close them, with per-test adapter/backend state cleaned before teardown.
- Persistent screenshot/trace/DOM/log artifacts: retain under browser-close as requested evidence.
- No native Tauri, SSH, user catalog, user terminal, or production connection may be opened.

## Verification ledger

DoneClaim: scoped synthetic-browser PASS. After dependencies were restored and the HMR fix applied, the startup probe passed 1/1 and the full targeted repeat passed 20/20, exit 0. Fixture/spec ownership is explicitly RELEASED to root and QA. No native-platform or whole-plan completion is claimed.

### Final corrected run (supersedes earlier blocked/failing snapshots)

- Invocation: `UI_TEST_PORT=41867 npm run test:ui -- --grep "close lifecycle" --workers=1 --repeat-each=2 --max-failures=1 --output .omo/evidence/windows-ui/browser-close/verified`
- Binary observable: exit 0, `20 passed (1.2m)`. Five scenarios ran twice in Chromium and twice in WebKit. No retries or skipped tests.
- Run log and source SHA256 before/after: `browser-close/verified-run.txt`; all seven measured fixture/product sources were unchanged during execution.
- Fresh artifact root: `browser-close/verified/`. 60 nonempty PNGs, 20 nonempty trace ZIPs, 60 standalone DOM HTML snapshots, 80 JSON files including 20 cleanup receipts. No empty evidence files.
- Automated artifact inspection: `browser-close/verified-inspection.txt` validates all 20 terminal states and cleanup receipts. Its initial combined PNG-width flag was false because it assumed scale 1 for both engines; `browser-close/png-validation.txt` corrects the evidence check: all 60 PNG signatures valid; Chromium width1024 at scale1 and WebKit width2048 at scale2 match the configured CSS viewport1024.
- Actual failed-run page error: `browser-close/hmr-pageerror.json` captures SyntaxError: `/@vite/client` does not provide `createHotContext`. The corrected spec preserves the real module and closes only the HMR socket. QA owner also added test-server artifact-watch ignores; this lane did not edit shared server configuration.
- Every final cleanup receipt records activeBackendIds=[], remoteSessionIds=[], routerIds=[], domIds=[], cleanupFinished=true, contextClosed=true, pageClosed=true. A post-run TCP probe to127.0.0.1:41867 returned ECONNREFUSED.
- Direct visual inspection opened Chromium retry-visible and WebKit renderer-error/closed PNGs: the retry affordance and surviving real xterm pane are rendered alongside observed resource state. Broader independent visual/full-suite review belongs to root; no such pass is inferred here.

### Final criterion mapping

All paths below are under `browser-close/verified/`; each also has a WebKit counterpart and repeat1 counterpart. The exact invocation is the final corrected run above.

| Criterion | Exact observed state | Primary artifact |
| --- | --- | --- |
| Cancel/resume delayed spawn then close | cancel leaves target+survivor and zero close calls; after resume targetBackendIds=[], activeBackendIds=[101] | close-lifecycle-close-lifecycle-delayed-chromium/cancelled.json, pending-spawn.png, closed.json, trace.zip |
| Duplicate close and hung-close feedback | one close call, two resources retained beyond five seconds, delayed notice visible; release leaves only101 | close-lifecycle-close-lifecycle-duplicate-chromium/pending-delayed.json, pending-delayed.png, closed.json, trace.zip |
| Close error keeps retry affordance | close-error retains target resource/layout/router/DOM; retry removes target and leaves survivor | close-lifecycle-close-lifecycle-close-error-chromium/retry-visible.json, retry-visible.png, closed.json, trace.zip |
| Reap error keeps retry affordance | remoteSessionIds=[target] before retry; final empty; closeCalls=[100], reapCalls=[target,target] | close-lifecycle-close-lifecycle-reap-error-chromium/retry-visible.json, closed.json, trace.zip |
| Renderer exception cannot block cleanup | rendererFaults=1; DOM/router/layout/persisted leaves=[survivor] | close-lifecycle-close-lifecycle-renderer-error-chromium/closed.json, closed.png, trace.zip |
| No owned resources remain | all synthetic resource collections empty and page/context closed | every scenario directory/cleanup-receipt.json; verified-inspection.txt for aggregate and port release |

### Historical record before the corrected run

### Changed files

- tests/manual/close-lifecycle-fixture.html
- tests/manual/close-lifecycle-fixture.ts
- tests/ui/close-lifecycle.spec.ts

The fixture uses the real Workstation, Pane, PaneLifecycle, PaneRouter, layout and xterm paths. Only its backend is synthetic; no Tauri, SSH or native process evidence is implied. It preserves a sibling pane while closing the target, then closes every synthetic resource during afterEach. The terminal-dispose fault calls real dispose and then throws inside the production exception boundary.

### Exact execution record

1. `node --test tests/paneLifecycle.test.ts`: exit 0, 6 passed, 0 failed, 0 skipped. Artifact: browser-close/baseline.txt.
2. `node node_modules/@playwright/test/cli.js test --grep "close lifecycle" --output .omo/evidence/windows-ui/browser-close/red-results` with UI_TEST_PORT=41867: exit 1, `Error: No tests found`. Both former fixture HTML/JS paths were absent. Artifact: browser-close/baseline.txt. This is the failing-first harness reproduction, not a failing product reproduction.
3. `npm run test:ui -- --grep "close lifecycle" --workers=1 --output .omo/evidence/windows-ui/browser-close/run-1` with UI_TEST_PORT=41867: exit 0, 10 passed (five scenarios per Chromium/WebKit). Artifact: browser-close/run-1.txt. Screenshots and trace.zip exist in each scenario directory under browser-close/run-1/. This pass predates the later capture/HMR edits and is not a pass for the final source.
4. Targeted `tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler --lib ES2022,DOM,DOM.Iterable --strict --skipLibCheck tests/manual/close-lifecycle-fixture.ts tests/ui/close-lifecycle.spec.ts`: exit 2. The command omitted the repository's allowImportingTsExtensions setting (TS5097); Node type imports additionally exposed an existing lifecycle.ts timer-handle cast (TS2352). Artifact: browser-close/typecheck.txt. No typecheck pass is claimed.
5. `npm run test:ui -- --grep "close lifecycle" --workers=1 --repeat-each=2 --output .omo/evidence/windows-ui/browser-close/final` with UI_TEST_PORT=41867: exit 1, 20 failed at fixture initialization. Emptying @vite/client to suppress HMR also removed imports required by CSS, preventing fixture initialization. This harness change was corrected to close only the HMR socket. Artifact: browser-close/final-run.txt and failed screenshot/trace.zip per scenario in browser-close/final/. The directory name final does not imply success.
6. First post-correction attempt: temporarily UNEXECUTED. Two direct checks found node_modules/@playwright/test/package.json and node_modules/playwright-core/package.json missing. No install or package change was attempted by this lane. Artifact: browser-close/dependency-stability.txt contains that historical snapshot, superseded by verified-run.txt after readiness was confirmed.
7. Scoped `git diff --check -- tests/manual/close-lifecycle-fixture.html tests/manual/close-lifecycle-fixture.ts tests/ui/close-lifecycle.spec.ts`: exit 0. These are new untracked files, so this is a limited Git check, not compiler evidence. Measured nonblank/noncomment lines: HTML15, fixture TS151, spec98.

### Initial run artifacts (historical; use final mapping above)

| Scenario | Run-1 binary observable | Captured artifact directory | Final-source status |
| --- | --- | --- | --- |
| Delayed spawn then close | target backend ids [], total active [101], target DOM/router/layout removed | browser-close/run-1/close-lifecycle-close-lifecycle-delayed-chromium/ | Post-fix rerun missing |
| Duplicate close and >5-second delay | one target backend close; still closing with [100,101] before release; target removed after release | browser-close/run-1/close-lifecycle-close-lifecycle-duplicate-chromium/ | Post-fix rerun missing |
| Backend close error/retry | retry button visible; resources retained before retry; target removed afterwards | browser-close/run-1/close-lifecycle-close-lifecycle-close-error-chromium/ | Post-fix rerun missing |
| SSH reap adapter error/retry | retry button visible; remote id retained; two reap calls, one backend close | browser-close/run-1/close-lifecycle-close-lifecycle-reap-error-chromium/ | Synthetic only; post-fix rerun missing |
| Renderer dispose exception | one renderer fault; DOM/router/layout/persisted leaves all [survivor] | browser-close/run-1/close-lifecycle-close-lifecycle-renderer-error-chromium/ | Post-fix rerun missing |

Matching WebKit directories use the -webkit suffix. Each run-1 scenario has before.png, closed.png, trace.zip and an intermediate screenshot where applicable. The first run attached JSON/DOM as reporter buffers rather than standalone files; standalone capture was added afterwards and remains unverified because initialization failed. See browser-close/artifact-inventory.txt for actual paths and sizes; do not infer missing JSON/DOM evidence from source code.

### Adversarial classes

- Malformed event parsing: fixture exposes no external JSON/event parser; it injects typed synthetic events directly. No malformed-event runtime claim.
- Prompt injection: no model/prompt surface in this fixture; not applicable.
- Cancel/resume: final corrected run passed visible cancel, unchanged resources, confirm, delayed spawn release, and target cleanup in both engines twice.
- Stale state: late output/closed callbacks did not revive the target in run1. Dependency files later disappeared; that blocked final proof.
- Dirty worktree: active shared edits were preserved. Fixture-specific server port/output directories were used; no product/manifests changed.
- Hung commands: run1 crossed the actual five-second delayed-close threshold with active ids preserved until controlled release. Runner invocations were bounded.
- Flaky tests: first repeat exposed the deterministic HMR initialization regression; after correction, all 20 repeated cases passed with no retries and unchanged source hashes.
- Misleading success: missing-test exit1 and broken-HMR repeat exit1 remain recorded. The corrected repeat exit0 is bound to20 actual tests and nonempty PNG/trace/DOM/JSON artifacts.
- Repeated interruptions: duplicate-click, delayed-close, cancel/resume and late output/closed events passed in both engines twice; target did not reappear and synthetic target resources were empty after close.

### Cleanup receipt and remaining work

- Initial successful run executed afterEach assertions: synthetic active backend ids [], remote ids [], router ids [], DOM ids [], cleanupFinished=true for each test. The initial reporter buffer was not persisted as standalone JSON; no standalone receipt is claimed for that run.
- The failing repeat never initialized the fixture, so it created no synthetic sessions. Playwright completed with exit1 and closed its managed page/browser/server fixtures.
- A fresh TCP connection to owned port127.0.0.1:41867 returned ECONNREFUSED; owned server is no longer listening.
- No user catalog, native terminal PID, SSH/tmux session, or external credential was used. Evidence and permanent test fixtures are retained intentionally; no live owned resources remain observed.
- Full unit/build/integrated UI and independent review remain with root/QA. This lane's corrected browser repeat and standalone DOM/JSON cleanup validation are complete. Its earlier scoped tsc failure remains recorded; no additional typecheck pass is inferred from the source owner's timer fix.
- Skill guidance applied to actual browser driving, typed fixture seams, red-before-repair evidence, and explicit evidence failure reporting. No frontend styling/redesign or performance audit was performed.

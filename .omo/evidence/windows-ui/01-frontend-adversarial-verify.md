# Independent frontend lifecycle adversarial verification

Status: INTERIM — `needs-human-review` (non-confirmed). Date: 2026-09-19; exact start time not recorded. Verifier thread: `01a0b775-677a-7522-80cd-a4abb149b2f5`.

Root explicitly limited this lane to narrow lifecycle unit tests and isolated fixture checks because the shared integration was not frozen. The lifecycle parent then instructed this verifier to stop after the browser fixture disappeared. This is not final snapshot approval or native Tauri verification.

## Resource register

- Narrow Node unit command: completed, exit 0; synchronous child process joined.
- Full unit suite, production build, and integrated UI checks: not launched, per root coordination.
- Isolated Playwright fixture check: not launched because the fixture disappeared before execution.
- Browser/context/server/listener/PID/temp fixture: none created by this verifier.
- The only verifier file write is this report. No product code, other worker's fixtures, `dist`, shared `test-results`, or shared screenshots were edited or deleted.

## Evidence status

## Executed narrow unit check

Working directory: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`.

Exact executable: `C:/Users/magne/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe`.

Exact arguments: `--test tests/paneLifecycle.test.ts` (equivalent invocation: `node --test tests/paneLifecycle.test.ts`). Runtime probe `node --version` returned `v24.19.0`.

The command was executed as a child process with a 30-second timeout. It exited **0** in 428 ms wall time. Captured output:

```text
✔ close during spawn reclaims the late backend id before SSH reap (3.6364ms)
✔ a superseded spawn generation is reclaimed without replacing the current session (0.2622ms)
✔ duplicate close requests share one operation and delayed status does not imply cancellation (0.366ms)
✔ a failed close remains retryable without overlapping the failed request (1.6414ms)
✔ spawn rejection after close intent still permits reap and emits no late open state (1.3806ms)
ℹ tests 5
ℹ suites 0
ℹ pass 5
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 206.0041
```

Stderr was empty. Artifact: `.omo/evidence/windows-ui/01-frontend-adversarial-verify.md` (this captured transcript). These five results are unit-level evidence only. They do not prove DOM/router/layout cleanup, retry UI, backend/native completion, or browser behavior.

## Baseline and failing-first reconstruction

The directly read worker journal `.omo/evidence/windows-ui/frontend-close-debug.md` claimed:

- Root baseline build succeeded; root unit run had 159 pass / 1 skip and a concurrent missing `shellLayout` failure.
- `node --test tests/paneLifecycle.test.ts` previously exited 1 because `src/term/lifecycle.ts` did not exist.

These are worker notes, not independently verified historical execution evidence. This verifier did not find or open a captured pre-change command-output artifact proving a passing unchanged-behavior characterization and a meaningful failing behavior before implementation. It did not reconstruct or rerun historical code in the actively edited worktree. The journal's missing-module claim does not itself establish runtime reproduction of a teardown defect. PIN/RED remains **unconfirmed** in this lane.

## Browser evidence blocker and dirty-worktree observation

The first direct fixture read returned `tests/manual/close-lifecycle-fixture.html` containing these controls:

```html
<button id="inject-dispose">Inject dispose throw</button>
<button id="resolve-latest">Resolve latest close</button>
<button id="fail-next">Fail next close</button>
<button id="add-pane">Add pane</button>
<button id="request-pane-b">Request pane B close</button>
<button id="malformed-dialog">Malformed dialog text</button>
<output id="qa-state"></output>
<script type="module" src="/tests/manual/close-lifecycle-fixture.js"></script>
```

At that first snapshot, `git status --short` also listed the fixture HTML, fixture JS, and `tests/manual/close-lifecycle-qa.mjs` as untracked. A subsequent direct read of the JS failed:

```text
Exit code: 1
ENOENT: no such file or directory, open 'C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro/tests/manual/close-lifecycle-fixture.js'
```

A later `fs.existsSync`-guarded direct read observed `tests/manual/close-lifecycle-fixture.html MISSING` as well. This is evidence of concurrent worktree change, not proof of a product teardown failure. No disappearing asset was recreated or modified.

Required but **missing in this verifier run**: fresh browser screenshot/trace/scenario output against `tests/manual/close-lifecycle-fixture.html` demonstrating late spawn cleanup, duplicate-close count, close/reap failure retry UI, and renderer-dispose exception cleanup across DOM/router/layout. There is no captured artifact path for these outcomes because no browser invocation occurred. Existing screenshots from other workers were not presented as fresh verification.

The requested command `npm run test:ui -- --grep "close lifecycle"` was **not run**. Directly inspected `tests/ui/lifecycle.spec.ts` and `tests/ui/close.spec.ts` used the full-app harness, and their inspected titles did not contain that literal phrase; no claim is made that this grep selects an isolated fixture scenario. Root owns final integrated UI execution after freeze.

## Contract coverage at the executed snapshot

| Criterion | Scenario / invocation | Binary observable | Artifact / result |
| --- | --- | --- | --- |
| Delayed spawn cleanup before SSH reap | narrow Node test `close during spawn reclaims the late backend id before SSH reap` | test passed; ordered adapter calls and final lifecycle state asserted | unit transcript above; browser/native unexecuted |
| Old-generation completion cannot replace the latest session | narrow Node test `a superseded spawn generation is reclaimed without replacing the current session` | test passed; backend id 22 remains after reclaiming id 11 | unit transcript above; stale-event DOM behavior unexecuted |
| Duplicate close and delayed status | narrow Node test `duplicate close requests share one operation and delayed status does not imply cancellation` | test passed; shared promise, one close, delayed callback, closing state | unit transcript above; real five-second browser timer unexecuted |
| Close error and explicit retry | narrow Node test `a failed close remains retryable without overlapping the failed request` | test passed; first close rejects, state is close-error, retry exits | unit transcript above; retry affordance unexecuted |
| Spawn failure after close intent | narrow Node test `spawn rejection after close intent still permits reap and emits no late open state` | test passed; reap occurs and no later open state | unit transcript above |
| Reap error visibility and retry | no applicable executed test in the five-test set | no runtime observable captured | unexecuted; no artifact |
| Renderer throw preserves DOM/router/layout cleanup | isolated browser fixture unavailable | no browser observable captured | unexecuted; no screenshot or trace |
| Explicit last-pane policy | browser scenario not run | no browser observable captured | unexecuted; no artifact |
| Late output/closed/reconnect after disposal | only unit-level `acceptsEvents()` false assertion executed | no real Pane late-event/reconnect probe captured | partial unit coverage; browser unexecuted |

## Adversarial classes

| Class | Probe / observable | Assessment |
| --- | --- | --- |
| Malformed input | No malformed lifecycle event was delivered; no parser probe executed. | unexecuted |
| Prompt injection | This scope is a terminal lifecycle, with no untrusted-text-to-model surface identified in inspected code. | no applicable prompt-to-model test; not a blanket command-injection pass |
| Cancel/resume | Spawn rejection after close intent test passed; actual modal cancel/resume browser sequence was not run. | partial unit evidence |
| Stale state | Superseded generation unit test passed. Fixture HTML/JS changed between reads and the later read returned ENOENT/MISSING. | unit pass plus observed unstable snapshot; no final approval |
| Dirty worktree | Direct `git status --short` showed concurrent tracked/untracked changes; fixture disappearance was reported without recreating or reverting assets. | preservation observed |
| Hung close | Delayed-close unit test kept the same pending operation when the injected timer fired. | unit pass; real elapsed timer/native hung operation unexecuted |
| Flaky tests | One five-test run completed. Repeated execution was not performed after the parent instructed this verifier to finish. | repeatability unexecuted |
| Misleading success | Unit 5/5 is reported separately from absent browser artifacts, historical red claims, and unavailable native evidence. | evidence gap explicitly retained; no false browser pass |
| Repeated interruptions / double click | Duplicate-close unit test passed; caller abort/repeated browser interruptions and double-click flows were not run. | partial unit evidence |

## Findings and minimal next action

1. **High, evidence blocker:** the designated browser fixture and script disappeared before execution. Establish a stable owner-approved fixture snapshot, then run the isolated browser scenario with its own port/output. Do not reconstruct another worker's temporary assets without coordination.
2. **High, evidence blocker:** the five passing unit tests leave required renderer-exception, actual late-event/reconnect, reap-failure retry, and last-pane UI behaviors unobserved. Add or select behavioral browser scenarios and capture fresh artifacts after integration is frozen.
3. **Medium, evidence blocker:** baseline/PIN and pre-implementation RED are journal claims without independently inspected original output in this lane. Supply the existing raw evidence if available; otherwise record the historical gap honestly. Do not relabel a fresh post-change pass as failing-first evidence.

No product defect is conclusively diagnosed by this interrupted verification; no product patch was applied or recommended without a reproduced failure.

## AdversarialVerify

```json
{
  "verdict": "needs-human-review",
  "confidence": 0.99,
  "scope": "interim frontend task-1 verification in a concurrently edited worktree",
  "findings": [
    "Narrow lifecycle unit command exited 0 with 5 passed, 0 failed, 0 skipped.",
    "The designated browser fixture/script disappeared between reads; no browser scenario or fresh screenshot/trace was captured.",
    "Baseline/failing-first historical execution remains unconfirmed by this verifier.",
    "Root deferred full unit/build/integrated UI checks; parent instructed this verifier to stop."
  ],
  "artifacts": [".omo/evidence/windows-ui/01-frontend-adversarial-verify.md"],
  "cleanup": "Node child joined with exit 0. No browser, server, listener, native session, or temporary fixture was created. Shared assets preserved."
}
```

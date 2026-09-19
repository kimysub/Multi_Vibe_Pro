# Frontend close lane debug journal
Started: 2026-09-19 (exact start time not recorded)
Goal: Implement tasks 1 and 2 from the authorized Windows/macOS UI plan in the assigned frontend files.

## Environment snapshot
- Runtime: Node.js ESM, TypeScript 5.6, Vite 6, Tauri webview frontend
- Entry: `npm run test:unit`; `npm run build`; Vite fixture for browser QA
- Git HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f`, detached; root-owned `.omo` files already untracked
- Root session: `01a0b75a-1e61-7a82-a52d-196f10575459`; no active ulw-loop attempt directory
- References read: programming TypeScript; debugging setup, investigation, fix, QA, cleanup, Node/Bun, Playwright; frontend design and perfection; visual QA

## Hypotheses
1. [OPEN] A spawn/reconnect promise can resolve after disposal and retain a backend session. Distinguishing evidence: deferred spawn resolves after close and close/reap receives the late backend ID. If true: generation controller.
2. [OPEN] Close entry points can overlap or follow changed focus. Distinguishing evidence: two requests before adapter resolution call close twice or target a different ID. If true: anchored promise.
3. [OPEN] A renderer dispose exception aborts DOM/router/layout cleanup. Distinguishing evidence: injected dispose throw leaves structural identity behind. If true: cleanup boundary.

## Artifacts
- This lane journal is retained as evidence.
- Regression tests and assigned product files are retained.
- Temporary Vite/browser fixture resources must be removed after QA.

## Findings
- Baseline SHA and dirty state captured before edits.
- Root baseline after dependency install: build succeeded; unit run reported 159 pass / 1 skip plus a concurrent missing `shellLayout` module failure. This is not treated as a clean whole-suite baseline.
- Focused lifecycle baseline: `node --test tests/paneLifecycle.test.ts` exited 1 because `src/term/lifecycle.ts` did not exist. This is the failing-first reproduction for this lane.
- Green focused lifecycle: 6/6 passed, exit 0.
- Final full unit run: 188/188 passed, exit 0.
- Final `npx tsc --noEmit`: exit 0.
- Browser fixture: exit 0; cancel, anchored close, 5.2-second delay, duplicate suppression, dispose exception, backend failure/retry, and inert malformed dialog text all observed.
- TypeScript no-excuse helper could not resolve its own `typescript` import from the caller project; no dependencies were modified. Compiler validation remained clean.

## Cleanup
- Temporary fixture HTML, JS, and Playwright script removed.
- Vite port 4173 process stopped and in-app browser tab closed.
- Test-owned screenshot evidence retained under `.omo/evidence/windows-ui/`.
- No user catalog or real terminal/SSH session was opened.

## Native evidence
- Windows native app/session/PID evidence: UNEXECUTED.
- macOS native app/session/PID evidence: UNEXECUTED.
- Real SSH/tmux evidence: UNEXECUTED.
- Native IME evidence: UNEXECUTED and owned by another lane.

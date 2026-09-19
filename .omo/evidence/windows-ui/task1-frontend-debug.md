# Task 1 frontend debug journal

Started: 2026-09-19 (Asia/Seoul)  
Goal: verify and, only if needed, fix frontend pane lifecycle behavior through the isolated browser fixture.

## Environment snapshot

- Workspace: `C:\Users\magne\.codex\worktrees\9bfa\Multi_Vibe_Pro`
- HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f`
- Runtime: Node + native TypeScript execution; Vite + Playwright Chromium for browser QA.
- Baseline: `node --test tests/paneLifecycle.test.ts` exit 0, 6/6 pass.
- Failing-first history: the task evidence records the suite failing with `ERR_MODULE_NOT_FOUND` before `src/term/lifecycle.ts` existed. Fresh `tsc --noEmit` now exits 0; the earlier `DelayHandle` defect is already resolved.

## Hypotheses

1. The pure seam is correct but browser integration still leaks a late backend/event after deferred spawn. Distinguishing evidence: fixture backend IDs, DOM/router/layout IDs after post-close event injection.
2. Close failure/reap failure updates state but cleanup removes the tile prematurely or duplicates close. Distinguishing evidence: visible Retry state plus exact close/reap call arrays.
3. Renderer disposal throws before Workstation completes router/layout/DOM cleanup. Distinguishing evidence: renderer fault count 1 with only survivor IDs in all three surfaces.

## Artifacts and teardown registered before browser launch

- [ ] Playwright output `.omo/evidence/windows-ui/task1-frontend/fresh/` — retained as requested evidence; no teardown.
- [ ] Vite server on test-owned `127.0.0.1:41863` — Playwright webServer teardown; verify port is no longer listening.
- [ ] Playwright Chromium context/process — runner teardown; verify no process command line references this output/port.
- [ ] Synthetic fixture backend/router/DOM state — `afterEach` invokes fixture cleanup and requires all owned IDs empty.
- [ ] Process-temp runner prefix `%TEMP%\multi-vibe-pro-task1-pw-01a0b784` — delete after browser capture, after resolving and checking the absolute path remains under `%TEMP%`.

## Findings

- Initial workspace invocation failed before launch: `.\node_modules\.bin\playwright.cmd` was absent; exit `1`; no browser/server/fixture resource was created.
- `npm ls @playwright/test --depth=0` exited `1` with `(empty)`.

# Project deletion repair evidence

Date: 2026-09-19 KST  
Workspace: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`  
HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f`

## Source result

- `Workstation.deleteProject` returns and deduplicates an observed `Promise<void>`, snapshots exact pane IDs, awaits all pane close + explicit reap results, and removes arrangement/DOM/router state only after every result succeeds.
- A rejected close/reap or a changed pane set rejects without removing project state. Sidebar catches the rejection, keeps catalog/auth state, renders an alert and `Retry delete`, and only mutates the catalog after the workstation promise resolves.
- A last-project delete may close the final pane because it uses the project operation instead of the ordinary one-pane close command. A pane added while that operation is pending causes a retryable stale-target rejection.
- Pane confirmations are pinned with `data-target-session-id`; visible copy distinguishes local-process termination from remote persistent-tmux deletion. Project confirmation names the project and `username@host`. Auth values are not interpolated.
- README lists Windows `Ctrl+Alt+B/E`, macOS `Cmd+Option+B/E`, local reservation/non-forwarding, preserved bare terminal controls, and preserved bare Option input.

## Red reproduction

Scenario: actual `Sidebar` + `Workstation` + two actual `Pane` objects, isolated synthetic backend, first remote reap rejects.  
Invocation: `$env:UI_TEST_PORT='41872'; npx playwright test tests/ui/project-delete.spec.ts --project=chromium --grep='project deletion' --output=.omo/evidence/windows-ui/repair-project-delete-red`  
Observable: pre-fix browser could not find `Retry delete`; the project had already been removed by immediate fire-and-forget disposal.  
Runner result: exit 1 after owned-process interruption; the assertion failure and trace were already captured.  
Artifacts:

- `.omo/evidence/windows-ui/repair-project-delete-red/project-delete-project-del-038f9-ries-the-observed-operation-chromium/test-failed-1.png`
- `.omo/evidence/windows-ui/repair-project-delete-red/project-delete-project-del-038f9-ries-the-observed-operation-chromium/trace.zip`
- `.omo/evidence/windows-ui/repair-project-delete-red/project-delete-project-del-038f9-ries-the-observed-operation-chromium/error-context.md`

## Repaired browser behavior

Scenario: same actual components and isolated backend; project has remote panes 100/101 and separate local fallback 102. First reap rejects, then user retries.  
Invocation: `$env:UI_TEST_PORT='41872'; npx playwright test tests/ui/project-delete.spec.ts --project=chromium --output=.omo/evidence/windows-ui/repair-project-delete-green-2`  
Binary observables captured before the Windows runner lingered:

- Failure: project IDs remain `remote-project, local-project`; DOM still contains `target, target-two`; close calls are exactly `100,101`; fallback backend `102` remains active; retry is visible; remote `target` remains for retry.
- Retry: close calls remain exactly `100,101`; reap calls become `target,target-two,target`; remote project/DOM/router targets are removed; fallback backend `102` remains active.
- Cleanup receipt: active backend IDs `[]`, remote session IDs `[]`, DOM IDs `[]`, `cleanupFinished: true`.

Artifacts:

- `.omo/evidence/windows-ui/repair-project-delete-green-2/project-delete-project-del-038f9-ries-the-observed-operation-chromium/failure-retry-visible.json`
- `.omo/evidence/windows-ui/repair-project-delete-green-2/project-delete-project-del-038f9-ries-the-observed-operation-chromium/failure-retry-visible.png`
- `.omo/evidence/windows-ui/repair-project-delete-green-2/project-delete-project-del-038f9-ries-the-observed-operation-chromium/delete-complete.json`
- `.omo/evidence/windows-ui/repair-project-delete-green-2/project-delete-project-del-038f9-ries-the-observed-operation-chromium/delete-complete.png`
- `.omo/evidence/windows-ui/repair-project-delete-green-2/project-delete-project-del-038f9-ries-the-observed-operation-chromium/cleanup-receipt.json`
- `.omo/evidence/windows-ui/repair-project-delete-green-2/project-delete-project-del-038f9-ries-the-observed-operation-chromium/trace.zip`

Runner classification: **not a passing Playwright invocation**. The test body produced both expected state/screenshot artifacts and the cleanup receipt, but the Windows Playwright/Vite process lingered and was interrupted, so its exit is 1. No exit masking was used. Primary QA owns the clean one-worker aggregate rerun.

## Deterministic checks

- `npx tsc --noEmit` — exit 0, no output.
- `node --test tests/paneLifecycle.test.ts` — exit 0; 7 passed, 0 failed, 0 skipped. Includes duplicate close sharing, retry after close failure, and reap-only retry without duplicate backend close.
- `git diff --check -- src/workstation.ts src/ui/sidebar.ts src/ui/dialog.ts README.md tests/manual/close-lifecycle-fixture.ts tests/ui/project-delete.spec.ts` — exit 0; line-ending warnings only.
- LSP diagnostics were requested for all changed TypeScript files and timed out; `tsc --noEmit` is the successful compiler check.
- Native Windows WebView2/ConPTY/real SSH/IME and macOS WKWebView/PTY/Option/IME were not available and are not classified as passes.

## Adversarial assessment

1. Malformed input: backend rejection crosses as `unknown`, is narrowed/stringified, and is rendered with `textContent`; no HTML execution path was added.
2. Prompt injection: fixture auth sentinel `fixture-secret-never-render` is asserted absent from confirmation; remote copy only derives `username@host`.
3. Cancel/resume: pane confirmation cancellation performs zero close calls; retry is a new observed operation. Clean aggregate browser exit remains with primary QA.
4. Stale state: production compares the current arrangement identity and exact leaf set after awaited closes. The focused final-project/new-pane browser test is authored in `project-delete.spec.ts`; it was not rerun after the freeze request and is not claimed passing.
5. Dirty worktree: scoped status was inspected; pre-existing `src/main.ts` and unrelated shared-tree changes were preserved and not reverted.
6. Hung commands: the lingering Playwright/Vite command was interrupted; only the listener tied to port 41872 was considered for cleanup.
7. Flaky tests: no retry/repeat pass is claimed; deterministic lifecycle unit coverage passed once, and primary QA owns the stable aggregate rerun.
8. Misleading success: browser state artifacts are reported separately from the nonzero runner result; screenshots/JSON are not promoted to a suite pass.
9. Repeated interruptions: project operations are deduplicated by project ID; dialog settlement is idempotent; lifecycle duplicate-close test passed.

## Source freeze

- `src/workstation.ts` — `155f1453db47004aa4476849f972ac86ba98fb2c6fb305594efcaa444e381238`
- `src/ui/sidebar.ts` — `5ceb0f85a2a26a2c5a0f3784170df996ee3f26709be34b9b1838b48808ff3486`
- `src/ui/dialog.ts` — `826803d0de98e8d8e563c3cf49ed4a9af345f7dc0f18804617675ef8600be4fe`
- `README.md` — `9bdc0173e88237a8462738ec9b70e62f0dfb390f3a56d584d65779fed4e4246e`
- `tests/manual/close-lifecycle-fixture.ts` — `85fbb4e15524225a64bac6e88170080c29a93b13d5f6598dc5790bc4d475e5d2`
- `tests/ui/project-delete.spec.ts` — `ac65595ce935674b952bcb33f2a986bc32b7095719ba530774f4e0ae847ce7b4`

Cleanup: `netstat -ano | grep ':41872'` returned no listener after bounded cleanup. No native app, PTY, SSH host, user catalog, user session, temp repository, commit, push, PR, merge, or deployment was created.

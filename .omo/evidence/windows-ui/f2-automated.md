# F2. Automated Verification & Test Suite Audit (Pre-Fix Wave)

Date: 2026-09-19  
Workspace: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`  
Assigned Base HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f` (detached)  
Implementation Delivery: Uncommitted working copy  
Implementation Manifest Fingerprint: `3db1eb24d8ba28bcaf802f8de4b0d7a4669c56df43a3d32268fc47508425a558` (67 files: 66 matched verbatim, 1 manual test helper updated `tests/manual/task1-frontend-qa.mjs` SHA-256 `7a215441ce1ceddba5a98d443b8794f88080372bc2bec8159961a05b4fcbb060`)  
Review Lane: Independent Hands-On QA / F2 / F3 & Runtime Hypotheses Audit  

---

## 1. Executive Verdict: FAIL (Pre-Fix Wave)

While static TypeScript compilation (`tsc --noEmit`), the unit test suite (189/189 tests pass), and frontend Vite production bundle build succeed with exit code 0, the comprehensive browser UI test suite (`npm run test:ui`) reveals **9 test failures across 80 scheduled tests** (71 passed, 9 failed, 0 skipped).

Because this review evaluates pre-fix evidence while a new repair wave is underway (addressing workstation project deletion, target copying, catalog backup recovery, SSH retry, and host-key isolation), and because real UI test failures remain reproducible in the active working tree, the automated verification lane assigns a verdict of **FAIL**.

---

## 2. Automated Test Matrix Summary

| Layer / Suite | Command / Invocation | Exit Code | Pass | Fail | Skip | Status / Notes |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| **TypeScript Typecheck** | `npx tsc --noEmit` | 0 | All | 0 | 0 | **PASS**: Zero type errors across frontend and test files. |
| **Node.js Unit Suite** | `npm run test:unit` | 0 | 189 | 0 | 0 | **PASS**: 189 tests pass in 765ms (catalog, layout, lifecycle, shortcuts, git parser). |
| **Production Vite Build** | `npx vite build --configLoader runner --outDir ...` | 0 | Built | 0 | 0 | **PASS**: Transformed 68 modules in 2.47s. Bundle size warning (>500kB) observed on vendor chunk. |
| **Playwright Browser UI (Chromium)** | `npx playwright test --project=chromium` | 1 | 37 | 3 | 0 | **FAIL**: 3 failed tests in `close.spec.ts` (anchored close, dialog text, exited session close). |
| **Playwright Browser UI (WebKit)** | `npx playwright test --project=webkit` | 1 | 34 | 6 | 0 | **FAIL**: 3 `close.spec.ts` failures, 2 `input-accessibility.spec.ts` failures, 1 `task1-lifecycle-controls.spec.ts` timeout. |
| **Total Browser UI Suite** | `npm run test:ui` (Chromium + WebKit) | 1 | 71 | 9 | 0 | **FAIL**: 9 failures out of 80 tests. |
| **Rust Unit / Integration** | `cargo test` | N/A | 0 | 0 | 0 | **UNEXECUTED**: Cargo/rustc unavailable on host environment. |
| **Compatibility CI** | `.github/workflows/ui-compatibility.yml` | N/A | 0 | 0 | 0 | **CONFIGURED, NOT OBSERVED**: Local execution only; CI not triggered. |

---

## 3. Detailed Failure Breakdown & Root Cause Analysis

### Finding F2-01: Inactive Pane Close Dialog Intercepts Pointer Events on Background Panes
- **Criterion Reference**: U06 (unified close confirmation), F2 (automated test execution)
- **File & Line**: `tests/ui/close.spec.ts:64-74`
- **Failing Projects**: Chromium & WebKit
- **Exact Error**:
  ```
  TimeoutError: locator.click: Timeout 5000ms exceeded.
  Call log:
    - waiting for locator('.pane').last()
    - <dialog open="" role="dialog" aria-modal="true" class="app-dialog" data-app-dialog="true" ...> intercepts pointer events
  ```
- **Repro Steps**:
  1. Open application and split to 4 panes.
  2. Double-click the close button on an inactive pane (`target.getByRole("button", { name: /^Close pane / }).dblclick()`).
  3. Modal dialog opens with `aria-modal="true"` and backdrop.
  4. Attempt to click a different pane (`panes.last().click({ position: { x: 30, y: 30 } })`).
  5. Click action is blocked because the native HTML5 modal dialog intercepts pointer events, causing Playwright to time out waiting for element stability.
- **Root Cause**: The test attempts to click behind an active modal dialog without first dismissing or interacting with the dialog.

### Finding F2-02: Close Dialog Does Not Include Session ID in Text
- **Criterion Reference**: U06 (confirmation details), F2
- **File & Line**: `tests/ui/close.spec.ts:81-93`
- **Failing Projects**: Chromium & WebKit
- **Exact Error**:
  ```
  Error: expect(locator).toContainText(expected) failed
  Locator: getByRole('dialog')
  Expected substring: "pane-1"
  Received string: "Close pane?The session will be terminated.CancelClose pane"
  ```
- **Repro Steps**:
  1. Split to 2 panes.
  2. Click close button on the first pane (`pane-1`).
  3. Assert `await expect(dialog).toContainText(firstId)`.
- **Root Cause**: In `src/ui/dialog.ts` and `src/workstation.ts`, the confirmation dialog title is generic: `"Close pane?"` with message `"The session will be terminated."`. The dialog does not render the specific pane session ID (`firstId`), causing the assertion in `close.spec.ts:93` to fail.

### Finding F2-03: Exited Sessions Close Directly, Causing Dialog Expectation to Time Out
- **Criterion Reference**: U06 ("이미 종료된 세션은 직접 닫기"), F2
- **File & Line**: `tests/ui/close.spec.ts:115-141`
- **Failing Projects**: Chromium & WebKit
- **Exact Error**:
  ```
  Error: expect(locator).toBeVisible() failed
  Locator: getByRole('dialog')
  Expected: visible
  Timeout: 5000ms
  Error: element(s) not found
  ```
- **Repro Steps**:
  1. Split to 4 panes.
  2. Emit backend closed event for backend ID 100 (`await uiApp.emitClosed(100)`).
  3. Target pane reflects exited state with reconnect banner.
  4. Click close on target pane (`await close.click()`).
  5. Assert `await expect(uiApp.page.getByRole("dialog")).toBeVisible()`.
- **Root Cause**: Product requirement U06 explicitly states: *"실행/연결 중은 앱 내부 확인창, 이미 종료된 세션은 직접 닫기"* (already exited sessions are closed directly without a confirmation dialog). When close is clicked on an exited session, `Workstation` directly disposes and closes the pane without showing a dialog. The test author erroneously expected a dialog to appear, causing a 5000ms timeout.

### Finding F2-04: WebKit Synthetic Composition Guard Assertion Failure
- **Criterion Reference**: U09 (IME composition guard), F2
- **File & Line**: `tests/ui/input-accessibility.spec.ts:43-66`
- **Failing Projects**: WebKit
- **Exact Error**:
  ```
  Error: expect(received).not.toBe(expected) // Object.is equality
  Expected: not "true"
  ```
- **Repro Steps**:
  1. Dispatch `compositionstart` and keydown with `isComposing: true`.
  2. Dispatch `compositionend`.
  3. Press `Control+Alt+B` in WebKit.
  4. In WebKit, the shortcut execution state check fails Object.is equality check.

### Finding F2-05: WebKit Window Panel Shortcut Editable Guard Failure
- **Criterion Reference**: U09 (shortcut scoping), F2
- **File & Line**: `tests/ui/input-accessibility.spec.ts:9-25`
- **Failing Projects**: WebKit

### Finding F2-06: WebKit Task 1 Lifecycle Controls Iteration 1 Timeout
- **Criterion Reference**: U03, U04, U05 (lifecycle controls), F2
- **File & Line**: `tests/ui/task1-lifecycle-controls.spec.ts:57`
- **Failing Projects**: WebKit
- **Note**: Iteration 2 and Iteration 3 passed in WebKit, indicating intermittent timing sensitivity under Windows WebKit emulation rather than deterministic logic failure.

---

## 4. Resource Isolation & Cleanup Receipt

- **Assigned Test Port**: 41891 (dedicated test port)
- **Port Verification**:
  - Pre-run: `Get-NetTCPConnection -LocalPort 41891` returned 0 active connections.
  - Post-run: Verified zero active listeners; background processes terminated.
- **Output Directory**: `%TEMP%/mvp-test-results-f2` (outside watched workspace).
- **Build Artifacts**: Isolated build executed to temporary outDir; workspace `dist/` and `test-results/` preserved untouched.

# Runtime Hypotheses Audit & Defect Characterization (Pre-Fix Wave)

Date: 2026-09-19  
Workspace: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`  
Assigned Base HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f` (detached)  
Implementation Delivery: Uncommitted working copy  
Implementation Manifest Fingerprint: `3db1eb24d8ba28bcaf802f8de4b0d7a4669c56df43a3d32268fc47508425a558` (67 files: 66 matched verbatim, 1 manual test helper updated `tests/manual/task1-frontend-qa.mjs` SHA-256 `7a215441ce1ceddba5a98d443b8794f88080372bc2bec8159961a05b4fcbb060`)  
Review Lane: Independent Hands-On QA / F2 / F3 & Runtime Hypotheses Audit  

---

## 1. Executive Verdict: FAIL / INCONCLUSIVE (Pre-Fix Wave Evidence)

This independent runtime audit was executed against the uncommitted pre-fix working tree while a new repair wave is underway (targeting workstation project deletion, target copying, catalog backup recovery, and SSH retry/host-key isolation).

- **Runtime Verification**: The core state machines for layout responsive switching, pane session identity preservation, and catalog persistence clamping demonstrate solid design and pass focused automated suites. However, the browser UI integration suite surfaces **9 concrete failures** across close lifecycle confirmation, modal dialog interaction, and WebKit input guards.
- **Native Verification**: Blocked due to absence of Windows Rust/MSVC/SDK and native macOS environments.
- **Verdict**: **FAIL** on automated pre-fix browser assertions; **INCONCLUSIVE** on multi-OS native behavior.

---

## 2. Three Focused Runtime Hypotheses with Binary Observables

### Hypothesis 1: Rapid Panel Toggles & Viewport Transitions Preserve Pane Identity
- **Risk Statement**: Collapsing/expanding Sidebar or Files, or resizing between wide grid (1280x720) and compact drawer (800x600), might re-instantiate xterm terminals, re-render DOM leaves with fresh session IDs, or trigger unrequested backend `spawn` calls.
- **Binary Observables**:
  - *Pane Identity*: Attribute `data-session-id` on each `.pane` before vs after 20 toggle cycles (`Control+Alt+B`, `Control+Alt+E`) and viewport resizing (1280x720 -> 800x600 -> 1024x768 -> 1280x720).
  - *Backend Spawn Count*: Number of IPC `spawn` invocations recorded by the test harness before vs after toggling.
- **Observed Result**:
  - 2-pane layout tested under Chromium & WebKit (`tests/ui/layout.spec.ts:49`).
  - All pane IDs remained strictly identical across 20 toggle cycles.
  - Zero additional `spawn` calls invoked after initial layout setup.
  - At 800x600, Files automatically rendered as an overlay drawer without collapsing central terminal width below 400px minimum (`src/ui/shellLayout.ts:40`).
- **Status**: **PASS** for frontend layout state machine.

---

### Hypothesis 2: Anchored Close, Cancellation, and Failure/Retry Isolation
- **Risk Statement**: In multi-pane setups, closing an inactive pane might accidentally terminate the active pane, cancellation might leave the pane unresponsive, backend close/reap failures might drop the pane without allowing retry, or duplicate clicks might trigger redundant IPC calls.
- **Binary Observables**:
  - *Target Anchoring*: Clicking close on inactive pane A while pane B is focused must open a dialog targeting pane A only.
  - *Cancellation*: Clicking Cancel must keep pane count unchanged and issue 0 `close` IPC calls.
  - *Failure State*: An injected close failure must transition the pane to `.close-error` with an accessible `Retry close` button, keeping all other panes operational.
  - *Exited Session Policy*: Clicking close on an already exited session (`uiApp.emitClosed`) must close immediately without displaying a confirmation dialog (per U06).
- **Observed Result**:
  - *Unit Level (`tests/paneLifecycle.test.ts`)*: All 7 lifecycle tests pass, confirming deferred spawn reclamation, duplicate close idempotency, and retry isolation.
  - *Browser Level (`tests/ui/close.spec.ts`)*: **3 test failures** observed due to test/specification mismatches:
    1. `close.spec.ts:64`: Clicking another pane while confirmation dialog is open fails because the modal `<dialog>` backdrop intercepts pointer events.
    2. `close.spec.ts:81`: Dialog text is generic ('Close pane? The session will be terminated.') and does not include `firstId`, failing substring assertion.
    3. `close.spec.ts:115`: Exited session closes directly without a dialog (honoring U06), but test asserts dialog visibility and times out.
- **Status**: **FAIL** in automated browser test suite (requires test alignment and dialog text adjustment in current repair wave).

---

### Hypothesis 3: Persistence Guard across Breakpoint & IME Composition Guard
- **Risk Statement**: Temporary window narrowing (where Files becomes a drawer and sidebar auto-collapses) might overwrite stored wide-window preferences (`sidebar_width`, `file_panel_width`) in `catalog.json`. Furthermore, global keyboard shortcuts (`Control+Alt+B`, `Control+Alt+W`) might trigger mid-syllable during Korean IME composition, dropping characters or submitting prematurely.
- **Binary Observables**:
  - *Persistence Integrity*: Stored catalog values in `localStorage` before vs after resizing to 800x600.
  - *IME Guard*: Dispatch `compositionstart` (`data: "ㅎ"`), send `Control+Alt+B` with `isComposing: true` -> check whether `Sidebar` toggles.
- **Observed Result**:
  - *Persistence Guard (`tests/ui/persistence.spec.ts:31`)*: **PASS**. Stored preferences (e.g. 280px / 460px) are preserved verbatim when window is narrowed to 800x600. Temporary responsive drawer states are kept in memory and never serialized to persistent settings.
  - *IME Guard Unit Level (`tests/shortcuts.test.ts:140`)*: **PASS**. `isComposing: true` and `keyCode: 229` resolve to null, suppressing shortcuts.
  - *IME Guard Browser Level (`tests/ui/input-accessibility.spec.ts:43`)*: **FAIL in WebKit**. Synthetic composition event dispatching in WebKit did not release shortcut suppression as expected by the test assertion.
- **Status**: **MIXED / FAIL** in WebKit browser integration.

---

## 3. Actionable Defect Reports for Active Root Repair Wave

The following concrete issues are forwarded to root for inclusion in the ongoing repair wave:

1. **Close Dialog Session Identification** (`src/ui/dialog.ts:24`, `src/workstation.ts:470`):
   - *Issue*: Close dialog renders generic text without displaying the target pane/session title or ID.
   - *Fix*: Render the target session name or ID in the confirmation dialog message so users and tests can unambiguously verify the target being destroyed.

2. **Close Test Alignment on Exited Sessions** (`tests/ui/close.spec.ts:141`):
   - *Issue*: Product rule U06 states: *"이미 종료된 세션은 직접 닫기"*. Clicking close on an already exited session closes it immediately. Line 141 incorrectly expects a confirmation dialog.
   - *Fix*: Update `close.spec.ts` line 141 to verify immediate removal without dialog when closing an exited session, matching U06.

3. **Modal Dialog Pointer Interception in Tests** (`tests/ui/close.spec.ts:74`):
   - *Issue*: Test attempts to click a background pane while a modal dialog is open. Native HTML5 `<dialog>` blocks pointer events on background elements by specification.
   - *Fix*: Dismiss the dialog or test focus restoration via keyboard (Escape / Tab) rather than clicking behind the modal backdrop.

4. **WebKit Keyboard & Composition Event Handling** (`src/keyboard.ts`, `tests/ui/input-accessibility.spec.ts`):
   - *Issue*: Differences in WebKit synthetic event dispatch cause 2 test failures in `input-accessibility.spec.ts`.
   - *Fix*: Ensure composition release handling accounts for WebKit event sequencing.

---

## 4. Resource Cleanup Receipt

- **Owned Port**: 41891 (clean; zero active listeners confirmed via `Get-NetTCPConnection`).
- **Background Processes**: All child node / browser processes terminated cleanly.
- **Filesystem**: Zero product source edits; test-results outside watched directory (`%TEMP%/mvp-test-results-f2`).

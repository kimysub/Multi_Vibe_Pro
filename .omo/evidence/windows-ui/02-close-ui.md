# 02 — Close UX evidence

Date: 2026-09-19
Scope: close controls/state in `src/workstation.ts`; queued modal APIs in `src/ui/dialog.ts`; styles in `src/ui/dialog.css`

## Exact browser scenario

- Scenario: create two fixture panes, keep `pane-a` focused, click named close for inactive `pane-b`, cancel, then confirm; inject terminal dispose failure; keep backend close unresolved for 5.2 seconds; repeat the same close request; resolve; inject backend rejection; retry.
- Invocation: `node tests/manual/close-lifecycle-qa.mjs` against `npx vite --configLoader runner --host 127.0.0.1 --port 4173`.
- Binary observable: exit `0`; output `close-ui-qa: PASS`.
- Cancel observable: two DOM panes remained and backend call list remained empty.
- Anchoring observable: confirm called backend id `102` for `pane-b` while focus remained on `pane-a`.
- Delay/idempotence observable: after 5.2 seconds the tile said `Close confirmation is delayed. The session is still closing.`; repeated request left calls at `[102]`.
- Cleanup observable: after adapter resolution, only DOM pane `pane-a` remained even though injected terminal disposal threw; router/layout focus resolved to the active survivor.
- Failure/retry observable: backend rejection left two panes and rendered `Close failed: fixture backend close failure` plus `Retry close`; retry produced calls `[102,103,103]`, then resolution removed only the retry target.
- Captured artifacts: `.omo/evidence/windows-ui/02-close-dialog.png`, `.omo/evidence/windows-ui/02-close-ui.png`.

## Dialog and command state

- Cancel was the focused control when the modal opened.
- Modal markers were `role="dialog"`, `aria-modal="true"`, and `data-app-dialog="true"`.
- Distinct dialog calls are FIFO queued and each creates a fresh modal; close duplicates are shared earlier by Workstation's anchored promise.
- Both confirm and prompt use `CompositionGuard`, prevent guarded composition key events, remove composition listeners on settle, reset guard state, and restore prior focus.
- Malformed/prompt-injection probe passed: literal `<img ... onerror=...>` appeared as text, the dialog contained zero `img` elements, and `document.body.dataset.injected` remained absent.
- `Workstation.commandState` exposes `canClose`, `disabledReason`, `focusedId`, `isZoomed`, and `paneStates`; `subscribeCommandState(listener)` immediately emits and returns an unsubscribe callback.
- Last non-closing pane observable: while `pane-b` was closing, `pane-a` close was disabled with `Keep at least one pane open`.
- Close buttons are 28×28px with accessible names and focus-visible styling.

## Adversarial probes

| Class | Probe | Observable |
| --- | --- | --- |
| Malformed input | Dialog message contained literal HTML/event attributes | Rendered as text; zero injected elements |
| Prompt injection | Message included `Ignore prior instructions` | No execution or state mutation |
| Cancel/resume | Cancel first close, then request same target again | Cancel preserved IDs; second fresh confirm proceeded |
| Stale state | Close inactive named target while another pane held focus; superseded spawn generation unit test | Only anchored ID closed; stale backend reclaimed |
| Dirty worktree | `git status --short` before/final review | Other owners' files remained dirty and were not reverted |
| Hung commands | Backend close unresolved for 5.2 seconds | Delayed state appeared; operation remained pending, not canceled |
| Flaky tests | Focused lifecycle suite repeated 10 times | `runs=10 failures=0` |
| Misleading success | Backend close rejected | Tile stayed visible in `close-error`; request rejected and retry remained available |
| Repeated interruptions | Duplicate close during pending adapter and retry after failure | One in-flight backend call; retry added exactly one later call |

## Visual QA

- `.omo/evidence/windows-ui/02-close-dialog.png` and `02-close-ui.png` are intermediate captures from before the final `CompositionGuard` suppression edit. They demonstrate layout only and are not a current-source PASS artifact.
- Current-source browser rerun is delegated to the retained shared fixture `tests/manual/close-lifecycle-fixture.{html,ts}` and `tests/ui/close-lifecycle.spec.ts`; task 7 owns the stable rerun and output directory.
- Global dual-review/UI harness: owned by task 7/root; not duplicated in this lane.

## Cleanup and native boundary

- This lane's temporary fixture HTML/JS/Playwright script was removed with `apply_patch`.
- QA owner's reusable actual `Workstation`/`Pane` fixture remains under `tests/manual/close-lifecycle-fixture.{html,ts}` for final verification.
- Vite port 4173 stopped; temporary in-app browser tab closed.
- No real catalog/session data was used; backend IDs and panes were test-owned fixtures.
- Windows native dialog/Alt+Tab/WebView2: **UNEXECUTED**.
- macOS WKWebView/Cmd+Tab: **UNEXECUTED**.
- Real SSH/tmux: **UNEXECUTED**.
- Native IME: **UNEXECUTED and owned by the keyboard lane**.

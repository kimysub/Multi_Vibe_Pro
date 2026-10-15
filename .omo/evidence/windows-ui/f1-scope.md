# F1 goal, scope, and constraint review

## Recommendation

**INCONCLUSIVE / HOLD OVERALL COMPLETION.** The live implementation substantially covers U01-U12 and tasks 1-7 in source and synthetic/browser evidence, and this lane found no criterion-linked product-code defect that can be proved from the available host. The approved success criteria explicitly require native Windows and native macOS application evidence. Those rows are unexecuted, so the shipped user outcome cannot yet be approved as complete or compatibility-preserving.

## Review identity

- Assigned detached HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f` (confirmed by `git rev-parse HEAD` and porcelain-v2 status).
- Delivery form: uncommitted working-tree changes; no commit, push, PR, merge, deploy, or write to `D:/repos/Multi_Vibe_Pro` was performed by this lane.
- Supplied manifest: `.omo/evidence/windows-ui/implementation-manifest.json`, 67 files, fingerprint `3db1eb24d8ba28bcaf802f8de4b0d7a4669c56df43a3d32268fc47508425a558`.
- Live manifest comparison: 66/67 entries match their recorded SHA-256. `tests/manual/task1-frontend-qa.mjs` drifted from `65c25e...b7685af` to `7a2154...bb060`; no product source drift was found.
- Live review fingerprint: `5b95b3fb5d44961164871c8daed8b8f019180ef907633a1ee8dfb96fa3ffd71c`, defined as SHA-256 of the 67 manifest entries in manifest order, each rendered as `<path><TAB><live-sha256>` and joined with LF.
- Git state: detached at the assigned SHA; 28 tracked implementation/test/doc files modified and the implementation/evidence paths untracked. No staged changes were reported. This is consistent with the authorized uncommitted delivery and does not show a commit or branch mutation.

## Original intent

Fix the unreliable pane-close experience and compact-window usability on Windows while preserving the existing dark UI and all existing macOS/Unix behavior. The approved result must make close state truthful and retryable, preserve at least one non-closing pane, expose Sidebar/Files controls, retain project/session identity and SSH detach-on-quit behavior, preserve exact OS shortcut ownership and IME behavior, persist geometry safely, improve accessibility and recovery feedback, and provide isolated automated plus native Windows/macOS evidence without touching user catalogs, sessions, repositories, or unapproved SSH hosts.

## Desired outcome

A user can always understand whether a pane can close, confirm the exact selected pane, see a still-pending close after five seconds, retry a failed close, and retain one usable pane. Sidebar and Files remain discoverable and reversible at 800x600 and larger; temporary responsive clamping does not overwrite preferences. Windows uses Ctrl+Alt+B/E and macOS uses Cmd+Option+B/E without stealing legacy terminal, Cmd, Option, clipboard, Tab, Escape, or composition input. Catalog corruption is preserved and retry is explicit. The same frozen implementation is then proven in real WebView2/ConPTY and WKWebView/Unix PTY environments, including SSH quit-detach/project retention and platform input/display behavior.

## User outcome review

The browser-visible result is coherent with the requested product direction. Fresh available screenshots retain the dark shell, keep Sidebar/Files/Close controls visible, show a usable 800x600 Files drawer, and show legible menu/form controls. The inspected screenshots contain no Korean sample, so Korean glyph legibility remains a native/manual evidence gap. Chromium/WebKit browser evidence demonstrates shared DOM behavior only; it cannot establish the native outcome the user requested.

The strongest current evidence is source-bound: final TypeScript, unit, build, and close-lifecycle browser receipts record exit 0 and source hashes matching the current production files. Older failed reports under `browser-close/final/` and intermediate integration notes are retained diagnostics; they are not promoted over the newer successful `task1-frontend/final-*.json` receipts. The current browser evidence remains synthetic and does not replace native process, WebView, IME, DPI/Retina, clipboard, VoiceOver/Narrator, or SSH/tmux proof.

## Blocking findings

1. **B1 — violatedCriterion: SC-5 (same-change native Windows and macOS application results).** Native Windows WebView2/DPI, ConPTY shell/PID, real IME/Alt+Tab, repetition, and native persistence rows are explicitly `UNEXECUTED`. Evidence: `.omo/evidence/windows-ui/07-regression-matrix.md:19-24`; environment blocker details at `.omo/evidence/windows-ui/00-rust-environment.md` (missing MSVC and Windows SDK).
2. **B2 — violatedCriterion: SC-6/SC-7 (preserve macOS support, Unix PTY, Cmd/Option/clipboard/rendering, and do not claim completion without macOS evidence).** No Mac, macOS CI result, approved SSH host, WKWebView run, Unix PTY PID result, native Korean IME, Cmd/Option/clipboard, VoiceOver, Retina/external-display, package, or Quit-detach evidence exists. Evidence: `tests/manual/macos-ui-regression/README.md:3,30,36` defines these as native-only and the evidence tree contains no completed `.omo/evidence/windows-ui/macos/07-regression-matrix.md` or `compatibility-summary.md`.

These are environment/evidence blockers, not proven product-code defects. They hold overall completion exactly as the plan requires.

## U01-U12 trace

| Requirement | Verdict | Direct review evidence |
|---|---|---|
| U01 compact central width and reversible controls | PARTIALLY VERIFIED | `src/ui/shellLayout.ts:1,42-56` enforces 400px and drawer selection; `src/ui/shellController.ts:45-211` owns mutually exclusive drawers/Escape/focus. Chromium/WebKit layout evidence passes; native DPI/Retina remains unexecuted. |
| U02 last pane explains refusal | IMPLEMENTED / BROWSER VERIFIED | `src/workstation.ts:597-618` counts non-closing leaves and returns `Keep at least one pane open`; close buttons/toolbar consume that state. Browser close report verifies the surviving pane disables while its sibling closes. |
| U03 late spawn/reconnect lifetime | IMPLEMENTED / SYNTHETIC VERIFIED | `src/term/lifecycle.ts:58-82,137-150` rejects stale ownership, closes late IDs, retains failed cleanup, and closes before reap. Final unit/browser receipts cover stale spawn and reconnect disposal; native process proof absent. |
| U04 renderer exception-safe cleanup | IMPLEMENTED / BROWSER VERIFIED | `src/term/pane.ts:1472-1514` separates backend completion from renderer teardown and catches renderer disposal errors; final lifecycle fixture records DOM/router/layout cleanup. |
| U05 close/reap result remains observable | IMPLEMENTED / SYNTHETIC VERIFIED | `src/term/lifecycle.ts:101-150` keeps pending work, delayed state, close-error and retry; `src/workstation.ts:513-594` renders delay/error/retry. ConPTY/Unix PTY/SSH termination is unverified natively. |
| U06 unified anchored consent and 28px control | IMPLEMENTED / BROWSER VERIFIED | `src/workstation.ts:480-531` pins the requested ID across async consent and shares duplicate requests; `src/ui/dialog.ts` provides app modal behavior; close evidence records cancel, target anchoring, 5.2s delay, duplicate suppression, and retry. |
| U07 discoverable toggles and exact OS ownership | IMPLEMENTED / SYNTHETIC VERIFIED | toolbar toggles expose ARIA state; `src/shortcuts.ts` routes only Windows Ctrl+Alt+B/E or macOS Cmd+Option+B/E and rejects AltGraph/composition. Native Option/Dead-key/Cmd behavior remains unverified. |
| U08 preferences and resize cancellation | IMPLEMENTED / BROWSER VERIFIED | optional fields at `src-tauri/src/catalog/mod.rs:26-30`; clamping at `src/ui/catalogStore.ts:125-167`; pointercancel/lost-capture browser cases pass. Native trackpad/monitor and restart paths remain unverified. |
| U09 modal/editable/IME/Tab/Escape scope | IMPLEMENTED / SYNTHETIC VERIFIED | shortcut blocking and composition lifecycle are centralized in `src/keyboard.ts`/`src/shortcuts.ts`; browser AX/focus tests cover editable/modal, Tab and Escape. Real Korean IME on both OSes remains unverified. |
| U10 accurate command labels and Zoom/Restore | IMPLEMENTED / BROWSER VERIFIED | `src/ui/toolbar.ts:29-33,94-102` maps labels to actual commands and subscribes close/zoom state; screenshots show the current controls. |
| U11 accessible menus/forms/ToDo/diagnostics | IMPLEMENTED / BROWSER VERIFIED | `src/ui/sidebar.ts:553-644,789-875` exposes menu state/focus, labels and named ToDos; `src/ui/statusBar.ts:33` makes diagnostics a named button. Browser accessibility screenshots/tree pass; VoiceOver/Narrator remains unverified. |
| U12 corruption preservation and retry | IMPLEMENTED / TS/BROWSER VERIFIED, RUST STATIC ONLY | serialized retry UI is covered in current browser tests; backend preservation is implemented at `src-tauri/src/catalog/storage.rs:31-89,113-145`. Rust tests exist but could not run; native filesystem replacement remains unverified. |

## Task 1-7 status

| Task | Status | Assessment |
|---|---|---|
| 1 close lifecycle | PARTIALLY VERIFIED | Required lifecycle seam exists and current unit/browser runs are green. Rust backend and native local/SSH process behavior are static-only/environment-blocked. |
| 2 close UX | BROWSER PASS / NATIVE INCONCLUSIVE | Last-non-closing-pane, anchored consent, cancel, delay-not-success, failure/retry, duplicate suppression and renderer failure are covered in current browser artifacts. WebView focus/Alt+Tab remains unexecuted. |
| 3 shell/toggles/compact layout | BROWSER PASS / NATIVE INCONCLUSIVE | 400px calculation, drawer, visible controls and 800/1024/1280 screenshots pass in Chromium/WebKit. Native DPI/Retina/fullscreen/hit-test is missing. |
| 4 geometry/persistence/resize | PARTIALLY VERIFIED | Exact defaults 280/460/false, bounds 200..560 and 300..1000, transient clamp separation, pointercancel/lost capture and reload are covered. Rust/native catalog and trackpad/display transitions are missing. |
| 5 keyboard/IME/dialog | PARTIALLY VERIFIED | Exact new OS toggles, editable/modal suppression, Tab/Escape and synthetic composition are covered. Native Windows/macOS IME, Option/Dead key, Cmd/Ctrl and clipboard are missing. |
| 6 usability/accessibility/recovery | PARTIALLY VERIFIED | Browser menu/form/ToDo/diagnostic and save/recovery feedback are covered. Rust byte-preservation test is static-only; native screen readers are missing. |
| 7 regression paths | IMPLEMENTED, EXECUTION INCOMPLETE | CI matrix exists at `.github/workflows/ui-compatibility.yml:7,18,48-57`; isolated manual paths clearly prohibit user data. CI definition is not a run. Required native result files are missing/unexecuted. |

## Preservation contracts

- **Project retention:** `Workstation` keeps per-project arrangements mounted and `switchToProject` swaps visibility; this supports A→B→A identity retention in source. Native backend continuity is unproven.
- **SSH explicit close vs Quit detach:** explicit pane/project close requests reap (`src/workstation.ts:515,940-941`), while no new global quit reap path was found. This is consistent with the intended detach-on-quit contract, but only static review supports it; the required native SSH/tmux sequence is absent.
- **Legacy input:** the old chord table remains and the new panel shortcuts are a separate exact-modifier resolver. Browser/unit evidence supports preservation; native clipboard and macOS Option/Cmd evidence is absent.
- **Dark UI:** inspected Chromium screenshots preserve the existing dark operational shell without rebrand or broad translation.

## Independent adversarial checks

- **stale_state:** live SHA comparison found one post-manifest test-helper drift and zero product-source drift. Final source-bound receipts match current production lifecycle files. Temporary compact state is separated from persisted preference state in `shellLayout`/`shellController`.
- **dirty_worktree:** detached SHA and uncommitted implementation are explicit. No staged changes, commit, push, PR, merge, deployment, or original-checkout write was observed or performed.
- **misleading_success_output:** older failed/interrupted evidence remains present. This review relies on current source hashes and latest successful receipts, and still refuses native completion. The CI YAML is treated as a path, not a successful CI run.
- **resources/cleanup:** latest lifecycle artifact verification reports `portOpen: false`; task reports record stopped Vite ports and no user resources. `test-results/` remains untracked as retained test output, not a running asset. No background process was started by this lane.

## Programming and AI-slop/overfit pass

Direct inspection of changed production and test files found no criterion-blocking type escape (`any`, `@ts-ignore`, `@ts-expect-error`), deletion-only removal test, test that merely asserts a requested deletion, or prompt-prose pin. Lifecycle tests use deferred adapters to control ordering; browser tests assert observable DOM/state/adapter calls rather than recomputing production results. Catalog tests independently vary fallback and override values. These provide useful boundary coverage rather than tautological success.

Notes that do not violate a stated success criterion:

- The test/evidence surface is large and includes retained failing/intermediate runs. That increases review cost but is intentionally distinguished from current evidence and is not a product blocker.
- `src/workstation.ts`, `src/term/pane.ts`, and several fixture/spec files exceed the remove-ai-slops 250-pure-LOC preference. The approved goal does not state a module-size criterion, and restructuring frozen product sources would be scope drift, so this is a NOTE only.
- Several production files contain long explanatory comments. They mostly document platform/session invariants; no criterion failure follows from them.
- No consolidated code-review report was found that explicitly records both the `programming` perspective and every remove-ai-slops overfit category. Direct gate review covers those perspectives here, so the missing report is an evidence NOTE rather than an additional blocker.

## Checked artifact paths

- `.omo/plans/windows-ui-usability.md`
- `.omo/handoffs/windows-macos-ui-implementation.md`
- `.omo/start-work/windows-ui-review-context.md`
- `.omo/start-work/windows-ui-tasks.md`
- `.omo/evidence/windows-ui/implementation-manifest.json`
- `.omo/evidence/windows-ui/00-rust-environment.md`
- `.omo/evidence/windows-ui/01-close-lifecycle.md`
- `.omo/evidence/windows-ui/02-close-ui.md`
- `.omo/evidence/windows-ui/03-shell-layout.md`
- `.omo/evidence/windows-ui/04-catalog-preferences.md`
- `.omo/evidence/windows-ui/04-layout-interactions.md`
- `.omo/evidence/windows-ui/05-keyboard-ime.md`
- `.omo/evidence/windows-ui/06-accessibility.md`
- `.omo/evidence/windows-ui/06-persistence.md`
- `.omo/evidence/windows-ui/07-regression-matrix.md`
- `.omo/evidence/windows-ui/task1-frontend/final-{typecheck,full-unit,build,browser,browser-viewport}.json`
- `.omo/evidence/windows-ui/task1-frontend/artifact-verification.json`
- `.omo/evidence/windows-ui/screenshots/{chromium,webkit}/`
- `src/term/lifecycle.ts`, `src/term/pane.ts`, `src/workstation.ts`
- `src/ui/{dialog,panelResize,persistenceNotice,shellController,shellLayout,sidebar,statusBar,toolbar}.ts`
- `src/keyboard.ts`, `src/shortcuts.ts`, `src/main.ts`, `src/filepanel/filePanel.ts`, `src/ipc.ts`
- `src-tauri/src/{commands,state}.rs`, `src-tauri/src/session/`, `src-tauri/src/remote/`, `src-tauri/src/catalog/`
- `tests/paneLifecycle.test.ts`, `tests/shellLayout.test.ts`, `tests/shortcuts.test.ts`, `tests/catalogStore.test.ts`, `tests/ui/`
- `tests/manual/windows-ui-regression/README.md`, `tests/manual/macos-ui-regression/README.md`
- `.github/workflows/ui-compatibility.yml`, `package.json`

## Exact evidence gaps

- No native Windows Tauri/WebView2 app run at required window sizes/DPI scales.
- No owned ConPTY PowerShell/pwsh/cmd/WSL PID termination, 50-close, or 20-reconnect result.
- No native Windows Korean IME, Alt+Tab, Narrator, clipboard, or native catalog replacement result.
- No native macOS `.app`/WKWebView result, Apple Silicon run, Intel target disposition, Unix PTY PID/EOF result, Retina/external-display/fullscreen result, trackpad cancellation, Cmd/Option/Dead-key/Ctrl/clipboard result, Korean IME, Cmd+Tab, or VoiceOver result.
- No approved test SSH host/session result proving A→B→A retention, Quit detach/relaunch, explicit pane-close reap, and unrelated-session preservation.
- No executed Rust test/build result; backend close/reap and catalog preservation remain static-only on this host.
- No completed `.omo/evidence/windows-ui/macos/07-regression-matrix.md`, `.omo/evidence/windows-ui/f3-native.md`, or `.omo/evidence/windows-ui/compatibility-summary.md`.
- No screenshot with Korean text from the current source, so Korean text legibility is unverified even at the browser layer.
- The supplied manifest fingerprint predates the final `tests/manual/task1-frontend-qa.mjs` change; the live fingerprint above must be used for this review snapshot.


# Windows native UI regression

This checklist validates the installed/dev Tauri application on Windows WebView2. `npm run test:ui` is browser coverage and never substitutes for this checklist. Use only test catalog and host-key paths, temporary repositories, and sessions created for this run. If either isolation seam is unavailable, stop and mark native cases `UNEXECUTED`; never fall back to a real user catalog or `TerminalApp/known_hosts.json`.

Create one disposable profile directory before launching the app, and launch the app from the same PowerShell process so it inherits both overrides:

```powershell
$qaProfile = Join-Path $env:TEMP ("multi-vibe-pro-native-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $qaProfile | Out-Null
$env:MULTI_VIBE_PRO_CATALOG_PATH = Join-Path $qaProfile "catalog.json"
$env:MULTI_VIBE_PRO_KNOWN_HOSTS_PATH = Join-Path $qaProfile "known_hosts.json"
```

Record both exact paths. Do not inspect, copy, hash, or write the real user profile as part of this run. Trust only the approved test host in this disposable host-key store.

Use `PASS`, `FAIL`, or `UNEXECUTED` for every row. A missing shell, UI automation tool, test SSH credential, DPI environment, or native compiler is `UNEXECUTED`, not a pass.

## Build and environment record

Record before testing:

- full Git SHA, `git status --short`, tracked diff hash, package-lock SHA-256, build kind;
- Windows edition/version/architecture, WebView2 version, GPU mode, monitor and DPI scale;
- Node/npm/Rust versions and the exact test-only catalog and host-key paths;
- application version and executable path;
- available UI automation tool, PowerShell/pwsh/cmd/WSL versions, and whether test SSH/tmux credentials exist.

Run and capture exit codes from the same worktree and lockfile:

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm run test:unit
npm run test:ui
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
cargo build --manifest-path src-tauri/Cargo.toml
npm run tauri dev
```

The final command only launches the native surface. It is not evidence that the scenarios below passed.

## Required scenarios

| Axis | Scenario | Observable pass condition | Evidence |
| --- | --- | --- | --- |
| window/DPI | 800x600, 1024x768, 1280x720 at 100/125/150/200% | close/toggles hit-test; no clipping, glyph drift, or misplaced pointer target | before/after PNG, dimensions, DPI |
| pane state | 1/2/4 panes, inactive close, zoom/restore, ToDo pin, exited/reconnect banner | no unexplained no-op or wrong-session close | pane IDs, entrypoint, screenshot |
| close entrypoints | pane button, toolbar, Ctrl+Alt+W; confirm and cancel | cancel preserves PID/layout; confirm closes only anchored pane | close ledger, PID before/after |
| close races | connecting/reconnecting/output close, double click, >5 s delay, injected close error/retry, late spawn, dispose failure | one close operation; delayed/error state remains visible; retry works; no resurrected pane/session | call count, timestamps, state screenshots |
| shell/session | test PowerShell, installed pwsh, cmd, WSL | only owned PID exits; another pane remains interactive | owned PID list and cleanup receipt |
| SSH/tmux | unique test session; A→B→A; quit/relaunch; explicit pane close | switch/quit detaches and reconnects; explicit close removes only its test tmux session | test session IDs and `tmux has-session` result |
| layout | four sidebar/files states, 20 toggles, resize cancel, shrink/grow, restart | pane/backend IDs stay stable; preference widths/visibility restore | IDs and catalog snapshot without terminal content |
| input/focus | form/modal shortcut guard, Korean composition Enter, Tab/Shift+Tab, Esc, Alt+Tab | no early submit/background command/text loss; focus returns | event types/order and submit count only |
| persistence | legacy/missing/out-of-range preferences, write failure, corrupt JSON | defaults/clamps are safe; failure/retry visible; corrupt source preserved | fixture hash and recovery result |
| repetition | create/close 50; connect/reconnect cancel 20 | no owned backend, child PID, DOM, or dialog accumulation | before/after counts |

For PowerShell record `$PID`. For cmd/WSL start a uniquely named child under the test pane and record that owned identifier. Never enumerate or terminate unrelated processes. For SSH, use a unique name such as `mvp-ui-<run-id>` and approved test credentials only.

## Adversarial checks

- malformed and instruction-like catalog labels render as inert text;
- cancel/resume and repeated interruptions do not duplicate destructive commands;
- stale late-spawn/output/reconnect events cannot revive a disposed pane;
- dirty-worktree SHA/diff hashes prevent stale evidence from being attributed to a later snapshot;
- bounded command/test timeouts surface hangs; no retry setting hides flaky behavior;
- success requires DOM state, backend/PID state, and call counts to agree.

## Cleanup receipt

Close the test app, stop only PIDs created above, remove only the disposable profile directory/temp repositories/test tmux sessions, clear `MULTI_VIBE_PRO_CATALOG_PATH` and `MULTI_VIBE_PRO_KNOWN_HOSTS_PATH`, and verify the Playwright port plus test browser/server processes are gone. Record remaining owned backend sessions, child PIDs, DOM panes, temp paths, and SSH/tmux sessions. Store the completed table and artifact links in `.omo/evidence/windows-ui/07-regression-matrix.md`.

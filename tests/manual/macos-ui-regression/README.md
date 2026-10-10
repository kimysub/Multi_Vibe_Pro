# macOS native UI regression

This checklist validates the Tauri `.app` on WKWebView. Playwright WebKit is useful browser coverage but is not WKWebView evidence. Use only test catalog and host-key paths, temporary repositories, owned shell processes, and uniquely named test SSH/tmux sessions. Missing Mac hardware/CI, credentials, targets, accessibility tooling, or either isolation seam means the affected row is `UNEXECUTED`.

Create one disposable profile directory before launching the app, and launch the app from the same shell so it inherits both overrides:

```sh
qa_profile="$(mktemp -d "${TMPDIR:-/tmp}/multi-vibe-pro-native.XXXXXX")"
export MULTI_VIBE_PRO_CATALOG_PATH="$qa_profile/catalog.json"
export MULTI_VIBE_PRO_KNOWN_HOSTS_PATH="$qa_profile/known_hosts.json"
```

Record both exact paths. Do not inspect, copy, hash, or write the real user profile as part of this run. Trust only the approved test host in this disposable host-key store.

## Build and environment record

Record full Git SHA, dirty diff/hash, package-lock SHA-256, build kind, macOS version, CPU architecture, supported deployment target, WebKit version, Retina scale/external display, Node/npm/Rust versions, exact test catalog and host-key paths, and `.app` path. Distinguish Apple Silicon native, Intel hardware, and Rosetta results.

On the same SHA and lockfile run:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run test:unit
npm run test:ui
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
cargo build --manifest-path src-tauri/Cargo.toml
npm run tauri dev
npm run tauri build
```

Do not change the repository's macOS deployment target or CPU support to make this checklist pass.

## Required scenarios

| Axis | Scenario | Observable pass condition | Evidence |
| --- | --- | --- | --- |
| package | current supported macOS/CPU; Apple Silicon; existing Intel target when supported | build and `.app` launch; no Windows-only API leakage | target, artifact, exit codes |
| session | default `$SHELL`, zsh/bash, output close, delayed spawn, reconnect cancel, 50 cycles | only owned PID exits; reader ends; surviving pane works | `echo $$`, counts, cleanup receipt |
| SSH/tmux | approved unique test session; switch/quit/relaunch/explicit close | quit detaches; explicit close removes only owned session | test tmux IDs |
| WebKit/display | three window sizes, Retina/external screen, full-screen return, 20 toggles | no clipping/black frame/glyph drift; pane ID stable | screenshots and IDs |
| input | Cmd+Option+B/E, existing Cmd shortcuts, Ctrl control input, Option/Dead key, Korean composition | tooltip/action mapping agrees; no lost text, command leak, or early submit | event types/order and submit count |
| focus/AX | close dialog, simultaneous destructive requests, Cmd+Tab, Tab/Shift+Tab/Esc, VoiceOver | cancel default, focus restored, dialog names target, toggle state announced | AX notes and screenshots |
| persistence | spaces/Hangul POSIX path, legacy JSON, failure/corruption, restart | existing location preserved; no Windows path; preferences restore; corrupt source retained | fixture hashes/results |

Use `PASS`, `FAIL`, or `UNEXECUTED` in every row. Browser user-agent emulation, Windows cross-build, and Rosetta alone do not pass native Apple Silicon/Intel/WKWebView rows.

## Cleanup receipt

Quit the test `.app`, stop only owned shell PIDs, remove only the disposable profile directory/temp repositories/test tmux sessions, unset `MULTI_VIBE_PRO_CATALOG_PATH` and `MULTI_VIBE_PRO_KNOWN_HOSTS_PATH`, restore test display/accessibility settings, and record zero remaining owned resources. Store results in `.omo/evidence/windows-ui/macos/07-regression-matrix.md` and link the exact same SHA in `.omo/evidence/windows-ui/compatibility-summary.md`.

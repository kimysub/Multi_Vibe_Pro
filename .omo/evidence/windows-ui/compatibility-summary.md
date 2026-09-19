# Windows/macOS compatibility summary

Current HEAD basis: detached `73d357f7f8b51a0946130c3545c334f18e07015f` plus a shared uncommitted integration diff. Final evidence must record the final tracked diff hash and package-lock SHA-256 because no implementation commit is authorized.

## Prepared compatibility path

- `@playwright/test` is pinned to `1.63.0` in `package.json` and `package-lock.json`.
- `npm run test:ui` defines Chromium and WebKit projects against the same isolated catalog/IPC fixture.
- `.github/workflows/ui-compatibility.yml` uses `npm ci` on `windows-latest` and `macos-latest`, then runs unit, Rust test/build, frontend build, and both browser projects from one lockfile.
- No Tauri target, Rust target, deployment target, macOS version, architecture, or product dependency support range was changed by task 7.

## Current result

| Surface | Status |
| --- | --- |
| Chromium intermediate layout slice | PASS on 6 scenarios; stale after later product edits, so final recapture required |
| Chromium close slice | FAILING-FIRST pending per-pane accessible-name and close-state seams |
| Chromium input/AX slice | INVALIDATED by concurrent source reloads; rerun required |
| Playwright WebKit full suite | UNEXECUTED pending stable integration |
| Windows native WebView2/ConPTY/SSH/DPI/IME | UNEXECUTED |
| macOS native WKWebView/PTY/SSH/Retina/IME/VoiceOver | UNEXECUTED |
| local Rust test/build | UNEXECUTED: `cargo.exe`, `rustc`, and `rust-analyzer` unavailable after the backend lane's bounded lookup |
| compatibility CI | CONFIGURED, NOT OBSERVED |

Overall Windows/macOS compatibility and release readiness are not established.

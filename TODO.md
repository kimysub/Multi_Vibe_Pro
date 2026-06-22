# TODO — Multi Vibe Pro

> Prioritized backlog. Milestones track [`docs/windows-port-plan.md`](docs/windows-port-plan.md).
> Newest priorities first; check items as they land.

## Done (bootstrap / W0 foundation) — 2026-06-22
- [x] Tauri 2 scaffold (Vanilla-TS + Vite); builds on macOS, targets Windows.
- [x] Rust dependency set resolves + compiles (russh+ring, portable-pty, russh-sftp, tokio, uuid, rand, …).
- [x] Module skeleton + `Session` seam + `AppState` registry.
- [x] Local-shell terminal data path: xterm.js ⇄ Tauri `Channel` ⇄ `portable-pty` (headless PTY echo test passes).
- [x] Ported pure logic with tests: `PaneLayout`, tmux command builders, tmux-id slug, host-key TOFU (37 tests green).
- [x] Living docs + plan; git repo pushed.

## P0 — make it a real SSH terminal
- [x] **W1** — russh connect → `check_server_key` TOFU (ported `hostkey` verifier wired) → publickey + password + multi-round keyboard-interactive auth. OpenSSH key import (ed25519, incl. passphrase). `Config.keepalive_interval` (15s). `SshSession` behind the unified async `Session` trait; one owning task per connection (bounded mpsc). In-process russh fixture + 13 tests (50 total green). No C toolchain (`cargo tree` clean).
  - [ ] **W1 follow-up** — exercise MFA against a real keyboard-interactive server (manual gate); rsa/passphrase import paths beyond ed25519.
- [ ] **W1** — wire `secrets` OS-vault persistence (keyring → Credential Manager; DPAPI file for large keys, the ~2.5 KB CredMan limit). *Key parsing/import is done (`secrets/key_store.rs`); persistence still deferred (keyring v4 per-target feature flags).*
- [x] **W2 (pure-logic slice)** — `session/shell.rs`: shell resolver (pwsh→powershell→cmd, WSL opt-in), `conpty_available` (Win10 1809 / build ≥17763) gate, `essential_windows_env_keys` policy, `exe_on_path`; `default_shell()` wired via runtime `cfg!(windows)` so it type-checks on macOS. 9 tests (59 total green). Env passthrough already preserves the full parent env (W0).
  - [ ] **W2 on-device (Windows/CI)** — wire the OS-build-number retrieval (RtlGetVersion) into a spawn preflight calling `conpty_available`; verify the LIVE ConPTY runtime (real pwsh/cmd spawn, `ResizePseudoConsole` repaint quirk, slave-then-master teardown). Blocked from macOS cross-check by `ring`'s C build needing MSVC headers.

## P1 — persistence + multi-session
- [ ] **W3** — `ConnectionPool`: one russh handle per host:port:user, N channels; dead-transport eviction; one owning task per handle (bounded mpsc).
- [ ] **W4** — reconnect / re-attach: on `Closed`, offer reconnect; re-`spawn` with the same `tmuxId` so `tmux new-session -A` re-attaches; no auto-retry on permanent failures.
- [ ] **W5** — transparent tmux persistence end-to-end (the builders are ported; wire them into `open_shell`).
- [ ] **W6** — SFTP provisioner (Mac parity): port `RemoteCommandRunner`/`RemoteFileTransfer`/`SessionReaper`/`TmuxProvisioner`; bundle the SHA-256-pinned musl static binaries; dual-hash gate; `kill-session` on explicit close.

## P2 — the workstation
- [ ] **W7** — multi-pane split tiling (wire the ported `PaneLayout`), focus/zoom/close, Windows-safe Cmd/Ctrl chords (NOT `Ctrl+[`/`]` — they are ESC/GS; use `Ctrl+Tab`), persisted catalog.
- [ ] **W0 (revisit under real load)** — IPC flow control: drain-ack credit window + a 60-second sustained-flood test on WebView2; tune the batch cap.

## P3 — ship it
- [ ] **W8** — packaging: NSIS installer, code-signing decision (Azure Trusted Signing vs SmartScreen warning), updater minisign keys; CSP; bundle D2Coding; **validate Hangul/CJK on a physical Windows machine** (on-device only).

## Later / out of v1
- [ ] File viewer + git panel (Monaco). Cross-device sync (non-CloudKit). TPM-backed non-exportable keys (CNG/NCrypt via `auth::Signer`). Linux/macOS release builds.

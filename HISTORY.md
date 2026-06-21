# History — Multi Vibe Pro

> Dated changelog, newest first.

## 2026-06-22 — Bootstrap (W0 foundation)
- **Scaffolded** the Windows app as an independent Tauri 2 (Rust + xterm.js,
  Vanilla-TS + Vite) repo, per `docs/windows-port-plan.md`. Separate from the
  Mac/iOS repo (design reuse only).
- **Dependency set** resolved + compiled: `russh` (`default-features=false,
  features=["ring"]` — pure-Rust, no OpenSSL/libssh2/NASM on Windows MSVC),
  `portable-pty`, `russh-sftp`, `tokio`, `serde`, `uuid`, `rand`, `base64`,
  `sha2`, `dirs`, `anyhow`, `async-trait`. (keyring deferred to W1 — its v4
  platform-feature flags are selected per-target then.)
- **Rust core skeleton**: the `Session` seam (`session/`), `AppState` registry
  (`state.rs`, AtomicU32 ids), the IPC command surface (`commands.rs`:
  spawn/write/resize/close), and W1/W6 stubs (`ssh/`, `remote/`, `secrets/`).
- **Local-shell terminal data path** works end-to-end: `LocalSession`
  (`portable-pty`) streams coalesced base64 batches over a per-session
  `tauri::ipc::Channel` to an xterm.js pane (`src/term/pane.ts`, WebGL + DOM
  fallback, `onData`/`onBinary`/`onResize` wired). Drop-slave-then-master + kill
  teardown ordering applied.
- **Ported pure logic with tests** (from the Mac Swift sources, 1:1 where pure):
  - `model/pane_layout.rs` — the `PaneLayout` split-tree algebra (splitting/
    removing/updating_fraction/tiles/neighbor/reconciled) + serde.
  - `tmux/launcher.rs` — transparent-tmux command builders (`persistent_command`/
    `kill_command`/`size_probe_command`/`cd_prefix`) **byte-exact** to the Swift,
    plus `tmux_name_slug`/`make_tmux_id`.
  - `hostkey/{known_hosts,verifier}.rs` — host-key Trust-On-First-Use + hard
    MITM block.
- **Evidence:** `cargo test` → **37 passed, 0 failed** (incl. a headless
  `portable-pty` echo test proving the PTY read/write loop). `npm run build`
  (`tsc && vite build`) → clean (`dist/` produced, xterm bundle). Verified on
  macOS; Windows-only paths (ConPTY runtime, signing) are gated behind `cfg` /
  deferred to W2/W8.
- Pushed to `git@github.com:kimysub/Multi_Vibe_Pro.git`.

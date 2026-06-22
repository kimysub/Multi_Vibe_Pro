# History — Multi Vibe Pro

> Dated changelog, newest first.

## 2026-06-22 — W1: a real SSH terminal (russh connect + TOFU + auth + key import)
- **SSH engine** (`ssh/`): `handler.rs` implements russh `client::Handler::check_server_key`
  delegating to the ported `hostkey::HostKeyVerifier` against the shared
  `KnownHostsStore` — host-key mismatch HARD-fails the connect (records nothing).
  Fingerprint = `base64(SHA-256(PublicKey::to_bytes()))`, key type = `algorithm().as_str()`.
  `auth.rs` is the typed auth ladder (publickey via `authenticate_publickey` +
  `PrivateKeyWithHashAlg`, password, multi-round keyboard-interactive — no panic
  on rejection). `connection.rs` builds `client::Config` with
  `keepalive_interval: 15s`, connects, runs auth, returns the live `Handle`.
- **SSH session** (`session/ssh_session.rs`): `SshSession` impls the new async
  `Session` trait; ONE owning tokio task drives the russh channel (pty + shell,
  or exec a launch command) and `select!`s between inbound `Cmd`s (write/resize/
  close over a bounded mpsc — no shared mutable `Handle`) and outbound `ChannelMsg`,
  streaming coalesced base64 → `SessionEvent::Output` (same sink as the local PTY).
- **Transport seam unified**: `Session` is now an object-safe async trait; both
  `LocalSession` (delegates to its sync inherent methods — local path unchanged)
  and `SshSession` implement it. `AppState` holds `Arc<dyn Session + Send + Sync>`
  and a shared `Arc<Mutex<KnownHostsStore>>` (`<config_dir>/TerminalApp/known_hosts.json`).
- **`spawn` dispatch**: `commands::SpawnConfig` gains `kind` (local|ssh, default
  local) + ssh params (host/port/username/auth: password|key) + `launch_command`.
- **Key import** (`secrets/key_store.rs`): parse/decrypt an OpenSSH private key
  (incl. passphrase-encrypted) into the russh-native `PrivateKey` for publickey auth.
- **In-process russh test fixture** (`ssh/test_fixture.rs`, modeled on the russh
  `echoserver.rs`): ephemeral 127.0.0.1:0, generated host key, authorizes one key
  + one password (+ keyboard-interactive), pty/shell/exec echo. Hermetic — no
  external sshd, no network beyond loopback, temp `KnownHostsStore`.
- **Tests** (13 new, **50 total green**, 37 baseline preserved): TOFU
  first-use/same-key-reconnect/changed-key-HARD-reject; auth publickey/password/
  keyboard-interactive succeed + unauthorized-key/wrong-password fail cleanly;
  exec marker round-trips through the event sink; interactive echo + resize +
  idempotent close; OpenSSH ed25519 import (plain + passphrase).
- **Dependency note**: bumped `rand 0.9 → 0.10` so `rand::rng()` (`ThreadRng`)
  satisfies ssh-key's rand_core-0.10 `CryptoRng` bound for `PrivateKey::random`
  (russh itself pins rand 0.10). `rand 0.10` moved sampling helpers to `RngExt`
  (updated `tmux/launcher.rs`). Added `bytes` dev-dep for the fixture's
  unambiguous `Session::data` calls.
- **Gates**: `cargo test` 50 passed / 0 failed · `cargo build` 0 warnings ·
  `npm run build` green · `cargo tree` has no openssl-sys / aws-lc-sys / libssh2-sys.
- **Manual gate (not CI):** keepalive AC5 — a killed-mid-session TCP connection
  surfacing `Closed{error}` within `keepalive_interval` — is an on-device/manual
  verification item; the hermetic in-process fixture doesn't simulate a dead socket.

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

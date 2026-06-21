# Windows Port Plan — Tauri 2 (Rust + xterm.js) Terminal App

> **Status: PENDING APPROVAL** — planning artifact only; no code written, no repo created yet.
> Created 2026-06-22. Produced via `/plan` with a research → architect-synthesis → adversarial-critic
> workflow (8 agents). Critic verdict was **REVISE**; all blocking findings (C1, M1–M5) are resolved
> in this revision. Grounded against the live Mac/iOS repo (file:line references verified).

---

## 0. Confirmed Decisions (from the user)

| Decision | Choice | Consequence |
|---|---|---|
| **Stack** | **Tauri 2** (Rust core + xterm.js frontend, Vanilla-TS + Vite) | Browser IME largely removes the Korean wire-compose problem; pure-Rust SSH avoids native build pain |
| **Repo** | **New independent repo** (`terminalapp-win`), design/protocol/asset reuse only | Mac/iOS repo is **untouched**; no shared source |
| **v1 scope** | SSH (key+password, host-key TOFU) · transparent tmux persistence · multi-pane split tiling + shortcuts · local Windows shell (ConPTY) | Full session-level parity with the Mac app |
| **Cross-device sync** | **None in v1** (standalone local catalog) | CloudKit layer is dropped; revisit later |
| **tmux delivery** | **Full SFTP provisioner now** (Mac parity) | v1 auto-uploads a SHA-256-pinned static tmux when the remote lacks it (Linux x86_64/arm64); ports `russh-sftp` + `RemoteCommandRunner` + `RemoteFileTransfer` + dual-hash gate |

**Explicitly OUT of v1:** file viewer / git panel (`Core/Remote/GitSupport`), cross-device sync (`Core/CloudSync/*`),
external-display scenes, diagnostics UI views, and **TPM-backed non-exportable keys** (software keys only in v1 —
mirroring how the Mac app shipped software-P256-only onboarding, Architecture §4.17; TPM is a post-v1 milestone).

---

## 1. Requirements Summary

Re-implement the Mac/iOS terminal app's **session engine and workstation UX** as a native-feeling Windows
desktop app, in a **separate repo**, on a **Tauri 2 (Rust + xterm.js)** stack. The Rust core owns SSH
(via `russh`), the local PTY (via `portable-pty`/ConPTY), the transparent-tmux persistence engine
(command builders + SFTP provisioner), host-key TOFU, the pure pane-layout tree algebra, and a local
JSON catalog (replacing SwiftData). The xterm.js frontend owns terminal rendering, IME, the pane tiling
DOM, and keyboard chords. **No cross-device sync, no Secure-Enclave/TPM, no file/git panel in v1.**

The app's hard-won architectural ideas carry over as **design**, reimplemented in Rust:
the `SessionHandle` transport seam, the one-connection-per-host `ConnectionPool` with N cheap channels,
per-tick output coalescing, TOFU + hard-MITM-block host-key trust, the pure `PaneLayout` split tree, and
the pure tmux command builders. The empirical discipline carries over too: **riskiest pieces are de-risked
with throwaway spikes first**, and **keyboard/IME behavior is validated only on real hardware**, never assumed
(Architecture §4.11/§4.12/§4.14).

---

## 2. Architecture — Rust/Tauri Module Layout

```
terminalapp-win/                       # NEW independent repo (Mac repo untouched)
├─ Cargo.toml                          # workspace
├─ package.json                        # @tauri-apps/cli 2.x, vite, @xterm/*
├─ vite.config.ts
├─ tauri.conf.json                     # bundle.targets=[nsis], window cfg, CSP (see W0)
│
├─ src-tauri/
│  ├─ Cargo.toml                       # russh (default-features=false, features=["ring"]),
│  │                                   # russh-keys/ssh-key, russh-sftp, portable-pty,
│  │                                   # keyring v4, tokio, serde, serde_json, sha2, base64,
│  │                                   # dirs, bytes, windows (Win32_Security_Cryptography:
│  │                                   #   DPAPI for large keys in v1; CNG/NCrypt for TPM post-v1)
│  ├─ build.rs
│  └─ src/
│     ├─ main.rs                       # tauri::Builder, .manage(AppState), invoke_handler!
│     ├─ commands.rs                   # #[tauri::command] spawn/write/resize/close/drain_ack/
│     │                                #   reconnect/accept_hostkey/list_projects/save_project/...
│     ├─ state.rs                      # AppState { sessions: RwLock<BTreeMap<u32,Arc<SessionEntry>>>,
│     │                                #   next_id: AtomicU32, pool, catalog, secrets, known_hosts }
│     │
│     ├─ session/                      # ── transport seam (≙ Core/SSH/SessionHandle.swift:19-36) ──
│     │  ├─ mod.rs                     # trait Session + enum SessionEvent + struct SessionEntry
│     │  ├─ ssh_session.rs             # SshSession: Session (≙ SSHSession.swift + SSHChannel.swift)
│     │  ├─ local_session.rs           # LocalPtySession: Session via portable-pty (≙ LocalProcessSession.swift)
│     │  └─ cmd.rs                     # enum Cmd { Write, Resize, Close } over bounded mpsc
│     │
│     ├─ ssh/                          # ── SSH engine (≙ Core/SSH) ──
│     │  ├─ pool.rs                    # one russh Handle + task per host:port:user; N channels (≙ ConnectionPool.swift)
│     │  ├─ connection.rs             # owning tokio task; channel_open_session per pane; keepalive
│     │  ├─ handler.rs                # impl russh::client::Handler::check_server_key → TOFU gate
│     │  ├─ auth.rs                    # auth ladder: publickey / password / keyboard-interactive (MFA)
│     │  └─ signer.rs                  # impl russh auth::Signer — software keys (v1); NCryptSignHash (post-v1)
│     │
│     ├─ hostkey/                      # ── host-key TOFU (≙ Core/SSH + Core/Persistence) ──
│     │  ├─ verifier.rs               # unknown→record+accept, match→accept, mismatch→HARD reject (≙ HostKeyVerifier.swift)
│     │  └─ known_hosts.rs            # JSON store in %APPDATA% (≙ KnownHostsStore.swift)
│     │
│     ├─ remote/                       # ── one-shot remote ops (≙ Core/Remote) ──
│     │  ├─ command_runner.rs         # throwaway exec channel → collect to EOF (≙ RemoteCommandRunner.swift)
│     │  ├─ file_transfer.rs          # SFTP write/read via russh-sftp (≙ RemoteFileTransfer.swift)
│     │  └─ reaper.rs                  # tmux kill-session on explicit close (≙ SessionReaper.swift)
│     │
│     ├─ tmux/                         # ── transparent tmux persistence (≙ Core/SSH + Core/Remote) ──
│     │  ├─ launcher.rs               # PURE builders: persistent/kill/size_probe/cd_prefix (≙ SessionLauncher.swift)
│     │  ├─ provisioner.rs            # detect (uname -sm) → SFTP-upload pinned binary → verify -V (≙ TmuxProvisioner.swift)
│     │  └─ binary_catalog.rs         # bundled musl statics + manifest; re-verify SHA before/after upload (≙ TmuxBinaryCatalog.swift)
│     │
│     ├─ model/                        # ── data model (≙ Core/Model) ──
│     │  ├─ pane_layout.rs            # enum PaneLayout (serde) + full algebra + tests (≙ PaneLayout.swift, port ~1:1)
│     │  ├─ project.rs                # struct Project (serde); connection_protocol defaults to .ssh (drop mosh/local-only fields)
│     │  └─ session_config.rs         # SessionConfig + make_tmux_id / tmux_name_slug (≙ SessionConfig.swift:58-90)
│     │
│     ├─ catalog/
│     │  └─ store.rs                   # JSON catalog in %APPDATA%/TerminalApp/catalog.json (replaces SwiftData)
│     │
│     └─ secrets/
│        ├─ secret_store.rs           # keyring v4 → Windows Credential Manager (passwords, small key scalars)
│        └─ key_store.rs              # ManagedKey metadata in catalog (no secret); LARGE imported keys → DPAPI file (see m1)
│
└─ src/                                # ── frontend (replaces SwiftUI + UIKit + SwiftTerm) ──
   ├─ index.html
   ├─ main.ts                          # bootstrap; font preload via document.fonts.ready BEFORE term.open()
   ├─ term/
   │  ├─ pane.ts                       # one xterm Terminal + WebglAddon + FitAddon + Unicode11Addon per pane
   │  │                                #   channel.onmessage→term.write; term.onData→write; term.onBinary→write(latin1)
   │  ├─ webgl.ts                      # WebglAddon + onContextLoss → DOM fallback
   │  └─ resize.ts                     # ResizeObserver → debounced fit() → invoke('resize')
   ├─ layout/paneLayout.ts             # MIRROR of Rust tiles()/neighbor() for DOM geometry ONLY (authoritative algebra = Rust)
   ├─ shortcuts.ts                     # Cmd/Ctrl chords — Windows-safe set (see W7 / M3)
   ├─ router.ts                        # focus + per-pane input-sink registry (≙ PaneRouter.swift)
   ├─ ipc.ts                           # typed wrappers over invoke()/Channel + drain_ack
   └─ ui/                              # connect.ts, hostKeyBanner.ts, keyOnboarding.ts, projectList.ts, reconnectBanner.ts
```

### 2.1 Crate decisions

| Concern | Crate | Why (over the alternative) |
|---|---|---|
| SSH | **`russh`** `default-features=false, features=["ring"]` | **Pure-Rust → trivial Windows MSVC build** (no OpenSSL/libssh2/NASM/cmake/vcpkg). Its `auth::Signer` trait is the exact analogue of the Mac `sshSignCallback`/`AuthSignKeyBox` for the post-v1 TPM key; ssh2-rs exposes **no** sign-callback binding and drags a C toolchain onto Windows. russh frames the wire signature itself, removing the Mac `rc=-19` double-wrap trap. |
| SFTP | **`russh-sftp`** | russh does **not** bundle SFTP; needed for the provisioner's binary upload (≙ `sftpWriteFile`). |
| Local PTY | **`portable-pty`** 0.9 (wezterm) | ConPTY behind one API; hand-rolling `CreatePseudoConsole` carries a documented teardown/EOF race. |
| Terminal UI | **`@xterm/xterm` 5.x/6 + addon-webgl + addon-fit + addon-unicode11** | Browser IME handles Hangul composition (kills the `composeForWire` layer); WebGL GPU rendering for floods. |
| Secrets | **`keyring`** 4.x (Windows Credential Manager) + **DPAPI** for large blobs | Direct analogue of the Keychain generic-password split; CredMan's ~2.5KB blob limit forces large keys to a DPAPI file (m1). |
| Frontend | **Vanilla TS + Vite** | A terminal is a WebGL canvas, not a DOM-diffing app; React/Svelte add weight + re-render risk for no benefit. |
| Panes | **ONE WebviewWindow, N xterm instances** | Multi-webview-per-window (`Window::add_child`) is still **unstable**; N instances in one stable webview matches the Mac single-flat-`ForEach` identity model. |

### 2.2 The transport seam + data path

The Mac `SessionHandle` (`SessionHandle.swift:19-36`) becomes a Rust `Session` trait. Key inversion: Mac
conformers push bytes synchronously via an `onData` closure on their owning serial queue
(`SSHConnection.swift:461`); in Rust each session is a **Tokio task**, output flows out over a per-session
`tauri::ipc::Channel`, and inbound commands flow in over a **bounded `mpsc`** (replacing the self-pipe wake).

```rust
// session/mod.rs  — ≙ SessionHandle.swift:19-36
#[async_trait::async_trait]
pub trait Session: Send {
    async fn connect(&mut self) -> Result<(), SshError>;
    async fn verify_host_key(&mut self) -> Result<HostKeyInfo, SshError>; // enforced in Handler::check_server_key
    async fn authenticate(&mut self, methods: &[AuthMethod]) -> Result<(), SshError>;
    async fn open_shell(&mut self, launch_command: Option<String>) -> Result<(), SshError>; // tmux cmd or plain
    async fn write(&mut self, data: &[u8]) -> Result<(), SshError>;
    async fn resize(&mut self, cols: u16, rows: u16) -> Result<(), SshError>;
    async fn close(&mut self);
}

#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", content = "data")]
pub enum SessionEvent {
    Output(Vec<u8>),               // OWNED (not &[u8] — must cross await/send; serialized base64 over IPC)
    Closed { error: Option<String> },
    HostKey(HostKeyInfo),          // surfaces the TOFU/MITM banner
}

enum ReadResult { Batch(Vec<u8>), Idle, Eof }  // Idle != Eof — only Eof closes the loop (fixes the M2 sketch bug)
```

```rust
// commands.rs — spawn wires the data path (≙ TerminalSessionViewModel.startLifecycle :234-293
//                                            + per-tick coalescing SSHConnection.swift:432-461)
#[tauri::command]
async fn spawn(state: State<'_, AppState>, config: SessionSpawnConfig,
               on_event: tauri::ipc::Channel<SessionEvent>) -> Result<u32, String> {
    let id = state.next_id.fetch_add(1, Ordering::Relaxed);
    let (tx, mut rx) = tokio::sync::mpsc::channel::<Cmd>(256);   // inbound (keystroke/resize/close)
    let credit = Arc::new(AtomicI64::new(HIGH_WATER));          // OUTBOUND flow-control window (see M2)
    tokio::spawn(async move {
        let mut sess = state.pool.open_pane(&config).await?;     // connect→TOFU→auth→open_shell (≙ pool)
        on_event.send(SessionEvent::HostKey(sess.host_key_info()))?;
        loop { tokio::select! {
            r = sess.read_coalesced(), if credit.load(Relaxed) > 0 => match r {  // pause reads when no credit
                ReadResult::Batch(b) => { credit.fetch_sub(b.len() as i64, Relaxed);
                                          on_event.send(SessionEvent::Output(b))?; }
                ReadResult::Idle => {}
                ReadResult::Eof  => break,
            },
            Some(cmd) = rx.recv() => match cmd {
                Cmd::Write(b)          => sess.write(&b).await?,
                Cmd::Resize{cols,rows} => sess.resize(cols, rows).await?,
                Cmd::DrainAck(n)       => { credit.fetch_add(n, Relaxed); }   // frontend reports bytes drained
                Cmd::Close             => { sess.close().await; break; }
            }
        }}
        on_event.send(SessionEvent::Closed { error: sess.exit_error() }).ok();
    });
    state.sessions.write().insert(id, Arc::new(SessionEntry { tx }));
    Ok(id)
}
```

Frontend per pane (`term/pane.ts`): `channel.onmessage` writes bytes to xterm, then `invoke('write_ack'…)`
returns drained-byte credit; `term.onData` (UTF-8) and `term.onBinary` (**latin1, not re-encoded** — m3) send input.

**N concurrent panes:** each pane = one `spawn` (one id, one Channel, one mpsc, one task). The `ConnectionPool`
collapses N same-host panes onto **one** russh `Handle` (one handshake, one auth) with N `channel_open_session`
channels — the `ConnectionPool`/`SSHChannel` invariant (`ConnectionPool.swift:107-129`). Liveness = the owning
task's exit (replaces `isDead` eviction).

---

## 3. Milestone Breakdown

Riskiest spikes first (mirroring the Mac app's Step-0 `SSHConnectSpike`/`InteractiveReadLoopSpike`/`SignCallbackSpike`).
Items marked **[critic-added]** close blocking findings from the adversarial review.
Effort sizes are rough single-developer estimates; treat as relative, not commitments.

### W0 — Scaffold + IPC byte-stream throughput **and flow-control** spike `[risk: WebView2 IPC]` · ~1 wk
**Goal:** Prove `tauri::ipc::Channel` can stream a *sustained* PTY flood to xterm.js on WebView2 without
freezing — WebView2 binary IPC is the slow platform (~200 ms / 10 MB measured).
- **Modules:** `create-tauri-app` (Vanilla-TS), `main.rs`, `commands.rs` (synthetic flood + credit/ack), `term/pane.ts`, `webgl.ts`, `tauri.conf.json` **CSP** `[critic-added]`.
- **Acceptance:**
  1. A **60-second sustained** `yes`-equivalent flood renders without UI freeze (steady-state, **not** a one-shot 10 MB burst — a burst fits in buffers and can't expose the gap). `[critic-added: M2]`
  2. **Flow control works:** producer pauses reading when unacked bytes exceed the high-water mark; memory stays bounded under the 60 s flood (no unbounded IPC queue growth). `[critic-added: M2]`
  3. Output is **coalesced once per tick**; batch cap is a deliberate WebView2-tuned value (start ~64 KB; document the rationale vs. the Mac 256 KB ceiling at `SSHSession.swift:285-286`). `[critic-added: M2/M4]`
  4. WebGL renderer active; `onContextLoss` falls back to DOM without a blank pane.
  5. Keystroke round-trip latency (`onData`→Rust→echo→`write`) below perceptible threshold on Windows 10 1809+.
  6. A documented **CSP** in `tauri.conf.json` permits xterm + WebGL + the bundled font (`script-src`/`style-src`/`font-src`/`img-src`) and the app renders. `[critic-added]`

### W1 — SSH handshake + auth + TOFU **+ keepalive + key import** spike (russh/ring) `[risk: SSH engine]` · ~2 wk
**Goal:** `russh` connect → `check_server_key` TOFU → publickey + password + MFA auth against a real sshd.
- **Modules:** `ssh/connection.rs`, `ssh/handler.rs`, `ssh/auth.rs`, `hostkey/verifier.rs`, `hostkey/known_hosts.rs`, `secrets/key_store.rs` (software keys only).
- **Acceptance:**
  1. Cross-compiles for Windows MSVC with **no C toolchain** (assert no OpenSSL/NASM/cmake in the build) — the `default-features=false, features=["ring"]` pin is the single most important Cargo decision.
  2. TOFU: first connect to an unknown host records the SHA-256 fingerprint and accepts; reconnect with the same key accepts silently; a **changed key HARD-rejects and records nothing** (ports `HostKeyVerifier.swift:71-97` + `KnownHostsStore`). The mismatch error message names `known_hosts.json` so a legitimate re-key has a recovery path. `[critic-added: gap]`
  3. Software p256 publickey via `authenticate_publickey`; password via `authenticate_password`; **keyboard-interactive (MFA)** completes a **multi-round** start/respond loop (russh has had real MFA bugs — test a real MFA server, a manual gate).
  4. **Import an existing user OpenSSH key** (`id_ed25519`, `id_rsa`, **including a passphrase-encrypted** PEM) via `russh-keys` and authenticate — covering the `.importedOpenSSH` case, the way real users actually auth. `[critic-added: M5]`
  5. **Keepalive:** `Config.keepalive_interval` set; a TCP connection killed mid-session surfaces `Closed{error}` within N seconds (the Mac app has **no** keepalive — this is a net-new improvement). `[critic-added: M1]`
  6. `known_hosts.json` round-trips through the ported store tests.

### W2 — ConPTY local shell spike (portable-pty) `[risk: ConPTY teardown]` · ~1 wk
**Goal:** Local Windows shell behind the `Session` trait via `portable-pty`, with clean teardown.
- **Modules:** `session/local_session.rs`, `session/mod.rs`, `session/cmd.rs`.
- **Acceptance:**
  1. Shell selection `pwsh.exe` → `powershell.exe` → `%COMSPEC%`; WSL (`wsl.exe`) is opt-in only. Env **preserves** `SystemRoot`/`COMSPEC`/`PATH`/`USERPROFILE`/`TEMP` (inverts the Catalyst strip-everything policy at `LocalProcessSession.swift:215-233`; PowerShell without `SystemRoot` fails `8009001d`).
  2. `resize()` reaches `ResizePseudoConsole` so xterm `fit()` dims propagate (no garbled wrapping).
  3. Closing a pane drops **slave-then-master** and `kill`+`wait`s the child idempotently — reader never hangs on missing EOF (the wezterm #463 race; ports the ordering invariant at `LocalProcessSession.swift:157-167`). Never rely on reader EOF alone for close.
  4. Gates on Windows 10 **1809+**; older builds surface an honest "ConPTY unavailable" error (no `fork()` fallback exists).

### W3 — Session-trait unification + multi-session state + connection pool · ~1.5 wk
**Goal:** Both `SshSession` and `LocalPtySession` behind one `Box<dyn Session>`; `AppState` registry keyed by `AtomicU32`.
- **Modules:** `state.rs`, `commands.rs` (real `spawn`/`write`/`resize`/`close`/`drain_ack`), `session/ssh_session.rs`, `ssh/pool.rs`.
- **Acceptance:**
  1. One backend hosts ≥4 concurrent sessions (mixed SSH + local), each with its own Channel + mpsc + task.
  2. Two panes to the same `host:port:user` share **one** russh `Handle` (one handshake, one auth) — verified by a connection counter (≙ `liveConnectionCount`, `ConnectionPool.swift:132-136`).
  3. Closing one pane's channel leaves siblings on the same connection alive (≙ `SSHChannel.close`).
  4. A dead transport evicts the pooled connection so the next `spawn` reconnects fresh. **One owning task per `Handle`; all channel ops go through it via the bounded mpsc** (no shared mutable `Handle`); carry the lock-ordering discipline from `ConnectionPool.swift:96-101` as a documented invariant.

### W4 — Reconnect / re-attach + dead-session UX `[critic-added: M1]` · ~1 wk
**Goal:** The actual payoff of "persistence" — recover a dropped connection by re-attaching the live remote session.
- **Modules:** `commands.rs` (`reconnect`), `ui/reconnectBanner.ts`, `term/pane.ts`.
- **Acceptance:**
  1. On `SessionEvent::Closed{error}` the pane shows a **reconnect affordance** (not a silent dead pane).
  2. Reconnect re-runs `spawn` with the **same `tmuxId`**, so `tmux new-session -A -s <id>` re-attaches the live shell + still-running process (the persistence guarantee, Architecture §4.5/§4.6). Scrollback restored from tmux.
  3. A laptop sleep / WiFi handoff / NAT idle-timeout is detected (via W1 keepalive) and surfaces the reconnect affordance within N seconds — no silently-wedged pane.
  4. A **permanent** failure (rejected auth, host-key MITM gate) does **not** auto-retry; only clean-close / transient transport failures offer reconnect (ports the §4.5 reconnect decision table).

### W5 — Transparent tmux persistence (command builders) · ~1 wk
**Goal:** Port the pure tmux command builders; sessions launch through `tmux new-session -A -s <tmuxId>`.
- **Modules:** `tmux/launcher.rs`, `model/session_config.rs` (`make_tmux_id`/`tmux_name_slug`).
- **Acceptance:**
  1. Given a **fixed `tmuxId` fixture**, `persistent_command`/`kill_command`/`size_probe_command`/`cd_prefix` produce byte-identical strings to the Swift functions; `make_tmux_id` is tested **structurally** (6-char alnum suffix, uniqueness) per `SessionLauncherTests.swift:220-229` (the Swift builder uses `randomElement()`, so byte-equality only holds for a fixed id). `[critic-fixed: M4]`
  2. `tmux_name_slug` keeps Unicode letters (Korean survives under `tmux -u`), strips `.`/`:`/whitespace, caps at 24, falls back to "session" (ports `SessionConfig.swift:68-82`).
  3. Disconnect **detaches** (tmux server + running process survive); reconnect re-attaches (verified end-to-end with W4).
  4. **Decide the `set -g window-size largest` chain** (`SessionLauncher.swift:117`) — it is iPad-external-display-specific; keep (harmless) or drop, and document that this makes the Windows command intentionally **not** byte-identical to a clean build. `set -g mouse on` is kept (drives wheel→copy-mode + mouse reports). `[critic-added: gap]`

### W6 — SFTP provisioner (full Mac parity) `[user-chosen scope]` · ~2–3 wk
**Goal:** Auto-install tmux on a remote that lacks it, by SFTP-uploading a SHA-256-pinned static binary; plus the explicit `kill-session` path on deliberate close.
- **Modules:** `remote/command_runner.rs` (≙ `RemoteCommandRunner.swift`), `remote/file_transfer.rs` (≙ `RemoteFileTransfer.swift`, over `russh-sftp`), `remote/reaper.rs` (≙ `SessionReaper.swift`), `tmux/provisioner.rs` (≙ `TmuxProvisioner.swift`), `tmux/binary_catalog.rs` (≙ `TmuxBinaryCatalog.swift`).
- **Asset reuse:** bundle the existing **musl static binaries** (`Resources/TmuxBinaries/`: `tmux-linux-x86_64`, `tmux-linux-aarch64`, tmux 3.5a) + `tmux-manifest.json` (SHA-256 pins) **verbatim** — they are remote binaries, client-OS-irrelevant.
- **Acceptance:**
  1. Detect remote platform via `uname -sm` (one-shot exec); **Linux x86_64/arm64 covered**, Darwin/BSD deliberately uncovered → honest "persistence unavailable: install tmux on <host>" banner (no false claim). `[critic-resolved: C1]`
  2. Provision: catalog re-verifies the **bundled bytes' SHA-256 before** upload (corrupt bundle / git-lfs pointer → typed error), uploads to `~/.local/terminalapp/bin/tmux` (mode 0755) over SFTP, **re-hashes on the remote after** upload (`sha256sum || shasum -a 256`; pin never in the command — PTY echo would false-match), removes the file on mismatch, then a strict `tmux -V` gate (ports Architecture §4.6 R11 + §4.10).
  3. The ported `persistent_command`/`kill_command`/`size_probe_command` resolve **system tmux → provisioned `$HOME/.local/terminalapp/bin/tmux` → plain shell** (matches `SessionLauncher.swift:80,136,158`).
  4. **`kill-session` on explicit close:** the reaper runs `tmux kill-session` via the one-shot command runner on a deliberate pane close / project delete (detach on disconnect, kill on close — §4.10); best-effort, never blocks the UI. `[critic-added: m4]`

### W7 — Multi-pane split tiling + Windows-safe shortcuts + catalog · ~2 wk
**Goal:** The full workstation UI — pane tree, focus/zoom/close, keyboard chords, persisted catalog.
- **Modules:** `model/pane_layout.rs`, `layout/paneLayout.ts`, `shortcuts.ts`, `router.ts`, `catalog/store.rs`, `model/project.rs`.
- **Acceptance:**
  1. `PaneLayout` algebra (`splitting`/`removing`/`updatingFraction`/`tiles`/`neighbor`/`leafAfter`/`leafBefore`/`reconciled`) ports with `PaneLayoutTests.swift` passing in Rust (pure algebra → near-1:1 port).
  2. Re-layout (split/close/resize) **never reconnects a live pane** — pane DOM nodes keyed by session id survive structural change (ports the single-flat-`ForEach` identity rule, `PaneLayout.swift:11-14`).
  3. Chords work and are **Windows-safe**: directional focus `Ctrl+Alt+arrows`, **cycle `Ctrl+Tab` / `Ctrl+Shift+Tab`** (NOT `Ctrl+[`/`Ctrl+]` — those are ESC/GS control codes on Windows and would break vim's `Ctrl+[`=ESC), split H/V, zoom toggle, close (with confirm — reaps tmux), font `Ctrl +/-/0` (clamped 8…28). **Acceptance: typing `Ctrl+[` in vim inside the terminal reaches the PTY as ESC** (no app chord swallows a needed control code). `[critic-fixed: M3]`
  4. Catalog (projects + sessions + pane layout + focused pane) persists to `%APPDATA%` JSON and restores the exact arrangement on relaunch (replaces SwiftData `Project.paneLayoutData`). `connection_protocol` defaults to `.ssh` and Mac-only fields (`.local`, mosh) are dropped from the serde schema. `[critic-added: m5]`

### W8 — Packaging + signing + Korean/CJK on-device validation · ~1.5 wk
**Goal:** Shippable NSIS installer; validate Hangul on the real WebView2 target.
- **Modules:** `tauri.conf.json` (bundle/sign/updater), CI (`tauri-action` on `windows-latest`), `term/pane.ts` (unicode11 + font preload).
- **Acceptance:**
  1. NSIS `-setup.exe` builds in CI; updater minisign artifacts produced and **kept separate from Authenticode** (losing the minisign key bricks all future updates — back it up offline).
  2. `allowProposedApi:true` + `term.unicode.activeVersion='11'` → CJK/Hangul occupy 2 cells (no column corruption).
  3. **Hangul input validated on a physical Windows machine with a hardware Korean keyboard** (the repo rule — keyboard is on-device-only; do NOT trust desktop-browser success; re-check xterm IME issues #5887 / VS Code #267568). **Manual gate, not CI.**
  4. D2Coding font (OFL, reuse the Mac asset) loads via `document.fonts.ready` **before** `term.open()`/`fit()`; re-fit after load.
  5. Code-signing decision applied (see Risk #7): Azure Trusted Signing if eligible, else ship v1 with the SmartScreen warning documented for users.

**Rough total: ~13–15 developer-weeks** for v1 (full SFTP-provisioner scope). The three spikes (W0–W2) gate the
biggest unknowns; if any fails its acceptance, **stop and re-plan that pillar** before building UI on top.

---

## 4. What to Port vs. Reimplement

| Swift artifact | Port near-1:1 (pure logic + tests) | Reimplement |
|---|---|---|
| `PaneLayout.swift` (tree algebra) | ✅ → `model/pane_layout.rs` + serde; `PaneLayoutTests.swift` → Rust | — |
| `SessionLauncher.swift` (command builders, quoting) | ✅ logic → `tmux/launcher.rs`; tests → Rust (fixed-id fixtures, M4) | provisioned-path resolution kept |
| `SessionConfig` `makeTmuxId`/`tmuxNameSlug` (`:58-90`) | ✅ → `model/session_config.rs` + structural tests | — |
| `KnownHostsStore.swift` (TOFU JSON map) | ✅ logic → `hostkey/known_hosts.rs` | file location → `%APPDATA%` |
| `HostKeyVerifier.swift` (TOFU decision) | ✅ decision → `hostkey/verifier.rs` | wiring → russh `check_server_key` |
| `TmuxProvisioner`/`TmuxBinaryCatalog` (detect, SHA gate) | ✅ logic + the **binary assets verbatim** | upload transport → `russh-sftp` |
| `RemoteCommandRunner`/`RemoteFileTransfer`/`SessionReaper` | ✅ behavior | russh exec/SFTP channels |
| `SSHSession`/`SSHConnection`/`ConnectionPool` (libssh2, EAGAIN tick, self-pipe wake) | ❌ — **delete** the manual EAGAIN/select/wake machinery | russh + Tokio (`ssh/`); per-tick **coalescing idea** kept |
| `performSSHAuthentication` + `sshSignCallback`/`AuthSignKeyBox` | ❌ | russh auth ladder + `auth::Signer` (russh frames the wire sig) |
| `LocalProcessSession.swift` (forkpty) | ❌ | portable-pty / ConPTY; reap + teardown-ordering ideas kept |
| `KeyStore.swift` / `PasswordStore.swift` (Keychain, Secure Enclave) | ❌ | keyring/CredMan + DPAPI; software keys only (TPM post-v1) |
| SwiftTerm (`composeForWire`/`reconcileWireToStorage` IME) | ❌ — the entire Korean wire-compose layer **disappears** | xterm.js + WebGL/unicode11 (browser IME owns syllable assembly) |
| SwiftUI shell, `TerminalSessionViewModel`, `PaneRouter`, `PaneContainerView` | ❌ | Vanilla-TS DOM; per-pane-owner + input-sink-registry + focus **patterns** kept |
| SwiftData (`@Model`) | ❌ | serde structs + JSON catalog |
| CloudKit (`Core/CloudSync/*`), `Core/Remote/GitSupport`, external display, Diagnostics views | ❌ — **out of v1** | — |

---

## 5. Risks & Mitigations

| # | Risk | Mitigation |
|---|---|---|
| 1 | **WebView2 IPC throughput under sustained load** (~200 ms/10 MB; a flood freezes the single webview hosting all panes). | W0 first, with **explicit flow control** (credit/ack window, not just coalescing) + a **60 s sustained-flood** acceptance. Documented fallback if Channel proves insufficient: embedded local WebSocket — but that's a real architectural pivot, so the W0 spike must be able to *fail* (steady-state, not burst). |
| 2 | **russh crypto-backend build trap** — accidentally enabling `aws-lc-rs` reintroduces NASM/C pain. | Pin `default-features=false, features=["ring"]`; assert no C build in W1 AC1. Align `russh-keys`/`ssh-key` versions to avoid two incompatible `PublicKey` types. |
| 3 | **ConPTY teardown/EOF race** — reader hangs (wezterm #463). | Drop slave-then-master; explicit master drop forces `ClosePseudoConsole`; idempotent kill+wait; never rely on reader EOF for close; gate Win10 1809+. |
| 4 | **Korean/CJK regression on real WebView2** — browser IME solves most, but open xterm issues remain. | Device-only validation (W8) on a physical Windows box + HW Korean keyboard; in-app input trace; explicit unicode11 activation. Never assume desktop-browser success. |
| 5 | **Connection-pool concurrency under Tokio** — botched async port lets two tasks touch one `Handle` or deadlock on eviction. | One owning task per `Handle`; all ops via bounded mpsc (no shared mutable `Handle`); liveness = task exit; carry the documented lock-ordering invariant. |
| 6 | **No keepalive / silent dead connection** (the Mac app never had keepalive). | W1 adds `keepalive_interval`; W4 turns a detected drop into a reconnect affordance + tmux re-attach. |
| 7 | **CredMan ~2.5 KB blob limit** — a large imported RSA-4096 PEM silently fails. | Small secrets (passwords, 32-byte scalars) → CredMan; **large imported keys → DPAPI-encrypted `%APPDATA%` file**; wrap CredMan access in a mutex. |
| 8 | **Windows code-signing / SmartScreen** — no notarization analogue; zero-reputation signed apps still warn; OV certs now need an HSM hostile to CI. | Azure Trusted Signing (~$10/mo, CI-friendly) if eligible; else accept the SmartScreen warning for v1 (personal use). Don't buy EV (no longer bypasses SmartScreen). Keep updater minisign keys offline. |
| 9 | **SFTP provisioner trust surface** (uploading an executable to a user's server). | Reuse the Mac discipline exactly: dual SHA-256 gate (verify bundled bytes before upload, re-hash on remote after), pin never in the command, remove on mismatch, strict `-V` last. Linux-only coverage is explicit + honest. |

---

## 6. Verification Strategy

- **Unit (CI, `windows-latest`):** ported pure logic — `pane_layout`, `tmux/launcher` (fixed-id fixtures), `tmux_name_slug`, `known_hosts` round-trip, TOFU decision table, catalog serde. These mirror the Mac `Tests/` and are the cheapest confidence.
- **Integration (CI + a local sshd fixture):** russh connect/auth/TOFU against a containerized sshd (port the Mac `LocalSSHDFixture` idea — a host-side sshd the test drives); pool sharing; reconnect/re-attach; SFTP provisioner against a tmux-less Linux container (verify upload + dual-hash + `-V`).
- **Manual / hardware gates (NOT CI-automatable — flag explicitly so they don't silently skip):**
  1. **MFA** against a real keyboard-interactive server (W1).
  2. **Korean/CJK** on a physical Windows machine with a hardware Korean keyboard (W8).
  3. SmartScreen behavior of the signed/unsigned installer on a clean Windows box (W8).
- **Spike gates:** W0/W1/W2 each must pass their acceptance before dependent UI work begins; a failed spike triggers a re-plan of that pillar, not a workaround.

---

## 7. Repo Bootstrap & Asset Reuse

New repo `terminalapp-win` (the Mac repo is never modified). Reused **as copied assets / reference docs**, not shared code:
- **tmux static binaries + `tmux-manifest.json`** — copied verbatim into `src-tauri/resources/tmux/` (remote binaries; client-OS-irrelevant).
- **D2Coding font** (OFL) + LICENSE — copied into `src/assets/fonts/`.
- **Protocol/decision references** — the Mac `Architecture.md` §4.x ADRs (TOFU, pool, tmux persistence, session lifecycle, IME discipline) become the design spec; cite them in the new repo's `ARCHITECTURE.md`.
- The new repo gets its own living docs (`TODO.md`/`HISTORY.md`/`ARCHITECTURE.md`) per the doc protocol.

---

## 8. ADR — Key Decisions

- **Decision:** Build the Windows version as an **independent Tauri 2 (Rust + xterm.js) app** in a separate repo, reusing the Mac app's architecture as design (not code), with v1 at full session parity (SSH+TOFU, transparent tmux persistence **with the SFTP provisioner**, multi-pane tiling+shortcuts, local ConPTY shell) and **no cross-device sync**.
- **Drivers:** (1) the Mac UI stack (SwiftUI/SwiftTerm/UIKit) is non-portable; (2) avoid the OpenSSL/libssh2 Windows MSVC build pain (→ pure-Rust `russh`+ring); (3) solve the hardest Mac problem (Korean IME) cheaply via browser IME (xterm.js); (4) keep the Mac repo untouched per the user's "separate it entirely" intent.
- **Alternatives considered:** Electron (faster to ship, but ~120 MB binaries and no memory-safe core — Tabby/Hyper precedent noted); native C#/WinUI3 (best OS integration, but DIY terminal-control + heaviest engine work); Flutter (one codebase for all platforms, but least-proven heavy-terminal + unverified CJK). `ssh2` crate over `russh` (1:1 libssh2 transfer, but drags a C toolchain onto Windows and exposes **no** sign-callback for the future TPM key).
- **Why chosen:** Tauri+russh minimizes native-build risk, gives a memory-safe reusable Rust core, and maps the Mac architecture almost 1:1 (seam → trait, pool → handle registry, coalescing tick → Tokio task + Channel) while the web frontend retires the IME problem.
- **Consequences:** A new language/runtime to maintain; WebView2 IPC throughput is the top technical risk (mitigated by W0 flow-control); the transparent-tmux pillar pulls in SFTP + remote-exec subsystems (W6, ~2–3 wk) the first draft under-scoped.
- **Follow-ups (post-v1):** TPM-backed non-exportable keys (CNG/NCrypt via `auth::Signer`), file/git panel (Monaco), cross-device sync (non-CloudKit backend), Linux/macOS builds (portable-pty + Tauri already cross-platform).

---

## Changelog (review fixes applied)
Adversarial critic verdict **REVISE** → this revision resolves: **C1** (tmux provisioner scope — user chose full SFTP
provisioner; added W6 with `RemoteCommandRunner`/`RemoteFileTransfer`/`russh-sftp`/dual-hash gate + `kill-session`),
**M1** (keepalive in W1 + reconnect/re-attach milestone W4), **M2** (real flow-control credit/ack + 60 s sustained-flood
acceptance + read-loop `Idle`≠`Eof` fix + batch-cap rationale), **M3** (Windows-safe chords — `Ctrl+Tab` cycle, ESC-via-`Ctrl+[`
acceptance), **M4** (byte-identical reworded to fixed-id fixtures), **M5** (existing-OpenSSH-key import AC; russh justification
re-led with the no-C-toolchain build), and minors m1 (DPAPI for large keys), m3 (`onBinary` latin1 path), m4 (`kill-session`),
m5 (`connection_protocol` serde default), plus the CSP and host-key-recovery-message gaps.

# Architecture — Multi Vibe Pro

> Living document. The authoritative milestone plan + ADR is
> [`docs/windows-port-plan.md`](docs/windows-port-plan.md). This file is the
> quick orientation. Last updated: 2026-06-22 (bootstrap).

## 1. Goal

Re-implement the session engine and workstation UX of an iOS/iPadOS/macOS
terminal app as an independent **Windows** desktop app. The Mac app's
architecture is reused as **design**, not code: Swift/SwiftUI/SwiftTerm/Keychain
are reimplemented; only pure value-logic ports near 1:1.

## 2. Stack

Tauri 2 (Rust core + WebView2 frontend). The Rust core owns SSH (`russh`), the
local PTY (`portable-pty` → ConPTY), transparent-tmux persistence, host-key
trust, the pane-layout tree, and a local JSON catalog. The xterm.js frontend
owns rendering, IME, pane tiling, and keyboard chords. No cross-device sync, no
Secure-Enclave/TPM, no file/git panel in v1.

## 3. The transport seam (`session`)

`session::Session` is the transport abstraction (≙ the Swift `SessionHandle`): a
local-PTY conformer today, an SSH conformer in W1. Data flows:

```
Rust read loop (own thread)  --coalesced base64 batch-->  tauri::ipc::Channel  -->  xterm.term.write
xterm.onData / onBinary / onResize  --invoke()-->  commands.rs  -->  session.write / resize
```

Each pane is one session, registered in `AppState` (`state.rs`) under an
`AtomicU32` id. The SSH `ConnectionPool` (W3) will collapse N same-host panes
onto one `russh` handle (one handshake, one auth) — the Swift pool invariant.

Key inversion vs. the Swift app: the Swift owning serial-queue + EAGAIN read
tick becomes a Tokio task / OS thread per session; per-tick **output coalescing**
is kept (it matters more here — every Channel send crosses a serializing webview
boundary).

## 4. Module map (`src-tauri/src`)

| Module | Role | Status |
|---|---|---|
| `session` | `Session` trait, `SessionEvent`, `local_session` (portable-pty) | local shell works |
| `commands` | Tauri IPC: `spawn`/`write`/`resize`/`close` | works |
| `state` | multi-session registry | works |
| `model::pane_layout` | pure split-tree algebra (≙ `PaneLayout.swift`) | **ported + tested** |
| `tmux::launcher` | transparent-tmux command builders (≙ `SessionLauncher.swift`) | **ported + tested (byte-exact)** |
| `hostkey` | TOFU store + verifier (≙ `KnownHostsStore`/`HostKeyVerifier`) | **ported + tested** |
| `catalog` | local JSON catalog (replaces SwiftData) | minimal |
| `model::{project,session_config}` | catalog records | minimal |
| `ssh` | russh connection/pool/handler/auth/signer | stub (W1/W3) |
| `remote` | one-shot exec + SFTP provisioner | stub (W6) |
| `secrets` | OS credential vault | stub (W1) |

## 5. Key decisions (see the plan's ADR for the full reasoning)

- **`russh` + `ring`, not `ssh2`/libssh2** — pure-Rust → trivial Windows MSVC
  build (no OpenSSL/NASM); its `auth::Signer` is the analogue of the Swift
  libssh2 `sign_callback` needed for a future TPM key. Verified to compile.
- **`portable-pty`, not hand-rolled ConPTY** — avoids the documented
  `CreatePseudoConsole` teardown/EOF race; one API for ConPTY + forkpty.
- **xterm.js owns IME** — the browser composition path handles Hangul/CJK, which
  removes the Mac app's hardest-won `composeForWire` layer (validate on real
  hardware in W8 regardless).
- **Tauri `Channel`, not events** — events are JSON-only and not built for
  throughput; one `Channel` per pane carries coalesced byte batches.
- **Output coalescing + (W0) flow control** — WebView2 binary IPC is the slow
  platform; the producer coalesces and (W0) gates on a drain-ack credit window.

## 6. What's ported 1:1 vs. reimplemented

Ported (pure value-logic + tests): `PaneLayout` tree, tmux command builders +
slug, host-key TOFU. Reimplemented: the SSH transport (libssh2 → russh), local
PTY (forkpty → portable-pty), secret storage (Keychain → keyring/Cred Manager),
the entire UI (SwiftUI/SwiftTerm → xterm.js + DOM), persistence (SwiftData →
JSON). Dropped from v1: CloudKit sync, the git/file panel, external-display
scenes.

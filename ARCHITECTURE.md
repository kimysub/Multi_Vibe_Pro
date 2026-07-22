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
owns rendering, IME, pane tiling, keyboard chords, and the Files & Git panel. No
cross-device sync, no Secure-Enclave/TPM in v1.

## 3. The transport seam (`session`)

`session::Session` is the transport abstraction (≙ the Swift `SessionHandle`):
an object-safe **async** trait (`write`/`resize`/`close` on `&self`) with two
conformers — `LocalSession` (portable-pty; delegates to its sync inherent
methods) and `SshSession` (russh channel, W1). `AppState` holds them uniformly as
`Arc<dyn Session + Send + Sync>`. Data flows:

```
Rust read loop (task/thread)  --coalesced base64 batch-->  tauri::ipc::Channel  -->  xterm.term.write
xterm.onData / onBinary / onResize  --invoke()-->  commands.rs  -->  session.write / resize / close
```

Each pane is one session, registered in `AppState` (`state.rs`) under an
`AtomicU32` id. The SSH `ConnectionPool` (W3) will collapse N same-host panes
onto one `russh` handle (one handshake, one auth) — the Swift pool invariant.

**SSH session threading (W1):** exactly ONE Tokio task owns the russh `Channel`
for a session's life; the `Handle`/`Channel` are never shared. `write`/`resize`/
`close` are sent as `Cmd`s over a bounded mpsc to that task, which `select!`s
between inbound commands and outbound `ChannelMsg` (Data/ExtendedData → coalesced
base64 → `SessionEvent::Output`; Eof/Close → `Closed`). Host-key trust is enforced
in `ssh::handler::ClientHandler::check_server_key` (fingerprint = base64(SHA-256
of the key's SSH wire bytes) → `hostkey::HostKeyVerifier`; mismatch HARD-fails the
connect). `client::Config.keepalive_interval` (15s) turns a dropped link into a
`Closed{error}` instead of a wedged pane.

Key inversion vs. the Swift app: the Swift owning serial-queue + EAGAIN read
tick becomes a Tokio task / OS thread per session; per-tick **output coalescing**
is kept (it matters more here — every Channel send crosses a serializing webview
boundary).

## 4. Module map (`src-tauri/src`)

| Module | Role | Status |
|---|---|---|
| `session` | async `Session` trait, `SessionEvent`, `local_session` (portable-pty), `ssh_session` (russh) | **local + SSH work** |
| `commands` | Tauri IPC: `spawn` (kind=local\|ssh)/`write`/`resize`/`close` | works |
| `state` | multi-session registry (`Arc<dyn Session>`) + shared `KnownHostsStore` | works |
| `model::pane_layout` | pure split-tree algebra (≙ `PaneLayout.swift`) | **ported + tested** |
| `tmux::launcher` | transparent-tmux command builders (≙ `SessionLauncher.swift`) | **ported + tested (byte-exact)** |
| `hostkey` | TOFU store + verifier (≙ `KnownHostsStore`/`HostKeyVerifier`) | **ported + tested** |
| `catalog` | local JSON catalog (replaces SwiftData) | minimal |
| `model::{project,session_config}` | catalog records | minimal |
| `ssh` | russh `handler` (TOFU `check_server_key`) + `auth` ladder + `connection` (keepalive); in-process test fixture | **W1 done; pool/signer W3** |
| `remote` | one-shot exec + SFTP provisioner; SSH arm of the Files & Git panel | works |
| `fsops` | cross-platform Files & Git ops: pure argv/`ls -Ap1` parser/entry-sort + `local` (`std::fs`/`Command`) + `wsl` (`wsl.exe --`) runtime adapters | **pure tested; runtime = on-device gate** |
| `secrets` | `key_store` OpenSSH key import (done); OS credential vault | **key import done; vault stub (W1)** |

## 5. Key decisions (see the plan's ADR for the full reasoning)

- **`russh` + `ring`, not `ssh2`/libssh2** — pure-Rust → trivial Windows MSVC
  build (no OpenSSL/NASM); its `auth::Signer` is the analogue of the Swift
  libssh2 `sign_callback` needed for a future TPM key. Verified to compile.
- **`portable-pty`, not hand-rolled ConPTY** — avoids the documented
  `CreatePseudoConsole` teardown/EOF race; one API for ConPTY + forkpty.
- **xterm.js owns IME** — the browser composition path handles Hangul/CJK, which
  removes the Mac app's hardest-won `composeForWire` layer (validate on real
  hardware in W8 regardless).
- **Fonts are bundled + atlas hygiene** — D2Coding (regular/bold, OFL) ships in
  `public/fonts/` via `@font-face`; `main.ts` gates the first terminal on the
  faces loading (2s-capped race) so xterm never measures cells against a fallback
  family, and each pane watches `devicePixelRatio` (re-armed `matchMedia`
  listener) to rebuild the WebGL glyph atlas after a display/zoom change — the
  three glyph-smudge vectors closed in one pass (2026-07-10). Users can override
  the family via the toolbar font picker: the choice is PREPENDED to the default
  stack (fallbacks intact), applied live to every pane, and persisted app-wide as
  `catalog.terminal_font` (2026-07-13).
- **tmux persistence is activated at ONE choke point** — the Rust engine
  (`tmux::launcher` W5, `tmux::provisioner` W6, `remote::reaper`, reconnect-by-id
  W4) is turned on from the frontend in `workstation.ts adoptPane()`:
  `withSshPersistence(spawn, sessionId)` (pure, `src/term/persistence.ts`) stamps
  `persistent:true` + `tmux_id = sessionId` onto every SSH spawn. The tmux session
  name is the pane's frontend session id, which is persisted in `pane_layout`, so
  it is STABLE across an app restart → `tmux new-session -A -s <id>` re-attaches
  the still-running remote session rather than creating a new one. Local shells
  are never wrapped. Lifecycle is detach-on-quit, kill-on-close (§4.10):
  `Pane.dispose({reap:true})` (explicit pane/project close) fires `reap_session`;
  quit / project switch / transport drop just closes the channel (tmux detaches,
  session survives). Provisioning tmux onto tmux-less remotes at connect is a
  documented P1 follow-up (the launcher already falls back to a plain shell when
  tmux is absent, so persistence is best-effort, never a hard failure).
- **Terminal selection & clipboard is a PuTTY-style model** — left-drag selects
  and copies (copy-on-select, `src/term/selectionCopy.ts` wired on a container
  `mouseup`; the highlight is kept, not cleared), right-click pastes (or copies +
  clears when there is a selection, `src/term/contextMenu.ts`). The crux for
  ssh+tmux is `macOptionClickForcesSelection: true` (`src/term/terminalOptions.ts`,
  the pure options builder used by `pane.ts buildTerminal()`): xterm reports a bare
  drag to the app when tmux/vim has mouse tracking on — clearing the nascent
  selection — so a modifier is needed to force xterm's OWN selection. xterm v6's
  rule is `isMac ? (altKey && macOptionClickForcesSelection) : shiftKey`; with the
  flag off (the default) NO modifier can force a selection over tmux mouse mode on
  macOS. With it on: **macOS ⌥(Option)+drag, Windows/Linux Shift+drag** (2026-07-22).
- **Tauri `Channel`, not events** — events are JSON-only and not built for
  throughput; one `Channel` per pane carries coalesced byte batches.
- **Output coalescing + (W0) flow control** — WebView2 binary IPC is the slow
  platform; the producer coalesces and (W0) gates on a drain-ack credit window.

## 6. What's ported 1:1 vs. reimplemented

Ported (pure value-logic + tests): `PaneLayout` tree, tmux command builders +
slug, host-key TOFU. Reimplemented: the SSH transport (libssh2 → russh), local
PTY (forkpty → portable-pty), secret storage (Keychain → keyring/Cred Manager),
the entire UI (SwiftUI/SwiftTerm → xterm.js + DOM), persistence (SwiftData →
JSON). The git/file panel is reimplemented cross-platform (CodeMirror + a
transport-agnostic `FileTarget`: `std::fs`/`Command` for native, `wsl.exe --`
for WSL, `remote::{git,command_runner,file_transfer}` for SSH). Dropped from v1:
CloudKit sync, external-display scenes.

## 7. The Files & Git panel — lazygit (`fsops` + `remote::git` + `filepanel`)

The right panel is a **lazygit-style** single screen, not a tab stack: a navigable
LIST plus a LIVE main view (diff / file content / `git show`) that updates as the
selection moves — no tab round-trips. Five sections (Status / Files / Branches /
Commits / Stash) switch by `Tab` or `1`–`5`; it is keyboard-driven (j/k ↑↓, space
stage, c commit, d discard, b branch, s stash, p/P pull/push, y copy-path, ⏎
open·checkout·apply, / filter, ? help). The keydown handler is bound to the panel ROOT, never
`window`, so a focused terminal keeps every key (typing in vim is never stolen);
clicking the panel hands it the keyboard. `src/filepanel/filePanel.ts` is the
component; `gitStatus.ts` (X/Y columns + staged/unstaged) and `gitRefs.ts`
(branch/log/stash parsers) are the PURE, unit-tested models it renders. `y` copies
the selected item's absolute path to the OS clipboard (`joinPath(cwd,name)` in Files,
`resolveAgainstCwd(entry.path)` in Status; a no-op on rows without a path) via the
`clipboard-manager` Tauri plugin — `clipboardWriteText` in `ipc.ts`, guarded by
`isTauriAvailable()` with a `navigator.clipboard` browser fallback, capability
`clipboard-manager:allow-write-text`.

It works for the focused pane on every transport. A `FileTarget` union
(`commands::FileTarget` ≙ TS `filepanel/target.ts`) selects the runtime:
`Local{cwd}` (native PowerShell/pwsh/cmd), `Wsl{cwd}` (default distro), or
`Ssh{ssh,cwd}` (remote). The command surface dispatches on it: reads —
`fs_list_dir`, `fs_read_file`, `vcs_git_status`, `vcs_git_diff` (now with a
`staged`/`--cached` flag), `vcs_git_branches`, `vcs_git_log`, `vcs_git_show`; and
writes — `vcs_git_stage`/`unstage`/`discard`/`commit`/`checkout`/`create_branch`/
`stash_{list,push,op}`/`push`/`pull`. Git uses `git -C <cwd> …` everywhere (the one
invocation that works as bare argv on Windows AND in a POSIX shell); native/WSL run
it via argv (no shell → injection-safe by construction), SSH builds a single
`cd <cwd> && git … 2>&1 | head -c` string with EVERY user value (path, branch,
message, rev) `shell_single_quoted` (pure-tested for injection safety). Listings
use separators illegal in their data — a TAB between branch fields, `%x1f` between
log fields — so parsing never mis-splits. The Files section is an in-panel
directory browser seeded at the pane's launch dir (no OSC 7 / no shell-prompt
injection); it owns its own navigation and does not follow `cd` typed in the
terminal. The pure layer (argv builders, the `ls -Ap1` parser, entry ordering, path
helpers, the branch/log/stash/status parsers) is unit-tested; the live
`Command`/`wsl.exe`/SSH exec — now including the git WRITE path — is the on-device
gate (§4.12).

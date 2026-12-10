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
| `remote` | one-shot exec + SFTP provisioner; SSH arm of the Files & Git panel; `sftp_transfer` (local ↔ SSH file copy for the Transfer popup, §8) | works; transfer tested against an in-process SFTP server |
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
  hardware in W8 regardless). Two things now defend that path (2026-08-15): the
  global shortcut handler ignores any key with `isComposing` / `keyCode === 229`
  (it could otherwise `preventDefault()` mid-syllable and abort the composition),
  and a terminal REBUILD is postponed while a composition is in flight, since a
  rebuild disposes `term.textarea` where the uncommitted syllable lives. That
  deferral is BOUNDED (`src/term/rebuildDefer.ts`): an IME can abandon a
  composition without emitting `compositionend`, and an unbounded wait would
  postpone parser-wedge recovery forever — leaving a frozen pane that cannot even
  ask the user for a diagnostic dump. A per-pane IME/keyboard/data trace ring
  (`src/term/imeTrace.ts`) records emission ORDER into the ⇅ dump, because the
  leading open hypothesis for lost/duplicated syllables is a write-ordering race
  below xterm, not an IME defect (see TODO P0).
- **Fonts are bundled + atlas hygiene** — D2Coding (regular/bold, OFL) ships in
  `public/fonts/` via `@font-face`; `main.ts` gates the first terminal on the
  faces loading (2s-capped race) so xterm never measures cells against a fallback
  family, and each pane watches `devicePixelRatio` (re-armed `matchMedia`
  listener) to rebuild the WebGL glyph atlas after a display/zoom change — the
  three glyph-smudge vectors closed in one pass (2026-07-10).
  **Renderer policy (2026-08-15):** WebGL is the default, but a GPU context loss in
  ANY pane drops EVERY pane to the DOM renderer (a module-level listener registry in
  `pane.ts`), and after 2 loss CASCADES the app pins itself to the DOM renderer for
  the rest of the session — re-acquiring just re-loses it (VS Code precedent).
  Cascades are counted, not panes: one GPU-process death fires an event in every
  pane within a few frames. A user-facing GPU toggle (persisted as
  `catalog.gpu_rendering`) exists as a FIELD DIAGNOSTIC, not a preference — it is the
  cleanest way to tell a GPU-compositing failure apart from a layout one on the
  user's own machine, so it must reach panes whose session has ended (still mounted,
  still painting) and the toolbar must reflect the latch rather than offer a switch
  the app will ignore. The renderer choice is a Pane CONSTRUCTION option: applying it
  after construction would acquire and destroy a GPU context per pane on every launch. Users can override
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
  session survives). The reap is idempotent: success means the session is gone afterwards,
  so an already-missing session is not a failure. An SSH close of a channel whose owner task has
  already ended succeeds. If close or reap genuinely fails (host unreachable), the close-error tile
  offers "Close anyway" and the delete error offers "Delete anyway". Both detach best-effort without
  reaping (2026-11-23). Provisioning tmux onto tmux-less remotes at connect is a
  documented P1 follow-up (the launcher already falls back to a plain shell when
  tmux is absent, so persistence is best-effort, never a hard failure).
- **IME commits bypass xterm's timer-based extraction** (`src/term/imeCommit.ts`,
  2026-11-23) — installed per Terminal in `Pane.buildTerminal`. A committed syllable is sent
  synchronously from `compositionend.data`. A key that interrupts a live composition commits the
  latest preview and suppresses the matching end. Non-composition keyCode-229 input is sent from the
  `input` event rather than a delayed textarea diff. xterm's preview overlay is kept. The patch
  shape-checks xterm's private `CompositionHelper` and declines (keeping xterm's default) if the
  shape changes.
- **Terminal selection & clipboard is a PuTTY-style model** — left-drag selects
  and copies (copy-on-select, `src/term/selectionCopy.ts` wired on a container
  `mouseup`; the highlight is kept, not cleared), right-click pastes (or copies +
  clears when there is a selection, `src/term/contextMenu.ts`). Both gestures are
  guarded so they cannot misfire (2026-08-15): copy-on-select requires ≥4px of
  travel, because a click xterm read as a 1-2px drag used to overwrite the
  clipboard silently and the next right-click pasted that; and the copy-vs-paste
  decision reads a `hasSelection()` SNAPSHOT taken at button-2 `mousedown`, since
  under tmux `set -g mouse on` the right-press itself could create a selection and
  flip an intended paste into a copy. A capture-phase handler stops xterm's
  SelectionService from ever seeing the right button. Keyboard equivalents are
  `Ctrl+Shift+C` / `Ctrl+Shift+V` (`src/shortcuts.ts`); bare `Ctrl+C`/`Ctrl+V` are
  deliberately NOT bound so they still reach the PTY as SIGINT / 0x16. The crux for
  ssh+tmux is `macOptionClickForcesSelection: true` (`src/term/terminalOptions.ts`,
  the pure options builder used by `pane.ts buildTerminal()`): xterm reports a bare
  drag to the app when tmux/vim has mouse tracking on — clearing the nascent
  selection — so a modifier is needed to force xterm's OWN selection. xterm v6's
  rule is `isMac ? (altKey && macOptionClickForcesSelection) : shiftKey`; with the
  flag off (the default) NO modifier can force a selection over tmux mouse mode on
  macOS. With it on: **macOS ⌥(Option)+drag, Windows/Linux Shift+drag** (2026-07-22).
- **The left sidebar collapses to width ZERO, never `display:none`** (2026-08-15)
  — `#sidebar` keeps a `.collapsed` class (`width:0; overflow:hidden;
  visibility:hidden; pointer-events:none`) so it never leaves layout. `display:none`
  on a grid child re-numbers CSS Grid auto-placement (the 2026-08-03 bug, whose
  explicit `grid-column: 1/2/3` pins are KEPT because `#file-panel` still uses
  `[hidden]`), and it also tears down a compositing layer — the suspected trigger for
  the whole-window blackout on WebView2. Any shell-geometry change (collapse, resizer
  drag end, file-panel toggle) additionally schedules a debounced global repaint
  (`src/ui/repaint.ts`): `workstation.relayout()` — which re-fits every pane and
  rebuilds each glyph atlas — plus a one-frame compositor nudge on `#shell`. Pane
  geometry maintenance (`refit`, the ResizeObserver) is gated on a pane being
  DISPOSED, not on its session being closed: a disconnected pane is still on screen
  and must still track its container, or the shell background shows through.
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

## 8. File transfer popup — local ↔ SSH (`remote::sftp_transfer` + `src/transfer`)

The toolbar **Transfer** button (`Ctrl+Alt+U` / `Cmd+Option+U`) opens a modal
two-pane popup for the FOCUSED ssh pane: the local machine on the left, that
pane's host on the right, starting in the local home and the project's working
dir (falling back to the remote home when that dir does not exist). It is
disabled for local/WSL panes (`transferButtonState`). Files selected in one pane
are copied into the folder shown in the OTHER pane — `Ctrl/⌘+C` then `Ctrl/⌘+V`,
the `Upload →` / `← Download` buttons, or dragging rows across. Copying within
one machine is deliberately not offered (`pasteDirection` returns null). The copy
remembers its source folder, so navigating after `Ctrl+C` still pastes the right
files. A top-level name clash asks **Overwrite / Skip existing / Cancel** inline;
the choice applies to every file in the transfer.

Backend: four commands (`transfer_list`, `transfer_mkdir`, `transfer_start`,
`transfer_cancel`) take a `TransferSide` (`local{path}` | `ssh{ssh,path}`). The SSH
side opens ONE channel on the pooled russh connection (no second login) and runs
the `sftp` subsystem (`russh-sftp`); the local side is `std::fs`/`tokio::fs`.
`run_transfer` plans first (walks every source, so the popup shows real totals),
then streams each file in 256 KiB chunks over pipelined SFTP writes, emitting
`started` → throttled `progress` (≥100 ms apart) → exactly one `finished` over a
Tauri `Channel`. Cancel is a per-transfer flag in the managed `TransferRegistry`
(a cancel that races ahead of registration still wins); the copy checks it at
every chunk and deletes the partial file. Remote paths resolve `~`/relative
against `canonicalize(".")`, since SFTP does not expand `~`. Names coming from the
other side must pass `safe_entry_name` (no `.`/`..`/`/`/`\`/NUL); remote names
headed for a LOCAL path must also pass `safe_local_name` (no `:` — `C:evil` would
make `PathBuf::join` replace the destination on Windows, `a:b` is an NTFS stream —
and, on Windows, no trailing dot/space or reserved device names). A hostile
remote listing therefore cannot write outside the destination folder. A partial
file is removed only when this transfer had opened the destination
(`CopyFailure::dest_touched`). A source that fails to open never deletes an
existing file. The remote tree walk checks Cancel per entry. A symlinked folder the user picked is followed. Nested directory symlinks are
skipped (they could loop). File symlinks are followed.

Tests: the engine runs against `ssh::test_fixture`'s filesystem-backed SFTP
server (`FsSftp`). The tests cover the round trip of nested folders, Korean names,
multi-chunk files, skip and overwrite, mid-file cancel in both directions,
hostile names, and a missing source. The popup runs in Playwright against an
in-memory backend (`tests/manual/transfer-fixture.ts`). Real hosts, large files
and the Windows build are the on-device gate (TODO).

## 9. Agent attention + find (`src/term/attention.ts`, `src/term/findBar.ts`, `src/ui/attentionNotify.ts`)

Idea borrowed (not code — the source is AGPL-3.0) from doriterm's "needs you"
sidebar; see `.omc/plans/doriterm-adoption.md`.

- **Signals.** `Pane.buildTerminal` registers xterm OSC handlers for 9 (iTerm2
  style; ConEmu numeric sub-commands such as `9;4` progress are ignored), 777
  (`notify;title;body`) and 99 (kitty, chunks joined by `i=` id), plus
  `term.onBell`. They are re-registered on every rebuild; the OSC 99 assembler
  lives on the Pane so a rebuild does not lose a half-received notification.
- **One mark per pane.** `Workstation` owns an `AttentionTracker`. A signal
  marks a pane only when the person is NOT viewing it (window focused + focused
  pane + not hidden by a project switch or zoom). A marked pane keeps its first
  place in the queue. Focus change, the window regaining focus on the focused
  pane, and pane removal clear it.
- **Surfaces.** The pane gets `.needs-attention` (amber ring + message pill),
  the sidebar row a count badge (updated in place, no full re-render), the
  status bar "● N waiting". `Ctrl+Alt+J` or a click on that segment focuses the
  oldest waiting pane; one in a background project is reached through
  `WorkstationDeps.onRequestProject` → `Sidebar.openProjectById` (the sidebar
  owns Project records and spawn configs).
- **OS notification** (`tauri-plugin-notification`, crate `~2.4` and npm `~2.4.0`
  kept on the same minor) only when the window is not focused; permission is
  asked once per session; "Notify" in the toolbar's more menu turns it off
  (`localStorage["mvp:attention-notify"]`).
- **Find** (`Ctrl+Shift+F`): `@xterm/addon-search` with smart case (a capital
  letter makes the query case-sensitive). The bar is a plain `<input>` so the
  global chord handler ignores keys typed into it, and Enter during an IME
  composition never steps to the next match.
- **File links** (`src/term/fileLinks.ts`): `Pane.registerFileLinks` runs an xterm
  link provider over one buffer row at a time, building the row text from cells
  so wide (CJK) glyphs keep link ranges on the right columns. Ctrl/Cmd+click →
  `WorkstationDeps.onOpenPath` → `main.ts` resolves against the shell's reported
  cwd (OSC 7, or Windows Terminal's OSC 9;9 — taken before the attention parser
  sees OSC 9) or the pane's project folder → `FilePanel.openPath(path, line)`,
  which shows the file read-only with the line highlighted. A `pinnedMain` flag
  keeps the panel's own reloads (after the focus change the click caused) from
  replacing that view until the person navigates the panel.
- **Known gap:** inside tmux (every SSH pane) OSC 9/777/99 do not reach the
  outer terminal unless the program wraps them for passthrough; BEL does (tmux
  `bell-action any`). On-device check in TODO.

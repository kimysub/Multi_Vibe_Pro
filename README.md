# Multi Vibe Pro

A Windows-first terminal & multi-pane "vibe-coding workstation" — the Windows
counterpart of an existing iOS/iPadOS/macOS terminal app, rebuilt as an
independent **Tauri 2 (Rust core + xterm.js frontend)** application.

> **Status:** bootstrap (W0 foundation). The scaffold builds, the portable
> pure-logic is ported with passing tests, and a minimal local-shell terminal
> data path works end-to-end. SSH, tmux persistence, the SFTP provisioner,
> multi-pane tiling, and packaging are the next milestones — see
> [`docs/windows-port-plan.md`](docs/windows-port-plan.md) and [`TODO.md`](TODO.md).

## What works today

- **Tauri 2 app** (Vanilla-TS + Vite frontend) that builds on macOS (dev) and
  targets Windows.
- **Local shell terminal**: an xterm.js pane wired over a Tauri IPC `Channel` to
  a Rust `portable-pty` session (ConPTY on Windows, forkpty on macOS/Linux).
  Type, run commands, resize — output streams back as coalesced base64 batches.
- **Ported pure logic, tested** (37 Rust tests): the `PaneLayout` split-tree
  algebra, the transparent-tmux command builders (byte-exact), the tmux-id slug,
  and the host-key Trust-On-First-Use store + verifier.
- **Dependency set proven to compile**, including `russh` (pure-Rust `ring`
  backend — no OpenSSL/libssh2/NASM on Windows MSVC), `portable-pty`, and
  `russh-sftp`.

## Tech stack

| Layer | Choice |
|---|---|
| Shell / IPC | Tauri 2 (`tauri::ipc::Channel` for streaming) |
| Terminal UI | xterm.js 6 + `addon-webgl` (DOM fallback) + `addon-fit` |
| SSH (W1) | `russh` (`default-features=false, features=["ring"]`) |
| Local PTY | `portable-pty` (ConPTY / forkpty) |
| SFTP (W6) | `russh-sftp` |
| Secrets (W1) | `keyring` → Windows Credential Manager / macOS Keychain |
| Catalog | local JSON (serde) — no cross-device sync in v1 |

## Prerequisites

- [Rust](https://rustup.rs/) (stable) and Node.js 20+.
- Tauri 2 system deps for your OS — see <https://v2.tauri.app/start/prerequisites/>.
  (Windows: WebView2 runtime + the MSVC build tools.)

## Develop & build

```bash
npm install                 # frontend deps
npm run tauri dev           # run the app (hot-reload frontend)
npm run build               # type-check + build the frontend bundle
cd src-tauri && cargo test  # Rust core: build + run the ported-logic + PTY tests
npm run tauri build         # produce a desktop bundle (NSIS installer on Windows — W8)
```

### Regression tests

```sh
npm run test:unit           # TypeScript unit tests
npm run test:ui             # isolated Chromium + Playwright WebKit UI fixtures
npm run build               # frontend type-check and production bundle
cargo test --manifest-path src-tauri/Cargo.toml
cargo build --manifest-path src-tauri/Cargo.toml
```

The browser suite uses an in-memory test catalog and test-owned IPC sessions. It never reads the user catalog. Browser Chromium/WebKit results do not replace native WebView2/WKWebView, PTY, SSH, DPI/Retina, or real IME checks; use the [Windows native checklist](tests/manual/windows-ui-regression/README.md) and [macOS native checklist](tests/manual/macos-ui-regression/README.md).

### Project root labels

Project names retain their names and show a compact root-location badge: Windows,
WSL, Network, or SSH. Hover over the badge to see the configured root path.
Windows drive letters are classified by the OS, so mapped network drives show
Network rather than Windows. WSL UNC paths and WSL-shell Linux roots show WSL;
SSH projects remain SSH regardless of their remote path syntax. Non-Windows
absolute local roots show Local. Empty, relative, unavailable, or unsupported
roots show Unknown rather than guessing. These labels describe location type,
not whether a folder exists or is reachable, and update after root edits.

### Panel shortcuts

- Windows: `Ctrl+Alt+B` toggles Sidebar and `Ctrl+Alt+E` toggles Files.
- macOS: `Cmd+Option+B` toggles Sidebar and `Cmd+Option+E` toggles Files.

These combinations are reserved by Multi Vibe Pro and operate the local app UI, so they are not sent to a local shell or remote session. Bare terminal control keys such as `Ctrl+B`, `Ctrl+G`, `Ctrl+[`, and `Ctrl+\\` remain terminal input, and bare macOS Option input remains available for terminal characters.

### Agents that need you, and find

When a program in a pane you are not looking at sends a terminal notification
(OSC 9, OSC 777 `notify`, kitty OSC 99) or a bell, the pane gets an amber ring,
its project row a count, and the status bar "● N waiting". `Ctrl+Alt+J` (or a
click on that segment) jumps to the oldest one. While the app window is in the
background you also get a desktop notification ("Notify" in the toolbar's more
menu turns it off). For Claude Code, `claude config set --global
preferredNotifChannel iterm2` makes it send OSC 9.

Paths printed in a terminal (`src/a.ts:12`, `C:\work\x.py(12,5)`) are links:
`Ctrl+click` (`Cmd+click` on macOS) opens the file in the Files panel at that
line. Relative paths resolve against the folder the shell reports (OSC 7 /
OSC 9;9), else the project folder.

`Ctrl+Shift+F` finds text in the focused terminal's screen and scrollback
(case-insensitive unless the query has a capital letter; Enter / Shift+Enter
step, Esc closes).

## Project structure

```
src/                 xterm.js frontend (term/pane.ts = the pane; main.ts = bootstrap)
src-tauri/src/
  session/           the Session seam + local-PTY session (portable-pty)
  commands.rs        Tauri IPC: spawn / write / resize / close
  state.rs           multi-session registry (AtomicU32 ids)
  ssh/               russh engine (W1, stubs)
  hostkey/           host-key TOFU store + verifier (ported, tested)
  tmux/              transparent-tmux command builders (ported, tested)
  remote/            one-shot exec + SFTP provisioner (W6, stubs)
  model/             PaneLayout split-tree (ported, tested) + catalog records
  catalog/           local JSON catalog (replaces SwiftData)
  secrets/           OS credential vault wrapper (W1 stub)
docs/windows-port-plan.md   the full milestone plan (W0–W8) + ADR
```

## License

TBD.

See [terminal clipboard controls](docs/terminal-clipboard.md) for copy/paste shortcuts, buttons, and CLI mouse ownership.

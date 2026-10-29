# Running Multi Vibe Pro on Windows

This is a **Tauri 2** desktop app (Rust core + xterm.js frontend). Below is everything
needed to build and run it on a Windows machine for testing.

## 0. Download a prebuilt `.exe` (no local build) ⭐ easiest

You do **not** have to install Rust/MSVC/Node or compile anything — a GitHub Actions
runner builds the Windows installer for you. (A Tauri app is native Rust, so it must be
compiled *somewhere*; CI does it in the cloud and hands you the `.exe`.)

1. Open the repo's **Actions** tab → the **Build Windows** workflow:
   <https://github.com/kimysub/Multi_Vibe_Pro/actions/workflows/build-windows.yml>
2. Click the latest **green** run → scroll to **Artifacts** → download
   **`multi-vibe-pro-windows-<sha>`** (a zip containing the NSIS `-setup.exe` and the `.msi`).
3. Unzip, run the installer (or the portable `.exe`). It's **unsigned**, so Windows
   SmartScreen warns once → **More info → Run anyway**.

To produce a **fresh** build: push to `main`, or on the Actions page click **Run workflow**
(manual `workflow_dispatch`). With the GitHub CLI you can also grab the latest installer
without hunting for the commit SHA:

```powershell
# 1) find the latest Build Windows run id
gh run list --repo kimysub/Multi_Vibe_Pro --workflow build-windows.yml --limit 1
# 2) download that run's artifact into the current folder (use the id from step 1)
gh run download <run-id> --repo kimysub/Multi_Vibe_Pro
```

> Requires the repo's Actions to have a successful run. If you'd rather build locally
> (e.g. for hot-reload development), use §1–§3 below.

## 1. Prerequisites (one-time) — only if building locally

| Requirement | Why | How |
|---|---|---|
| **Windows 10 1809+ (build 17763)** or Windows 11 | ConPTY (the local shell) needs it | `winver` to check the build |
| **Rust (stable)** via rustup | builds the Rust core | <https://rustup.rs> → run `rustup-init.exe` |
| **Visual Studio Build Tools** with **"Desktop development with C++"** | the MSVC linker + headers (the `ring` crypto crate compiles a little C; Tauri links with MSVC) | <https://visualstudio.microsoft.com/visual-cpp-build-tools/> → check "Desktop development with C++" |
| **WebView2 Runtime** | Tauri renders the UI in WebView2 | Preinstalled on Win 11 and most Win 10. If missing: <https://developer.microsoft.com/microsoft-edge/webview2/> (Evergreen Bootstrapper) |
| **Node.js 20+** | builds the xterm.js frontend | <https://nodejs.org> (LTS) |

> Tip: after installing Rust, open a **new** terminal so `cargo` is on PATH. Use
> **PowerShell** or **Windows Terminal**.

## 2. Get the code

```powershell
git clone https://github.com/kimysub/Multi_Vibe_Pro.git
cd Multi_Vibe_Pro
npm install
```

## 3. Run it (dev mode — recommended for testing)

```powershell
npm run tauri dev
```

- The **first** run compiles all Rust dependencies (russh, ring, tauri, …) — this can
  take **5–15 minutes**. Subsequent runs are incremental and fast.
- A desktop window opens with a terminal. By default it spawns a **local shell**
  (PowerShell → falls back to `cmd`) via ConPTY — type commands and they run locally.

## 4. Build a distributable (optional)

```powershell
npm run tauri build
```

Produces an installer under `src-tauri\target\release\bundle\` (NSIS `.exe` and/or MSI).
The build is **unsigned**, so Windows **SmartScreen** will warn on first launch
("More info" → "Run anyway"). Code-signing is a later milestone (W8).

## 5. What to test

Before native testing, run the locked automated checks:

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm run test:unit
npm run test:ui
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
cargo build --manifest-path src-tauri/Cargo.toml
```

`npm run test:ui` covers Chromium and Playwright WebKit with an isolated in-memory catalog. It does not validate WebView2, ConPTY, Windows DPI, SSH/tmux, or a real Korean IME. Follow [the native Windows regression checklist](tests/manual/windows-ui-regression/README.md) for those cases and mark unavailable environments `UNEXECUTED`.

- **Local shell**: the default pane — run `dir`, `pwsh`, etc. Confirms ConPTY works.
- **SSH session**: connect to a remote host with a password or an OpenSSH key. The
  first connect shows/records the host-key fingerprint (TOFU); a changed key is
  hard-rejected (MITM block).
- **Multi-pane**: split panes and navigate with the keyboard chords (see below).
- **tmux persistence** (if a session is persistent): disconnect and reconnect — the
  remote shell + running process re-attach. Requires `tmux` on the remote
  (`apt install tmux`); if absent and the remote is Linux x86_64/arm64, the app can
  auto-provision a bundled static tmux over SFTP (W6); otherwise it degrades to a
  plain shell with an honest "persistence unavailable" note.

## 6. Keyboard shortcuts (Windows-safe — never collide with terminal keys)

| Action | Chord |
|---|---|
| Focus neighbor pane | `Ctrl+Alt+Arrows` |
| Cycle panes | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| Split / zoom / close | see the in-app menu / `shortcuts.ts` |
| Font size | `Ctrl + =` / `Ctrl + -` / `Ctrl + 0` |

> `Ctrl+[` and `Ctrl+]` are deliberately **not** used — they are ESC / GS control
> codes that vim and other tools need, so they pass straight through to the terminal.

## 7. Known v1 limitations (tracked in TODO.md)

- Secret storage (saved SSH passwords/keys in Windows Credential Manager) is not wired
  yet — re-enter credentials per session for now.
- Code signing / auto-update: not yet (W8) — expect the SmartScreen warning.
- The ConPTY availability gate + OS-build detection are wired for Windows at runtime;
  on Windows < 1809 the app reports an honest "ConPTY unavailable" error.

## 8. Troubleshooting

- **`link.exe not found` / linker errors** → install the VS Build Tools "Desktop
  development with C++" workload, then reopen the terminal.
- **Blank window** → install/repair the WebView2 Runtime (§1).
- **`cargo` not found** → reopen the terminal after installing Rust, or run
  `rustup default stable`.
- **Frontend-only iteration**: `npm run dev` serves the UI at `localhost:1420`, but the
  terminal needs the Rust backend — use `npm run tauri dev` for the full app.

See [terminal clipboard controls](docs/terminal-clipboard.md) for copy/paste shortcuts, buttons, and CLI mouse ownership.

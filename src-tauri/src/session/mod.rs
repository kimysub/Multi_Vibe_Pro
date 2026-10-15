//! The transport seam (≙ Swift `SessionHandle`, plan §2.2).
//!
//! A `Session` unifies a local PTY (`local_session`) and an SSH channel
//! (`ssh_session`, W1) behind one object-safe, async interface. Output streams
//! to the frontend over a per-session `tauri::ipc::Channel<SessionEvent>`;
//! input/resize/close flow in as method calls — for the SSH path these are
//! routed through a bounded mpsc to the single owning task (no shared mutable
//! russh `Handle`); the local path applies them synchronously on the calling
//! thread.

pub mod local_session;
pub mod shell;
pub mod ssh_session;

use async_trait::async_trait;
use serde::Serialize;

/// Outbound event delivered to the frontend over a per-session Channel.
/// `Output` carries base64-encoded bytes (terminal output is not always valid
/// UTF-8, and base64 is the plan's chosen IPC encoding, §2.2).
#[derive(Clone, Serialize)]
#[serde(tag = "kind", content = "data", rename_all = "lowercase")]
pub enum SessionEvent {
    Output(String),
    Closed { error: Option<String> },
}

/// The unified transport seam. Object-safe via `async_trait`, so `AppState` can
/// hold heterogeneous sessions as `Arc<dyn Session + Send + Sync>` and dispatch
/// `write`/`resize`/`close` without knowing whether the backend is a local PTY
/// or an SSH channel.
///
/// `&self` (not `&mut self`): both conformers are internally synchronized
/// (`LocalSession` via `Mutex`, `SshSession` via an mpsc to its owning task), so
/// the registry can share them behind an `Arc`.
#[async_trait]
pub trait Session: Send + Sync {
    /// Send bytes to the remote/PTY (keystrokes, pastes, mouse reports).
    async fn write(&self, data: &[u8]) -> anyhow::Result<()>;
    /// Propagate a terminal resize (drives `ResizePseudoConsole` / `window_change`).
    async fn resize(&self, cols: u16, rows: u16) -> anyhow::Result<()>;
    /// Explicit teardown (idempotent): the deliberate-close path (≙ `SessionReaper`).
    async fn close(&self) -> anyhow::Result<()>;
}

/// Picks the local shell program. On Windows: `pwsh.exe` → `powershell.exe` →
/// `%COMSPEC%`/`cmd.exe` via the pure `shell::resolve_windows_shell` (W2). On
/// Unix: `$SHELL`. Written with a runtime `cfg!(windows)` branch (not `#[cfg]`)
/// so the Windows selection path — built from OS-agnostic helpers — is
/// type-checked on every host, even though a Windows cross-build is blocked on
/// this dev box (ring's C build needs the MSVC headers; see `shell.rs`).
pub fn default_shell() -> String {
    if cfg!(windows) {
        let comspec = std::env::var("COMSPEC").ok();
        // No cwd here: the host-default fallback never injects `--cd` args (only
        // an explicit WSL request does); the process cwd set by LocalSession applies.
        shell::resolve_windows_shell(None, shell::exe_on_path, comspec.as_deref(), None).program
    } else {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string())
    }
}

/// Resolves the program **and args** a local session should launch for a
/// frontend-supplied shell tag (`"powershell"`/`"pwsh"`/`"wsl"`/`"cmd"`, or
/// absent), given the optional working dir. A recognised tag is mapped via the
/// OS-agnostic [`shell::resolve_windows_shell`] decision layer (so Local WSL →
/// `wsl.exe`, Local PowerShell → `powershell.exe`, etc.); an absent/unknown tag
/// falls back to [`default_shell`] (the host default) with no args.
///
/// `cwd` only matters for WSL: `wsl.exe` ignores the process cwd, so the dir is
/// turned into `--cd <dir>` args. Other shells (and the default) rely on the
/// process cwd that `LocalSession` sets, so the dir is not threaded into them.
/// Kept thin and pure-ish (only reads `%COMSPEC%`) so the mapping is unit-tested
/// in `shell.rs`; the live spawn is the on-device gate.
pub fn local_shell_choice(shell: Option<&str>, cwd: Option<&str>) -> shell::ShellChoice {
    match shell::parse_shell_kind(shell) {
        Some(kind) => {
            let comspec = std::env::var("COMSPEC").ok();
            shell::resolve_windows_shell(Some(kind), shell::exe_on_path, comspec.as_deref(), cwd)
        }
        None => shell::ShellChoice {
            program: default_shell(),
            args: vec![],
        },
    }
}

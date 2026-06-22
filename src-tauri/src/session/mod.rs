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
    async fn close(&self);
}

/// Picks the local shell. ConPTY-hosted on Windows (W2 will refine the
/// pwsh → powershell → cmd preference + env passthrough); `$SHELL` on Unix.
pub fn default_shell() -> String {
    #[cfg(windows)]
    {
        std::env::var("COMSPEC").unwrap_or_else(|_| "powershell.exe".to_string())
    }
    #[cfg(not(windows))]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string())
    }
}

//! The transport seam (≙ Swift `SessionHandle`, plan §2.2).
//!
//! A `Session` unifies a local PTY (`local_session`, today) and an SSH channel
//! (`ssh`, W1) behind one interface. Output streams to the frontend over a
//! per-session `tauri::ipc::Channel<SessionEvent>`; input/resize/close flow in
//! as method calls (W1 will route them through a bounded mpsc to the owning task).

pub mod local_session;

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

/// Inbound control command to a running session's owner (W1 wires this over a
/// bounded mpsc; the local PTY currently applies them synchronously).
pub enum Cmd {
    Write(Vec<u8>),
    Resize { cols: u16, rows: u16 },
    Close,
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

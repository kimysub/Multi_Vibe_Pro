//! The Tauri IPC command surface (≙ the Swift `TerminalSessionViewModel`
//! connect/send/resize/disconnect entry points, plan §2.2).
//!
//! `spawn` opens a session — a local PTY or an SSH channel, chosen by
//! `config.kind` — stores it in `AppState` keyed by an id, and hands a
//! per-session `Channel` into the read loop. Input, resize, and close are
//! addressed by that id and dispatched through the `Session` trait, so they work
//! identically for both transports.

use std::sync::Arc;

use serde::Deserialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::catalog::Catalog;
use crate::session::local_session::LocalSession;
use crate::session::ssh_session::{SshConfig, SshSession};
use crate::session::{Session, SessionEvent};
use crate::ssh::connection::AuthParams;
use crate::state::AppState;

/// How the user authenticates an SSH session (mirrors the future connect UI).
#[derive(Deserialize)]
#[serde(tag = "method", rename_all = "lowercase")]
pub enum SshAuth {
    Password { password: String },
    /// An OpenSSH private key in PEM text, optionally passphrase-protected.
    Key {
        pem: String,
        #[serde(default)]
        passphrase: Option<String>,
    },
}

/// SSH connection parameters carried on a `kind: "ssh"` spawn (the SHARED IPC
/// contract — field names must match the frontend exactly).
#[derive(Deserialize)]
pub struct SshSpawnParams {
    pub host: String,
    #[serde(default = "default_ssh_port")]
    pub port: u16,
    pub username: String,
    pub auth: SshAuth,
    /// An explicit exec command (overrides launch planning; mostly for testing).
    #[serde(default)]
    pub launch_command: Option<String>,
    /// Wrap the shell in transparent tmux persistence (plan W5). Default `false`.
    #[serde(default)]
    pub persistent: bool,
    /// The stable tmux session name to (re-)attach. Re-spawning with the SAME
    /// `tmux_id` is how the frontend drives reconnect/re-attach (plan W4). When
    /// absent and `persistent`, one is derived from the host via `make_tmux_id`.
    #[serde(default)]
    pub tmux_id: Option<String>,
}

fn default_ssh_port() -> u16 {
    22
}

/// Which transport to spawn. Defaults to `Local`, so an existing frontend that
/// sends only `{ cols, rows }` keeps spawning a local shell unchanged.
#[derive(Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SpawnKind {
    #[default]
    Local,
    Ssh,
}

/// Spawn parameters from the frontend: terminal size plus the transport choice.
/// A bare `{ cols, rows }` (or `{ cols, rows, kind: "local", cwd }`) spawns a
/// local shell; `kind: "ssh"` requires `ssh` to be present.
#[derive(Deserialize)]
pub struct SpawnConfig {
    pub cols: u16,
    pub rows: u16,
    #[serde(default)]
    pub kind: SpawnKind,
    // Local-only:
    #[serde(default)]
    pub cwd: Option<String>,
    // SSH-only:
    #[serde(default)]
    pub ssh: Option<SshSpawnParams>,
}

#[tauri::command]
pub async fn spawn(
    state: State<'_, AppState>,
    config: SpawnConfig,
    on_event: Channel<SessionEvent>,
) -> Result<u32, String> {
    let session: Arc<dyn Session + Send + Sync> = match config.kind {
        SpawnKind::Local => LocalSession::spawn(config.cols, config.rows, config.cwd, on_event)
            .map_err(|e| e.to_string())?,
        SpawnKind::Ssh => {
            let params = config
                .ssh
                .ok_or("kind=ssh requires an `ssh` parameter block")?;
            let auth = match params.auth {
                SshAuth::Password { password } => AuthParams::Password(password),
                SshAuth::Key { pem, passphrase } => {
                    let key = crate::secrets::key_store::import_openssh_private_key(
                        &pem,
                        passphrase.as_deref(),
                    )
                    .map_err(|e| e.to_string())?;
                    AuthParams::Key(key)
                }
            };
            let ssh_config = SshConfig {
                host: params.host,
                port: params.port,
                username: params.username,
                auth,
                cols: config.cols,
                rows: config.rows,
                // The top-level `cwd` is the project working directory for the
                // tmux `cd` prefix (`""` = none).
                root_directory: config.cwd.clone().unwrap_or_default(),
                persistent: params.persistent,
                tmux_id: params.tmux_id,
                launch_command: params.launch_command,
            };
            SshSession::spawn(ssh_config, state.pool(), state.known_hosts(), on_event)
                .await
                .map_err(|e| e.to_string())?
        }
    };
    Ok(state.register(session))
}

#[tauri::command]
pub async fn write(state: State<'_, AppState>, id: u32, data: Vec<u8>) -> Result<(), String> {
    let session = state.get(id).ok_or("no such session")?;
    session.write(&data).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn resize(
    state: State<'_, AppState>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let session = state.get(id).ok_or("no such session")?;
    session.resize(cols, rows).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn close(state: State<'_, AppState>, id: u32) -> Result<(), String> {
    if let Some(session) = state.remove(id) {
        session.close().await;
    }
    Ok(())
}

/// SSH coordinates + the tmux session to reap, sent by the frontend on a
/// deliberate pane close / project delete (the SHARED IPC contract).
#[derive(Deserialize)]
pub struct ReapParams {
    pub host: String,
    #[serde(default = "default_ssh_port")]
    pub port: u16,
    pub username: String,
    pub auth: SshAuth,
    /// The stable tmux session name to destroy.
    pub tmux_id: String,
}

/// Best-effort reap of the server-side tmux session on an EXPLICIT close
/// (plan W6 AC4, ≙ Swift `SessionReaper`). Detach-on-disconnect, kill-on-close
/// (Architecture §4.10): a disconnect leaves the session alive for reconnect; the
/// user closing the pane kills it so sessions don't pile up. Non-blocking and
/// silent on failure — the spawn returns instantly and the reap fires off-side.
/// A no-op for local shells (the frontend simply doesn't call this for them).
/// Returns `Ok(())` even when credentials can't be parsed (a reap must never
/// break the UI close path); a bad key is reported only so the frontend can log.
#[tauri::command]
pub async fn reap_session(state: State<'_, AppState>, params: ReapParams) -> Result<(), String> {
    let auth = match params.auth {
        SshAuth::Password { password } => AuthParams::Password(password),
        SshAuth::Key { pem, passphrase } => {
            match crate::secrets::key_store::import_openssh_private_key(&pem, passphrase.as_deref()) {
                Ok(key) => AuthParams::Key(key),
                // Can't resolve credentials → best-effort: leave the session to be
                // cleaned up later, never fail the close path.
                Err(_) => return Ok(()),
            }
        }
    };
    let runner = crate::remote::command_runner::RemoteCommandRunner::new(
        params.host,
        params.port,
        params.username,
        auth,
        state.pool().clone(),
        state.known_hosts(),
    );
    crate::remote::reaper::reap(runner, params.tmux_id);
    Ok(())
}

/// Loads the local project catalog (plan W7, ≙ the SwiftData store). The frontend
/// owns the project list; this just reads `catalog.json` from the OS data dir,
/// returning an empty catalog when the file is missing/unreadable.
#[tauri::command]
pub fn load_catalog() -> Catalog {
    Catalog::load(&Catalog::default_path())
}

/// Persists the whole project catalog to `catalog.json`. The dataset is small, so
/// the frontend saves the full catalog on every mutation (the Swift app's pattern).
#[tauri::command]
pub fn save_catalog(catalog: Catalog) -> Result<(), String> {
    catalog
        .save(&Catalog::default_path())
        .map_err(|e| e.to_string())
}

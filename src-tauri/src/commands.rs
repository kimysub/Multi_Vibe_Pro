//! The Tauri IPC command surface (≙ the Swift `TerminalSessionViewModel`
//! connect/send/resize/disconnect entry points, plan §2.2).
//!
//! `spawn` opens a session (local PTY today; SSH in W1), stores it in `AppState`
//! keyed by an id, and hands a per-session `Channel` into the read loop. Input,
//! resize, and close are addressed by that id.

use serde::Deserialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::session::local_session::LocalSession;
use crate::session::SessionEvent;
use crate::state::AppState;

/// Spawn parameters from the frontend. `kind` will branch local vs SSH in W1;
/// today only the local shell is wired.
#[derive(Deserialize)]
pub struct SpawnConfig {
    pub cols: u16,
    pub rows: u16,
    #[serde(default)]
    pub cwd: Option<String>,
}

#[tauri::command]
pub fn spawn(
    state: State<'_, AppState>,
    config: SpawnConfig,
    on_event: Channel<SessionEvent>,
) -> Result<u32, String> {
    let session = LocalSession::spawn(config.cols, config.rows, config.cwd, on_event)
        .map_err(|e| e.to_string())?;
    Ok(state.register(session))
}

#[tauri::command]
pub fn write(state: State<'_, AppState>, id: u32, data: Vec<u8>) -> Result<(), String> {
    let session = state.get(id).ok_or("no such session")?;
    session.write(&data).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn resize(state: State<'_, AppState>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    let session = state.get(id).ok_or("no such session")?;
    session.resize(cols, rows).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn close(state: State<'_, AppState>, id: u32) -> Result<(), String> {
    if let Some(session) = state.remove(id) {
        session.close();
    }
    Ok(())
}
